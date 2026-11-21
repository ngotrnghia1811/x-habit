import { doneToday, leftCount, pendingView, repeatedChoices } from "../data/pending"
import { signed } from "../data/format"
import type { PendingGroup, Task } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

// "docked": the right panel of the Mac. "float": the floating Mac panel. "phone": the floating phone panel (Q-A 40.3).
// One row is one line: the group header above it names the parent, so the row shows the name only (Q-A 20.7).
// A drag logs a tap at a Daily hour (Q-A 23.2): any part of the row with a mouse (Q-A 40.2), a hold with a finger.
// A drag inside the panel moves a row among its siblings, and a drag of a group header swaps the groups (Q-A 30.5).
export type PanelMode = "docked" | "float" | "phone"
// The one-off row that is open for editing: its name and value stay as the user types (Q-A 26.5).
export interface OneOffEdit { id: string; name: string; value: string }

// The fold keys: "repeated", "oneoff" and "r:<parent path>" for a group inside Repeated tasks (Q-A 21.4).
const fold = (key: string, title: string, count: number, folds: ReadonlySet<string>, sub = false): string => {
  const open = !folds.has(key)
  return `<button type="button" class="pending-fold${sub ? " sub" : ""}${open ? " open" : ""}" data-act="pending-fold" data-v="${esc(key)}" aria-expanded="${open}"${sub ? "" : ' title="Click to fold. Drag onto the other group to swap them."'}>${ic("chev", 14)}<span>${esc(title)}</span><small>${count}</small></button>`
}

const value = (task: Task): string => `<b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b>`

export function pendingPanel(v: ViewData, now: number, mode: PanelMode, folds: ReadonlySet<string>, draft: string, edit: OneOffEdit | null = null): string {
  const done = doneToday(v.s, now)
  const choices = repeatedChoices(v.s)
  const { groups: order, oneOffs, sections } = pendingView(v.s)
  const dragTip = "Drag the row to a Daily hour, or to a new place here. Right-click for the menu. On the phone, hold the row."
  const repeatedRow = ({ task, path }: typeof choices[number], section: string): string => {
    const count = done.get(task.id) ?? 0
    return `<div class="pending-row" data-task-id="${esc(task.id)}" data-section="${esc(section)}" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(path)} to a Daily hour or a new place" title="${dragTip}">${ic("grip", 18)}</button><span class="nm"><b title="${esc(path)}">${esc(task.name)}</b></span>${count > 0 ? `<em class="pending-count" title="Done today" aria-label="Done ${count} today">✓ ${count}</em>` : ""}${value(task)}</div></div>`
  }
  const oneOffRow = (task: Task): string => {
    if (edit?.id === task.id) {
      return `<div class="pending-row editing" data-task-id="${esc(task.id)}" data-section="oneoff" data-one-off="true" style="--c:${esc(task.color)}"><form class="pending-edit" data-testid="pending-edit-form" data-id="${esc(task.id)}"><input class="inp" data-f="oo-name" data-testid="pending-edit-name" aria-label="One-off name" value="${esc(edit.name)}" autocomplete="off"><input class="inp oo-value" data-f="oo-value" data-testid="pending-edit-value" aria-label="One-off value" inputmode="numeric" value="${esc(edit.value)}" autocomplete="off">${ibtn("", "tick", "Save", { type: "submit", tone: "ok", testid: "pending-save" })}${ibtn("pending-edit-cancel", "x", "Cancel", { testid: "pending-edit-cancel" })}</form></div>`
    }
    return `<div class="pending-row" data-task-id="${esc(task.id)}" data-section="oneoff" data-one-off="true" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(task.name)} to a Daily hour or a new place" title="${dragTip}">${ic("grip", 18)}</button><span class="nm"><b title="${esc(task.name)}">${esc(task.name)}</b></span>${value(task)}${ibtn("pending-edit", "edit", `Edit ${task.name}`, { id: task.id, tone: "ac", cls: "pending-edit-btn" })}${ibtn("pending-done", "tick", `Done ${task.name}`, { id: task.id, tone: "ok", cls: "pending-done" })}</div></div>`
  }
  const mover = mode === "docked"
    ? ibtn("pending-float", "float", "Float the pending panel", { tone: "ac" })
    : mode === "float" ? ibtn("pending-dock", "dock", "Dock the pending panel at the right", { tone: "ac" }) : ""
  const hint = mode === "phone" ? "Hold a row, then drag it to a Daily hour or a new place." : "Drag a row to a Daily hour or a new place."
  // The floating panels move by the title. The grip icon shows that (Q-A 40.3).
  const moveGrip = mode === "docked" ? "" : `<span class="float-grip" aria-hidden="true">${ic("grip", 16)}</span>`
  const repeatedOpen = !folds.has("repeated")
  const body = sections.map(({ key: section, title, rows }) => {
    const key = `r:${title}`
    return `<section class="pending-sub">${fold(key, title, rows.length, folds, true)}${folds.has(key) ? "" : rows.map((r) => repeatedRow(r, section)).join("")}</section>`
  }).join("")
  const groupHtml: Record<PendingGroup, string> = {
    repeated: `<section class="pending-group" data-group="repeated">${fold("repeated", "Repeated tasks", choices.length, folds)}${repeatedOpen ? body || '<p class="empty">No task with a value yet.</p>' : ""}</section>`,
    oneoff: `<section class="pending-group" data-group="oneoff">${fold("oneoff", "One-off tasks", oneOffs.length, folds)}${folds.has("oneoff") ? "" : oneOffs.map(oneOffRow).join("") || '<p class="empty">No open one-off task.</p>'}</section>`,
  }
  return `<div class="pending-heading"><h3>${moveGrip}${ic("tasks", 19)} Pending <small>${leftCount(v.s, now)} left</small></h3><span class="pending-tools">${mover}${ibtn("pending-close", "minus", "Fold pending tasks into a square", { tone: "warn", testid: "pending-fold-square" })}</span></div>`
    + `<form class="pending-add" data-testid="pending-add"><input class="inp" data-f="oneoff" aria-label="New one-off task" placeholder="One-off task, for example Call bank +10" autocomplete="off" value="${esc(draft)}">${ibtn("", "plus", "Add one-off task", { type: "submit", tone: "ok", testid: "pending-add-btn" })}</form>`
    + `<p class="scope-note">${hint} A drop logs a tap at that time.</p>`
    + `<div class="pending-groups">${order.map((g) => groupHtml[g]).join("")}</div>`
}
