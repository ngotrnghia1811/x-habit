import { addDays, dayStart, sinceRound } from "../data/derive"
import { focusStats, focusText } from "../data/focus"
import { fmt, shortDate, signed } from "../data/format"
import { dailyPoints, dateKey, filterLog, pointBins, roundHistory, statsData, weekStart, type DayPoints, type PointBin } from "../data/stats"
import type { LogEntry, LogKind, Tap } from "../data/types"
import { clockTime, dayText, fullDate } from "./calendar-tab"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

// The "plan" row is old data (Q-A 22.3). The filter shows it only while the log holds such rows.
const ACTIONS: [LogKind, string][] = [["tap", "Tap"], ["undo", "Undo"], ["redo", "Redo"], ["tap-delete", "Delete tap"], ["tap-move", "Move tap"], ["tap-end", "Change end"], ["hide", "Hide"], ["archive", "Archive"], ["delete", "Delete task"], ["restore", "Restore"], ["add", "Add"], ["edit", "Edit"], ["move", "Move"], ["round", "New round"], ["goal", "Goal"], ["setting", "Setting"], ["plan", "Plan"], ["focus", "Focus"]]

function chart(bins: PointBin[]): string {
  const width = 600, height = 180, top = 24, bottom = 148
  const positive = Math.max(1, ...bins.map((b) => b.positive))
  const negative = Math.max(0, ...bins.map((b) => b.negative))
  const scale = (bottom - top) / (positive + negative)
  const zero = top + positive * scale
  const step = (width - 44) / bins.length
  const bars = bins.map((b, i) => {
    const x = 40 + i * step
    const label = `${fullDate(b.start)} to ${fullDate(addDays(b.end, -1))}: ${signed(b.net)} net, +${fmt(b.positive)} good, −${fmt(b.negative)} bad`
    const stride = bins.length === 30 ? 7 : bins.length === 12 ? 3 : 1
    const tick = (i % stride === 0 && i < bins.length - (stride > 1 ? 3 : 0)) || i === bins.length - 1
    return `<g><title>${esc(label)}</title><rect class="chart-positive" x="${x}" y="${zero - b.positive * scale}" width="${step * .7}" height="${b.positive * scale}" rx="2"/><rect class="chart-negative" x="${x}" y="${zero}" width="${step * .7}" height="${b.negative * scale}" rx="2"/>${tick ? `<text x="${x}" y="173" text-anchor="${i === bins.length - 1 ? "end" : "start"}">${shortDate(b.start)}</text>` : ""}</g>`
  }).join("")
  return `<svg class="points-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Good points above zero. Bad points below zero."><text x="0" y="15">+${fmt(positive)}</text>${negative ? `<text x="0" y="159">−${fmt(negative)}</text>` : ""}${bars}<line class="zero-line" data-testid="chart-zero" x1="36" x2="600" y1="${zero}" y2="${zero}"/><text x="2" y="${zero - 4}">0</text></svg>
  <details class="chart-values"><summary>Point values</summary><div class="chart-value-list">${bins.map((b) => `<span>${shortDate(b.start)}: <b>${signed(b.net)}</b> <small class="mu">(+${fmt(b.positive)} / −${fmt(b.negative)})</small></span>`).join("")}</div></details>`
}

function heatmap(days: ReadonlyMap<number, DayPoints>, now: number): string {
  const today = dayStart(now)
  const start = addDays(weekStart(now), -20 * 7)
  const cells = Array.from({ length: 147 }, (_, i) => {
    const day = addDays(start, i)
    if (day > today) return '<span class="heat-cell future" aria-hidden="true"></span>'
    const row = days.get(day)
    const state = !row ? "empty-day" : row.net < 0 ? "negative-day" : row.net === 0 ? "zero-day" : "positive-day"
    return `<span class="heat-cell ${state}" role="img" data-date="${dateKey(day)}" title="${esc(dayText(day, row))}" aria-label="${esc(dayText(day, row))}">${row?.good ? ic("flame", 11) : ""}</span>`
  }).join("")
  return `<div class="heat-scroll" tabindex="0" aria-label="Activity dates"><div class="heat-grid">${cells}</div></div><p class="scope-note heat-legend"><span class="pos">● Positive</span><span class="neg">● Negative</span><span>◉ Zero</span><span>○ Empty</span><span class="stk">${ic("flame", 13)} Good tap</span></p><p class="scope-note">${shortDate(start)} to ${shortDate(today)} · Flames count good taps, not net points.</p>`
}

function breakdown(values: ReadonlyMap<string, number>, label: (id: string) => string, testId: string): string {
  const rows = [...values].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]))
  const max = Math.max(1, ...rows.map(([, value]) => Math.abs(value)))
  return rows.map(([id, value]) => `<div class="breakdown" data-testid="${testId}" data-key="${esc(id)}"><span class="break-name">${esc(label(id))}</span><span class="break-track"><i class="${value < 0 ? "negative-fill" : "positive-fill"}" style="width:${Math.abs(value) / max * 100}%"></i></span><b class="${value < 0 ? "neg" : "pos"}">${signed(value)}</b></div>`).join("") || '<p class="empty">No taps in this scope.</p>'
}

const CHAIN_BREAK = "chain-break"

function clickLog(v: ViewData, log: readonly LogEntry[]): string {
  const filter = v.ui.logFilter
  const filtered = filterLog(log, filter)
  const devices = [...new Map(log.map((e) => [e.deviceId, e.device])).entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const names = devices.map(([, name]) => name)
  const deviceOptions = devices.map(([id, name]) => `<option value="${esc(id)}" ${filter.device === id ? "selected" : ""}>${esc(name)}${names.filter((n) => n === name).length > 1 ? ` (${esc(id.slice(-6))})` : ""}</option>`).join("")
  const bonusOf = new Map(v.d.points.filter((t) => t.bonus).map((t) => [t.id, t.bonus as number]))
  const saved = filtered.map((entry) => {
    const bonus = entry.tapId ? bonusOf.get(entry.tapId) : undefined
    const note = bonus ? `<small class="chain-note ${bonus < 0 ? "neg" : "pos"}" data-testid="log-chain">chain ${signed(bonus)}</small>` : ""
    return { time: entry.time, id: entry.id, html: `<div class="log-row" data-log-id="${esc(entry.id)}" data-kind="${entry.kind}"><div class="log-meta"><time datetime="${new Date(entry.time).toISOString()}">${dateKey(entry.time)} ${clockTime(entry.time)}</time><span>${esc(entry.device)}</span><span class="log-kind">${ACTIONS.find(([k]) => k === entry.kind)?.[1] ?? esc(entry.kind)}</span></div><div class="log-body"><span>${esc(entry.text)}${note}</span>${entry.kind === "tap" && entry.tapId ? `${ibtn("delete-tap", "trash", `Delete tap: ${entry.text}`, { id: entry.tapId, tone: "bad", cls: "pen" })}` : ""}</div></div>` }
  })
  // A chain break is worked out from the taps. It has no saved row, so the original rows stay unchanged (Q-A 7.2).
  const breaks = filter.device !== "all" || (filter.action !== "all" && filter.action !== CHAIN_BREAK) ? [] : v.d.breaks
    .filter((b) => !filter.date || dateKey(b.time) === filter.date)
    .map((b) => ({ time: b.time, id: b.id, html: `<div class="log-row derived" data-log-id="${esc(b.id)}" data-kind="${CHAIN_BREAK}"><div class="log-meta"><time datetime="${new Date(b.time).toISOString()}">${dateKey(b.time)} ${clockTime(b.time)}</time><span>-</span><span class="log-kind">Chain break</span></div><div class="log-body"><span>${esc(v.d.byId.get(b.taskId)?.name ?? "Task")} - chain broken after ${b.links} links <b class="${b.value < 0 ? "neg" : "pos"}">${signed(b.value)}</b></span></div></div>` }))
  const all = [...saved, ...breaks].sort((a, b) => b.time - a.time || (a.id < b.id ? -1 : 1))
  const rows = all.slice(0, v.ui.logLimit).map((r) => r.html).join("")
  return `<section class="stat-panel" data-testid="click-log"><h3>${ic("clock", 16)} Click log</h3><div class="log-filters"><label>Action<select class="inp" data-f="log-action"><option value="all">All actions</option>${ACTIONS.filter(([kind]) => kind !== "plan" || log.some((e) => e.kind === "plan")).map(([kind, name]) => `<option value="${kind}" ${filter.action === kind ? "selected" : ""}>${name}</option>`).join("")}${v.d.breaks.length ? `<option value="${CHAIN_BREAK}" ${filter.action === CHAIN_BREAK ? "selected" : ""}>Chain break</option>` : ""}</select></label><label>Date<input class="inp" type="date" data-f="log-date" value="${esc(filter.date)}"></label><label>Device<select class="inp" data-f="log-device"><option value="all">All devices</option>${deviceOptions}</select></label>${ibtn("log-clear", "x", "Clear filters", { tone: "warn" })}</div><p class="scope-note">${filtered.length} saved actions · This round · All tags · Local time · Original rows stay unchanged.</p>${rows || '<p class="empty">No actions match these filters.</p>'}${all.length > v.ui.logLimit ? `<div class="log-more">${ibtn("log-more", "down", `Load more (${all.length - v.ui.logLimit} left)`, { tone: "ac" })}<small>${all.length - v.ui.logLimit} left</small></div>` : ""}</section>`
}

export function statsTab(v: ViewData, log: readonly LogEntry[], now: number): string {
  const { s, d, ui } = v
  // WHY d.points: chain bonuses and breaks count as points (Q-A 22.2).
  const scored = { ...s, taps: d.points }
  const stats = statsData(scored, now, ui.statsTag)
  const today = dailyPointsToday(d.points, now)
  const card = (icon: string, title: string, value: string, note: string, tone: string, id: string): string => `<div class="stat-card ${tone}"><h3>${ic(icon, 14)} ${title}</h3><b class="stat-big" data-testid="stats-${id}">${value}</b><small>${note}</small></div>`
  const tags = [...new Set([...Object.keys(s.tags), ...[...stats.taskTags.values()].flat()])].sort()
  const chips = ["all", ...tags].map((tag) => `<button class="chip" data-act="stats-tag" data-v="${esc(tag)}" aria-pressed="${ui.statsTag === tag}">${tag === "all" ? ic("tag", 14) + " All tags" : esc(tag)}</button>`).join("")
  const rounds = roundHistory(s, now).map(({ round, end, total }) => `<div class="round-row" data-round-id="${esc(round.id)}"><span class="nm"><b>Round ${round.number}${round.id === d.round?.id ? " · Current" : ""}</b><small>${dateKey(round.start)} ${clockTime(round.start)}${end === null ? " to now" : ` to ${dateKey(end)} ${clockTime(end)}`} · Goal ${fmt(round.goal)}</small></span><b class="${total < 0 ? "neg" : "pos"}">${signed(total)}</b></div>`).join("")
  const streaks = s.tasks.filter((task) => ui.statsTag === "all" || stats.taskTags.get(task.id)?.includes(ui.statsTag)).map((task) => {
    const info = d.info.get(task.id)
    const clean = info?.clean
    return `<div class="task-streak-row"><span>${esc(task.name)}${task.state !== "active" ? `<small class="mu"> · ${task.state}</small>` : ""}</span><b class="${clean !== null && clean !== undefined ? "cln" : "stk"}">${ic(clean !== null && clean !== undefined ? "shield" : "flame", 14)} ${clean ?? info?.streak ?? 0}${clean !== null && clean !== undefined ? " days clean" : " days"}</b></div>`
  }).join("")
  return `<div class="stat-cards">${card("clock", "Today", signed(today.net), `+${fmt(today.positive)} good · −${fmt(today.negative)} bad`, "blue-card", "today")}${card("flame", "Streak", `${stats.streak} days`, `Best ${stats.best} days`, "orange-card", "streak")}${card("trophy", `Round ${d.round?.number ?? 1}`, fmt(d.total), "Only you start a new round", "gold-card", "round")}${card("stats", "This round", fmt(stats.all), `${s.rounds.length} ${s.rounds.length === 1 ? "round" : "rounds"} started`, "purple-card", "all")}</div>
  <div class="chips stats-chips">${chips}</div><p class="scope-note" data-testid="stats-scope">Charts and breakdowns: ${ui.statsTag === "all" ? "all tags" : esc(ui.statsTag)}. Cards, rounds and log: all tags. Only the round list shows older rounds.</p>
  <section class="stat-panel"><div class="panel-head"><h3>${ic("stats", 16)} Points</h3><div class="seg stats-range" aria-label="Points range">${([["day", "30 days"], ["week", "12 weeks"], ["month", "6 months"]] as const).map(([range, label]) => `<button data-act="stats-range" data-v="${range}" aria-pressed="${ui.statsRange === range}">${label}</button>`).join("")}</div></div>${chart(pointBins(stats.days, ui.statsRange, now))}<p class="scope-note">Good points above zero. Bad points below. Weeks start Monday.</p></section>
  <section class="stat-panel"><h3>${ic("flame", 16)} Activity · 21 weeks</h3>${heatmap(stats.days, now)}</section>
  <section class="stat-panel"><h3>${ic("tag", 16)} By tag · This round</h3>${breakdown(stats.byTag, (name) => name, "tag-points")}<p class="scope-note">Tags overlap. A tap can count in several tags. Tag totals do not add up to the global total.</p></section>
  <section class="stat-panel"><h3>${ic("tasks", 16)} By task · This round</h3>${breakdown(stats.own, (id) => { const task = d.byId.get(id); return task ? `${task.name}${task.state !== "active" ? ` (${task.state})` : ""}` : "Missing task" }, "task-points")}<p class="scope-note">Own taps only, without child subtotals. Hidden, archived and deleted tasks keep their points.</p></section>
  ${focusPanel(v, now)}
  <section class="stat-panel"><h3>${ic("flame", 16)} Task streaks</h3><p class="scope-note">This round · Good tasks and groups count good days. Bad tasks count clean days.</p>${streaks || '<p class="empty">No tasks in this scope.</p>'}</section>
  <section class="stat-panel" data-testid="round-history"><div class="panel-head"><h3>${ic("trophy", 16)} Rounds</h3>${ibtn("newround", "round", "New round", { tone: "warn" })}</div>${rounds || '<p class="empty">No rounds yet.</p>'}</section>${clickLog(v, sinceRound(s.rounds, log, (e) => e.time))}`
}

// Pomodoro focus minutes (Q-A 5.4). Time spent, never points.
function focusPanel(v: ViewData, now: number): string {
  const { s, d, ui } = v
  const f = focusStats(sinceRound(s.rounds, s.focus ?? [], (b) => b.end), s.tasks, now, ui.statsTag)
  const rows = [...f.weekByTask].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const max = Math.max(1, ...rows.map(([, m]) => m))
  const bars = rows.map(([id, m]) => {
    const task = d.byId.get(id)
    const name = task ? `${task.name}${task.state !== "active" ? ` (${task.state})` : ""}` : "Missing task"
    return `<div class="breakdown" data-testid="focus-task" data-key="${esc(id)}"><span class="break-name">${esc(name)}</span><span class="break-track"><i class="focus-fill" style="width:${m / max * 100}%"></i></span><b class="focus-num">${focusText(m)}</b></div>`
  }).join("")
  const num = (id: string, label: string, value: string): string => `<span class="focus-stat"><small>${label}</small><b data-testid="focus-${id}">${value}</b></span>`
  return `<section class="stat-panel focus-card" data-testid="focus-card"><h3>${ic("timer", 16)} Focus</h3><div class="focus-stats">${num("today", "Focus today", focusText(f.today))}${num("week", "This week", focusText(f.week))}${num("blocks", "Blocks done today", String(f.blocksToday))}</div>${bars || '<p class="empty">No focus blocks this week in this scope.</p>'}<p class="scope-note">Today, week and blocks: all tags. Task bars: this week, ${ui.statsTag === "all" ? "all tags" : esc(ui.statsTag)}. Weeks start Monday. Focus adds no points.</p></section>`
}

// Use the unfiltered scope for the cards.
function dailyPointsToday(taps: Tap[], now: number): { net: number; positive: number; negative: number } {
  return dailyPoints(taps).get(dayStart(now)) ?? { net: 0, positive: 0, negative: 0 }
}
