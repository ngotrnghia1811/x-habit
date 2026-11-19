import { taskChoices, type TaskChoice } from "./day"
import { addDays, counts, currentRound, dayStart } from "./derive"
import { dateKey, parseDateKey } from "./stats"
import type { Snapshot, Task } from "./types"

// The Pending panel (Q-A 21.4, Q-A 21.5, Q-A 22.3, Q-A 23.2).
// Repeated tasks are the normal tasks of the Tasks tree. They always stay in Pending.
// A one-off task lives only in Pending. It leaves when it has a tap, and returns after Undo.

export const minuteText = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
export const snapMinute = (minute: number): number => Math.max(0, Math.min(1425, Math.round(minute / 15) * 15))

const SIGNED = /^[+\-\u2212]\d+$/
const toNumber = (token: string): number => Number(token.replace("\u2212", "-"))

// "Call bank +10", "Read", "-5 x". The sign marks the number. A plain number stays in the name.
export function parseOneOff(text: string): { name: string; value: number } | null {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return words[0] && !SIGNED.test(words[0]) ? { name: words[0], value: 0 } : null
  const last = words[words.length - 1] as string
  const first = words[0] as string
  if (SIGNED.test(last)) return { name: words.slice(0, -1).join(" "), value: toNumber(last) }
  if (SIGNED.test(first)) return { name: words.slice(1).join(" "), value: toNumber(first) }
  return { name: words.join(" "), value: 0 }
}

// Every task that can take a tap and is not a one-off. Same rule as Main and the Daily entry.
export const repeatedChoices = (s: Snapshot): TaskChoice[] => taskChoices(s.tasks, "")

const hasTap = (s: Snapshot, id: string): boolean => s.taps.some((t) => t.taskId === id && counts(t))

// A one-off is open until a tap counts. Undo of that tap opens it again.
export function openOneOffs(s: Snapshot): Task[] {
  return s.tasks.filter((t) => t.oneOff === true && t.state === "active" && t.value !== null && !hasTap(s, t.id))
    .sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
}

// The taps of each task today.
export function doneToday(s: Snapshot, now: number): Map<string, number> {
  const start = dayStart(now)
  const end = addDays(start, 1)
  const done = new Map<string, number>()
  for (const t of s.taps) if (counts(t) && t.time >= start && t.time < end) done.set(t.taskId, (done.get(t.taskId) ?? 0) + 1)
  return done
}

// The count at the top of the panel: repeated tasks with no tap today plus open one-offs.
export function leftCount(s: Snapshot, now: number): number {
  const done = doneToday(s, now)
  return repeatedChoices(s).filter((c) => !done.has(c.task.id)).length + openOneOffs(s).length
}

export function canDrop(s: Snapshot, taskId: string): boolean {
  return repeatedChoices(s).some((c) => c.task.id === taskId) || openOneOffs(s).some((t) => t.id === taskId)
}

export type DropCheck = { ok: true; time: number } | { ok: false; reason: string }

// A drop on a Daily hour logs a tap at that time (Q-A 23.2). Today only, never after Now.
// WHY not before the round: such a tap would silently count in an old round.
export function dropCheck(s: Snapshot, date: string, minute: number, now: number): DropCheck {
  if (date !== dateKey(now)) return { ok: false, reason: "Today only" }
  const day = new Date(parseDateKey(date))
  day.setHours(0, minute, 0, 0)
  const time = day.getTime()
  if (time > now) return { ok: false, reason: `After now (${minuteText(new Date(now).getHours() * 60 + new Date(now).getMinutes())})` }
  const round = currentRound(s.rounds)
  if (round && time < round.start) return { ok: false, reason: "Before this round started" }
  return { ok: true, time }
}

// The snapped minute of the day under a point of the ruler. offsetPx counts from the top of the 24 hours.
export function minuteAtOffset(day: number, offsetPx: number, remPx: number, hourRem: number): number {
  const time = new Date(dayStart(day) + Math.max(0, offsetPx) / remPx / hourRem * 3_600_000)
  return snapMinute(time.getHours() * 60 + time.getMinutes())
}

// The snapped end time under a point of the ruler (Q-A 29.2). The end snaps to 15 minutes and can reach 24:00.
export function endAtOffset(day: number, offsetPx: number, remPx: number, hourRem: number): number {
  const start = dayStart(day)
  const minutes = Math.max(0, offsetPx) / remPx / hourRem * 60
  return Math.min(start + Math.round(minutes / 15) * 15 * 60_000, addDays(start, 1))
}
