import { addDays, dayStart } from "../data/derive"
import { fmt, signed } from "../data/format"
import { dailyPoints, dateKey, monthDays, weekStart, type DayPoints } from "../data/stats"
import type { LogEntry, Tap } from "../data/types"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"
import type { DayEntry } from "../data/day"
import { dayTimeline } from "./day-timeline"

export const fullDate = (day: number): string => new Date(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", year: "numeric" })
export const clockTime = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
export const dayText = (day: number, points?: DayPoints): string => `${fullDate(day)}: ${points ? `${signed(points.net)} net points, ${points.taps.length} taps${points.good ? ", good tap" : ""}` : "no taps"}`

function tapName(tap: Tap, v: ViewData, saved: ReadonlyMap<string, string>): string {
  const text = saved.get(tap.id)
  const prefix = `${signed(tap.value)} `
  if (text?.startsWith(prefix)) return text.slice(prefix.length)
  return v.d.byId.get(tap.taskId)?.name ?? "Missing task"
}

function dayButton(day: number, v: ViewData, points: DayPoints | undefined, week: boolean): string {
  const selected = day === dayStart(v.ui.calendarDay)
  const outside = !week && new Date(day).getMonth() !== new Date(v.ui.calendarDay).getMonth()
  const state = !points ? "empty-day" : points.net > 0 ? "positive-day" : points.net < 0 ? "negative-day" : "zero-day"
  return `<button class="cal-day ${state}${outside ? " outside" : ""}" data-act="calendar-day" data-v="${day}" data-date="${dateKey(day)}" aria-pressed="${selected}" aria-label="${esc(dayText(day, points))}" ${day === dayStart(Date.now()) ? 'aria-current="date"' : ""}>
  ${week ? `<small>${new Date(day).toLocaleDateString("en-GB", { weekday: "short" })}</small>` : ""}
  <span class="cal-number">${new Date(day).getDate()}${points?.good ? `<span class="stk">${ic("flame", 12)}</span>` : ""}</span>
  <b>${points ? fmt(points.net) : "·"}</b></button>`
}

export function calendarTab(v: ViewData, log: readonly LogEntry[], entry: DayEntry | null = null, now = Date.now()): string {
  const day = dayStart(v.ui.calendarDay)
  const week = v.ui.calendarView === "week"
  const daily = v.ui.calendarView === "day"
  const points = dailyPoints(v.s.taps)
  const start = weekStart(day)
  const days = week ? Array.from({ length: 7 }, (_, i) => addDays(start, i)) : monthDays(day)
  const label = week ? `${new Date(start).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} – ${new Date(addDays(start, 6)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
    : new Date(day).toLocaleDateString("en-GB", { month: "long", year: "numeric" })
  const selected = points.get(day)
  const saved = new Map(log.filter((e) => e.kind === "tap" && e.tapId).map((e) => [e.tapId as string, e.text]))
  const taps = selected?.taps.map((tap) => `<div class="tap-detail" data-testid="calendar-tap" data-tap-id="${esc(tap.id)}"><span class="nm"><b>${esc(tapName(tap, v, saved))}</b><small><time datetime="${new Date(tap.time).toISOString()}">${clockTime(tap.time)}</time> · ${esc(tap.device)}</small></span><b class="${tap.value < 0 ? "neg" : "pos"}">${signed(tap.value)}</b></div>`).join("")
  return `<div class="th calendar-head"><h2>${ic("calendar", 21)} Calendar</h2><div class="seg" aria-label="Calendar view">${["month", "week", "day"].map((view) => `<button data-act="calendar-view" data-v="${view}" aria-pressed="${v.ui.calendarView === view}">${view[0]?.toUpperCase()}${view.slice(1)}</button>`).join("")}</div></div>
  <section class="stat-panel calendar-panel"><div class="calendar-nav"><h3 data-testid="calendar-label">${daily ? esc(fullDate(day)) : label}</h3><div class="vrow"><button class="ib cal-prev" data-act="calendar-move" data-v="-1" aria-label="Previous ${daily ? "day" : week ? "week" : "month"}">${ic("chev", 18)}</button><button class="btn ghost" data-act="calendar-today">Today</button><button class="ib" data-act="calendar-move" data-v="1" aria-label="Next ${daily ? "day" : week ? "week" : "month"}">${ic("chev", 18)}</button></div></div>
  ${daily ? dayTimeline(v, selected?.taps ?? [], (tap) => tapName(tap, v, saved), entry, now) : `<div class="calendar-scroll" tabindex="0" aria-label="${week ? "Week" : "Month"} dates"><div class="calendar-grid ${week ? "week-grid" : "month-grid"}" data-testid="calendar-grid">${week ? "" : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<span class="weekday">${d}</span>`).join("")}${days.map((d) => dayButton(d, v, points.get(d), week)).join("")}</div></div><p class="scope-note">Net points · Flame = a good tap · 0 = taps balanced · · = no taps</p>`}</section>
  <section class="stat-panel" data-testid="calendar-detail"><div class="panel-head"><h3>${esc(fullDate(day))}</h3><b class="${(selected?.net ?? 0) < 0 ? "neg" : "pos"}" data-testid="calendar-net">${selected ? signed(selected.net) : "0"}</b></div>
  <p class="scope-note">${selected?.taps.length ?? 0} effective taps · All tags and rounds · Local time</p>${taps || '<p class="empty">No taps on this day.</p>'}<p class="scope-note">Undone and deleted taps do not count here. See Click log for the full history.</p></section>`
}
