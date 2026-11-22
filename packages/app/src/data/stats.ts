import { points } from "./chain"
import { addDays, counts, dayStart, roundOf, roundScore, streakOfDays, sumTaps, tagsOf } from "./derive"
import type { LogEntry, Round, Snapshot, Tap } from "./types"

// Local calendar arithmetic. No UTC date strings or fixed-length days.
export function dateKey(time: number): string {
  const d = new Date(time)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function parseDateKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).getTime()
}

export function weekStart(time: number): number {
  return addDays(dayStart(time), -((new Date(time).getDay() + 6) % 7))
}

export function monthStart(time: number, offset = 0): number {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime()
}

// Navigate months without skipping February when the selected date is the 31st.
export function moveMonth(time: number, offset: number): number {
  const d = new Date(time)
  const first = new Date(monthStart(time, offset))
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return new Date(first.getFullYear(), first.getMonth(), Math.min(last, d.getDate())).getTime()
}

export function monthDays(time: number): number[] {
  const start = weekStart(monthStart(time))
  const end = monthStart(time, 1)
  const out: number[] = []
  for (let d = start; d < end || out.length % 7 !== 0; d = addDays(d, 1)) out.push(d)
  return out
}

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export interface DayPoints {
  day: number
  net: number
  positive: number
  negative: number // magnitude
  good: boolean
  taps: Tap[]
}

export function dailyPoints(taps: readonly Tap[]): Map<number, DayPoints> {
  const days = new Map<number, DayPoints>()
  for (const tap of taps) {
    if (!counts(tap)) continue
    const day = dayStart(tap.time)
    const row = days.get(day) ?? { day, net: 0, positive: 0, negative: 0, good: false, taps: [] }
    // WHY points: a chain bonus and a chain break count like points of the tap (Q-A 22.2). A good day needs a real positive tap.
    row.net += points(tap)
    row.positive += Math.max(0, points(tap))
    row.negative += Math.max(0, -points(tap))
    row.good ||= tap.value > 0 && !tap.chainBreak
    row.taps.push(tap)
    days.set(day, row)
  }
  for (const row of days.values()) row.taps.sort((a, b) => a.time - b.time || compareIds(a.id, b.id))
  return days
}

export function bestStreak(days: ReadonlyMap<number, DayPoints>, now: number): number {
  const good = [...days.values()].filter((d) => d.good && d.day <= dayStart(now)).map((d) => d.day).sort((a, b) => a - b)
  let best = 0
  let run = 0
  let previous: number | undefined
  for (const day of good) {
    run = previous !== undefined && addDays(previous, 1) === day ? run + 1 : 1
    best = Math.max(best, run)
    previous = day
  }
  return best
}

export interface RoundPoints {
  round: Round
  end: number | null
  total: number
}

// The list keeps every round. Each round is scored alone, as of its end, so its total is what it showed as the
// current round (Q-A 40.7). Takes the raw taps of the document.
export function roundHistory(s: Snapshot, now: number): RoundPoints[] {
  const rows = [...s.rounds].sort((a, b) => a.start - b.start || a.number - b.number || compareIds(a.id, b.id))
  const taps = new Map<string, Tap[]>()
  for (const tap of s.taps) {
    if (!counts(tap)) continue
    const round = roundOf(rows, tap.time)
    if (round) taps.set(round.id, [...(taps.get(round.id) ?? []), tap])
  }
  return rows.map((round, i) => {
    const end = rows[i + 1]?.start ?? null
    return { round, end, total: sumTaps(roundScore(taps.get(round.id) ?? [], end === null ? now : Math.min(now, end - 1))) }
  }).reverse()
}

export function statsData(s: Snapshot, now: number, tag: string) {
  const byId = new Map(s.tasks.map((t) => [t.id, t]))
  const taskTags = new Map(s.tasks.map((t) => [t.id, tagsOf(byId, t)]))
  const live = s.taps.filter(counts)
  const scoped = tag === "all" ? live : live.filter((t) => taskTags.get(t.taskId)?.includes(tag))
  const days = dailyPoints(scoped)
  const own = new Map<string, number>()
  const byTag = new Map<string, number>()
  for (const tap of scoped) {
    // Own taps only. Group subtotals would count children twice.
    own.set(tap.taskId, (own.get(tap.taskId) ?? 0) + points(tap))
    for (const name of taskTags.get(tap.taskId) ?? []) byTag.set(name, (byTag.get(name) ?? 0) + points(tap))
  }
  const globalDays = tag === "all" ? days : dailyPoints(live)
  const good = new Set([...globalDays.values()].filter((d) => d.good).map((d) => d.day))
  return { days, own, byTag, taskTags, all: live.reduce((n, t) => n + points(t), 0), best: bestStreak(globalDays, now), streak: streakOfDays(good, now) }
}

export type ChartRange = "day" | "week" | "month"
export interface PointBin {
  start: number
  end: number
  positive: number
  negative: number
  net: number
}

export function pointBins(days: ReadonlyMap<number, DayPoints>, range: ChartRange, now: number): PointBin[] {
  const count = range === "day" ? 30 : range === "week" ? 12 : 6
  const start = range === "day" ? addDays(dayStart(now), 1 - count)
    : range === "week" ? addDays(weekStart(now), (1 - count) * 7) : monthStart(now, 1 - count)
  const next = (day: number): number => range === "month" ? monthStart(day, 1) : addDays(day, range === "week" ? 7 : 1)
  const bins: PointBin[] = []
  let at = start
  for (let i = 0; i < count; i++) {
    bins.push({ start: at, end: next(at), positive: 0, negative: 0, net: 0 })
    at = next(at)
  }
  // At most 30 bins. Binary search is not needed for these fixed chart ranges.
  for (const day of days.values()) {
    const bin = bins.find((b) => day.day >= b.start && day.day < b.end)
    if (!bin) continue
    bin.positive += day.positive
    bin.negative += day.negative
    bin.net += day.net
  }
  return bins
}

export interface LogFilter {
  action: string
  date: string
  device: string // device id, not the display name
}

export function filterLog(log: readonly LogEntry[], filter: LogFilter): LogEntry[] {
  return log.filter((e) => (filter.action === "all" || e.kind === filter.action)
    && (!filter.date || dateKey(e.time) === filter.date)
    && (filter.device === "all" || e.deviceId === filter.device))
    .sort((a, b) => b.time - a.time || compareIds(a.id, b.id))
}
