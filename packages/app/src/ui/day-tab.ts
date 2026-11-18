import { dayStart } from "../data/derive"
import type { DayEntry } from "../data/day"
import { signed } from "../data/format"
import { dailyPoints } from "../data/stats"
import type { LogEntry } from "../data/types"
import { dayDetail, fullDate, savedTexts, tapName } from "./calendar-tab"
import { dayTimeline } from "./day-timeline"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// The Daily tab (Q-A 17.5, Q-A 22.3): its own date header and the hourly timeline. The
// date comes from Calendar ("Open in Daily") or from the arrows here.
export function dayTab(v: ViewData, log: readonly LogEntry[], entry: DayEntry | null = null, now = Date.now()): string {
  const day = dayStart(v.ui.calendarDay)
  const selected = dailyPoints(v.s.taps).get(day)
  const saved = savedTexts(log)
  const net = selected?.net ?? 0
  return `<div class="th day-head"><h2>${ic("clock", 21)} Daily</h2><span class="pill ${net < 0 ? "neg" : "pos"}" data-testid="day-points" title="Net points of this day">${signed(net)} points</span></div>
  <section class="stat-panel calendar-panel"><div class="calendar-nav"><h3 data-testid="day-label">${esc(fullDate(day))}</h3><div class="vrow"><button class="ib cal-prev" data-act="day-move" data-v="-1" aria-label="Previous day">${ic("chev", 18)}</button><button class="btn ghost" data-act="day-today">Today</button><button class="ib" data-act="day-move" data-v="1" aria-label="Next day">${ic("chev", 18)}</button></div></div>
  ${dayTimeline(v, selected?.taps ?? [], (tap) => tapName(tap, v, saved), entry, now)}</section>
  ${dayDetail(v, log, false)}`
}
