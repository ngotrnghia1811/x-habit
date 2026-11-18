import { signed } from "../data/format"
import type { Task, TaskState } from "../data/types"
import { esc, ic } from "./icons"
import { matchesTag, tagBadges, tagChips } from "./tags"
import type { ViewData } from "./view-state"

// The Tasks tab: New task, the filter with counts, the tag chips, and the rows
// with a drag grip. Tap a row to edit it (README.md, Tasks tab).

const FILTERS: [TaskState, string][] = [
  ["active", "Active"],
  ["hidden", "Hidden"],
  ["archived", "Archived"],
  ["deleted", "Deleted"],
]

function pathOf(v: ViewData, t: Task): string {
  const names: string[] = []
  let at = t.parentId ? v.d.byId.get(t.parentId) : undefined
  while (at && names.length < 20) {
    names.unshift(at.name)
    at = at.parentId ? v.d.byId.get(at.parentId) : undefined
  }
  return names.join(" \u203a ")
}

function trow(v: ViewData, t: Task, depth: number, withPath: boolean): string {
  const kids = (v.d.kids.get(t.id) ?? []).some((k) => k.state === "active")
  // A task with no value is a group too, so a row can drop into it.
  const group = kids || t.value === null
  const path = withPath && t.parentId ? `${esc(pathOf(v, t))} ` : ""
  const value =
    t.value !== null ? `<span class="vt${t.value < 0 ? " n" : ""}">${signed(t.value)}</span>` : '<span class="vt mu">group</span>'
  return `<div class="trow${group ? " g" : ""}" data-act="edit" data-id="${t.id}" data-name="${esc(t.name)}" data-depth="${depth}" style="--d:${depth};--c:${t.color}">
<span class="grip" data-testid="grip" title="Drag to reorder" aria-label="Drag ${esc(t.name)}">${ic("grip", 18)}</span><span class="ico">${ic(t.icon, 17)}</span><span class="nm"><b>${esc(t.name)}</b><small>${path}${tagBadges(v.s.tags, t.tags)}</small></span>${value}<button class="pen" data-act="edit" aria-label="Edit ${esc(t.name)}">${ic("edit", 16)}</button></div>`
}

// canText: the Mac layout shows the List/Text switch (Q-A 17.8). The phone has the List only.
export function tasksTab(v: ViewData, canText = false): string {
  const { ui, s, d } = v
  const count = (st: TaskState): number => s.tasks.filter((t) => t.state === st && !t.oneOff).length
  const seg = FILTERS.map(
    ([st, label]) => `<button data-act="filter" data-v="${st}" aria-pressed="${ui.filter === st}">${label} <em>${count(st)}</em></button>`,
  ).join("")
  let rows = ""
  if (ui.filter === "active") {
    const walk = (parentId: string | null, depth: number): void => {
      for (const t of d.kids.get(parentId) ?? []) {
        if (t.state !== "active") continue
        if (matchesTag(d, t, ui.tag)) rows += trow(v, t, depth, false)
        walk(t.id, depth + 1)
      }
    }
    walk(null, 0)
  } else {
    for (const t of s.tasks) if (t.state === ui.filter && !t.oneOff && matchesTag(d, t, ui.tag)) rows += trow(v, t, 0, true)
  }
  const view = canText ? `<div class="seg" role="group" aria-label="Tasks view" data-testid="tasks-view"><button data-act="tasks-view" data-v="list" aria-pressed="true" data-testid="tasks-view-list">List</button><button data-act="tasks-view" data-v="text" aria-pressed="false" data-testid="tasks-view-text">Text</button></div>` : ""
  return `<div class="th"><h2>Tasks</h2>${view}<button class="btn" data-act="addtask">${ic("plus", 18)} New task</button></div>
<div class="seg full" role="group" aria-label="Show tasks" data-testid="filter">${seg}</div>${tagChips(s.tags, ui.tag)}
<div class="list" data-testid="task-list">${rows || '<p class="empty">Nothing here.</p>'}</div>
<p class="hint">${ic("grip", 14)} Drag the grip to reorder a row or to move it into a group. Tap a row to edit it.</p>`
}
