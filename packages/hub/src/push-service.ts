import type { IncomingMessage, ServerResponse } from "node:http"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { baselineFired, runAlerts, type Fired } from "../../app/src/data/alerts"
import type { Snapshot } from "../../app/src/data/types"
import { encryptPush, fromB64u, isVapidKeys, makeVapidKeys, vapidHeader, type VapidKeys } from "./push-crypto"
import { sendText } from "./static-files"

// Web push for the phone when its app is closed (Q-A 5.3).
// - The hub keeps the keys and the subscriptions in its data folder, in the folder push/. They are never in the Yjs document.
// - Every tick the hub reads its copy of the document and asks the pure rules of the app (packages/app/src/data/alerts.ts) what is due.
//   WHY the same file: a rule has one place. The hub and the open app can never disagree.
// - The hub uses the time zone of the MacBook. The MacBook must be awake and online.
// - Never log or print a key.

export interface Subscription {
  endpoint: string
  p256dh: string
  auth: string
  deviceId: string
  created: number
  fired: Fired
}

// Sends one encrypted message. Returns the HTTP status. The test gives its own sender.
export type Sender = (endpoint: string, body: Buffer, headers: Record<string, string>) => Promise<number>

export const defaultSender: Sender = async (endpoint, body, headers) => {
  const response = await fetch(endpoint, { method: "POST", headers, body: new Uint8Array(body), signal: AbortSignal.timeout(15_000) })
  return response.status
}

export interface PushOptions {
  dataDir: string
  snapshot: () => Snapshot
  allowOrigin: (origin: string | undefined) => boolean
  now?: () => number
  send?: Sender
  // WHY off: only the test hub of check:sync lets a subscription point at a local http address.
  allowHttp?: boolean
  tickMs?: number
  log?: (line: string) => void
}

export interface Push {
  publicKey: string
  subscriptions(): Subscription[]
  // Runs one round of the scheduler. The timer calls it. A test calls it with its own clock.
  tick(): Promise<void>
  // Handles /push/key, /push/subscribe and /push/unsubscribe. Returns false for any other path.
  handle(req: IncomingMessage, res: ServerResponse): boolean
  start(): void
  close(): Promise<void>
}

const MAX_BODY = 16_384
const MAX_SUBSCRIPTIONS = 20
const TTL = "3600"

const describe = (error: unknown): string => error instanceof Error ? error.message : String(error)

async function writeJson(file: string, value: unknown, mode: number): Promise<void> {
  const temp = `${file}.tmp`
  await writeFile(temp, JSON.stringify(value), { mode })
  await chmod(temp, mode)
  await rename(temp, file)
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown
  } catch {
    return null
  }
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error("too long"))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      } catch {
        reject(new Error("bad json"))
      }
    })
    req.on("error", reject)
  })
}

// The subscription that the phone sends. null: refuse it.
export function cleanSubscription(value: unknown, allowHttp: boolean): Pick<Subscription, "endpoint" | "p256dh" | "auth" | "deviceId"> | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  const sub = v["subscription"] as Record<string, unknown> | undefined
  const keys = sub?.["keys"] as Record<string, unknown> | undefined
  if (typeof v["deviceId"] !== "string" || !v["deviceId"] || v["deviceId"].length > 100) return null
  if (typeof sub?.["endpoint"] !== "string" || sub["endpoint"].length > 1000 || typeof keys?.["p256dh"] !== "string" || typeof keys["auth"] !== "string") return null
  let url: URL
  try {
    url = new URL(sub["endpoint"])
  } catch {
    return null
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost"
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:" && local)) return null
  if (fromB64u(keys["p256dh"]).length !== 65 || fromB64u(keys["p256dh"])[0] !== 4 || fromB64u(keys["auth"]).length !== 16) return null
  return { endpoint: url.href, p256dh: keys["p256dh"], auth: keys["auth"], deviceId: v["deviceId"] }
}

export async function createPush(options: PushOptions): Promise<Push> {
  const log = options.log ?? ((line: string) => console.log(`[hub] ${line}`))
  const now = options.now ?? Date.now
  const send = options.send ?? defaultSender
  const dir = path.join(options.dataDir, "push")
  const keyFile = path.join(dir, "vapid.json")
  const subFile = path.join(dir, "subscriptions.json")
  await mkdir(dir, { recursive: true, mode: 0o700 })

  // The key pair is made once. A broken file is replaced, and the phones subscribe again.
  const saved = await readJson(keyFile)
  let keys: VapidKeys
  if (isVapidKeys(saved)) keys = saved
  else {
    keys = makeVapidKeys()
    await writeJson(keyFile, keys, 0o600)
    log("made the push keys")
  }
  const stored = await readJson(subFile)
  let subs: Subscription[] = Array.isArray(stored) ? (stored as Subscription[]).filter((s) => typeof s?.endpoint === "string" && typeof s.p256dh === "string" && typeof s.auth === "string") : []
  let timer: ReturnType<typeof setInterval> | null = null
  let ticking: Promise<void> | null = null
  let saving: Promise<void> = Promise.resolve()
  let closed = false

  const saveSubs = (): Promise<void> => {
    saving = saving.then(() => writeJson(subFile, subs, 0o600)).catch((error: unknown) => log(`could not save push subscriptions: ${describe(error)}`))
    return saving
  }

  async function deliver(sub: Subscription, payload: { title: string; body: string; tag: string }): Promise<"ok" | "gone" | "retry"> {
    try {
      const body = encryptPush(Buffer.from(JSON.stringify(payload)), fromB64u(sub.p256dh), fromB64u(sub.auth))
      const status = await send(sub.endpoint, body, {
        authorization: vapidHeader(keys, sub.endpoint, now()),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: TTL,
        urgency: "normal",
      })
      if (status >= 200 && status < 300) return "ok"
      // WHY: the push service says the phone is gone. Keep nothing.
      return status === 404 || status === 410 ? "gone" : "retry"
    } catch {
      return "retry"
    }
  }

  async function runTick(): Promise<void> {
    if (!subs.length) return
    const at = now()
    const snap = options.snapshot()
    const gone = new Set<string>()
    let changed = false
    for (const sub of subs) {
      const result = runAlerts(snap, at, sub.fired)
      let fired = result.fired
      for (const item of result.items) {
        const outcome = await deliver(sub, { title: item.title, body: item.body, tag: item.key })
        if (outcome === "gone") { gone.add(sub.endpoint); break }
        // A failed send stays unfired, so the next tick tries again while the alert is still due.
        if (outcome === "retry") fired = Object.fromEntries(Object.entries(fired).filter(([k]) => k !== item.key))
      }
      if (JSON.stringify(fired) !== JSON.stringify(sub.fired)) { sub.fired = fired; changed = true }
    }
    if (gone.size) { subs = subs.filter((s) => !gone.has(s.endpoint)); changed = true }
    if (changed) await saveSubs()
  }

  function tick(): Promise<void> {
    ticking ??= runTick().catch((error: unknown) => log(`push tick failed: ${describe(error)}`)).finally(() => { ticking = null })
    return ticking
  }

  function json(res: ServerResponse, status: number, value: unknown): void {
    sendText(res, status, JSON.stringify(value), "application/json; charset=utf-8")
  }

  return {
    publicKey: keys.publicKey,
    subscriptions: () => subs.map((s) => ({ ...s, fired: { ...s.fired } })),
    tick,
    handle(req, res) {
      const pathname = new URL(req.url ?? "/", "http://x").pathname
      if (pathname !== "/push/key" && pathname !== "/push/subscribe" && pathname !== "/push/unsubscribe") return false
      if (!options.allowOrigin(req.headers.origin)) { sendText(res, 403, "Forbidden"); return true }
      if (pathname === "/push/key") {
        if (req.method !== "GET") sendText(res, 405, "Method not allowed")
        else json(res, 200, { key: keys.publicKey })
        return true
      }
      if (req.method !== "POST") { sendText(res, 405, "Method not allowed"); return true }
      void (async () => {
        let body: unknown
        try {
          body = await readBody(req)
        } catch {
          return json(res, 400, { error: "Bad request" })
        }
        if (pathname === "/push/unsubscribe") {
          const endpoint = typeof (body as { endpoint?: unknown } | null)?.endpoint === "string" ? (body as { endpoint: string }).endpoint : ""
          const before = subs.length
          subs = subs.filter((s) => s.endpoint !== endpoint)
          if (subs.length !== before) await saveSubs()
          return json(res, 200, { ok: true })
        }
        const clean = cleanSubscription(body, options.allowHttp === true)
        if (!clean) return json(res, 400, { error: "Bad subscription" })
        const same = subs.find((s) => s.endpoint === clean.endpoint)
        // A phone that subscribes again gets a new endpoint. Its old one goes. A new subscription starts with news that is already true marked as fired.
        const rest = subs.filter((s) => s.endpoint !== clean.endpoint && s.deviceId !== clean.deviceId)
        if (!same && rest.length >= MAX_SUBSCRIPTIONS) return json(res, 400, { error: "Too many subscriptions" })
        const fired = same?.fired ?? subs.find((s) => s.deviceId === clean.deviceId)?.fired ?? baselineFired(options.snapshot(), now(), {})
        subs = [...rest, { ...clean, created: same?.created ?? now(), fired }]
        await saveSubs()
        json(res, 200, { ok: true })
      })()
      return true
    },
    start() {
      if (timer || closed) return
      timer = setInterval(() => void tick(), options.tickMs ?? 30_000)
      timer.unref()
    },
    async close() {
      closed = true
      if (timer) clearInterval(timer)
      timer = null
      await ticking
      await saving
    },
  }
}
