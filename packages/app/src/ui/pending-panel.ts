import { pendingChoices, planLabel, todayPlans } from "../data/plans"
import { signed } from "../data/format"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// "docked": the right panel of the Mac. "float": the floating Mac panel. "sheet": the phone sheet.
// Planning is by drag only (Q-A 17.7): the grip with a mouse, a long press with a finger.
export type PanelMode = "docked" | "float" | "sheet"

export function pendingPanel(v: ViewData, now: number, mode: PanelMode): string {
  const choices = pendingChoices(v.s, now)
  const plans = todayPlans(v.s, now)
  const planned = new Map(plans.map((p) => [p.taskId, p]))
  const groups = new Map<string, typeof choices>()
  for (const choice of choices) {
    if (planned.has(choice.task.id)) continue
    const parent = choice.path.split(" / ").slice(0, -1).join(" / ") || "Tasks"
    groups.set(parent, [...(groups.get(parent) ?? []), choice])
  }
  const row = (choice: typeof choices[number]): string => {
    const { task, path } = choice
    const plan = planned.get(task.id)
    return `<div class="pending-row" data-task-id="${esc(task.id)}" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(path)} to plan" title="Drag to a Day time or band. On the phone, press and hold the row.">${ic("grip", 18)}</button><span class="nm"><b title="${esc(path)}">${esc(task.name)}</b><small>${plan ? esc(planLabel(plan)) : esc(path)}</small></span><b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b></div>${plan ? `<div class="pending-actions"><button class="btn ghost" data-act="plan-done" data-id="${esc(plan.id)}">Done</button><button class="ib" data-act="plan-remove" data-id="${esc(plan.id)}" aria-label="Remove plan for ${esc(path)}">${ic("close", 16)}</button></div>` : ""}</div>`
  }
  const mover = mode === "docked"
    ? `<button class="ib" data-act="pending-float" aria-label="Float the pending panel" title="Float">${ic("float", 18)}</button>`
    : mode === "float" ? `<button class="ib" data-act="pending-dock" aria-label="Dock the pending panel at the right" title="Dock">${ic("dock", 18)}</button>` : ""
  const hint = mode === "sheet" ? "Press and hold a task, then drag it to a Day time or band." : "Drag the grip to a Day time or band."
  return `<div class="pending-heading"><h3>${ic("tasks", 19)} Pending <small>${choices.length}</small></h3><span class="pending-tools">${mover}<button class="ib" data-act="pending-close" aria-label="Close pending tasks">${ic("close", 18)}</button></span></div><p class="scope-note">Today · No effective tap yet. Planning adds no points. ${hint}</p><div class="pending-groups">${plans.length ? `<section><h4>Planned</h4>${plans.map((p) => choices.find((c) => c.task.id === p.taskId)).filter((c): c is typeof choices[number] => Boolean(c)).map(row).join("")}</section>` : ""}${[...groups].map(([name, rows]) => `<section><h4>${esc(name)}</h4>${rows.map(row).join("")}</section>`).join("")}${choices.length ? "" : '<p class="empty">All tappable tasks have a tap today.</p>'}</div>`
}
