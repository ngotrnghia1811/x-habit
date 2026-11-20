import { addDays, dayStart } from "../data/derive"
import { HOUR_RANGE, type DayEntry, type DayView } from "../data/day"
import { signed } from "../data/format"
import { dailyPoints } from "../data/stats"
import type { LogEntry } from "../data/types"
import { dayDetail, fullDate, savedTexts, tapName } from "./calendar-tab"
import { dayTimeline, type TapUi } from "./day-timeline"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

// The Daily tab (Q-A 17.5, Q-A 22.3): its own date header and the hourly timeline. The
// date comes from Calendar ("Open in Daily") or from the arrows here.
export function dayTab(v: ViewData, log: readonly LogEntry[], entry: DayEntry | null = null, now = Date.now(), view: DayView = { fit: false, hour: 6 }, hourRem = view.hour, tapUi: TapUi = { edit: null, sel: null }): string {
  const day = dayStart(v.ui.calendarDay)
  const selected = dailyPoints(v.d.points).get(day)
  const saved = savedTexts(log)
  const net = selected?.net ?? 0
  // Today also shows yesterday above 00:00 (Q-A 30.7), so the timeline needs the taps of both days.
  const timelineTaps = day === dayStart(now) ? [...(dailyPoints(v.d.points).get(addDays(day, -1))?.taps ?? []), ...(selected?.taps ?? [])] : selected?.taps ?? []
  return `<div class="th day-head"><h2>${ic("clock", 21)} Daily</h2><span class="pill ${net < 0 ? "neg" : "pos"}" data-testid="day-points" title="Net points of this day">${signed(net)} points</span></div>
  <section class="stat-panel calendar-panel"><div class="calendar-nav"><h3 data-testid="day-label">${esc(fullDate(day))}</h3><div class="vrow day-tools">${ibtn("day-fit", "fit", "Fit day", { testid: "day-fit", pressed: view.fit, tone: "ac", cls: "day-fit" })}<span class="day-space" role="group" aria-label="Hour spacing"><button class="ib t-ac" data-act="day-hour" data-v="-1" data-testid="day-hour-less" aria-label="Less hour spacing" title="Less hour spacing" ${view.fit || view.hour <= HOUR_RANGE.min ? "disabled" : ""}>${ic("minus", 16)}</button><span class="day-space-v" data-testid="day-hour-value" title="Hour height">${view.fit ? "fit" : view.hour}</span><button class="ib t-ac" data-act="day-hour" data-v="1" data-testid="day-hour-more" aria-label="More hour spacing" title="More hour spacing" ${view.fit || view.hour >= HOUR_RANGE.max ? "disabled" : ""}>${ic("plus", 16)}</button></span><button class="ib t-ac cal-prev" data-act="day-move" data-v="-1" aria-label="Previous day" title="Previous day">${ic("chev", 18)}</button>${ibtn("day-today", "today", "Today", { tone: "info" })}<button class="ib t-ac" data-act="day-move" data-v="1" aria-label="Next day" title="Next day">${ic("chev", 18)}</button></div></div>
  ${dayTimeline(v, timelineTaps, (tap) => tapName(tap, v, saved), entry, now, hourRem, tapUi)}</section>
  ${dayDetail(v, log, false)}`
}
