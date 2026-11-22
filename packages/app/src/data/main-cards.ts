import { tapEnd } from "./day"
import { addDays, counts, dayStart } from "./derive"
import { compareIds, dailyPoints, dateKey, statsData, weekStart, type DayPoints } from "./stats"
import type { Snapshot, Tap } from "./types"

// The small cards of Main (Q-A 42.7, Q-A 43.4). They read the taps that the current round counts (d.points),
// so they show the same numbers as Daily, Calendar and Stats. They store nothing.

// The Today strip runs from 06:00 to 24:00 of the local day. A tap before 06:00 sits at the left edge.
export const STRIP_FROM_HOUR = 6

const clamp = (percent: number): number => Math.min(100, Math.max(0, percent))
const round2 = (n: number): number => Math.round(n * 100) / 100

// A time as a percent of the strip of the given day. The day can have 23 or 25 hours, so it uses real time.
export function stripPercent(time: number, day: number): number {
  const base = new Date(dayStart(day))
  const from = new Date(base.getFullYear(), base.getMonth(), base.getDate(), STRIP_FROM_HOUR).getTime()
  const to = addDays(dayStart(day), 1)
  return round2(clamp((time - from) / (to - from) * 100))
}

export interface StripBlock {
  id: string
  taskId: string
  start: number
  end: number
  // Left edge and width, in percent of the strip.
  left: number
  width: number
  bad: boolean
}

export interface TodayStrip {
  day: number
  // The net points of today, the same number as the pill of Daily.
  net: number
  // The Now line, in percent of the strip.
  now: number
  blocks: StripBlock[]
}

export function todayStrip(points: readonly Tap[], now: number): TodayStrip {
  const day = dayStart(now)
  const blocks = points
    // d.points keeps undone and deleted taps with a mark. Only counted taps show, like Daily. A chain break is worked out and has no block. Its points still count in the net.
    .filter((tap) => counts(tap) && !tap.chainBreak && dayStart(tap.time) === day)
    .sort((a, b) => a.time - b.time || compareIds(a.id, b.id))
    .map((tap) => {
      const end = tapEnd(tap)
      const left = stripPercent(tap.time, day)
      return { id: tap.id, taskId: tap.taskId, start: tap.time, end, left, width: round2(Math.max(0, stripPercent(end, day) - left)), bad: tap.value < 0 }
    })
  return { day, net: dailyPoints(points).get(day)?.net ?? 0, now: stripPercent(now, day), blocks }
}

export interface WeekCell {
  day: number
  key: string
  // 0 for a day with no taps in this round.
  net: number
  taps: number
  today: boolean
  future: boolean
  row: DayPoints | undefined
}

// The seven days of the week of today, Monday first (Q-A 20.2).
export function weekCells(points: readonly Tap[], now: number): WeekCell[] {
  const today = dayStart(now)
  const days = dailyPoints(points)
  const start = weekStart(now)
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i)
    const row = days.get(day)
    return { day, key: dateKey(day), net: row?.net ?? 0, taps: row?.taps.filter((t) => !t.chainBreak).length ?? 0, today: day === today, future: day > today, row }
  })
}

export interface MiniStats {
  best: number
  tags: { name: string; value: number }[]
  // The largest size of a bar, never 0.
  max: number
}

// The best streak and the tags with the most points of the round. Same sort as "By tag" of Stats.
export function miniStats(s: Snapshot, points: readonly Tap[], now: number, limit = 2): MiniStats {
  const stats = statsData({ ...s, taps: [...points] }, now, "all")
  const tags = [...stats.byTag]
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, value]) => ({ name, value }))
  return { best: stats.best, tags, max: Math.max(1, ...tags.map((t) => Math.abs(t.value))) }
}
