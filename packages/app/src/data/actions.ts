import type * as Y from "yjs"
import { specOf } from "./chain"
import { canMoveInto, currentRound, nextTagColor, placeTask, type DropPlace } from "./derive"
import { dayEndOf, EDIT_DAYS_TEXT, editableDay, endCheck, endClock, TAP_LEN_RANGE, tapEnd } from "./day"
import { cleanAlerts, daysText, MAX_REMINDERS, validTime } from "./alerts"
import { cleanPlace, map, randomId, readSettings, snapshot } from "./doc"
import { erasePlan, ERASE_LABEL, type ErasePlan } from "./erase"
import { fmt, signed } from "./format"
import { dateKey, roundHistory } from "./stats"
import { applySide, History, type Change, type Step } from "./history"
import { COLORS } from "./palette"
import { canDrop, dropCheck, minuteText, parseOneOff, pendingView, shownIds } from "./pending"
import { moveRow, sectionOf, swapGroups } from "./pending-order"
import { advance, currentTimer, focusMinutes, MINUTE, newTimer, nextPhase, phaseKey, timeLeft } from "./focus"
import type { AlertRules, FocusBlock, LogKind, MapName, PendingGroup, Place, Round, Settings, Tap, Task, TaskReminder, TaskState, TempUnit, Timer } from "./types"

export type PomodoroKey = keyof Pick<Settings, "focusMin" | "shortMin" | "longMin" | "longEvery" | "autoBreak" | "sound">
const POMODORO_TEXT: Record<PomodoroKey, string> = { focusMin: "Focus length", shortMin: "Short break", longMin: "Long break", longEvery: "Long break after", autoBreak: "Start break by itself", sound: "Sound at the end" }

// Every user action is one transaction with the LOCAL origin. It writes the
// change, one click log entry, and (for most actions) one Undo step.

export const LOCAL = "x-habit-local"

export interface Device {
  id: string
  name: string
}

const STATE_KIND: Record<TaskState, LogKind> = { active: "restore", hidden: "hide", archived: "archive", deleted: "delete" }
const STATE_TEXT: Record<TaskState, string> = { active: "restored", hidden: "hidden", archived: "archived", deleted: "deleted" }

// Records the value before and after of each map entry that an action writes.
class Writer {
  readonly changes: Change[] = []
  constructor(private readonly doc: Y.Doc) {}

  // `before` overrides the value before, for a tap: its Undo marks it "undone".
  set(name: MapName, key: string, after: unknown, before?: unknown): void {
    const m = this.doc.getMap<unknown>(name)
    const was = before !== undefined ? before : m.get(key)
    this.changes.push({ map: name, key, before: structuredClone(was), after: structuredClone(after) })
    if (after === undefined) m.delete(key)
    else m.set(key, structuredClone(after))
  }
}

export class Store {
  readonly history = new History()

  constructor(
    readonly doc: Y.Doc,
    readonly device: Device,
    private readonly now: () => number = () => Date.now(),
  ) {}

  task(id: string): Task | undefined {
    return map<Task>(this.doc, "tasks").get(id)
  }

  // taskId: the task that the row names. Erase forever finds new rows by it (Q-A 43.2).
  private log(kind: LogKind, text: string, tapId?: string, taskId?: string): void {
    const id = randomId()
    const entry = { id, time: this.now(), deviceId: this.device.id, device: this.device.name, kind, text, ...(tapId ? { tapId } : {}), ...(taskId ? { taskId } : {}) }
    map(this.doc, "log").set(id, entry)
  }

  private commit(kind: LogKind, text: string, build: (w: Writer) => void, opts: { undo?: boolean; tapId?: string; taskId?: string } = {}): Step {
    const w = new Writer(this.doc)
    this.doc.transact(() => {
      build(w)
      this.log(kind, text, opts.tapId, opts.taskId)
    }, LOCAL)
    const step: Step = { label: text, changes: w.changes, ...(opts.taskId ? { taskId: opts.taskId } : {}) }
    if (opts.undo !== false && step.changes.length > 0) this.history.push(step)
    return step
  }

  // On the first start with an empty document: Round 1 with the default goal.
  ensureFirstRound(): void {
    if (map(this.doc, "rounds").size > 0) return
    const s = readSettings(this.doc)
    const round: Round = { id: randomId(), number: 1, start: this.now(), goal: s.goal }
    this.commit("round", "Round 1 started", (w) => w.set("rounds", round.id, round), { undo: false })
  }

  // One tap adds the value of the task at this time (Q-A 2.5).
  tap(taskId: string): Tap | null { return this.recordTap(taskId) }

  // `at` is the drop time of a drag from Pending. The click log row then says "at HH:MM".
  private recordTap(taskId: string, time = this.now(), at = false): Tap | null {
    const task = this.task(taskId)
    if (!task || task.value === null) return null
    // WHY: a one-off that has a tap is done. A second Done must not tap it again.
    if (task.oneOff && snapshot(this.doc).taps.some((t) => t.taskId === taskId && t.mark === "none")) return null
    const tap: Tap = {
      id: randomId(),
      taskId,
      value: task.value,
      time,
      deviceId: this.device.id,
      device: this.device.name,
      mark: "none",
    }
    // WHY a saved end: a later change of the default length must not change this tap (Q-A 32.4). It stays on its day.
    tap.end = Math.min(time + readSettings(this.doc).tapMin * 60_000, dayEndOf(time))
    // WHY: the tap keeps the chain settings of this moment. A later change counts for new taps only (Q-A 2.5).
    const chain = specOf(task)
    if (chain) tap.chain = chain
    const when = new Date(time)
    this.commit("tap", `${signed(tap.value)} ${task.name}${at ? ` at ${minuteText(when.getHours() * 60 + when.getMinutes())}${dateKey(time) === dateKey(this.now()) ? "" : " yesterday"}` : ""}`, (w) => {
      w.set("taps", tap.id, tap, { ...tap, mark: "undone" })
    }, {
      tapId: tap.id,
      taskId,
    })
    return tap
  }

  // A drop from Pending on a Daily hour: a normal tap dated at the drop time (Q-A 23.2).
  // Returns the tap, or the reason that the drop is refused. A refused drop records nothing.
  dropTap(taskId: string, date: string, minute: number): Tap | string {
    const s = snapshot(this.doc)
    if (!canDrop(s, taskId)) return "Not in Pending"
    const check = dropCheck(s, date, minute, this.now())
    if (!check.ok) return check.reason
    return this.recordTap(taskId, check.time, true) ?? "Not in Pending"
  }

  // A one-off task of the Pending panel (Q-A 21.5). No expiry. Value 0 when the text has no number.
  addOneOff(text: string): Task | null {
    const parsed = parseOneOff(text)
    if (!parsed) return null
    const s = snapshot(this.doc)
    const oneOffs = s.tasks.filter((t) => t.oneOff)
    const task: Task = {
      id: randomId(),
      parentId: null,
      order: 0,
      name: parsed.name,
      value: parsed.value,
      icon: "spark",
      color: COLORS[oneOffs.length % COLORS.length] ?? COLORS[0],
      tags: [],
      goal: null,
      state: "active",
      created: this.now(),
      oneOff: true,
    }
    this.commit("add", `${task.name} (one-off, ${signed(parsed.value)})`, (w) => w.set("tasks", task.id, task), { taskId: task.id })
    return task
  }

  // The Pending order (Q-A 30.5). It changes only the view, so it is no Undo step and writes no log row.
  // The saved list is the whole list that the section shows after the move. Old ids drop out with it.
  // WHY a section: a row moves only among its siblings, so the order never mixes One-off with Repeated.
  reorderPending(id: string, targetId: string, place: "before" | "after"): boolean {
    const s = snapshot(this.doc)
    const task = this.task(id)
    const target = this.task(targetId)
    if (!task || !target) return false
    const section = sectionOf(task)
    if (section !== sectionOf(target)) return false
    const next = moveRow(shownIds(s, section), id, targetId, place)
    if (!next) return false
    this.doc.transact(() => map<unknown>(this.doc, "pending").set(`rows:${section}`, next), LOCAL)
    return true
  }

  // Drag a group header onto the other group: the two groups swap (Q-A 30.5). No Undo step, no log row.
  swapPendingGroups(from: PendingGroup, to: PendingGroup): boolean {
    const next = swapGroups(pendingView(snapshot(this.doc)).groups, from, to)
    if (!next) return false
    this.doc.transact(() => map<unknown>(this.doc, "pending").set("groups", next), LOCAL)
    return true
  }

  // Plans are gone (Q-A 22.3, Q-A 23.3). Delete the stored records. This is no Undo step and writes no log row.
  // Old click log rows stay. Run it on load. A second run finds nothing.
  clearPlans(): number {
    const plans = map(this.doc, "plans")
    const count = plans.size
    if (count > 0) this.doc.transact(() => plans.clear(), LOCAL)
    return count
  }

  // Move a tap of today to another time of today (Q-A 26.4). The tap keeps its value and its round rules.
  // Returns the moved tap, or the reason that the move is refused. One Undo step, one new log row.
  // WHY a new row: the click log keeps its original rows unchanged (Q-A 7.2).
  moveTap(tapId: string, date: string, minute: number): Tap | string {
    const tap = map<Tap>(this.doc, "taps").get(tapId)
    if (!tap || tap.mark !== "none") return "Not a counted tap"
    if (!editableDay(tap.time, this.now())) return EDIT_DAYS_TEXT
    const check = dropCheck(snapshot(this.doc), date, minute, this.now())
    if (!check.ok) return check.reason
    if (dateKey(check.time) === dateKey(tap.time) && new Date(check.time).getHours() * 60 + new Date(check.time).getMinutes() === new Date(tap.time).getHours() * 60 + new Date(tap.time).getMinutes()) return "Same time"
    const moved: Tap = { ...tap, time: check.time }
    // The end moves with the start, so the length stays (Q-A 29.2). A stored end never passes 24:00.
    if (typeof tap.end === "number") moved.end = Math.min(tap.end + (check.time - tap.time), dayEndOf(check.time))
    // A move between days names the day that is not today, so the row reads clearly (Q-A 30.7).
    const clock = (time: number): string => `${minuteText(new Date(time).getHours() * 60 + new Date(time).getMinutes())}${dateKey(time) === dateKey(this.now()) ? "" : " yesterday"}`
    this.commit("tap-move", `Moved ${signed(tap.value)} ${this.task(tap.taskId)?.name ?? "task"} ${clock(tap.time)} \u2192 ${clock(check.time)}`, (w) => w.set("taps", tapId, moved), { tapId, taskId: tap.taskId })
    return moved
  }

  // Set the end of a tap of today (Q-A 29.2). The tap keeps its start, its value and its points. One Undo step, one new log row.
  // The end may be after Now. A refused change records nothing.
  setTapEnd(tapId: string, end: number): Tap | string {
    const tap = map<Tap>(this.doc, "taps").get(tapId)
    if (!tap || tap.mark !== "none") return "Not a counted tap"
    if (!editableDay(tap.time, this.now())) return EDIT_DAYS_TEXT
    const check = endCheck(tap, tap.time, end)
    if (!check.ok) return check.reason
    const next: Tap = { ...tap, end }
    this.commit("tap-end", `End ${signed(tap.value)} ${this.task(tap.taskId)?.name ?? "task"} ${endClock(tapEnd(tap), tap.time)} \u2192 ${endClock(end, tap.time)}`, (w) => w.set("taps", tapId, next, tap), { tapId, taskId: tap.taskId })
    return next
  }

  // The name and the value of an open one-off task, from the Pending panel (Q-A 26.5). A normal edit row and Undo step.
  editOneOff(taskId: string, name: string, value: number): boolean {
    const task = this.task(taskId)
    const clean = name.trim()
    if (!task?.oneOff || !clean || !Number.isInteger(value)) return false
    return this.editTask(taskId, { name: clean, value })
  }

  // The Delete (x) of the click log (unit P5). The tap stays with the mark "deleted".
  deleteTap(tapId: string): boolean {
    const tap = map<Tap>(this.doc, "taps").get(tapId)
    if (!tap || tap.mark !== "none") return false
    const name = this.task(tap.taskId)?.name ?? "task"
    this.commit("tap-delete", `delete ${signed(tap.value)} ${name}`, (w) => w.set("taps", tapId, { ...tap, mark: "deleted" }), { tapId, taskId: tap.taskId })
    return true
  }

  setState(taskId: string, state: TaskState): boolean {
    const task = this.task(taskId)
    if (!task || task.state === state) return false
    this.commit(STATE_KIND[state], `${task.name}: ${STATE_TEXT[state]}`, (w) => w.set("tasks", taskId, { ...task, state }), { taskId })
    return true
  }

  // An edit of the edit sheet. A changed value counts for new taps only,
  // because each tap keeps its own value.
  editTask(taskId: string, patch: Partial<Pick<Task, "name" | "value" | "icon" | "color" | "goal" | "tags" | "focusMin" | "shortMin" | "longMin" | "chain" | "chainValue" | "breakValue" | "chainGap">>): boolean {
    const task = this.task(taskId)
    if (!task) return false
    const fields = (Object.keys(patch) as (keyof typeof patch)[]).filter(
      (k) => JSON.stringify(patch[k]) !== JSON.stringify(task[k]),
    )
    if (fields.length === 0) return false
    const next = { ...task, ...patch }
    this.commit("edit", `${next.name}: ${fields.join(", ")}`, (w) => w.set("tasks", taskId, next), { taskId })
    return true
  }

  // A new tag gets the next tag color (Q-A 3.7).
  addTag(taskId: string, name: string): boolean {
    const task = this.task(taskId)
    const tag = name.trim().toLowerCase()
    if (!task || !tag || task.tags.includes(tag)) return false
    const tags = map<string>(this.doc, "tags")
    const known = Object.fromEntries(tags.entries())
    this.commit("edit", `${task.name}: tag ${tag}`, (w) => {
      if (!tags.has(tag)) w.set("tags", tag, nextTagColor(known, COLORS))
      w.set("tasks", taskId, { ...task, tags: [...task.tags, tag] })
    }, { taskId })
    return true
  }

  removeTag(taskId: string, tag: string): boolean {
    const task = this.task(taskId)
    if (!task || !task.tags.includes(tag)) return false
    this.commit("edit", `${task.name}: remove tag ${tag}`, (w) => w.set("tasks", taskId, { ...task, tags: task.tags.filter((t) => t !== tag) }), { taskId })
    return true
  }

  // A new task at the end of its group. An item inside a group takes the color of the group.
  // afterId (the plus of a table row): the new task sits right below that task, in the same group (Q-A 30.6).
  addTask(parentId: string | null, afterId?: string): Task {
    const s = snapshot(this.doc)
    const after = afterId ? this.task(afterId) : undefined
    if (after) parentId = after.parentId
    const parent = parentId ? this.task(parentId) : undefined
    const siblings = s.tasks.filter((t) => t.parentId === parentId).sort((a, b) => a.order - b.order || a.created - b.created)
    const next = after ? siblings[siblings.findIndex((t) => t.id === after.id) + 1] : undefined
    const order = after ? (next ? (after.order + next.order) / 2 : after.order + 1) : siblings.reduce((m, t) => Math.max(m, t.order + 1), 0)
    const top = s.tasks.filter((t) => t.parentId === null).length
    const task: Task = {
      id: randomId(),
      parentId: parent ? parent.id : null,
      order,
      name: parent ? "New item" : "New task",
      value: 10,
      icon: "spark",
      color: parent ? parent.color : (COLORS[top % COLORS.length] ?? COLORS[0]),
      tags: [],
      goal: null,
      state: "active",
      created: this.now(),
    }
    this.commit("add", `${task.name}${parent ? ` in ${parent.name}` : ""}`, (w) => w.set("tasks", task.id, task), { taskId: task.id })
    return task
  }

  // The drag of the Tasks tab (Q-A 3.7). false: the move is refused.
  moveTask(id: string, targetId: string, place: DropPlace): boolean {
    const task = this.task(id)
    const s = snapshot(this.doc)
    // WHY: a one-off has no place in the tree. It never turns into a repeated task (Q-A 26.5).
    if (task?.oneOff || this.task(targetId)?.oneOff) return false
    const to = task ? placeTask(s.tasks, id, targetId, place) : null
    if (!task || !to) return false
    const parent = to.parentId ? this.task(to.parentId)?.name : "top level"
    this.commit("move", `${task.name} to ${parent ?? "top level"}`, (w) => w.set("tasks", id, { ...task, ...to }), { taskId: id })
    return true
  }

  // Inside of the edit sheet: the task goes to the end of the new group.
  setParent(id: string, parentId: string | null): boolean {
    const task = this.task(id)
    const s = snapshot(this.doc)
    if (!task || task.oneOff || this.task(parentId ?? "")?.oneOff || task.parentId === parentId || !canMoveInto(s.tasks, id, parentId)) return false
    const order = s.tasks.filter((t) => t.parentId === parentId).reduce((m, t) => Math.max(m, t.order + 1), 0)
    const parent = parentId ? this.task(parentId)?.name : "top level"
    this.commit("move", `${task.name} to ${parent ?? "top level"}`, (w) => w.set("tasks", id, { ...task, parentId, order }), { taskId: id })
    return true
  }

  // The Tags cell of the Tasks table (Q-A 30.6): the whole list in one Undo step and one log row.
  // A new tag gets the next tag color, like addTag.
  setTags(taskId: string, tags: readonly string[]): boolean {
    const task = this.task(taskId)
    if (!task || JSON.stringify(task.tags) === JSON.stringify(tags)) return false
    const store = map<string>(this.doc, "tags")
    const known = Object.fromEntries(store.entries())
    this.commit("edit", `${task.name}: tags`, (w) => {
      for (const tag of tags) if (!(tag in known)) { known[tag] = nextTagColor(known, COLORS); w.set("tags", tag, known[tag]!) }
      w.set("tasks", taskId, { ...task, tags: [...tags] })
    }, { taskId })
    return true
  }

  // Only the user starts a round (Q-A 3.3). The new round takes the goal of Setting.
  newRound(): Round {
    const s = snapshot(this.doc)
    const cur = currentRound(s.rounds)
    // The same total as the round list in Stats shows for the round that ends here (Q-A 40.7).
    const total = cur ? roundHistory(s, this.now()).find((r) => r.round.id === cur.id)?.total ?? 0 : 0
    const number = (cur?.number ?? 0) + 1
    const round: Round = { id: randomId(), number, start: Math.max(this.now(), (cur?.start ?? 0) + 1), goal: s.settings.goal }
    const text = cur ? `Round ${cur.number} ended at ${fmt(total)}. Round ${number} started` : `Round ${number} started`
    this.commit("round", text, (w) => w.set("rounds", round.id, round))
    return round
  }

  // The goal of Setting applies to the current round and to the next rounds (Q-A 2.5).
  setGoal(goal: number): boolean {
    const s = snapshot(this.doc)
    const cur = currentRound(s.rounds)
    if (!Number.isFinite(goal) || goal <= 0 || (s.settings.goal === goal && (!cur || cur.goal === goal))) return false
    this.commit("goal", `Goal ${fmt(goal)}`, (w) => {
      w.set("settings", "goal", goal)
      if (cur) w.set("rounds", cur.id, { ...cur, goal })
    })
    return true
  }

  // A shared switch of Setting. It has a log entry but no Undo step.
  setBarZoom(on: boolean): void {
    if (readSettings(this.doc).barZoom === on) return
    this.commit("setting", `Bar zoom ${on ? "on" : "off"}`, (w) => w.set("settings", "barZoom", on), { undo: false })
  }

  // The default tap length of Settings (Q-A 30.3). Shared, with a log entry, no Undo step, like the Pomodoro lengths.
  // It changes only new taps: each tap has its own saved end (Q-A 32.4).
  setTapMin(value: number): boolean {
    const [min, max] = TAP_LEN_RANGE
    if (!Number.isInteger(value) || value < min || value > max || readSettings(this.doc).tapMin === value) return false
    this.commit("setting", `Default tap length ${value} min`, (w) => w.set("settings", "tapMin", value), { undo: false })
    return true
  }

  // The weather of Calendar (Q-A 36.7, Q-A 36.8). All three are shared settings with a log entry and no Undo step.
  // The forecast itself is never written here. It adds no points.
  setWeather(on: boolean): boolean {
    if (readSettings(this.doc).weatherOn === on) return false
    this.commit("setting", `Weather ${on ? "on" : "off"}`, (w) => w.set("settings", "weatherOn", on), { undo: false })
    return true
  }

  // A found place turns the weather on once, when the user never chose a switch. A cleared place keeps the switch.
  setPlace(place: Place | null): boolean {
    const next = place === null ? null : cleanPlace(place)
    if (place !== null && !next) return false
    const now = readSettings(this.doc)
    if (JSON.stringify(now.place) === JSON.stringify(next)) return false
    const first = next !== null && map<unknown>(this.doc, "settings").get("weatherOn") === undefined
    this.commit("setting", next ? `Weather place ${next.name}` : "Weather place cleared", (w) => {
      w.set("settings", "place", next)
      if (first) w.set("settings", "weatherOn", true)
    }, { undo: false })
    return true
  }

  setTempUnit(unit: TempUnit): boolean {
    if (unit !== "c" && unit !== "f") return false
    if (readSettings(this.doc).tempUnit === unit) return false
    this.commit("setting", `Temperature in ${unit === "c" ? "°C" : "°F"}`, (w) => w.set("settings", "tempUnit", unit), { undo: false })
    return true
  }

  // The alert rules of Settings, Notifications (Q-A 5.3). All are shared settings with one log entry and no Undo step.
  // They add no points. The alerts themselves leave no trace here. WHY one object: like the place, the last write wins.
  // taskId: a task reminder row names its task, so Erase forever finds it (Q-A 43.2).
  private writeAlerts(text: string, change: (rules: AlertRules) => AlertRules, taskId?: string): boolean {
    const now = readSettings(this.doc).alerts
    const next = cleanAlerts(change(structuredClone(now)))
    if (JSON.stringify(next) === JSON.stringify(now)) return false
    this.commit("setting", text, (w) => w.set("settings", "alerts", next), { undo: false, ...(taskId ? { taskId } : {}) })
    return true
  }

  setAlertSwitch(key: "streak" | "focus" | "goal" | "record", on: boolean): boolean {
    const text = { streak: "Streak reminder", focus: "Pomodoro alerts", goal: "Round goal alert", record: "New record alert" }[key]
    return this.writeAlerts(`${text} ${on ? "on" : "off"}`, (r) => {
      if (key === "streak") r.streak.on = on
      else r[key] = on
      return r
    })
  }

  setStreakTime(time: string): boolean {
    if (!validTime(time)) return false
    return this.writeAlerts(`Streak reminder time ${time}`, (r) => { r.streak.time = time; return r })
  }

  // A new reminder when id is missing, else a change. Returns the reminder, or the reason it was refused.
  saveTaskReminder(input: { id?: string; taskId: string; time: string; days: number[]; skip: boolean }): TaskReminder | string {
    const task = this.task(input.taskId)
    if (!task) return "Pick a task"
    if (task.state !== "active") return "Restore the task first"
    if (!validTime(input.time)) return "Type a time like 21:00"
    if (!input.days.length) return "Pick at least one day"
    const rules = readSettings(this.doc).alerts
    const old = input.id ? rules.tasks.find((r) => r.id === input.id) : undefined
    if (input.id && !old) return "This reminder is gone"
    if (!old && rules.tasks.length >= MAX_REMINDERS) return `At most ${MAX_REMINDERS} reminders`
    const next: TaskReminder = { id: old?.id ?? randomId(), taskId: task.id, time: input.time, days: [...input.days], skip: input.skip }
    const [saved] = cleanAlerts({ ...rules, tasks: [next] }).tasks
    if (!saved) return "Could not save the reminder"
    const what = `${task.name} ${saved.time} ${daysText(saved.days)}${saved.skip ? ", skip if done" : ""}`
    this.writeAlerts(`Task reminder ${old ? "changed" : "added"}: ${what}`, (r) => {
      r.tasks = old ? r.tasks.map((x) => x.id === old.id ? saved : x) : [...r.tasks, saved]
      return r
    }, task.id)
    return saved
  }

  removeTaskReminder(id: string): boolean {
    const old = readSettings(this.doc).alerts.tasks.find((r) => r.id === id)
    if (!old) return false
    return this.writeAlerts(`Task reminder removed: ${this.task(old.taskId)?.name ?? "Deleted task"} ${old.time}`, (r) => { r.tasks = r.tasks.filter((x) => x.id !== id); return r }, old.taskId)
  }

  // Pomodoro lengths and switches of Settings (Q-A 15.1). Shared, with a log entry, no Undo step.
  setPomodoro(key: PomodoroKey, value: number | boolean): boolean {
    const s = readSettings(this.doc)
    if (s[key] === value || (typeof value === "number" && (!Number.isInteger(value) || value < 1))) return false
    const text = typeof value === "boolean" ? `${POMODORO_TEXT[key]} ${value ? "on" : "off"}` : key === "longEvery" ? `${POMODORO_TEXT[key]} ${value} blocks` : `${POMODORO_TEXT[key]} ${value} min`
    this.commit("setting", text, (w) => w.set("settings", key, value), { undo: false })
    return true
  }

  // ---- Pomodoro timer (Q-A 15.2, Q-A 15.3) ----
  // Timer actions are not Undo steps, and only focus blocks add log rows.

  focusTimer(): Timer | null {
    return currentTimer([...map<Timer>(this.doc, "timers").values()])
  }

  private writeTimer(build: () => void): void {
    this.doc.transact(build, LOCAL)
  }

  // A block of at least 1 minute. The key makes a second write of the same block do nothing.
  private recordBlock(t: Timer, minutes: number, end: number, how: FocusBlock["how"]): void {
    const key = phaseKey(t)
    const blocks = map<FocusBlock>(this.doc, "focus")
    if (minutes < 1 || blocks.has(key)) return
    const block: FocusBlock = { id: key, taskId: t.taskId, minutes, end, how, deviceId: this.device.id, device: this.device.name }
    blocks.set(key, block)
    const id = `focus-${key}`
    const text = `Focus ${minutes} min, ${this.task(t.taskId)?.name ?? "Missing task"}${how === "done" ? "" : ` (${how})`}`
    map(this.doc, "log").set(id, { id, time: end, deviceId: this.device.id, device: this.device.name, kind: "focus", text, taskId: t.taskId })
  }

  // ⏱ on a task. The screen asks before it replaces a running timer.
  startFocus(taskId: string): Timer | null {
    const task = this.task(taskId)
    if (!task || task.value === null) return null
    const now = this.now()
    const old = this.focusTimer()
    // WHY all timers: a stopped timer from a device with a fast clock must not hide this start.
    const seen = Math.max(0, ...[...map<Timer>(this.doc, "timers").values()].map((t) => t.created))
    const timer = newTimer(randomId(), taskId, Math.max(now, seen + 1), task, readSettings(this.doc))
    timer.start = now
    this.writeTimer(() => {
      if (old) this.stopTimer(old, now)
      map(this.doc, "timers").set(timer.id, timer)
    })
    return timer
  }

  private stopTimer(t: Timer, now: number): void {
    this.recordBlock(t, focusMinutes(t, now), now, "stopped")
    map(this.doc, "timers").set(t.id, { ...t, status: "stopped", left: timeLeft(t, now) })
  }

  // Stop early: the minutes done count if at least 1 minute.
  stopFocus(): boolean {
    const t = this.focusTimer()
    if (!t) return false
    this.writeTimer(() => this.stopTimer(t, this.now()))
    return true
  }

  pauseFocus(): boolean {
    const t = this.focusTimer()
    if (t?.status !== "running") return false
    const now = this.now()
    this.writeTimer(() => map(this.doc, "timers").set(t.id, { ...t, status: "paused", left: timeLeft(t, now) }))
    return true
  }

  // Resume a paused phase, or start a waiting phase.
  resumeFocus(): boolean {
    const t = this.focusTimer()
    if (t?.status !== "paused" && t?.status !== "waiting") return false
    const now = this.now()
    this.writeTimer(() => map(this.doc, "timers").set(t.id, { ...t, status: "running", start: now - (t.length - t.left) }))
    return true
  }

  // Skip ends a focus block now (its minutes count) or ends a break.
  skipFocus(): boolean {
    const t = this.focusTimer()
    if (!t || (t.status === "waiting" && t.phase === "focus")) return false
    const now = this.now()
    this.writeTimer(() => {
      this.recordBlock(t, focusMinutes(t, now), now, "skipped")
      map(this.doc, "timers").set(t.id, nextPhase(t, now, this.task(t.taskId), readSettings(this.doc)))
    })
    return true
  }

  // The clock tick of each open device. The first device that sees the end writes it.
  tickFocus(): Timer[] {
    const t = this.focusTimer()
    if (t?.status !== "running") return []
    const { timer, ended } = advance(t, this.now(), this.task(t.taskId), readSettings(this.doc))
    if (ended.length === 0) return []
    this.writeTimer(() => {
      for (const e of ended) if (e.phase === "focus") this.recordBlock(e, Math.floor(e.length / MINUTE), e.start + e.length, "done")
      map(this.doc, "timers").set(timer.id, timer)
    })
    return ended
  }

  // Erase forever (Q-A 42.8, Q-A 43.2): the task, the tasks inside it, and every record that belongs to them, in one transaction.
  // That is the taps of every round, the focus blocks, the timer, the reminders, the Pending places and the log rows.
  // It writes no log row, so no row names the task. One Undo step holds the old values in memory only,
  // so Undo brings back the same ids until the app restarts. Delete (keeps points) stays as it is (Q-A 2.4).
  // null: the task does not exist.
  eraseTask(taskId: string): ErasePlan | null {
    const plan = erasePlan(this.doc, taskId)
    if (!plan) return null
    const w = new Writer(this.doc)
    this.doc.transact(() => {
      for (const e of plan.entries) w.set(e.map, e.key, e.after)
    }, LOCAL)
    this.history.push({ label: ERASE_LABEL, changes: w.changes })
    return plan
  }

  // What the confirm window shows. It writes nothing.
  erasePreview(taskId: string): ErasePlan | null {
    return erasePlan(this.doc, taskId)
  }

  undo(): Step | null {
    const step = this.history.takeUndo()
    if (!step) return null
    this.doc.transact(() => {
      applySide(this.doc, step.changes, "before")
      this.log("undo", `Undo: ${step.label}`, undefined, step.taskId)
    }, LOCAL)
    return step
  }

  redo(): Step | null {
    const step = this.history.takeRedo()
    if (!step) return null
    this.doc.transact(() => {
      applySide(this.doc, step.changes, "after")
      this.log("redo", `Redo: ${step.label}`, undefined, step.taskId)
    }, LOCAL)
    return step
  }
}
