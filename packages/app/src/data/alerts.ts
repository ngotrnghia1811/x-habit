import { counts, dailyStreak, derive, dayStart, sinceRound, subtreeIds } from "./derive"
import { currentTimer, MINUTE, phaseKey } from "./focus"
import { bestStreak, dailyPoints, dateKey } from "./stats"
import { DEFAULT_ALERTS, type AlertRules, type Snapshot, type TaskReminder, type Timer } from "./types"

// The alert rules (Q-A 5.3). Pure: nothing here touches the DOM, the Yjs document or the clock.
// The open app and the hub both call dueAlerts with a snapshot and a time, so a rule has one place.
// An alert has a key. A device or a push subscription that already fired a key never fires it again.

// A time alert is still due for 2 hours after its time. A Mac that wakes late still alerts once. An old alert never shows.
export const GRACE_MS = 2 * 3_600_000
// A fired key is kept for 3 days, then forgotten.
export const KEEP_MS = 3 * 86_400_000
export const MAX_REMINDERS = 50

export interface AlertItem { key: string; title: string; body: string }
// key -> the time it fired
export type Fired = Record<string, number>

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const validTime = (value: unknown): value is string => typeof value === "string" && TIME.test(value)

const bool = (value: unknown, fallback: boolean): boolean => typeof value === "boolean" ? value : fallback

// A broken or old value reads as the defaults. A reminder with a bad time or no task is dropped.
export function cleanAlerts(value: unknown): AlertRules {
  const o = typeof value === "object" && value !== null ? value as Record<string, unknown> : {}
  const streak = typeof o["streak"] === "object" && o["streak"] !== null ? o["streak"] as Record<string, unknown> : {}
  const seen = new Set<string>()
  const tasks: TaskReminder[] = []
  for (const raw of Array.isArray(o["tasks"]) ? o["tasks"] as unknown[] : []) {
    if (typeof raw !== "object" || raw === null || tasks.length >= MAX_REMINDERS) continue
    const r = raw as Record<string, unknown>
    if (typeof r["id"] !== "string" || !r["id"] || seen.has(r["id"]) || typeof r["taskId"] !== "string" || !r["taskId"] || !validTime(r["time"])) continue
    const days = [...new Set(Array.isArray(r["days"]) ? (r["days"] as unknown[]).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) : [])].sort((a, b) => a - b)
    seen.add(r["id"])
    tasks.push({ id: r["id"], taskId: r["taskId"], time: r["time"], days: days.length ? days : [0, 1, 2, 3, 4, 5, 6], skip: bool(r["skip"], true) })
  }
  return {
    streak: { on: bool(streak["on"], DEFAULT_ALERTS.streak.on), time: validTime(streak["time"]) ? streak["time"] : DEFAULT_ALERTS.streak.time },
    focus: bool(o["focus"], DEFAULT_ALERTS.focus),
    goal: bool(o["goal"], DEFAULT_ALERTS.goal),
    record: bool(o["record"], DEFAULT_ALERTS.record),
    tasks,
  }
}

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const WEEK = [1, 2, 3, 4, 5, 6, 0]

// "every day", "Mon to Fri" or "Sat, Sun". The week starts on Monday.
export function daysText(days: readonly number[]): string {
  const set = new Set(days)
  const list = WEEK.filter((d) => set.has(d))
  if (list.length === 7) return "every day"
  const at = list.map((d) => WEEK.indexOf(d))
  const run = at.length >= 3 && at.every((n, i) => i === 0 || n === at[i - 1]! + 1)
  return run ? `${SHORT[list[0]!]} to ${SHORT[list.at(-1)!]}` : list.map((d) => SHORT[d]).join(", ")
}

const atTime = (day: number, time: string): number => {
  const d = new Date(day)
  const [h, m] = time.split(":").map(Number)
  d.setHours(h ?? 0, m ?? 0, 0, 0)
  return d.getTime()
}
const due = (at: number, now: number): boolean => at <= now && now < at + GRACE_MS
const plural = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`

export function focusAlert(t: Pick<Timer, "phase" | "length" | "id" | "seq">, taskName: string | undefined): AlertItem {
  return t.phase === "focus"
    ? { key: `focus:${phaseKey(t)}`, title: "Focus done", body: `${Math.round(t.length / MINUTE)} min, ${taskName ?? "Deleted task"}. Time for a break.` }
    : { key: `focus:${phaseKey(t)}`, title: "Break done", body: "Start focus when you are ready." }
}

// Every alert that is due at `now`, whether or not a device fired it already (see runAlerts).
// Time alerts count only for today. They never cross midnight.
export function dueAlerts(s: Snapshot, now: number): AlertItem[] {
  const rules = s.settings.alerts
  const out: AlertItem[] = []
  const day = dayStart(now)
  const today = dateKey(now)
  // The streak, the good tap of today and the records read the current round only (Q-A 40.7). The hub uses the same rule.
  const taps = sinceRound(s.rounds, s.taps, (t) => t.time)
  const good = taps.some((t) => counts(t) && t.value > 0 && !t.chainBreak && dayStart(t.time) === day)

  if (rules.streak.on && due(atTime(day, rules.streak.time), now) && !good) {
    const n = dailyStreak(taps, now)
    out.push({ key: `streak:${today}`, title: "Keep your streak", body: n > 0 ? `No good tap yet today. Your streak is ${plural(n)}.` : "No good tap yet today. Start a streak today." })
  }

  const names = new Map(s.tasks.map((t) => [t.id, t]))
  for (const r of rules.tasks) {
    const task = names.get(r.taskId)
    // A task that is hidden, archived or deleted has no reminder. The reminder stays saved for when the task is back.
    if (!task || task.state !== "active" || !r.days.includes(new Date(now).getDay()) || !due(atTime(day, r.time), now)) continue
    // A one-off that is done has left Pending for good, so its reminder stops (Q-A 40.5). It stays saved.
    if (task.oneOff && s.taps.some((t) => t.taskId === task.id && counts(t))) continue
    if (r.skip) {
      const ids = subtreeIds(s.tasks, task.id)
      if (taps.some((t) => counts(t) && !t.chainBreak && dayStart(t.time) === day && ids.has(t.taskId))) continue
    }
    out.push({ key: `task:${r.id}:${today}`, title: task.name, body: "Time for this task." })
  }

  if (rules.goal || rules.record) {
    const d = derive(s, now)
    if (rules.goal && d.round && d.goal > 0 && d.total >= d.goal) {
      out.push({ key: `goal:${d.round.id}`, title: "Round goal reached", body: `Round ${d.round.number}: ${d.total} of ${d.goal} points.` })
    }
    if (rules.record && d.round) {
      // A record day beats every earlier day of this round. A record streak beats the best streak before today (Stats).
      const roundDay = dayStart(d.round.start)
      const scored = dailyPoints(d.points)
      const now0 = scored.get(day)
      const before = [...scored.values()].filter((x) => x.day < day && x.day >= roundDay && x.net > 0)
      if (now0 && now0.net > 0 && before.length > 0 && now0.net > Math.max(...before.map((x) => x.net))) {
        out.push({ key: `record:${today}:day`, title: "New record", body: `Best day of this round: ${now0.net} points.` })
      }
      const days = dailyPoints(taps)
      days.delete(day)
      const streak = dailyStreak(taps, now)
      if (good && streak >= 2 && streak > bestStreak(days, now)) {
        out.push({ key: `record:${today}:streak`, title: "New record", body: `Best streak: ${plural(streak)}.` })
      }
    }
  }

  if (rules.focus) {
    const t = currentTimer(s.timers ?? [])
    if (t && t.status === "running" && due(t.start + t.length, now)) out.push(focusAlert(t, names.get(t.taskId)?.name))
  }
  return out
}

const prune = (fired: Fired, now: number): Fired => Object.fromEntries(Object.entries(fired).filter(([, at]) => now - at < KEEP_MS))

// The alerts to show now, and the new fired map. A key fires once.
export function runAlerts(s: Snapshot, now: number, fired: Fired): { items: AlertItem[]; fired: Fired } {
  const next = prune(fired, now)
  const items = dueAlerts(s, now).filter((a) => !(a.key in next))
  for (const a of items) next[a.key] = now
  return { items, fired: next }
}

// News that is already true is not news. On the first switch-on of a device, a goal or a record that holds already counts as fired.
export function baselineFired(s: Snapshot, now: number, fired: Fired): Fired {
  const next = prune(fired, now)
  for (const a of dueAlerts(s, now)) if (a.key.startsWith("goal:") || a.key.startsWith("record:")) next[a.key] ??= now
  return next
}
