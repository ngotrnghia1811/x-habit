import { dayStart } from "../data/derive"
import { HOUR_RANGE, type DayEntry, type DayView } from "../data/day"
import { signed } from "../data/format"
import { dailyPoints } from "../data/stats"
import type { LogEntry } from "../data/types"
import { dayDetail, fullDate, savedTexts, tapName } from "./calendar-tab"
import { dayTimeline } from "./day-timeline"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// The Daily tab (Q-A 17.5, Q-A 22.3): its own date header and the hourly timeline. The
// date comes from Calendar ("Open in Daily") or from the arrows here.
export function dayTab(v: ViewData, log: readonly LogEntry[], entry: DayEntry | null = null, now = Date.now(), view: DayView = { fit: false, hour: 6 }, hourRem = view.hour): string {
  const day = dayStart(v.ui.calendarDay)
  const selected = dailyPoints(v.s.taps).get(day)
  const saved = savedTexts(log)
  const net = selected?.net ?? 0
  return `<div class="th day-head"><h2>${ic("clock", 21)} Daily</h2><span class="pill ${net < 0 ? "neg" : "pos"}" data-testid="day-points" title="Net points of this day">${signed(net)} points</span></div>
  <section class="stat-panel calendar-panel"><div class="calendar-nav"><h3 data-testid="day-label">${esc(fullDate(day))}</h3><div class="vrow day-tools"><button class="btn ghost day-fit" data-act="day-fit" data-testid="day-fit" aria-pressed="${view.fit}" title="Show 00:00 to 24:00 in the box">Fit day</button><span class="day-space" role="group" aria-label="Hour spacing"><button class="ib" data-act="day-hour" data-v="-1" data-testid="day-hour-less" aria-label="Less hour spacing" ${view.fit || view.hour <= HOUR_RANGE.min ? "disabled" : ""}>${ic("minus", 16)}</button><span class="day-space-v" data-testid="day-hour-value" title="Hour height">${view.fit ? "fit" : view.hour}</span><button class="ib" data-act="day-hour" data-v="1" data-testid="day-hour-more" aria-label="More hour spacing" ${view.fit || view.hour >= HOUR_RANGE.max ? "disabled" : ""}>${ic("plus", 16)}</button></span><button class="ib cal-prev" data-act="day-move" data-v="-1" aria-label="Previous day">${ic("chev", 18)}</button><button class="btn ghost" data-act="day-today">Today</button><button class="ib" data-act="day-move" data-v="1" aria-label="Next day">${ic("chev", 18)}</button></div></div>
  ${dayTimeline(v, selected?.taps ?? [], (tap) => tapName(tap, v, saved), entry, now, hourRem)}</section>
  ${dayDetail(v, log, false)}`
}
