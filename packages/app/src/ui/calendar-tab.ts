import { addDays, dayStart } from "../data/derive"
import { fmt, signed } from "../data/format"
import { dailyPoints, dateKey, monthDays, weekStart, type DayPoints } from "../data/stats"
import type { LogEntry, Tap } from "../data/types"
import { chipText, dayView, hourStrip, type DayWeather, type HourCell } from "../data/weather"
import type { WeatherView } from "../data/weather-feed"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

export const fullDate = (day: number): string => new Date(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", year: "numeric" })
export const clockTime = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
export const dayText = (day: number, points?: DayPoints): string => `${fullDate(day)}: ${points ? `${signed(points.net)} net points, ${points.taps.filter((t) => !t.chainBreak).length} taps${points.good ? ", good tap" : ""}` : "no taps"}`

export function tapName(tap: Tap, v: ViewData, saved: ReadonlyMap<string, string>): string {
  // A chain break is no tap. It has no saved text, so it shows the task name (Q-A 22.2).
  if (tap.chainBreak) return v.d.byId.get(tap.taskId)?.name ?? "Missing task"
  const text = saved.get(tap.id)
  const prefix = `${signed(tap.value)} `
  if (text?.startsWith(prefix)) {
    // A drop from Pending saved "<name> at HH:MM". The tap time shows the time, so the name drops it (Q-A 23.2).
    const when = new Date(tap.time)
    const at = ` at ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`
    const name = text.slice(prefix.length)
    return name.endsWith(at) && name.length > at.length ? name.slice(0, -at.length) : name
  }
  return v.d.byId.get(tap.taskId)?.name ?? "Missing task"
}

// The forecast of one day (Q-A 36.7): a colored icon, the high and the low, and the rain chance from 30%. The tip has the full words.
function weatherCell(d: DayWeather): string {
  const w = dayView(d)
  return `<span class="cal-weather" data-testid="cal-weather" title="${esc(w.tip)}"><span class="cal-wx wx-${w.kind}">${ic(`wx-${w.kind}`, 15)}<span class="wx-t"><b>${w.hi}</b><i>/${w.lo}</i></span></span>${w.rain !== null ? `<span class="cal-rain" data-testid="cal-rain">${ic("drop", 11)}${w.rain}%</span>` : ""}</span>`
}

// The hours of the selected day (Q-A 36.10, Q-A 37.2): a time, a colored icon, the temperature and the rain chance from 30%.
// The current hour of today has an accent outline. With no hours there is no strip at all.
function hourCell(c: HourCell): string {
  return `<div class="hr-cell${c.current ? " now" : ""}" role="listitem" data-testid="hour-cell" data-hour="${c.hour}"${c.current ? ' aria-current="time"' : ""} title="${esc(c.tip)}" aria-label="${esc(c.tip)}"><span class="hr-t">${c.label}</span><span class="hr-wx wx-${c.kind}">${ic(`wx-${c.kind}`, 20)}</span><b class="hr-temp">${esc(c.temp)}</b><span class="hr-rain">${c.rain !== null ? `<span data-testid="hour-rain">${ic("drop", 11)}${c.rain}%</span>` : ""}</span></div>`
}
export function hourStripHtml(weather: WeatherView | null, day: number, now: number): string {
  if (!weather) return ""
  const cells = hourStrip(weather.hourly ?? [], dateKey(day), now)
  if (!cells.length) return ""
  return `<div class="hour-strip" role="list" tabindex="0" aria-label="Hourly forecast" data-testid="hour-strip" data-date="${dateKey(day)}">${cells.map(hourCell).join("")}</div>`
}

function dayButton(day: number, v: ViewData, points: DayPoints | undefined, week: boolean, wx?: DayWeather): string {
  const selected = day === dayStart(v.ui.calendarDay)
  const outside = !week && new Date(day).getMonth() !== new Date(v.ui.calendarDay).getMonth()
  const state = !points ? "empty-day" : points.net > 0 ? "positive-day" : points.net < 0 ? "negative-day" : "zero-day"
  const label = wx ? `${dayText(day, points)}. ${dayView(wx).tip}` : dayText(day, points)
  return `<button class="cal-day ${state}${outside ? " outside" : ""}${wx ? " has-wx" : ""}" data-act="calendar-day" data-v="${day}" data-date="${dateKey(day)}" aria-pressed="${selected}" aria-label="${esc(label)}" ${day === dayStart(Date.now()) ? 'aria-current="date"' : ""}>
  ${week ? `<small>${new Date(day).toLocaleDateString("en-GB", { weekday: "short" })}</small>` : ""}
  <span class="cal-number">${new Date(day).getDate()}${points?.good ? `<span class="stk">${ic("flame", 12)}</span>` : ""}</span>
  <b>${points ? fmt(points.net) : "·"}</b>${wx ? weatherCell(wx) : ""}</button>`
}

// The saved text of each tap. A moved tap lost the time of its drop, so its "at HH:MM" ends are cut here (Q-A 26.4).
export function savedTexts(log: readonly LogEntry[]): Map<string, string> {
  const texts = new Map(log.filter((e) => e.kind === "tap" && e.tapId).map((e) => [e.tapId as string, e.text] as const))
  for (const e of log) {
    const text = e.kind === "tap-move" && e.tapId ? texts.get(e.tapId) : undefined
    if (e.tapId && text) texts.set(e.tapId, text.replace(/ at \d\d:\d\d$/, ""))
  }
  return texts
}

// The selected date with its effective taps. Calendar adds "Open in Daily". The Daily tab does not.
export function dayDetail(v: ViewData, log: readonly LogEntry[], openDay: boolean, strip = ""): string {
  const day = dayStart(v.ui.calendarDay)
  const selected = dailyPoints(v.d.points).get(day)
  const saved = savedTexts(log)
  // One line for each tap: "Kendo - 20:40:15 - Mac +20" (Q-A 20.7).
  const taps = selected?.taps.map((tap) => {
    const label = tapName(tap, v, saved)
    // The break is worked out, so it has no tools. A chain bonus shows next to the value (Q-A 22.2).
    const what = tap.chainBreak ? " - chain broken" : ""
    const meta = tap.chainBreak ? ` - <time datetime="${new Date(tap.time).toISOString()}">${clockTime(tap.time)}</time>` : ` - <time datetime="${new Date(tap.time).toISOString()}">${clockTime(tap.time)}</time> - ${esc(tap.device)}`
    const chain = tap.bonus ? `<span class="chain-note ${tap.bonus < 0 ? "neg" : "pos"}" title="Chain bonus">\u{1F517} ${signed(tap.bonus)}</span>` : ""
    const cls = tap.chainBreak ? " chain-break" : ""
    return `<div class="tap-detail${cls}" data-testid="${tap.chainBreak ? "calendar-break" : "calendar-tap"}" data-tap-id="${esc(tap.id)}" title="${esc(`${label}${what} - ${clockTime(tap.time)}${tap.chainBreak ? "" : ` - ${tap.device}`} ${signed(tap.value + (tap.bonus ?? 0))}`)}"><b class="nm">${esc(label)}${what}</b><span class="td-meta">${meta}</span>${chain}<b class="${tap.value < 0 ? "neg" : "pos"}">${signed(tap.value)}</b></div>`
  }).join("")
  return `<section class="stat-panel" data-testid="calendar-detail"><div class="panel-head"><h3>${esc(fullDate(day))}</h3>${openDay ? `${ibtn("calendar-open", "open", `Open in Daily: ${fullDate(day)}`, { testid: "calendar-open", tone: "info" })}` : ""}<b class="${(selected?.net ?? 0) < 0 ? "neg" : "pos"}" data-testid="calendar-net">${selected ? signed(selected.net) : "0"}</b></div>${strip}
  <p class="scope-note">${selected?.taps.filter((t) => !t.chainBreak).length ?? 0} effective taps · All tags and rounds · Local time</p>${taps || '<p class="empty">No taps on this day.</p>'}<p class="scope-note">Undone and deleted taps do not count here. See Click log for the full history.</p></section>`
}

export function calendarTab(v: ViewData, log: readonly LogEntry[], weather: WeatherView | null = null, now = Date.now()): string {
  const day = dayStart(v.ui.calendarDay)
  const week = v.ui.calendarView === "week"
  const points = dailyPoints(v.d.points)
  const start = weekStart(day)
  const days = week ? Array.from({ length: 7 }, (_, i) => addDays(start, i)) : monthDays(day)
  const label = week ? `${new Date(start).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} – ${new Date(addDays(start, 6)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
    : new Date(day).toLocaleDateString("en-GB", { month: "long", year: "numeric" })
  return `<div class="th calendar-head"><h2>${ic("calendar", 21)} Calendar</h2><div class="seg" aria-label="Calendar view">${["month", "week"].map((view) => `<button data-act="calendar-view" data-v="${view}" aria-pressed="${v.ui.calendarView === view}">${view[0]?.toUpperCase()}${view.slice(1)}</button>`).join("")}</div></div>
  <section class="stat-panel calendar-panel"><div class="calendar-nav"><h3 data-testid="calendar-label">${label}</h3>${weather ? `<span class="wx-chip${weather.fetched ? "" : " muted"}" data-testid="weather-chip">${ic("wx-partly", 14)}${esc(chipText(weather.place, weather.fetched))}</span>` : ""}<div class="vrow"><button class="ib t-ac cal-prev" data-act="calendar-move" data-v="-1" aria-label="Previous ${week ? "week" : "month"}" title="Previous ${week ? "week" : "month"}">${ic("chev", 18)}</button>${ibtn("calendar-today", "today", "Today", { tone: "info" })}<button class="ib t-ac" data-act="calendar-move" data-v="1" aria-label="Next ${week ? "week" : "month"}" title="Next ${week ? "week" : "month"}">${ic("chev", 18)}</button></div></div>
  <div class="calendar-scroll" tabindex="0" aria-label="${week ? "Week" : "Month"} dates"><div class="calendar-grid ${week ? "week-grid" : "month-grid"}" data-testid="calendar-grid">${week ? "" : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<span class="weekday">${d}</span>`).join("")}${days.map((d) => dayButton(d, v, points.get(d), week, weather?.days.get(dateKey(d)))).join("")}</div></div><p class="scope-note">Net points · Flame = a good tap · 0 = taps balanced · · = no taps</p></section>
  ${dayDetail(v, log, true, hourStripHtml(weather, day, now))}`
}
