import { IndexeddbPersistence, storeState } from "y-indexeddb"
import { Store } from "./data/actions"
import { DOC_NAME, map, newDoc, randomId, logEntries, readSettings } from "./data/doc"
import { deviceId, deviceName } from "./data/prefs"
import type { AlertRules, FocusBlock, LogEntry, Round, Snapshot, Tap, Task, Timer } from "./data/types"
import { focusBeeps } from "./ui/focus-strip"
import { addDays, currentRound, dayStart } from "./data/derive"
import { hubUrl } from "./sync/hub-url"
import { RoomLink, SYNC_OFF } from "./sync/room-link"
import { App } from "./ui/app"
import { UpdateWatch, updatesWanted, wireUpdateChecks } from "./ui/app-update"
import { Look } from "./ui/theme"
import "./style.css"

// The hook of scripts/check-app.mjs. The check cannot make taps on past days
// through the UI, so it writes them here to test the streaks. It also reads
// the kinds of the click log. check:sync
// reads the number of rounds.
interface TestHook {
  seedTaps(list: { task: string; value: number; daysAgo: number }[]): number
  logKinds(): string[]
  roundCount(): number
  seedStats(fixture: Pick<Snapshot, "tasks" | "taps" | "rounds" | "tags"> & { log: LogEntry[]; focus?: FocusBlock[]; alerts?: AlertRules; pending?: Record<string, string[]> }): void
  // Erase forever (Q-A 43.2): the live records of each map, and whether any live record holds a text. A deleted record does not count.
  docCounts(): Record<string, number>
  docMentions(text: string): boolean
  // Pomodoro checks: the stored focus blocks, the beep count, and a jump of
  // the running phase toward its end, so a check does not wait 25 minutes.
  focusBlocks(): FocusBlock[]
  focusBeeps(): number
  ageFocus(ms: number): boolean
  // Moves the start of the current round back, so a check can drop a tap on an earlier hour of today.
  ageRound(ms: number): boolean
  // Plans are gone (Q-A 23.3). The sync check writes old plan records and counts them, to test the clean-up.
  seedPlans(): number
  planCount(): number
}

// WHY 4 s: a first start waits this long for the rounds of the hub.
const FIRST_SYNC_WAIT_MS = 4000

// A short wait, so one erase of many records (and the Undo that follows) compacts the store once.
const COMPACT_DELAY_MS = 250

// The service worker keeps the app shell for an offline start (Q-A 1.2).
// WHY only a production build in a secure context: the dev server changes
// the files all the time, and a browser refuses a worker on plain HTTP.
function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!import.meta.env.PROD || !window.isSecureContext || !("serviceWorker" in navigator)) return Promise.resolve(null)
  return navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch((error: unknown) => {
    // The app works without it. Only the offline start is lost.
    console.warn(`The service worker did not register: ${error instanceof Error ? error.message : String(error)}`)
    return null
  })
}

async function start(): Promise<void> {
  const look = new Look()
  const doc = newDoc()
  const saved = new IndexeddbPersistence(DOC_NAME, doc)
  // WHY wait: the first screen must show the saved data, not an empty round.
  await saved.whenSynced
  // Erase forever (Q-A 43.2): no copy of an erased task may stay on this device. y-indexeddb keeps every update until 500 pile up,
  // so the old updates still hold the name. storeState writes one merged state, where the delete has dropped the content,
  // and removes the old updates. It runs when a task key leaves the document. A delete from the hub counts too,
  // so the other device compacts its store as well.
  let compactTimer: ReturnType<typeof setTimeout> | undefined
  map(doc, "tasks").observe((event) => {
    if (![...event.keys.values()].some((change) => change.action === "delete")) return
    clearTimeout(compactTimer)
    compactTimer = setTimeout(() => void storeState(saved, true).catch(() => undefined), COMPACT_DELAY_MS)
  })
  const url = hubUrl(location, import.meta.env.PROD)
  const link = url ? new RoomLink(doc, DOC_NAME, url) : null
  if (link) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") link.reconnectNow()
    })
    window.addEventListener("online", () => link.reconnectNow())
    // WHY wait on a first start: a device with no round makes Round 1. A
    // second Round 1 from a new device starts later and takes the taps of
    // the other device out of the current round. So a new device first
    // takes the rounds of the hub.
    if (map(doc, "rounds").size === 0) await link.whenSynced(FIRST_SYNC_WAIT_MS)
  }
  const store = new Store(doc, { id: deviceId(), name: deviceName(navigator.userAgent) })
  store.ensureFirstRound()
  // Plans are gone (Q-A 22.3, Q-A 23.3). Delete the stored records now and again when the hub data has arrived.
  store.clearPlans()
  if (link) void link.whenSynced(FIRST_SYNC_WAIT_MS).then(() => store.clearPlans())
  const root = document.getElementById("app")
  if (!root) return
  const app = new App(root, store, look, link ?? SYNC_OFF)
  // A page from the hub shows a reload button when a new build waits. The Mac app updates through install-mac (Q-A 40.8).
  void registerServiceWorker().then((reg) => {
    if (!reg || !updatesWanted(window.xHabitDesktop)) return
    const watch = new UpdateWatch(reg, navigator.serviceWorker, () => location.reload())
    app.watchUpdates(watch)
    wireUpdateChecks(watch)
  })

  const hook: TestHook = {
    seedTaps(list) {
      const tasks = [...map<Task>(doc, "tasks").values()]
      let n = 0
      doc.transact(() => {
        for (const item of list) {
          const task = tasks.find((t) => t.name === item.task)
          if (!task) continue
          const tap: Tap = {
            id: randomId(),
            taskId: task.id,
            value: item.value,
            time: addDays(dayStart(Date.now()), -item.daysAgo) + 12 * 3_600_000,
            deviceId: store.device.id,
            device: store.device.name,
            mark: "none",
          }
          map<Tap>(doc, "taps").set(tap.id, tap)
          n++
        }
      }, "check-seed")
      return n
    },
    logKinds: () => logEntries(doc).map((e) => e.kind),
    roundCount: () => map(doc, "rounds").size,
    // No sample data lives in the app. Only the isolated check supplies it.
    seedStats(fixture) {
      const query = new URL(location.href).searchParams
      if (query.get("check") !== "app" || query.get("hub") !== "off") throw new Error("Fixtures require an isolated app check")
      doc.transact(() => {
        for (const name of ["tasks", "taps", "rounds", "tags", "log", "plans", "timers", "focus", "pending"] as const) map(doc, name).clear()
        for (const name of ["tasks", "taps", "rounds", "log"] as const) {
          for (const row of fixture[name]) map(doc, name).set(row.id, row)
        }
        for (const block of fixture.focus ?? []) map(doc, "focus").set(block.id, block)
        for (const [tag, color] of Object.entries(fixture.tags)) map(doc, "tags").set(tag, color)
        if (fixture.alerts) map<unknown>(doc, "settings").set("alerts", fixture.alerts)
        for (const [key, ids] of Object.entries(fixture.pending ?? {})) map<unknown>(doc, "pending").set(key, ids)
      }, "check-seed")
    },
    docCounts() {
      const out: Record<string, number> = {}
      for (const name of ["tasks", "taps", "timers", "focus", "log", "pending"] as const) out[name] = map(doc, name).size
      out["reminders"] = readSettings(doc).alerts.tasks.length
      return out
    },
    docMentions: (text) => (["tasks", "taps", "timers", "focus", "log", "pending", "settings"] as const).some((name) => JSON.stringify(map(doc, name).toJSON()).includes(text)),
    focusBlocks: () => [...map<FocusBlock>(doc, "focus").values()],
    focusBeeps,
    // Only under browser automation. Moves the start of a running phase back by ms.
    ageFocus(ms) {
      const t = store.focusTimer()
      if (!navigator.webdriver || t?.status !== "running") return false
      doc.transact(() => map<Timer>(doc, "timers").set(t.id, { ...t, start: t.start - ms }), "check-seed")
      return true
    },
    seedPlans() {
      if (!navigator.webdriver) return 0
      doc.transact(() => {
        for (const id of ["2026-11-15/old-a", "2026-11-15/old-b"]) map<unknown>(doc, "plans").set(id, { id, taskId: "old", date: "2026-11-15", minute: 600, created: 1, deviceId: "old", mark: "none" })
      }, "check-seed")
      return map(doc, "plans").size
    },
    planCount: () => map(doc, "plans").size,
    ageRound(ms) {
      const round = currentRound([...map<Round>(doc, "rounds").values()])
      if (!navigator.webdriver || !round) return false
      doc.transact(() => map<Round>(doc, "rounds").set(round.id, { ...round, start: round.start - ms }), "check-seed")
      return true
    },
  }
  ;(window as unknown as { __xhabitCheck: TestHook }).__xhabitCheck = hook
}

void start()
