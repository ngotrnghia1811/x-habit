import { chainText } from "../data/chain"
import { fillPercent } from "../data/derive"
import { currentTimer, focusStats, focusText } from "../data/focus"
import { fmt, signed } from "../data/format"
import type { Task, Timer } from "../data/types"
import { focusStrip } from "./focus-strip"
import { esc, ibtn, ic } from "./icons"
import { matchesTag, tagChips } from "./tags"
import type { ViewData } from "./view-state"

// Main, layout A (List) of docs/mockup.html: the header card with the total
// bar, the tag chips and the task tree with value buttons.

function header(v: ViewData): { html: string; pct: number } {
  const { d, s } = v
  const goal = d.goal
  const pct = fillPercent(d.total, d.scale)
  const from = v.ui.lastPct ?? pct
  let ticks = ""
  for (let i = 1; i < 10; i++) ticks += `<i class="tick${i === 5 ? " h" : ""}" style="left:${i * 10}%"></i>`
  const stages = s.settings.barZoom
    ? [goal / 100, goal / 10, goal].map((x) => `<b class="${x === d.scale ? "on" : ""}">${fmt(x)}</b>`).join("\u203a")
    : ""
  const round = d.round?.number ?? 1
  const done = d.total >= goal
  const html = `<div class="hd"><div class="header-line">
  <div class="top"><span class="pill rd" data-testid="round">${ic("trophy", 14)} Round ${round}</span><span class="pill fl" data-testid="streak" title="Days in a row with a good tap">${ic("flame", 14)} ${d.streak} day streak</span><span class="sp"></span>
    <span class="header-actions"><button class="ib t-ac" data-act="undo" data-testid="undo" title="Undo (Cmd+Z)" aria-label="Undo" ${v.canUndo ? "" : "disabled"}>${ic("undo")}</button><button class="ib t-ac" data-act="redo" data-testid="redo" title="Redo (Shift+Cmd+Z)" aria-label="Redo" ${v.canRedo ? "" : "disabled"}>${ic("redo")}</button><button class="ib t-pu phone-settings" data-act="settings" aria-label="Settings" title="Settings">${ic("cog")}</button></span></div>
  <div class="tot"><b class="${d.total < 0 ? "neg" : ""}" data-testid="total">${fmt(d.total)}</b><span>/ ${fmt(goal)}</span><span class="sp"></span><span class="pill ${d.today < 0 ? "neg" : "pos"}" data-testid="today">${signed(d.today)} today</span></div>
   <div class="header-progress"><div class="bar" role="img" aria-label="${fmt(d.total)} of ${fmt(d.scale)}"><div class="fill${done ? " done" : ""}" data-testid="fill" data-to="${pct}" style="width:${from}%"></div>${ticks}</div>
   <div class="scale"><span>0</span><span class="stages">${stages}</span><span data-testid="scale">${fmt(d.scale)}</span></div></div></div>
  ${done ? `<div class="banner" data-testid="banner">${ic("trophy", 18)}<span class="sp">Goal reached!</span>${ibtn("newround-now", "flag", `Start round ${round + 1}`, { tone: "ok" })}</div>` : ""}
</div>`
  return { html, pct }
}

// "🔗 4 days" or "🔗 3, 11h left" when the task has a chain of two links (Q-A 22.2).
function chain(v: ViewData, t: Task, testid: string): string {
  const text = chainText(v.d.chains.get(t.id), Date.now())
  return text ? `<span class="chn" data-testid="${testid}" title="Chain">${text}</span>` : ""
}

function meta(v: ViewData, t: Task): string {
  const info = v.d.info.get(t.id)
  if (!info) return ""
  const parts = [`<span class="${info.subtotal < 0 ? "neg" : ""}">${fmt(info.subtotal)} this round</span>`]
  if (info.todayCount) parts.push(`${info.todayCount}\u00d7 today`)
  if (info.clean !== null && info.clean > 0) {
    parts.push(`<span class="cln" data-testid="clean">${ic("shield", 12)} ${info.clean} ${info.clean === 1 ? "day" : "days"} clean</span>`)
  } else if (info.streak > 0) {
    parts.push(`<span class="stk" data-testid="task-streak" title="Days in a row">${ic("flame", 12)} ${info.streak}</span>`)
  }
  const link = chain(v, t, "chain-text-small")
  if (link) parts.push(link)
  return parts.join(" \u00b7 ")
}

// The task bar: a thin bar in the task color with "120 / 500" (Q-A 3.5).
function taskBar(v: ViewData, t: Task): string {
  if (t.goal === null || t.goal <= 0) return ""
  const sub = v.d.info.get(t.id)?.subtotal ?? 0
  return `<span class="tkb" data-testid="task-bar"><span class="tkt"><i style="width:${fillPercent(sub, t.goal)}%"></i></span><em>${fmt(sub)} / ${fmt(t.goal)}</em></span>`
}

// The Focus cell: today's focus minutes (Mac only) and the ⏱ button (Q-A 15.1).
function focusCell(t: Task, timer: Timer | null, minutes: number): string {
  const on = timer?.taskId === t.id
  const btn = t.value !== null
    ? `<button class="tb${on ? " on" : ""}" data-act="focus-start" data-testid="timer-button" aria-pressed="${on}" aria-label="${on ? "Pause or resume the timer of" : "Start a focus block for"} ${esc(t.name)}" title="${on ? "Pause or resume" : "Start focus"}">${ic("timer", 18)}</button>`
    : ""
  return `<span class="row-focus"><span class="focus-min${minutes ? "" : " mu"}" data-testid="focus-min">${focusText(minutes)}</span>${btn}</span>`
}

function row(v: ViewData, t: Task, depth: number, group: boolean, open: boolean, timer: Timer | null, minutes: number): string {
  const info = v.d.info.get(t.id)
  const streak = info && info.clean !== null
    ? `<span class="${info.clean ? "cln" : "mu"}">${ic("shield", 12)} ${info.clean} ${info.clean === 1 ? "day" : "days"} clean</span>`
    : `<span class="${info?.streak ? "stk" : "mu"}">${ic("flame", 12)} ${info?.streak ?? 0} ${info?.streak === 1 ? "day" : "days"}</span>`
  const btn =
    t.value !== null
      ? `<button class="vb${t.value < 0 ? " n" : ""}" data-act="tap" aria-label="Add ${signed(t.value)} for ${esc(t.name)}">${signed(t.value)}</button>`
      : ""
  return `<div class="row${group ? " g" : ""}${group && open ? " open" : ""}${timer?.taskId === t.id ? " focus-on" : ""}" data-id="${t.id}" data-name="${esc(t.name)}" data-depth="${depth}" ${group ? 'data-act="toggle"' : ""} style="--d:${depth};--c:${t.color}">
 <span class="chv" ${group ? `role="button" tabindex="0" data-act="toggle" aria-label="${open ? "Collapse" : "Expand"} ${esc(t.name)}" aria-expanded="${open}"` : ""}>${group ? ic("chev", 16) : ""}</span><span class="ico">${ic(t.icon, 18)}</span><span class="nm"><b title="${esc(t.name)}">${esc(t.name)}</b><small>${meta(v, t)}</small><span class="row-progress"><span class="desktop-streak">${streak}${chain(v, t, "chain-text")}</span>${taskBar(v, t)}</span></span>${btn}<span class="row-subtotal ${(info?.subtotal ?? 0) < 0 ? "neg" : ""}">${fmt(info?.subtotal ?? 0)}</span><span class="row-actions"><button class="pen" data-act="edit" aria-label="Edit ${esc(t.name)}" title="Edit">${ic("edit", 16)}</button><button class="pen" data-act="row-menu" aria-label="Actions for ${esc(t.name)}" aria-haspopup="menu" title="Task actions">${ic("more", 16)}</button></span>${focusCell(t, timer, minutes)}</div>`
}

export function mainTab(v: ViewData, now = Date.now()): { html: string; pct: number } {
  const h = header(v)
  const { d, ui } = v
  const timer = currentTimer(v.s.timers ?? [])
  const today = focusStats(v.s.focus ?? [], v.s.tasks, now).todayByTask
  const visible = (t: Task): boolean => t.state === "active" && matchesTag(d, t, ui.tag)
  const out: string[] = []
  const walk = (parentId: string | null, depth: number): void => {
    for (const t of d.kids.get(parentId) ?? []) {
      if (!visible(t)) continue
      const kids = (d.kids.get(t.id) ?? []).filter(visible)
      const group = kids.length > 0
      const open = !ui.closed.has(t.id)
      out.push(row(v, t, depth, group, open, timer, today.get(t.id) ?? 0))
      if (group && open) walk(t.id, depth + 1)
    }
  }
  walk(null, 0)
  const anyActive = v.s.tasks.some((t) => t.state === "active" && !t.oneOff)
  const body = anyActive
    ? out.join("") || '<p class="empty">No task with this tag.</p>'
    : `<div class="empty" data-testid="empty"><p>No tasks yet. Add the first habit that you want to count.</p>${ibtn("addtask", "plus", "New task", { tone: "ac" })}</div>`
  const strip = focusStrip(timer, d.byId, v.s.settings, now)
  return { html: `<div class="main-workspace">${h.html}${strip}${tagChips(v.s.tags, ui.tag)}<div class="main-table-scroll"><div class="list main-list"><div class="main-table-head" aria-hidden="true"><span>Name</span><span>Value</span><span>This round</span><span>Streak / goal</span><span>Actions</span><span>Focus</span></div>${body}</div></div></div>`, pct: h.pct }
}
