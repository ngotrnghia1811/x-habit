import { endClock } from "../data/day"
import { fmt, signed } from "../data/format"
import { miniStats, todayStrip, weekCells, type StripBlock, type WeekCell } from "../data/main-cards"
import { dateKey } from "../data/stats"
import { dayView } from "../data/weather"
import type { WeatherView } from "../data/weather-feed"
import { dayText } from "./calendar-tab"
import { minuteTime } from "./day-timeline"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// The small cards under the header of Main (Q-A 42.7, Q-A 43.4). They only show data.
// A click on a card opens its tab. A click on a day opens Calendar on that day. They take no drops.
//   Mac: Daily today, Calendar this week and Stats this round, in one row.
//   Phone: a Today strip and a Week strip. Stats stays in the header card to save height.

export interface CardLook {
  // The Mac layout (a wide window with a mouse). Everything else is the phone layout.
  desktop: boolean
  // The forecast that Calendar already holds. The cards never ask for weather.
  weather: WeatherView | null
}

// The head of a card is the keyboard path. A click anywhere on the card does the same.
function head(tab: string, label: string, icon: string, title: string, sub: string, extra = ""): string {
  return `<button class="mini-head" data-act="mini-open" data-v="${tab}" title="Open ${label}" aria-label="Open ${label}"><span class="mini-ic" aria-hidden="true">${ic(icon, 14)}</span><b>${title}${sub ? `<span class="mini-sub"> \u00b7 ${sub}</span>` : ""}</b><span class="sp"></span>${extra}<span class="go" aria-hidden="true">${ic("chev", 14)}</span></button>`
}

function block(v: ViewData, b: StripBlock): string {
  const task = v.d.byId.get(b.taskId)
  const tip = `${task?.name ?? "Missing task"} ${minuteTime(b.start)} \u2192 ${endClock(b.end, b.start)}`
  return `<i class="mini-block${b.bad ? " bad" : ""}" data-testid="mini-block" data-tap-id="${esc(b.id)}" title="${esc(tip)}" style="left:${b.left}%;width:${b.width}%;--c:${esc(task?.color ?? "var(--ac)")}"></i>`
}

function dailyCard(v: ViewData, look: CardLook, now: number): string {
  const strip = todayStrip(v.d.points, now)
  const pill = look.desktop ? `<span class="pill ${strip.net < 0 ? "neg" : "pos"}" data-testid="mini-points" title="Net points of today">${signed(strip.net)}</span>` : ""
  const label = `Taps of today, 06:00 to 24:00, ${strip.blocks.length} ${strip.blocks.length === 1 ? "tap" : "taps"}`
  return `<section class="mini-card mini-day" data-act="mini-open" data-v="day" data-testid="mini-day" data-day="${dateKey(strip.day)}">${head("day", "Daily", "clock", look.desktop ? "Daily" : "Today", look.desktop ? "today" : "", pill)}
  <div class="mini-strip" role="img" aria-label="${label}" data-testid="mini-strip">${strip.blocks.map((b) => block(v, b)).join("")}<span class="mini-now" data-testid="mini-now" style="left:${strip.now}%"></span></div>${look.desktop ? '<div class="mini-hours" aria-hidden="true"><span>06</span><span>12</span><span>18</span><span>24</span></div>' : ""}</section>`
}

function weekCell(c: WeekCell, look: CardLook): string {
  const wx = look.weather?.days.get(c.key)
  const w = wx ? dayView(wx) : null
  // The same state classes as the Calendar cells. A day to come has no points yet and shows a dot.
  const state = c.future ? "empty-day future" : !c.row ? "empty-day" : c.net > 0 ? "positive-day" : c.net < 0 ? "negative-day" : "zero-day"
  const label = w ? `${dayText(c.day, c.row)}. ${w.tip}` : dayText(c.day, c.row)
  const number = c.future ? "\u00b7" : c.net === 0 ? "0" : look.desktop ? signed(c.net) : fmt(c.net)
  const letter = look.desktop ? `<small>${new Date(c.day).toLocaleDateString("en-GB", { weekday: "narrow" })}</small>` : ""
  const icon = look.desktop && w ? `<span class="mini-wx wx-${w.kind}" data-testid="mini-wx">${ic(`wx-${w.kind}`, 14)}</span>` : ""
  return `<button class="mini-wd ${state}${c.today ? " today" : ""}" data-act="mini-day" data-v="${c.day}" data-date="${c.key}" data-testid="mini-week-day" title="${esc(label)}" aria-label="${esc(label)}"${c.today ? ' aria-current="date"' : ""}>${letter}<b>${number}</b>${icon}</button>`
}

function calendarCard(v: ViewData, look: CardLook, now: number): string {
  return `<section class="mini-card mini-calendar" data-act="mini-open" data-v="calendar" data-testid="mini-calendar">${head("calendar", "Calendar", "calendar", look.desktop ? "Calendar" : "Week", look.desktop ? "this week" : "")}
  <div class="mini-week" role="group" aria-label="This week, Monday first">${weekCells(v.d.points, now).map((c) => weekCell(c, look)).join("")}</div></section>`
}

function statsCard(v: ViewData, now: number): string {
  const stats = miniStats(v.s, v.d.points, now)
  const days = `${stats.best} ${stats.best === 1 ? "day" : "days"}`
  const tags = stats.tags.map(({ name, value }) => `<div class="mini-tag" data-testid="mini-tag" data-key="${esc(name)}"><span class="mini-tn" title="${esc(name)}">${esc(name)}</span><span class="break-track"><i class="${value < 0 ? "negative-fill" : "positive-fill"}" style="width:${Math.abs(value) / stats.max * 100}%"></i></span><b class="${value < 0 ? "neg" : "pos"}">${signed(value)}</b></div>`).join("")
  return `<section class="mini-card mini-stats" data-act="mini-open" data-v="stats" data-testid="mini-stats">${head("stats", "Stats", "stats", "Stats", "this round")}
  <div class="mini-line"><span class="stk">${ic("flame", 12)}</span><span class="mini-ln">Best streak</span><b data-testid="mini-best">${days}</b></div>${tags || '<div class="mini-line mu" data-testid="mini-no-tags">No tag points yet</div>'}</section>`
}

export function mainCards(v: ViewData, look: CardLook, now: number): string {
  return `<div class="mini-wrap"><div class="mini-row${look.desktop ? "" : " phone"}" role="group" aria-label="${look.desktop ? "Daily, Calendar and Stats at a glance" : "Today and this week"}" data-testid="main-cards">${dailyCard(v, look, now)}${calendarCard(v, look, now)}${look.desktop ? statsCard(v, now) : ""}</div></div>`
}
