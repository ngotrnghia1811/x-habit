import type * as Y from "yjs"
import { roundOf, subtreeIds } from "./derive"
import { map } from "./doc"
import { signed } from "./format"
import type { FocusBlock, LogEntry, MapName, Round, Tap, Task, Timer } from "./types"

// Erase forever (Q-A 42.8, Q-A 43.2): the pure rules. Which records belong to a task, and what the confirm window counts.
// The action itself lives in actions.ts (Store.eraseTask). Nothing here writes the document.

export interface EraseCounts {
  // The task and the tasks inside it.
  tasks: number
  // The taps that count, in every round. Undone and deleted taps go too, but they add nothing to a total.
  taps: number
  // The net of those taps. Chain bonuses and breaks come from the taps, so they go with them.
  points: number
  rounds: number
  focus: number
  reminders: number
  log: number
}

// One map entry to remove, or to write. after undefined: remove the key.
export interface EraseEntry { map: MapName; key: string; after: unknown }

export interface ErasePlan {
  id: string
  name: string
  // The task and every task inside it, at any depth.
  ids: string[]
  counts: EraseCounts
  entries: EraseEntry[]
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)

const pairs = <T>(doc: Y.Doc, name: MapName, keep: (value: T) => boolean): { key: string; value: T }[] => {
  const out: { key: string; value: T }[] = []
  for (const [key, value] of map<T>(doc, name)) if (keep(value)) out.push({ key, value })
  return out
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// The texts that actions.ts writes for a task. An old log row has no task id, so its text is the only link.
// WHY exact patterns: a name alone would also hit a row of another task whose text contains it.
const NUM = "[+\u2212-][\\d,]+"
const CLOCK = "\\d\\d:\\d\\d( yesterday)?"
// The name is the subject of the row: an add, an edit, a state change, a tap, a move, a focus block or a reminder.
function ownPattern(name: string): RegExp {
  const n = escapeRe(name)
  return new RegExp(
    `^(${n}(: .*| in .*| to .*| \\(one-off, .*\\))?` +
      `|${NUM} ${n}( at ${CLOCK})?` +
      `|delete ${NUM} ${n}` +
      `|Moved ${NUM} ${n} ${CLOCK} \u2192 ${CLOCK}` +
      `|End ${NUM} ${n} .*` +
      `|Focus \\d+ min, ${n}( \\((done|skipped|stopped)\\))?` +
      `|Task reminder (added|changed|removed): ${n} \\d\\d:\\d\\d.*)$`,
    "s",
  )
}
// The name is the group of the row: "New item in Group" (an add) or "Push-ups to Group" (a move).
const refPattern = (name: string): RegExp => new RegExp(`^.+ (in|to) ${escapeRe(name)}$`, "s")

// The log rows of the erased tasks:
// - a new row that names an erased task by id
// - a row of an erased tap
// - a focus row of an erased block
// - a row whose text names an erased task, and no task that stays. A new row of a task that stays counts only when the
//   erased task is its group in the text.
// WHY the last rule: two tasks can share a name. A row that fits both is not clear, so it stays.
function logRows(doc: Y.Doc, gone: Set<string>, tasks: Task[], keep: Task[], tapIds: Set<string>, focusRows: Set<string>): { key: string; value: LogEntry }[] {
  const named = (list: Task[]): string[] => list.map((t) => t.name).filter((n) => n.trim())
  const [ownGone, refGone] = [named(tasks).map(ownPattern), named(tasks).map(refPattern)]
  const [ownKept, refKept] = [named(keep).map(ownPattern), named(keep).map(refPattern)]
  const hit = (list: RegExp[], text: string): boolean => list.some((re) => re.test(text))
  return pairs<LogEntry>(doc, "log", (e) => {
    if (e.taskId && gone.has(e.taskId)) return true
    if (e.tapId && tapIds.has(e.tapId)) return true
    if (focusRows.has(e.id)) return true
    if (e.tapId) return false
    const text = e.text.replace(/^(Undo|Redo): /, "")
    const byGroup = hit(refGone, text) && !hit(refKept, text)
    if (e.taskId) return byGroup
    return byGroup || (hit(ownGone, text) && !hit(ownKept, text))
  })
}

// null: the task does not exist.
export function erasePlan(doc: Y.Doc, taskId: string): ErasePlan | null {
  const all = [...map<Task>(doc, "tasks").values()]
  const task = all.find((t) => t.id === taskId)
  if (!task) return null
  const ids = subtreeIds(all, taskId)
  const tasks = all.filter((t) => ids.has(t.id))
  const keep = all.filter((t) => !ids.has(t.id))
  const taps = pairs<Tap>(doc, "taps", (t) => ids.has(t.taskId))
  const timers = pairs<Timer>(doc, "timers", (t) => ids.has(t.taskId))
  const blocks = pairs<FocusBlock>(doc, "focus", (b) => ids.has(b.taskId))
  const log = logRows(doc, ids, tasks, keep, new Set(taps.map((t) => t.key)), new Set(blocks.map((b) => `focus-${b.key}`)))

  const entries: EraseEntry[] = []
  for (const t of tasks) entries.push({ map: "tasks", key: t.id, after: undefined })
  for (const t of taps) entries.push({ map: "taps", key: t.key, after: undefined })
  for (const t of timers) entries.push({ map: "timers", key: t.key, after: undefined })
  for (const b of blocks) entries.push({ map: "focus", key: b.key, after: undefined })
  for (const e of log) entries.push({ map: "log", key: e.key, after: undefined })

  // The Pending order: the ids leave their section, and a group that is gone takes its own section along.
  for (const [key, value] of map<unknown>(doc, "pending")) {
    if (!key.startsWith("rows:")) continue
    const section = key.slice(5)
    if (section.startsWith("p:") && ids.has(section.slice(2))) {
      entries.push({ map: "pending", key, after: undefined })
      continue
    }
    if (!Array.isArray(value) || !value.some((x) => typeof x === "string" && ids.has(x))) continue
    const next = value.filter((x) => !(typeof x === "string" && ids.has(x)))
    entries.push({ map: "pending", key, after: next.length > 0 ? next : undefined })
  }

  // The reminders live inside one object of the settings. Write it back without them, and keep every other field as saved.
  let reminders = 0
  const alerts = map<unknown>(doc, "settings").get("alerts")
  if (isRecord(alerts) && Array.isArray(alerts["tasks"])) {
    const left = alerts["tasks"].filter((r) => !(isRecord(r) && typeof r["taskId"] === "string" && ids.has(r["taskId"])))
    reminders = alerts["tasks"].length - left.length
    if (reminders > 0) entries.push({ map: "settings", key: "alerts", after: { ...alerts, tasks: left } })
  }

  const rounds = [...map<Round>(doc, "rounds").values()]
  const counted = taps.filter((t) => t.value.mark === "none")
  const counts: EraseCounts = {
    tasks: tasks.length,
    taps: counted.length,
    points: counted.reduce((sum, t) => sum + t.value.value, 0),
    rounds: new Set(counted.map((t) => roundOf(rounds, t.value.time)?.id ?? "")).size,
    focus: blocks.length,
    reminders,
    log: log.length,
  }
  return { id: task.id, name: task.name, ids: [...ids], counts, entries }
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

// The lines of the confirm window, in order. key is the data-count of the line, for the checks.
export function eraseLines(c: EraseCounts): { key: string; text: string }[] {
  const lines: { key: string; text: string }[] = []
  if (c.tasks > 1) lines.push({ key: "children", text: `${count(c.tasks - 1, "task")} inside it` })
  lines.push({ key: "taps", text: `${count(c.taps, "tap")}, worth ${signed(c.points)} points in ${count(c.rounds, "round")}` })
  lines.push({ key: "focus", text: `${count(c.focus, "focus block")}, ${count(c.reminders, "reminder")}` })
  lines.push({ key: "log", text: `${count(c.log, "click-log row")}` })
  return lines
}

export const ERASE_WARNING = "Round totals change. Undo brings it back until you close the app."

// The label of the Undo step. The Undo and Redo rows of the log copy it, so it must never name the task.
export const ERASE_LABEL = "Erase forever"
