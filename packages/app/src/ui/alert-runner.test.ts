import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Store } from "../data/actions"
import type { AlertItem } from "../data/alerts"
import { derive } from "../data/derive"
import { newDoc, snapshot } from "../data/doc"
import type { TaskReminder } from "../data/types"
import { AlertRunner, makeNotifier, REFUSED, type Notifier, type Permission } from "./alert-runner"
import { matchesSetting, settingsContent, type AlertUi } from "./settings-window"
import type { UiState, ViewData } from "./view-state"

// Unit P10.1 (Q-A 5.3): the Notifications section and the alerts of this device.
const at = (h: number, m = 0): number => new Date(2026, 10, 15, h, m, 0).getTime()
const storage: Record<string, string> = {}
beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k]
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v } })
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const clock = { t: at(6) }
  const store = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const read = store.addTask(null)
  store.editTask(read.id, { name: "Read", value: 20 })
  clock.t = at(12)
  const shown: AlertItem[] = []
  const answer: { value: Permission } = { value: "granted" }
  const notifier: Notifier = { device: "Mac", ask: async () => answer.value, show: async (item) => { shown.push(item) } }
  const runner = new AlertRunner(store, notifier, null, () => clock.t)
  return { clock, store, read, shown, answer, runner }
}
const view = (store: Store, now: number): ViewData => {
  const s = snapshot(store.doc)
  return { s, d: derive(s, now), ui: { tab: "main", calendarDay: now, calendarView: "month" } as UiState, canUndo: false, canRedo: false }
}
const look = { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1 } } as never
const sync = { state: "off", address: "" } as never
const ui = (over: Partial<AlertUi> = {}): AlertUi => ({ on: false, device: "Mac", note: "", edit: null, ...over })
const html = (store: Store, alertUi: AlertUi = ui(), section: "notifications" | "display" = "notifications", query = ""): string => settingsContent(view(store, at(12)), look, sync, section, query, undefined, alertUi)

describe("the Notifications section", () => {
  it("shows the switch of this device, the four rules and the footnote, in the look of the mockup", () => {
    const { store } = setup()
    const h = html(store)
    expect(h).toContain("Alerts on this Mac")
    expect(h).toContain('data-testid="alerts-device" aria-pressed="false"')
    expect(h).toContain('data-testid="alert-streak-time" aria-label="Streak reminder time" value="20:00"')
    expect(h).toContain('data-testid="alert-streak" aria-pressed="true"')
    expect(h).toContain('data-testid="alert-focus" aria-pressed="true"')
    expect(h).toContain('data-testid="alert-goal" aria-pressed="true"')
    expect(h).toContain('data-testid="alert-record" aria-pressed="false"')
    expect(h).toContain("Task reminders")
    expect(h).toContain('data-testid="reminder-add"')
    expect(h).toContain("the Mac must be awake and online")
    expect(h.indexOf("alert-streak")).toBeLessThan(h.indexOf("alert-focus"))
    expect(h.indexOf("alert-focus")).toBeLessThan(h.indexOf("alert-goal"))
    expect(h.indexOf("alert-goal")).toBeLessThan(h.indexOf("alert-record"))
    expect(h.indexOf("alert-record")).toBeLessThan(h.indexOf("Task reminders"))
  })
  it("says phone on the phone, shows the switch on and one refusal line", () => {
    const { store } = setup()
    const h = html(store, ui({ device: "phone", on: true, note: REFUSED.denied }))
    expect(h).toContain("Alerts on this phone")
    expect(h).toContain('data-testid="alerts-device" aria-pressed="true"')
    expect(h.match(/data-testid="alerts-note"/g)).toHaveLength(1)
    expect(h).toContain("Allow notifications")
    expect(html(store)).not.toContain('data-testid="alerts-note"')
  })
  it("follows the shared rules", () => {
    const { store } = setup()
    store.setStreakTime("21:15")
    store.setAlertSwitch("record", true)
    store.setAlertSwitch("goal", false)
    const h = html(store)
    expect(h).toContain('value="21:15"')
    expect(h).toContain('data-testid="alert-record" aria-pressed="true"')
    expect(h).toContain('data-testid="alert-goal" aria-pressed="false"')
  })
  it("lists reminders with icon buttons only, escapes the task name and marks a task that is not active", () => {
    const { store, read } = setup()
    const evil = store.addTask(null)
    store.editTask(evil.id, { name: '<img src=x onerror="bad">', value: 5 })
    const a = store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [1, 2, 3, 4, 5], skip: true }) as TaskReminder
    store.saveTaskReminder({ taskId: evil.id, time: "07:30", days: [0, 1, 2, 3, 4, 5, 6], skip: false })
    let h = html(store)
    expect(h).toContain("21:00 · Mon to Fri · skip if done today")
    expect(h).toContain("07:30 · every day · always")
    expect(h).not.toContain("<img")
    expect(h).toContain("&lt;img")
    expect(h.match(/data-testid="reminder-edit"/g)).toHaveLength(2)
    expect(h.match(/data-testid="reminder-del"/g)).toHaveLength(2)
    expect(h).toContain(`data-id="${a.id}"`)
    expect(h).not.toMatch(/<button[^>]*>[A-Za-z]/)
    store.setState(read.id, "archived")
    h = html(store)
    expect(h).toContain("task is not active, so no alerts")
  })
  it("opens the reminder form with the task, the time, the days and the skip switch", () => {
    const { store, read } = setup()
    const h = html(store, ui({ edit: { id: null, taskId: read.id, time: "09:00", days: [1, 3], skip: false, note: "Pick at least one day" } }))
    expect(h).toContain('data-testid="reminder-form"')
    expect(h).toContain(`<option value="${read.id}" selected>Read</option>`)
    expect(h).toContain('data-testid="rem-time" aria-label="Reminder time" value="09:00"')
    expect(h.match(/data-act="rem-day"/g)).toHaveLength(7)
    expect(h.match(/data-act="rem-day"[^>]*aria-pressed="true"/g)).toHaveLength(2)
    expect(h).toContain('data-testid="rem-skip" aria-pressed="false"')
    expect(h).toContain('data-testid="rem-save"')
    expect(h).toContain('data-testid="rem-cancel"')
    expect(h).toContain("Pick at least one day")
    expect(html(store)).not.toContain("reminder-form")
  })
  it("is found by the Settings search", () => {
    const { store } = setup()
    expect(html(store, ui(), "display", "streak")).toContain("Streak reminder")
    expect(html(store, ui(), "display", "reminder")).toContain("Task reminders")
    expect(html(store, ui(), "display", "pomodoro alerts")).toContain("Pomodoro: focus and break end")
    expect(html(store, ui(), "display", "notifications")).toContain("Alerts on this Mac")
    expect(matchesSetting("push", "Notifications alerts push permission")).toBe(true)
  })
})

describe("the alerts of this device", () => {
  it("is off at first and shows nothing", () => {
    const { clock, runner, shown } = setup()
    clock.t = at(20, 5)
    runner.check()
    expect(runner.on).toBe(false)
    expect(shown).toEqual([])
  })
  it("asks the system at the first switch-on and keeps the switch off after a refusal", async () => {
    const { runner, answer } = setup()
    answer.value = "denied"
    expect(await runner.enable()).toBe(REFUSED.denied)
    expect(runner.on).toBe(false)
    answer.value = "unsupported"
    expect(await runner.enable()).toBe(REFUSED.unsupported)
    expect(storage["x-habit.alerts"]).toBeUndefined()
    answer.value = "granted"
    expect(await runner.enable()).toBe("")
    expect(runner.on).toBe(true)
    expect(JSON.parse(storage["x-habit.alerts"]!).on).toBe(true)
  })
  it("shows the streak alert once, and the task reminder at its time", async () => {
    const { clock, runner, shown, store, read } = setup()
    store.setAlertSwitch("streak", true)
    store.saveTaskReminder({ taskId: read.id, time: "21:00", days: [0, 1, 2, 3, 4, 5, 6], skip: true })
    await runner.enable()
    clock.t = at(19, 59)
    runner.check()
    expect(shown).toEqual([])
    clock.t = at(20, 1)
    runner.check()
    runner.check()
    expect(shown.map((a) => a.title)).toEqual(["Keep your streak"])
    clock.t = at(21, 1)
    runner.check()
    expect(shown.map((a) => a.title)).toEqual(["Keep your streak", "Read"])
    clock.t = at(21, 30)
    runner.check()
    expect(shown).toHaveLength(2)
  })
  it("remembers the fired keys after a restart of the page", async () => {
    const a = setup()
    await a.runner.enable()
    a.clock.t = at(20, 1)
    a.runner.check()
    expect(a.shown).toHaveLength(1)
    const again: AlertItem[] = []
    const next = new AlertRunner(a.store, { device: "Mac", ask: async () => "granted", show: async (i) => { again.push(i) } }, null, () => a.clock.t)
    next.check()
    expect(again).toEqual([])
    expect(next.on).toBe(true)
  })
  it("does not show news that was already true when the switch went on", async () => {
    const { clock, runner, shown, store, read } = setup()
    store.setGoal(20)
    store.tap(read.id)
    await runner.enable()
    runner.check()
    expect(shown).toEqual([])
    // The goal alert is once per round, so only a new round can alert again.
    clock.t = at(13)
    store.newRound()
    store.setGoal(20)
    store.tap(read.id)
    runner.check()
    expect(shown.map((a) => a.title)).toEqual(["Round goal reached"])
  })
  it("a switch-off stops the alerts", async () => {
    const { clock, runner, shown } = setup()
    await runner.enable()
    runner.disable()
    expect(JSON.parse(storage["x-habit.alerts"]!).on).toBe(false)
    clock.t = at(20, 5)
    runner.check()
    expect(shown).toEqual([])
  })
  it("a Pomodoro end shows only when the window is not in front", async () => {
    const { runner, shown } = setup()
    await runner.enable()
    const ended = { id: "tm", seq: 1, phase: "focus" as const, length: 25 * 60_000 }
    vi.stubGlobal("document", { hidden: false, hasFocus: () => true })
    runner.focusEnded(ended, "Read")
    expect(shown).toEqual([])
    vi.stubGlobal("document", { hidden: false, hasFocus: () => false })
    runner.focusEnded(ended, "Read")
    runner.focusEnded(ended, "Read")
    expect(shown.map((a) => a.title)).toEqual(["Focus done"])
  })
  it("a Pomodoro alert follows its switch", async () => {
    const { runner, shown, store } = setup()
    await runner.enable()
    store.setAlertSwitch("focus", false)
    runner.focusEnded({ id: "tm", seq: 2, phase: "short", length: 5 * 60_000 }, undefined)
    expect(shown).toEqual([])
  })
})

describe("how a device shows an alert", () => {
  it("the Mac app sends title, body and tag to the main process", async () => {
    const calls: unknown[] = []
    const n = makeNotifier({ notify: (i) => calls.push(i), canNotify: async () => true }, () => false)
    expect(n.device).toBe("Mac")
    expect(await n.ask()).toBe("granted")
    await n.show({ key: "streak:2026-11-15", title: "Keep your streak", body: "No good tap yet today." })
    expect(calls).toEqual([{ title: "Keep your streak", body: "No good tap yet today.", tag: "streak:2026-11-15" }])
    expect(await makeNotifier({ notify: () => undefined, canNotify: async () => false }, () => true).ask()).toBe("unsupported")
  })
  it("a browser asks for permission and uses the service worker to show", async () => {
    const shown: Array<[string, unknown]> = []
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => ({ showNotification: async (t: string, o: unknown) => { shown.push([t, o]) } }) } })
    const request = vi.fn(async () => "granted")
    vi.stubGlobal("Notification", { permission: "default", requestPermission: request })
    const n = makeNotifier(undefined, () => false)
    expect(n.device).toBe("phone")
    expect(await n.ask()).toBe("granted")
    expect(request).toHaveBeenCalledTimes(1)
    await n.show({ key: "goal:r1", title: "Round goal reached", body: "Round 1" })
    expect(shown).toEqual([["Round goal reached", { body: "Round 1", tag: "goal:r1", icon: "/icon-192.png" }]])
    vi.stubGlobal("Notification", { permission: "denied", requestPermission: request })
    expect(await n.ask()).toBe("denied")
    vi.stubGlobal("Notification", undefined)
    expect(await n.ask()).toBe("unsupported")
  })
})
