import type { Store } from "../data/actions"
import { baselineFired, focusAlert, runAlerts, type AlertItem, type Fired } from "../data/alerts"
import { snapshot } from "../data/doc"
import { readJson, writeJson } from "../data/prefs"
import type { Timer } from "../data/types"

// The alerts of this device (Q-A 5.3). The rules are shared in the Yjs document. This file holds the one thing that is per device:
// the switch "Alerts on this device", and the keys of the alerts that this device already showed. Both stay in localStorage.

const KEY = "x-habit.alerts"

export type Permission = "granted" | "denied" | "unsupported"

// How a device shows an alert. The Mac app asks the main process. A browser asks the page or the service worker.
export interface Notifier {
  readonly device: "Mac" | "phone"
  ask(): Promise<Permission>
  show(item: AlertItem): Promise<void>
}

// The line under the switch when the device cannot alert. One plain line (Q-A 5.3).
export const REFUSED: Record<Exclude<Permission, "granted">, string> = {
  denied: "Alerts are blocked. Allow notifications for x-habit in the settings of this device, then switch on again.",
  unsupported: "This device cannot show alerts here. On the phone, use the installed x-habit app.",
}

export interface DesktopBridge {
  readonly notify?: (item: { title: string; body: string; tag: string }) => void
  readonly canNotify?: () => Promise<boolean>
}

export function makeNotifier(bridge: DesktopBridge | undefined, desktopLayout: () => boolean): Notifier {
  if (bridge?.notify && bridge.canNotify) {
    const { notify, canNotify } = bridge
    return {
      device: "Mac",
      ask: async () => (await canNotify()) ? "granted" : "unsupported",
      show: async (item) => notify({ title: item.title, body: item.body, tag: item.key }),
    }
  }
  return {
    device: desktopLayout() ? "Mac" : "phone",
    async ask() {
      if (typeof Notification === "undefined") return "unsupported"
      if (Notification.permission === "granted") return "granted"
      if (Notification.permission === "denied") return "denied"
      return (await Notification.requestPermission()) === "granted" ? "granted" : "denied"
    },
    async show(item) {
      // WHY the worker first: Chrome on Android refuses new Notification() and needs the worker.
      const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => undefined)
      const options = { body: item.body, tag: item.key, icon: "/icon-192.png" }
      if (reg) await reg.showNotification(item.title, options)
      else new Notification(item.title, options)
    },
  }
}

// The push of the hub for a closed phone app. The hub keeps the subscription in its data folder, never in Yjs.
export interface PushClient {
  subscribe(): Promise<void>
  unsubscribe(): Promise<void>
}

const b64 = (text: string): Uint8Array => {
  const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

// null when this page has no hub to ask, or no push in this browser.
export function makePush(base: string | null, deviceId: string): PushClient | null {
  if (!base || typeof navigator === "undefined" || !navigator.serviceWorker || typeof PushManager === "undefined") return null
  const post = (path: string, body: unknown): Promise<Response> => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  return {
    async subscribe() {
      const reg = await navigator.serviceWorker.getRegistration()
      if (!reg) return
      const { key } = (await (await fetch(`${base}/push/key`)).json()) as { key: string }
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) as BufferSource }))
      await post("/push/subscribe", { deviceId, subscription: sub.toJSON() })
    },
    async unsubscribe() {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (!sub) return
      await post("/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => undefined)
      await sub.unsubscribe().catch(() => undefined)
    },
  }
}

interface DeviceState { on: boolean; fired: Fired }

function load(): DeviceState {
  const v = readJson(KEY) as Partial<DeviceState> | null
  const fired: Fired = {}
  if (v && typeof v.fired === "object" && v.fired !== null) for (const [k, t] of Object.entries(v.fired)) if (typeof t === "number") fired[k] = t
  return { on: v?.on === true, fired }
}

export class AlertRunner {
  private state = load()

  constructor(
    private readonly store: Store,
    readonly notifier: Notifier,
    private readonly push: PushClient | null,
    private readonly clock: () => number = Date.now,
  ) {
    // A device that was on asks the hub again at start, so the hub never loses the phone.
    if (this.state.on) void this.push?.subscribe().catch(() => undefined)
  }

  get on(): boolean { return this.state.on }

  private save(): void { writeJson(KEY, this.state) }

  // The first switch-on asks the system. A refusal keeps the switch off and gives one line.
  async enable(): Promise<string> {
    const answer = await this.notifier.ask()
    if (answer !== "granted") return REFUSED[answer]
    this.state = { on: true, fired: baselineFired(snapshot(this.store.doc), this.clock(), this.state.fired) }
    this.save()
    void this.push?.subscribe().catch(() => undefined)
    return ""
  }

  disable(): void {
    this.state.on = false
    this.save()
    void this.push?.unsubscribe().catch(() => undefined)
  }

  // A Pomodoro alert shows only when the window is not in front. The window in front already beeps and shows its toast.
  private inFront(): boolean { return typeof document !== "undefined" && !document.hidden && document.hasFocus() }

  // Called at each redraw and each clock tick. Cheap: it reads the snapshot once.
  check(): void {
    if (!this.state.on) return
    const { items, fired } = runAlerts(snapshot(this.store.doc), this.clock(), this.state.fired)
    const show = this.inFront() ? items.filter((a) => !a.key.startsWith("focus:")) : items
    // A focus alert that the front window skips stays unfired, so it still counts if the user leaves the window before it passes.
    for (const a of items) if (!show.includes(a)) delete fired[a.key]
    if (!items.length) return
    this.state.fired = fired
    this.save()
    for (const a of show) void this.notifier.show(a).catch(() => undefined)
  }

  // The app saw a phase end by itself (app.ts watchFocus). It shows the alert when the window is not in front.
  focusEnded(ended: Pick<Timer, "phase" | "length" | "id" | "seq">, taskName: string | undefined): void {
    if (!this.state.on || this.inFront() || !snapshot(this.store.doc).settings.alerts.focus) return
    const item = focusAlert(ended, taskName)
    if (item.key in this.state.fired) return
    this.state.fired[item.key] = this.clock()
    this.save()
    void this.notifier.show(item).catch(() => undefined)
  }
}
