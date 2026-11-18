import { doneToday, leftCount, openOneOffs, repeatedChoices } from "../data/pending"
import { signed } from "../data/format"
import type { Task } from "../data/types"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// "docked": the right panel of the Mac. "float": the floating Mac panel. "sheet": the phone sheet.
// One row is one line: the group header above it names the parent, so the row shows the name only (Q-A 20.7).
// A drag logs a tap at a Daily hour (Q-A 23.2): the grip with a mouse, a long press with a finger.
export type PanelMode = "docked" | "float" | "sheet"

// The fold keys: "repeated", "oneoff" and "r:<parent path>" for a group inside Repeated tasks (Q-A 21.4).
const fold = (key: string, title: string, count: number, folds: ReadonlySet<string>, sub = false): string => {
  const open = !folds.has(key)
  return `<button type="button" class="pending-fold${sub ? " sub" : ""}${open ? " open" : ""}" data-act="pending-fold" data-v="${esc(key)}" aria-expanded="${open}">${ic("chev", 14)}<span>${esc(title)}</span><small>${count}</small></button>`
}

const value = (task: Task): string => `<b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b>`

export function pendingPanel(v: ViewData, now: number, mode: PanelMode, folds: ReadonlySet<string>, draft: string): string {
  const done = doneToday(v.s, now)
  const choices = repeatedChoices(v.s)
  const oneOffs = openOneOffs(v.s)
  const groups = new Map<string, typeof choices>()
  for (const choice of choices) {
    const parent = choice.path.split(" / ").slice(0, -1).join(" / ") || "Tasks"
    groups.set(parent, [...(groups.get(parent) ?? []), choice])
  }
  const repeatedRow = ({ task, path }: typeof choices[number]): string => {
    const count = done.get(task.id) ?? 0
    return `<div class="pending-row" data-task-id="${esc(task.id)}" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(path)} to a Daily hour" title="Drag to a Daily hour. On the phone, press and hold the row.">${ic("grip", 18)}</button><span class="nm"><b title="${esc(path)}">${esc(task.name)}</b></span>${count > 0 ? `<em class="pending-count" title="Done today" aria-label="Done ${count} today">✓ ${count}</em>` : ""}${value(task)}</div></div>`
  }
  const oneOffRow = (task: Task): string => `<div class="pending-row" data-task-id="${esc(task.id)}" data-one-off="true" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(task.name)} to a Daily hour" title="Drag to a Daily hour. On the phone, press and hold the row.">${ic("grip", 18)}</button><span class="nm"><b title="${esc(task.name)}">${esc(task.name)}</b></span>${value(task)}<button class="btn ghost pending-done" data-act="pending-done" data-id="${esc(task.id)}" aria-label="Done ${esc(task.name)}">Done</button></div></div>`
  const mover = mode === "docked"
    ? `<button class="ib" data-act="pending-float" aria-label="Float the pending panel" title="Float">${ic("float", 18)}</button>`
    : mode === "float" ? `<button class="ib" data-act="pending-dock" aria-label="Dock the pending panel at the right" title="Dock">${ic("dock", 18)}</button>` : ""
  const hint = mode === "sheet" ? "Press and hold a task, then drag it to a Daily hour." : "Drag the grip to a Daily hour."
  const repeatedOpen = !folds.has("repeated")
  const body = [...groups].map(([name, rows]) => {
    const key = `r:${name}`
    return `<section class="pending-sub">${fold(key, name, rows.length, folds, true)}${folds.has(key) ? "" : rows.map(repeatedRow).join("")}</section>`
  }).join("")
  return `<div class="pending-heading"><h3>${ic("tasks", 19)} Pending <small>${leftCount(v.s, now)} left</small></h3><span class="pending-tools">${mover}${mode === "sheet" ? `<button class="ib" data-act="pending-close" aria-label="Close pending tasks">${ic("close", 18)}</button>` : `<button class="ib" data-act="pending-close" data-testid="pending-fold-square" aria-label="Fold pending tasks into a square" title="Fold into a square">${ic("minus", 18)}</button>`}</span></div>`
    + `<form class="pending-add" data-testid="pending-add"><input class="inp" data-f="oneoff" aria-label="New one-off task" placeholder="One-off task, for example Call bank +10" autocomplete="off" value="${esc(draft)}"><button class="btn" type="submit" aria-label="Add one-off task" title="Add">${ic("plus", 18)}</button></form>`
    + `<p class="scope-note">${hint} A drop logs a tap at that time.</p>`
    + `<div class="pending-groups"><section class="pending-group" data-group="repeated">${fold("repeated", "Repeated tasks", choices.length, folds)}${repeatedOpen ? body || '<p class="empty">No task with a value yet.</p>' : ""}</section>`
    + `<section class="pending-group" data-group="oneoff">${fold("oneoff", "One-off tasks", oneOffs.length, folds)}${folds.has("oneoff") ? "" : oneOffs.map(oneOffRow).join("") || '<p class="empty">No open one-off task.</p>'}</section></div>`
}
