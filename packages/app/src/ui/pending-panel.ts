import { BANDS, minuteText, pendingChoices, planLabel, snapMinute, todayPlans } from "../data/plans"
import { dateKey } from "../data/stats"
import { signed } from "../data/format"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

export interface PlanMenu { taskId: string; date: string; time: string }
export function pendingPanel(v: ViewData, now: number, menu: PlanMenu | null): string {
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
    return `<div class="pending-row" data-task-id="${esc(task.id)}" style="--c:${esc(task.color)}"><div class="pending-task"><button class="pen pending-drag" data-drag-task="${esc(task.id)}" aria-label="Drag ${esc(path)} to plan" title="Drag to a Day time or band">${ic("grip", 18)}</button><span class="nm"><b title="${esc(path)}">${esc(task.name)}</b><small>${plan ? esc(planLabel(plan)) : esc(path)}</small></span><b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b></div><div class="pending-actions">${plan ? `<button class="btn ghost" data-act="plan-done" data-id="${esc(plan.id)}">Done</button><button class="ib" data-act="plan-remove" data-id="${esc(plan.id)}" aria-label="Remove plan for ${esc(path)}">${ic("close", 16)}</button>` : ""}<button class="btn ghost" data-act="plan-menu" data-id="${esc(task.id)}" aria-expanded="${menu?.taskId === task.id}">${plan ? "Move" : "Plan"}</button></div>${menu?.taskId === task.id ? `<form class="plan-menu" data-date="${esc(menu.date)}" data-task-id="${esc(task.id)}"><label>Time today<input class="inp" type="time" step="900" required data-f="plan-time" value="${esc(menu.time)}"></label><button class="btn" type="submit">Set time</button><div class="plan-bands">${[{ id: "now", label: "Now" }, ...BANDS].map((b) => `<button class="btn ghost" type="button" data-act="plan-target" data-id="${esc(task.id)}" data-v="${b.id}">${b.label}</button>`).join("")}</div><button class="btn ghost" type="button" data-act="plan-cancel">Cancel</button></form>` : ""}</div>`
  }
  return `<div class="pending-heading"><h3>${ic("tasks", 19)} Pending <small>${choices.length}</small></h3><button class="ib" data-act="pending-close" aria-label="Close pending tasks">${ic("close", 18)}</button></div><p class="scope-note">Today · No effective tap yet. Planning adds no points.</p><div class="pending-groups">${plans.length ? `<section><h4>Planned</h4>${plans.map((p) => choices.find((c) => c.task.id === p.taskId)).filter((c): c is typeof choices[number] => Boolean(c)).map(row).join("")}</section>` : ""}${[...groups].map(([name, rows]) => `<section><h4>${esc(name)}</h4>${rows.map(row).join("")}</section>`).join("")}${choices.length ? "" : '<p class="empty">All tappable tasks have a tap today.</p>'}</div>`
}
export function newPlanMenu(taskId: string, now: number): PlanMenu {
  const d = new Date(now)
  return { taskId, date: dateKey(now), time: minuteText(snapMinute(d.getHours() * 60 + d.getMinutes())) }
}
