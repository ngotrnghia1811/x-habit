import { IndexeddbPersistence } from "y-indexeddb"
import { Store } from "./data/actions"
import { DOC_NAME, map, newDoc, randomId, logEntries } from "./data/doc"
import { deviceId, deviceName } from "./data/prefs"
import type { Tap, Task } from "./data/types"
import { App } from "./ui/app"
import { Look } from "./ui/theme"
import "./style.css"

const DAY_MS = 86_400_000

// The hook of scripts/check-app.mjs. The check cannot make taps on past days
// through the UI, so it writes them here to test the streaks. It also reads
// the kinds of the click log, which has no view until unit P5.
interface TestHook {
  seedTaps(list: { task: string; value: number; daysAgo: number }[]): number
  logKinds(): string[]
}

async function start(): Promise<void> {
  const look = new Look()
  const doc = newDoc()
  const saved = new IndexeddbPersistence(DOC_NAME, doc)
  // WHY wait: the first screen must show the saved data, not an empty round.
  await saved.whenSynced
  const store = new Store(doc, { id: deviceId(), name: deviceName(navigator.userAgent) })
  store.ensureFirstRound()
  const root = document.getElementById("app")
  if (!root) return
  new App(root, store, look)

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
            time: Date.now() - item.daysAgo * DAY_MS,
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
  }
  ;(window as unknown as { __xhabitCheck: TestHook }).__xhabitCheck = hook
}

void start()
