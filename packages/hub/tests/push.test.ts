import crypto from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { Store } from "../../app/src/data/actions"
import { newDoc, snapshot } from "../../app/src/data/doc"
import { b64u, decryptPush, encryptPush, fromB64u, makeVapidKeys, vapidHeader, verifyVapid } from "../src/push-crypto"
import { cleanSubscription, createPush, type Push, type Sender } from "../src/push-service"

// Unit P10.1 (Q-A 5.3): web push with node:crypto only, and the scheduler of the hub.

const joined = (text: string): string => text.replace(/\s+/g, "")
const jwkOf = (pub: string, priv?: string): Record<string, string> => {
  const raw = fromB64u(pub)
  return { kty: "EC", crv: "P-256", x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), ...(priv ? { d: priv } : {}) }
}

describe("RFC 8291 appendix A", () => {
  const asPublic = joined("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")
  const asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
  const uaPublic = joined("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
  const uaPrivate = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
  const auth = fromB64u("BTBZMqHH6r4Tts7J_aSIgg")
  const expected = b64u(Buffer.concat([fromB64u(joined("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")), fromB64u(joined("8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ"))]))
  it("makes the message of the RFC byte for byte", () => {
    const body = encryptPush(Buffer.from("When I grow up, I want to be a watermelon"), fromB64u(uaPublic), auth, {
      salt: fromB64u("DGv6ra1nlYgDCS1FRnbzlw"),
      ephemeral: { privateKey: crypto.createPrivateKey({ key: jwkOf(asPublic, asPrivate), format: "jwk" }), publicRaw: fromB64u(asPublic) },
    })
    expect(b64u(body)).toBe(expected)
  })
  it("reads the message of the RFC back", () => {
    const plain = decryptPush(fromB64u(expected), crypto.createPrivateKey({ key: jwkOf(uaPublic, uaPrivate), format: "jwk" }), fromB64u(uaPublic), auth)
    expect(plain.toString()).toBe("When I grow up, I want to be a watermelon")
  })
  it("uses a new salt and key for each message and refuses bad keys", () => {
    const a = encryptPush(Buffer.from("x"), fromB64u(uaPublic), auth)
    const b = encryptPush(Buffer.from("x"), fromB64u(uaPublic), auth)
    expect(a.equals(b)).toBe(false)
    expect(() => encryptPush(Buffer.from("x"), fromB64u(uaPublic).subarray(0, 64), auth)).toThrow()
    expect(() => encryptPush(Buffer.from("x"), fromB64u(uaPublic), auth.subarray(0, 8))).toThrow()
  })
})

describe("VAPID token", () => {
  it("signs for the origin of the endpoint and verifies with the public key", () => {
    const keys = makeVapidKeys()
    const header = vapidHeader(keys, "https://push.example/send/abc", 1_000_000)
    expect(verifyVapid(header, keys.publicKey, 1_000_000)).toEqual({ aud: "https://push.example", exp: 1_000 + 12 * 3600, sub: "mailto:x-habit@localhost" })
    expect(verifyVapid(header, keys.publicKey, 1_000_000 + 13 * 3600_000)).toBeNull()
    expect(verifyVapid(header, makeVapidKeys().publicKey, 1_000_000)).toBeNull()
    expect(fromB64u(keys.publicKey)).toHaveLength(65)
  })
})

const dirs: string[] = []
const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function phone() {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const jwk = pair.publicKey.export({ format: "jwk" })
  const publicRaw = Buffer.concat([Buffer.from([4]), fromB64u(jwk.x!), fromB64u(jwk.y!)])
  const auth = crypto.randomBytes(16)
  return { pair, publicRaw, auth, body: (endpoint: string, deviceId = "phone-1") => ({ deviceId, subscription: { endpoint, keys: { p256dh: b64u(publicRaw), auth: b64u(auth) } } }) }
}

async function world(over: { send?: Sender; allowHttp?: boolean } = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "x-habit-push-"))
  dirs.push(dataDir)
  const clock = { t: new Date(2026, 10, 15, 12, 0, 0).getTime() }
  const store = new Store(newDoc(), { id: "hub", name: "Hub" }, () => clock.t)
  store.ensureFirstRound()
  const read = store.addTask(null)
  store.editTask(read.id, { name: "Read", value: 20 })
  const device = phone()
  const sent: Array<{ endpoint: string; headers: Record<string, string>; text: string }> = []
  const send: Sender = over.send ?? (async (endpoint, body, headers) => {
    sent.push({ endpoint, headers, text: decryptPush(body, device.pair.privateKey, device.publicRaw, device.auth).toString() })
    return 201
  })
  const push: Push = await createPush({ dataDir, snapshot: () => snapshot(store.doc), allowOrigin: (o) => !o || o === "http://good", now: () => clock.t, send, allowHttp: over.allowHttp ?? true, log: () => undefined })
  const server = http.createServer((req, res) => { if (!push.handle(req, res)) res.end("other") })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  closers.push(async () => { await push.close(); await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() }) })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (p: string, body: unknown, origin?: string): Promise<Response> => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) })
  return { dataDir, clock, store, read, device, push, base, post, sent }
}
const evening = (back = 0): number => new Date(2026, 10, 15 - back, 20, 5, 0).getTime()

describe("the push endpoints", () => {
  it("gives the public key, and the same key after a restart", async () => {
    const w = await world()
    const key = ((await (await fetch(`${w.base}/push/key`)).json()) as { key: string }).key
    expect(key).toBe(w.push.publicKey)
    expect(fromB64u(key)).toHaveLength(65)
    const again = await createPush({ dataDir: w.dataDir, snapshot: () => snapshot(w.store.doc), allowOrigin: () => true, log: () => undefined })
    expect(again.publicKey).toBe(key)
    await again.close()
  })
  it("keeps the keys in the data folder with mode 600 and never in the room", async () => {
    const w = await world()
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    for (const file of ["vapid.json", "subscriptions.json"]) expect((await stat(path.join(w.dataDir, "push", file))).mode & 0o777).toBe(0o600)
    expect(JSON.stringify([...snapshot(w.store.doc).taps])).not.toContain("privateJwk")
    expect(JSON.parse(await readFile(path.join(w.dataDir, "push", "subscriptions.json"), "utf8"))).toHaveLength(1)
  })
  it("accepts a subscription, replaces the old one of the same phone and removes it on request", async () => {
    const w = await world()
    expect((await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))).status).toBe(200)
    expect((await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/b"))).status).toBe(200)
    expect(w.push.subscriptions().map((s) => s.endpoint)).toEqual(["http://127.0.0.1:9/b"])
    expect((await w.post("/push/unsubscribe", { endpoint: "http://127.0.0.1:9/b" })).status).toBe(200)
    expect(w.push.subscriptions()).toEqual([])
  })
  it("refuses a bad body, bad keys, a plain http address, a foreign origin and a wrong method", async () => {
    const w = await world()
    expect((await w.post("/push/subscribe", { nope: 1 })).status).toBe(400)
    expect((await w.post("/push/subscribe", { ...w.device.body("http://127.0.0.1:9/a"), deviceId: "" })).status).toBe(400)
    const bad = w.device.body("http://127.0.0.1:9/a")
    bad.subscription.keys.auth = "AAAA"
    expect((await w.post("/push/subscribe", bad)).status).toBe(400)
    expect((await w.post("/push/subscribe", w.device.body("http://192.0.2.5:9/a"))).status).toBe(400)
    expect((await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"), "http://evil.example")).status).toBe(403)
    expect((await fetch(`${w.base}/push/subscribe`)).status).toBe(405)
    expect((await fetch(`${w.base}/other`)).status).toBe(200)
    expect(w.push.subscriptions()).toEqual([])
    const strict = await world({ allowHttp: false })
    expect((await strict.post("/push/subscribe", strict.device.body("http://127.0.0.1:9/a"))).status).toBe(400)
    expect((await strict.post("/push/subscribe", strict.device.body("https://fcm.example/send/1"))).status).toBe(200)
    expect(cleanSubscription({ deviceId: "x", subscription: { endpoint: "ftp://a", keys: {} } }, true)).toBeNull()
  })
})

describe("the schedule", () => {
  it("sends a due alert once, decrypted at the phone, with a valid VAPID header", async () => {
    const w = await world()
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = evening()
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
    expect(JSON.parse(w.sent[0]!.text)).toEqual({ title: "Keep your streak", body: "No good tap yet today. Start a streak today.", tag: "streak:2026-11-15" })
    expect(w.sent[0]!.headers["content-encoding"]).toBe("aes128gcm")
    expect(verifyVapid(w.sent[0]!.headers["authorization"]!, w.push.publicKey, w.clock.t)).toMatchObject({ aud: "http://127.0.0.1:9" })
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
    w.clock.t = evening() + 24 * 3600_000
    await w.push.tick()
    expect(w.sent).toHaveLength(2)
    expect(JSON.parse(w.sent[1]!.text).tag).toBe("streak:2026-11-16")
  })
  it("sends nothing before the time, after a good tap, with the rule off or with no subscription", async () => {
    const w = await world()
    w.clock.t = evening()
    await w.push.tick()
    expect(w.sent).toHaveLength(0)
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = new Date(2026, 10, 15, 19, 59).getTime()
    await w.push.tick()
    w.clock.t = new Date(2026, 10, 15, 20, 0).getTime()
    w.store.tap(w.read.id)
    await w.push.tick()
    expect(w.sent).toHaveLength(0)
    w.clock.t = evening(-1)
    w.store.setAlertSwitch("streak", false)
    await w.push.tick()
    expect(w.sent).toHaveLength(0)
  })
  it("follows the round start: a good tap before the new round is no good tap today (Q-A 40.7)", async () => {
    const w = await world()
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = new Date(2026, 10, 15, 13, 0).getTime()
    w.store.tap(w.read.id)
    w.clock.t = evening()
    await w.push.tick()
    expect(w.sent).toHaveLength(0)
    // The user starts a new round. The hub reads the same rule as the app, so the reminder is due again.
    w.clock.t = evening() + 60_000
    w.store.newRound()
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
    expect(JSON.parse(w.sent[0]!.text).body).toBe("No good tap yet today. Start a streak today.")
  })
  it("sends a task reminder from the shared rules and skips it after the task is done", async () => {
    const w = await world()
    w.store.setAlertSwitch("streak", false)
    const rule = w.store.saveTaskReminder({ taskId: w.read.id, time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: true }) as { id: string }
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = new Date(2026, 10, 15, 7, 31).getTime()
    await w.push.tick()
    expect(JSON.parse(w.sent[0]!.text)).toEqual({ title: "Read", body: "Time for this task.", tag: `task:${rule.id}:2026-11-15` })
    w.clock.t = new Date(2026, 10, 16, 7, 40).getTime()
    w.store.tap(w.read.id)
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
  })
  it("sends the end of a Pomodoro block that nobody advanced, once", async () => {
    const w = await world()
    w.store.setAlertSwitch("streak", false)
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = new Date(2026, 10, 15, 12, 0).getTime()
    w.store.startFocus(w.read.id)
    w.clock.t = new Date(2026, 10, 15, 12, 26).getTime()
    await w.push.tick()
    expect(JSON.parse(w.sent[0]!.text)).toMatchObject({ title: "Focus done", body: "25 min, Read. Time for a break." })
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
  })
  it("does not send news that was already true when the phone subscribed", async () => {
    const w = await world()
    w.store.setAlertSwitch("streak", false)
    w.store.setGoal(20)
    w.store.tap(w.read.id)
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    await w.push.tick()
    expect(w.sent).toHaveLength(0)
  })
  it("removes the subscription when the push service says gone, and tries again after a failure", async () => {
    let status = 503
    const calls: number[] = []
    const w = await world({ send: async () => { calls.push(status); return status } })
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = evening()
    await w.push.tick()
    await w.push.tick()
    expect(calls).toEqual([503, 503])
    expect(w.push.subscriptions()).toHaveLength(1)
    status = 410
    await w.push.tick()
    expect(w.push.subscriptions()).toEqual([])
    expect(JSON.parse(await readFile(path.join(w.dataDir, "push", "subscriptions.json"), "utf8"))).toEqual([])
  })
  it("treats a thrown send as a retry, not a loss", async () => {
    let fail = true
    const sent: string[] = []
    const w = await world({ send: async (_e, body) => { if (fail) throw new Error("offline"); sent.push(String(body.length)); return 201 } })
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = evening()
    await w.push.tick()
    expect(sent).toEqual([])
    fail = false
    await w.push.tick()
    expect(sent).toHaveLength(1)
  })
  it("keeps the fired keys across a restart, so a restart does not repeat an alert", async () => {
    const w = await world()
    await w.post("/push/subscribe", w.device.body("http://127.0.0.1:9/a"))
    w.clock.t = evening()
    await w.push.tick()
    expect(w.sent).toHaveLength(1)
    const again: string[] = []
    const next = await createPush({ dataDir: w.dataDir, snapshot: () => snapshot(w.store.doc), allowOrigin: () => true, now: () => w.clock.t, send: async (_e, b) => { again.push(String(b.length)); return 201 }, log: () => undefined })
    await next.tick()
    expect(again).toEqual([])
    await next.close()
  })
})
