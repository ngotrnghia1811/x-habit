import type { PendingGroup, PendingOrder, Task } from "./types"

// The Pending order (Q-A 30.5). Pure rules, no DOM and no document.
// The order is stored in the shared map "pending": the key "groups" holds the two groups,
// and the key "rows:<section>" holds the task ids of one section.

export const DEFAULT_GROUPS: readonly PendingGroup[] = ["oneoff", "repeated"]
export const EMPTY_ORDER: PendingOrder = { groups: [...DEFAULT_GROUPS], rows: {} }

// A one-off task has its own section. A repeated task sits in the section of its parent.
export const sectionOf = (t: Pick<Task, "oneOff" | "parentId">): string => (t.oneOff ? "oneoff" : `p:${t.parentId ?? "root"}`)

const isGroup = (x: unknown): x is PendingGroup => x === "oneoff" || x === "repeated"

// A saved list of groups counts only when it holds each group once. Anything else gives the default.
export function cleanGroups(saved: unknown): PendingGroup[] {
  if (!Array.isArray(saved) || saved.length !== 2 || !saved.every(isGroup) || saved[0] === saved[1]) return [...DEFAULT_GROUPS]
  return [...saved]
}

export function cleanIds(saved: unknown): string[] {
  return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : []
}

// The saved ids that are still shown come first, in the saved order. Every other row follows in its default order.
// A new task has no saved place, so it goes to the end of its section.
export function orderRows<T extends { id: string }>(rows: readonly T[], saved: readonly string[] | undefined): T[] {
  if (!saved || saved.length === 0) return [...rows]
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out: T[] = []
  for (const id of saved) {
    const row = byId.get(id)
    if (row) {
      out.push(row)
      byId.delete(id)
    }
  }
  for (const r of rows) if (byId.has(r.id)) out.push(r)
  return out
}

// Put `id` before or after `targetId` among the ids that the section shows now.
// null: the move is refused or changes nothing.
export function moveRow(shown: readonly string[], id: string, targetId: string, place: "before" | "after"): string[] | null {
  if (id === targetId || !shown.includes(id) || !shown.includes(targetId)) return null
  const rest = shown.filter((x) => x !== id)
  const at = rest.indexOf(targetId) + (place === "after" ? 1 : 0)
  const next = [...rest.slice(0, at), id, ...rest.slice(at)]
  return next.every((x, i) => x === shown[i]) ? null : next
}

// Drag a group header onto the other group: the two groups swap.
export function swapGroups(groups: readonly PendingGroup[], from: PendingGroup, to: PendingGroup): PendingGroup[] | null {
  if (from === to || !groups.includes(from) || !groups.includes(to)) return null
  return [groups[1] as PendingGroup, groups[0] as PendingGroup]
}
