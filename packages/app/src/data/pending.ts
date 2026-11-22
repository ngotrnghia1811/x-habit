import { EDIT_DAYS_TEXT, editableDay, taskChoices, type TaskChoice } from "./day"
import { addDays, counts, currentRound, dayStart, sinceRound } from "./derive"
import { cleanGroups, EMPTY_ORDER, orderRows, sectionOf } from "./pending-order"
import { dateKey, parseDateKey } from "./stats"
import type { PendingGroup, Snapshot, Task } from "./types"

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

// What the Pending panel shows, in the saved order (Q-A 30.5). One-off sits above Repeated by default.
// Repeated rows sit in one section for each parent. The sections keep the tree order. The rows of a section follow the saved order.
export interface RepeatedSection { key: string; title: string; rows: TaskChoice[] }
export interface PendingView { groups: PendingGroup[]; oneOffs: Task[]; sections: RepeatedSection[] }
export function pendingView(s: Snapshot): PendingView {
  const order = s.pending ?? EMPTY_ORDER
  const sections = new Map<string, RepeatedSection>()
  for (const choice of repeatedChoices(s)) {
    const key = sectionOf(choice.task)
    const title = choice.path.split(" / ").slice(0, -1).join(" / ") || "Tasks"
    const section = sections.get(key) ?? { key, title, rows: [] }
    section.rows.push(choice)
    sections.set(key, section)
  }
  return {
    groups: cleanGroups(order.groups),
    oneOffs: orderRows(openOneOffs(s), order.rows["oneoff"]),
    sections: [...sections.values()].map((x) => ({ ...x, rows: orderRows(x.rows.map((r) => ({ ...r, id: r.task.id })), order.rows[x.key]) })),
  }
}

// The task ids that one section shows now, top to bottom.
export function shownIds(s: Snapshot, section: string): string[] {
  const v = pendingView(s)
  return section === "oneoff" ? v.oneOffs.map((t) => t.id) : (v.sections.find((x) => x.key === section)?.rows ?? []).map((r) => r.task.id)
}

// The taps of each task today.
// Only the current round counts (Q-A 40.7): a tap before its start does not mark a task as done today.
export function doneToday(s: Snapshot, now: number): Map<string, number> {
  const start = dayStart(now)
  const end = addDays(start, 1)
  const done = new Map<string, number>()
  for (const t of sinceRound(s.rounds, s.taps, (x) => x.time)) if (counts(t) && t.time >= start && t.time < end) done.set(t.taskId, (done.get(t.taskId) ?? 0) + 1)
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

// A drop on a Daily hour logs a tap at that time (Q-A 23.2). Yesterday and today, never after Now (Q-A 30.7).
// WHY not before the round: such a tap would silently count in an old round.
export function dropCheck(s: Snapshot, date: string, minute: number, now: number): DropCheck {
  if (!editableDay(parseDateKey(date), now)) return { ok: false, reason: EDIT_DAYS_TEXT }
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
