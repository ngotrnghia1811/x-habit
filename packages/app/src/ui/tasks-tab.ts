import { signed } from "../data/format"
import type { Task, TaskState } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import { openOneOffs } from "../data/pending"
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

// The List/Table switch of the Mac. The Table (ui/task-table.ts) draws the same one.
export const viewSwitch = (now: "list" | "table"): string => `<span class="ibg" role="group" aria-label="Tasks view" data-testid="tasks-view">${ibtn("tasks-view", "list", "List", { v: "list", pressed: now === "list", testid: "tasks-view-list", tone: "ac" })}${ibtn("tasks-view", "table", "Table", { v: "table", pressed: now === "table", testid: "tasks-view-table", tone: "ac" })}</span>`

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
<span class="grip" data-testid="grip" title="Drag to reorder" aria-label="Drag ${esc(t.name)}">${ic("grip", 18)}</span><span class="ico">${ic(t.icon, 17)}</span><span class="nm"><b>${esc(t.name)}</b><small>${path}${tagBadges(v.s.tags, t.tags)}</small></span>${value}${ibtn("edit", "edit", `Edit ${t.name}`, { tone: "ac", cls: "pen" })}</div>`
}

// The open one-off tasks (Q-A 26.5). The same ones as Pending. A row opens the same Edit panel.
// There is no grip: a one-off never turns into a repeated task, so it has no place in the tree.
// The header always shows, with a small plus that adds a one-off task and opens its Edit panel (Q-A 30.4).
function oneOffGroup(v: ViewData): string {
  const open = openOneOffs(v.s)
  const rows = open.map((t) => {
    const value = t.value !== null ? `<span class="vt${t.value < 0 ? " n" : ""}">${signed(t.value)}</span>` : ""
    return `<div class="trow oneoff" data-act="edit" data-id="${esc(t.id)}" data-name="${esc(t.name)}" data-depth="1" data-testid="oneoff-row" style="--d:1;--c:${esc(t.color)}"><span class="ico">${ic(t.icon, 17)}</span><span class="nm"><b>${esc(t.name)}</b></span>${value}${ibtn("edit", "edit", `Edit ${t.name}`, { tone: "ac", cls: "pen" })}</div>`
  }).join("")
  return `<div class="trow g oneoff-head" data-testid="oneoff-group" data-depth="0" style="--d:0;--c:var(--ac)"><span class="ico">${ic("spark", 17)}</span><span class="nm"><b>One-off tasks (${open.length})</b><small>Open ones. They are in Pending too.</small></span>${ibtn("addoneoff", "plus", "Add a one-off task", { tone: "ok", testid: "oneoff-add" })}</div>${rows}`
}

// canTable: the Mac layout shows the List/Table switch (Q-A 30.6). The phone has the List only.
export function tasksTab(v: ViewData, canTable = false): string {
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
    // WHY only without a tag filter: a one-off has no tags (Q-A 26.5).
    if (ui.tag === "all") rows += oneOffGroup(v)
  } else {
    for (const t of s.tasks) if (t.state === ui.filter && !t.oneOff && matchesTag(d, t, ui.tag)) rows += trow(v, t, 0, true)
  }
  const view = canTable ? viewSwitch("list") : ""
  return `<div class="th"><span class="sp"></span>${view}${ibtn("addtask", "plus", "New task", { tone: "ok" })}</div>
<div class="seg full" role="group" aria-label="Show tasks" data-testid="filter">${seg}</div>${tagChips(s.tags, ui.tag)}
<div class="list" data-testid="task-list">${rows || '<p class="empty">Nothing here.</p>'}</div>
<p class="hint">${ic("grip", 14)} Drag the grip to reorder a row or to move it into a group. Tap a row to edit it.</p>`
}
