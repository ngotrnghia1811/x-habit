import { deriveChains, points, scoreTaps, type ChainBreak, type ChainLive, type ChainResult } from "./chain"
import type { Round, Snapshot, Tap, Task } from "./types"

// The pure rules. Every total, subtotal, streak and bar comes from the taps
// here. Nothing in this file touches the DOM or the Yjs document.

const DAY_MS = 86_400_000

// A day is a calendar day in the local time of the device.
export function dayStart(time: number): number {
  const d = new Date(time)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function addDays(day: number, count: number): number {
  const d = new Date(day)
  d.setDate(d.getDate() + count)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

// Whole days from day a to day b. WHY round: a day with a clock change has 23 or 25 hours.
function daysBetween(a: number, b: number): number {
  return Math.round((b - a) / DAY_MS)
}

export const counts = (tap: Tap): boolean => tap.mark === "none"

// The round with the latest start. On the same start the higher number wins.
export function currentRound(rounds: readonly Round[]): Round | null {
  let best: Round | null = null
  for (const r of rounds) {
    if (!best || r.start > best.start || (r.start === best.start && r.number > best.number)) best = r
  }
  return best
}

// A tap belongs to the round with the latest start at or before the tap time.
export function roundOf(rounds: readonly Round[], time: number): Round | null {
  let best: Round | null = null
  for (const r of rounds) {
    if (r.start > time) continue
    if (!best || r.start > best.start || (r.start === best.start && r.number > best.number)) best = r
  }
  return best
}

export function roundTaps(rounds: readonly Round[], taps: readonly Tap[], round: Round): Tap[] {
  return taps.filter((t) => counts(t) && roundOf(rounds, t.time)?.id === round.id)
}

// ---- only the current round (Q-A 40.7) ----
// The ONE rule for "only this round": a screen shows an item when its time is at or after the start of the
// current round. Taps, log rows and focus blocks all go through it. Streaks and chains read the taps that it
// keeps, so they restart at the round start and no break value crosses it. Nothing is deleted. With no round yet,
// nothing is hidden (the floor is 0).
export const roundFloor = (rounds: readonly Round[]): number => currentRound(rounds)?.start ?? 0

export function sinceRound<T>(rounds: readonly Round[], items: readonly T[], at: (item: T) => number): T[] {
  const floor = roundFloor(rounds)
  return items.filter((item) => at(item) >= floor)
}

// The chains of the current round. They start at its first tap.
export function roundChains(s: Pick<Snapshot, "rounds" | "taps">, now: number): ChainResult {
  return deriveChains(sinceRound(s.rounds, s.taps, (t) => t.time), now)
}

// The points of one round, scored alone: its chains start at its first tap (Q-A 40.7). asOf is the end of the round,
// or now for the current one, so a chain that the round end cuts gives no break value.
export function roundScore(taps: readonly Tap[], asOf: number): Tap[] {
  return scoreTaps(taps, asOf).filter(counts)
}

export function sumTaps(taps: readonly Tap[]): number {
  let s = 0
  for (const t of taps) s += points(t)
  return s
}

// The scale of the total bar: the smallest of goal/100, goal/10 and goal that
// holds the total (Q-A 3.4). With the zoom switch off it is always the goal.
export function barScale(total: number, goal: number, zoom: boolean): number {
  if (!zoom) return goal
  if (total < goal / 100) return goal / 100
  if (total < goal / 10) return goal / 10
  return goal
}

// The fill of a bar in percent, from 0 to 100. The bar stops at 0 (Q-A 3.7).
export function fillPercent(value: number, scale: number): number {
  if (scale <= 0) return 0
  return Math.max(0, Math.min(100, (value / scale) * 100))
}

// ---- the task tree ----

export function childrenOf(tasks: readonly Task[]): Map<string | null, Task[]> {
  const map = new Map<string | null, Task[]>()
  for (const t of tasks) {
    const list = map.get(t.parentId) ?? []
    list.push(t)
    map.set(t.parentId, list)
  }
  for (const list of map.values()) list.sort((a, b) => a.order - b.order || a.created - b.created)
  return map
}

// The task and every task inside it, at any depth.
export function subtreeIds(tasks: readonly Task[], id: string): Set<string> {
  const kids = childrenOf(tasks)
  const out = new Set<string>()
  const walk = (at: string): void => {
    if (out.has(at)) return
    out.add(at)
    for (const k of kids.get(at) ?? []) walk(k.id)
  }
  walk(id)
  return out
}

// The own tags of a task and the tags of all its groups (Q-A 3.7).
export function tagsOf(byId: ReadonlyMap<string, Task>, task: Task): string[] {
  const out = new Set<string>()
  let at: Task | undefined = task
  const seen = new Set<string>()
  while (at && !seen.has(at.id)) {
    seen.add(at.id)
    for (const t of at.tags) out.add(t)
    at = at.parentId ? byId.get(at.parentId) : undefined
  }
  return [...out]
}

// The color of the next new tag: the palette in turn.
export function nextTagColor(tags: Record<string, string>, palette: readonly string[]): string {
  return palette[Object.keys(tags).length % palette.length] ?? "#666666"
}

export type DropPlace = "before" | "after" | "inside"

// The new parent and order of a task that the user drops on a target row.
// null: the move is refused, because a task cannot go into itself or into
// one of its own children.
export function placeTask(
  tasks: readonly Task[],
  id: string,
  targetId: string,
  place: DropPlace,
): { parentId: string | null; order: number } | null {
  if (id === targetId) return null
  const target = tasks.find((t) => t.id === targetId)
  if (!target) return null
  const parentId = place === "inside" ? target.id : target.parentId
  if (parentId !== null && subtreeIds(tasks, id).has(parentId)) return null
  const siblings = (childrenOf(tasks).get(parentId) ?? []).filter((t) => t.id !== id)
  if (place === "inside") {
    const last = siblings[siblings.length - 1]
    return { parentId, order: last ? last.order + 1 : 0 }
  }
  const at = siblings.findIndex((t) => t.id === targetId)
  const before = place === "before" ? siblings[at - 1] : target
  const after = place === "before" ? target : siblings[at + 1]
  // WHY the middle: a number between the two neighbors moves one task only.
  const order =
    before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after ? after.order - 1 : 0
  return { parentId, order }
}

// The parent change of the edit sheet, Inside. The same refusal as placeTask.
export function canMoveInto(tasks: readonly Task[], id: string, parentId: string | null): boolean {
  return parentId === null || !subtreeIds(tasks, id).has(parentId)
}

// ---- streaks ----

// Days in a row in the set, up to today. If today is not in the set yet, the
// count ends at yesterday (docs/manual.md, Daily streak).
export function streakOfDays(days: ReadonlySet<number>, now: number): number {
  let day = dayStart(now)
  if (!days.has(day)) day = addDays(day, -1)
  let n = 0
  while (days.has(day)) {
    n++
    day = addDays(day, -1)
  }
  return n
}

function goodDays(taps: readonly Tap[], only?: ReadonlySet<string>): Set<number> {
  const days = new Set<number>()
  for (const t of taps) {
    if (!counts(t) || t.value <= 0 || t.chainBreak) continue
    if (only && !only.has(t.taskId)) continue
    days.add(dayStart(t.time))
  }
  return days
}

// The daily streak: days in a row with at least one good tap (Q-A 3.5).
export function dailyStreak(taps: readonly Tap[], now: number): number {
  return streakOfDays(goodDays(taps), now)
}

// The streak of a good task or a group: days in a row with a good tap on it
// or inside it (Q-A 3.5).
export function taskStreak(taps: readonly Tap[], ids: ReadonlySet<string>, now: number): number {
  return streakOfDays(goodDays(taps, ids), now)
}

// The days clean of a bad task: from the day after its last tap, or from the
// day it was made, up to today. 0 if it has a tap today.
// floor: the start of the current round. The count restarts there (Q-A 40.7).
export function cleanDays(task: Task, taps: readonly Tap[], now: number, floor = 0): number {
  let last = -Infinity
  for (const t of taps) if (t.taskId === task.id && counts(t) && t.time > last) last = t.time
  const from = last === -Infinity ? Math.max(dayStart(task.created), dayStart(floor)) : addDays(dayStart(last), 1)
  const today = dayStart(now)
  return from > today ? 0 : daysBetween(from, today) + 1
}

// ---- everything that one render needs ----

export interface TaskInfo {
  subtotal: number // this round, the task and all tasks inside it
  todayCount: number // own taps today
  streak: number // good task or group
  clean: number | null // bad task only
  tags: string[] // own and inherited
}

export interface Derived {
  round: Round | null
  total: number
  goal: number
  scale: number
  today: number
  // Every tap with its chain bonus, and the chain breaks as pseudo taps. All points read this list.
  points: Tap[]
  breaks: ChainBreak[]
  chains: Map<string, ChainLive>
  streak: number
  byId: Map<string, Task>
  kids: Map<string | null, Task[]>
  info: Map<string, TaskInfo>
}

export function derive(s: Snapshot, now: number): Derived {
  const round = currentRound(s.rounds)
  // Every number below reads the taps of the current round only (Q-A 40.7).
  const taps = sinceRound(s.rounds, s.taps, (t) => t.time)
  const chains = deriveChains(taps, now)
  const scored = scoreTaps(taps, now, chains)
  const inRound = round ? roundTaps(s.rounds, scored, round) : []
  const total = sumTaps(inRound)
  const goal = round?.goal ?? s.settings.goal
  const today0 = dayStart(now)
  const live = scored.filter(counts)
  const todayTaps = live.filter((t) => dayStart(t.time) === today0)
  const byId = new Map(s.tasks.map((t) => [t.id, t]))
  const kids = childrenOf(s.tasks)

  const own = new Map<string, number>()
  for (const t of inRound) own.set(t.taskId, (own.get(t.taskId) ?? 0) + points(t))
  const todayCount = new Map<string, number>()
  for (const t of todayTaps) if (!t.chainBreak) todayCount.set(t.taskId, (todayCount.get(t.taskId) ?? 0) + 1)
  const goodByTask = new Map<string, Set<number>>()
  for (const t of live) {
    if (t.value <= 0 || t.chainBreak) continue
    const set = goodByTask.get(t.taskId) ?? new Set<number>()
    set.add(dayStart(t.time))
    goodByTask.set(t.taskId, set)
  }

  const info = new Map<string, TaskInfo>()
  // Post-order walk: a group adds up the subtotals and good days of its children.
  const walk = (task: Task, seen: Set<string>): { sub: number; days: Set<number> } => {
    seen.add(task.id)
    let sub = own.get(task.id) ?? 0
    const days = new Set(goodByTask.get(task.id) ?? [])
    for (const k of kids.get(task.id) ?? []) {
      if (seen.has(k.id)) continue
      const r = walk(k, seen)
      sub += r.sub
      for (const d of r.days) days.add(d)
    }
    const bad = task.value !== null && task.value < 0
    info.set(task.id, {
      subtotal: sub,
      todayCount: todayCount.get(task.id) ?? 0,
      streak: bad ? 0 : streakOfDays(days, now),
      clean: bad ? cleanDays(task, live.filter((t) => !t.chainBreak), now, roundFloor(s.rounds)) : null,
      tags: tagsOf(byId, task),
    })
    return { sub, days }
  }
  const seen = new Set<string>()
  for (const t of kids.get(null) ?? []) walk(t, seen)
  // A task whose parent is missing (for example after a sync) still gets its info.
  for (const t of s.tasks) if (!seen.has(t.id)) walk(t, seen)

  return {
    round,
    total,
    goal,
    scale: barScale(total, goal, s.settings.barZoom),
    today: sumTaps(todayTaps),
    points: scored,
    breaks: chains.breaks,
    chains: chains.live,
    streak: dailyStreak(live, now),
    byId,
    // Main and Tasks walk this map. A one-off task lives in Pending only (Q-A 21.5).
    kids: childrenOf(s.tasks.filter((t) => !t.oneOff)),
    info,
  }
}
