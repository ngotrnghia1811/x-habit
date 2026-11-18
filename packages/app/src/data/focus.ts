import { addDays, dayStart, tagsOf } from "./derive"
import { weekStart } from "./stats"
import type { FocusBlock, FocusPhase, Settings, Task, Timer } from "./types"

// The Pomodoro rules (Q-A 5.4, Q-A 15.2, Q-A 15.3). A timer only: focus
// minutes come from the stored focus blocks and never change points.
// Nothing in this file touches the DOM or the Yjs document.

export const MINUTE = 60_000

// The stepper limits of Settings › Pomodoro: [min, max, step].
export const POMODORO_RANGE = { focusMin: [5, 120, 5], shortMin: [1, 30, 1], longMin: [5, 60, 5], longEvery: [2, 8, 1] } as const
export type PomodoroNumber = keyof typeof POMODORO_RANGE

// One phase of one timer. Two devices that end the same phase use the same key.
export const phaseKey = (t: Pick<Timer, "id" | "seq">): string => `${t.id}:${t.seq}`

// The latest press of ⏱ wins, also after two offline starts (Q-A 15.2).
// If the latest timer is stopped, no timer runs.
export function currentTimer(timers: readonly Timer[]): Timer | null {
  let best: Timer | null = null
  for (const t of timers) {
    if (!best || t.created > best.created || (t.created === best.created && t.id > best.id)) best = t
  }
  return best && best.status !== "stopped" ? best : null
}

// The task's own length, else the length of Settings.
export function phaseLength(phase: FocusPhase, task: Task | undefined, s: Settings): number {
  const own = phase === "focus" ? task?.focusMin : phase === "short" ? task?.shortMin : task?.longMin
  const shared = phase === "focus" ? s.focusMin : phase === "short" ? s.shortMin : s.longMin
  return (typeof own === "number" && own > 0 ? own : shared) * MINUTE
}

export function timeLeft(t: Timer, now: number): number {
  return t.status === "running" ? Math.max(0, t.start + t.length - now) : t.left
}

export function newTimer(id: string, taskId: string, created: number, task: Task | undefined, s: Settings): Timer {
  const length = phaseLength("focus", task, s)
  return { id, taskId, created, seq: 1, phase: "focus", block: 1, length, start: created, left: length, status: "running" }
}

// The phase after t, from the time `at`. A break starts by itself only after
// focus and only with the switch on. A focus block always waits for a tap.
export function nextPhase(t: Timer, at: number, task: Task | undefined, s: Settings): Timer {
  if (t.phase === "focus") {
    const phase: FocusPhase = t.block >= s.longEvery ? "long" : "short"
    const length = phaseLength(phase, task, s)
    return { ...t, seq: t.seq + 1, phase, length, start: at, left: length, status: s.autoBreak ? "running" : "waiting" }
  }
  const length = phaseLength("focus", task, s)
  return { ...t, seq: t.seq + 1, phase: "focus", block: t.phase === "long" ? 1 : t.block + 1, length, start: at, left: length, status: "waiting" }
}

// Ends every running phase whose end is at or before now. The next phase
// starts at the planned end, not at now, so every device computes the same record.
export function advance(t: Timer, now: number, task: Task | undefined, s: Settings): { timer: Timer; ended: Timer[] } {
  const ended: Timer[] = []
  let at = t
  while (at.status === "running" && at.start + at.length <= now) {
    ended.push(at)
    at = nextPhase(at, at.start + at.length, task, s)
  }
  return { timer: at, ended }
}

// The whole minutes of focus in a phase until now. Pauses do not count.
export function focusMinutes(t: Timer, now: number): number {
  return t.phase === "focus" && t.status !== "waiting" ? Math.floor((t.length - timeLeft(t, now)) / MINUTE) : 0
}

export function phaseName(t: Pick<Timer, "phase" | "block">, longEvery: number): string {
  return t.phase === "focus" ? `Focus ${t.block} of ${Math.max(longEvery, t.block)}` : t.phase === "short" ? "Short break" : "Long break"
}

// "24:59". Seconds round up, so the strip shows 25:00 at the start and 00:00 only at the end.
export function clockText(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

// "—", "25 min", "1 h 40", "2 h".
export function focusText(minutes: number): string {
  if (minutes <= 0) return "\u2014"
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`
}

export interface FocusStats {
  today: number
  week: number
  blocksToday: number
  todayByTask: Map<string, number>
  weekByTask: Map<string, number>
}

// A block counts on the local day and week of its end. Today, week and
// blocks count all tags. The task list follows the tag filter of Stats.
export function focusStats(blocks: readonly FocusBlock[], tasks: readonly Task[], now: number, tag = "all"): FocusStats {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const today = dayStart(now)
  const tomorrow = addDays(today, 1)
  const week = weekStart(now)
  const nextWeek = addDays(week, 7)
  const out: FocusStats = { today: 0, week: 0, blocksToday: 0, todayByTask: new Map(), weekByTask: new Map() }
  for (const b of blocks) {
    if (b.end >= today && b.end < tomorrow) {
      out.today += b.minutes
      if (b.how === "done") out.blocksToday++
      out.todayByTask.set(b.taskId, (out.todayByTask.get(b.taskId) ?? 0) + b.minutes)
    }
    if (b.end < week || b.end >= nextWeek) continue
    out.week += b.minutes
    const task = byId.get(b.taskId)
    if (tag !== "all" && !(task && tagsOf(byId, task).includes(tag))) continue
    out.weekByTask.set(b.taskId, (out.weekByTask.get(b.taskId) ?? 0) + b.minutes)
  }
  return out
}
