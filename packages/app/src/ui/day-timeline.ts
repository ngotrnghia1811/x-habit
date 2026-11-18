import { dayStart } from "../data/derive"
import { dayHours, entryTask, HOUR_REM, taskChoices, timelineItems, timelinePosition, type DayEntry } from "../data/day"
import { signed } from "../data/format"
import { dateKey } from "../data/stats"
import type { Tap } from "../data/types"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

const timeText = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
const minuteTime = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })
const zoneText = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { timeZoneName: "short", hour: "2-digit", minute: "2-digit", hour12: false })

export function entryOptions(v: ViewData, entry: DayEntry): string {
  const choices = taskChoices(v.s.tasks, entry.query)
  const selected = choices.find(({ task }) => task.id === entry.selectedId)
  return `<div id="day-options" role="listbox" aria-label="Matching tasks">${choices.map(({ task, path }, i) => `<button type="button" role="option" id="day-option-${i}" aria-selected="${i === entry.active}" class="day-option${task.id === selected?.task.id ? " chosen" : ""}" data-act="day-choice" data-id="${esc(task.id)}"><span>${esc(path)}</span><b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b></button>`).join("") || '<p class="scope-note">No matching tappable task. Open Tasks to add or restore one.</p>'}</div>`
}

export function dayEntryForm(v: ViewData, entry: DayEntry, now: number): string {
  const selected = entryTask(v.s.tasks, entry, v.ui.calendarDay, now)
  const active = taskChoices(v.s.tasks, entry.query).length ? ` aria-activedescendant="day-option-${entry.active}"` : ""
  return `<form class="day-entry" data-testid="day-entry"><label for="day-query">Record a tap now</label><input id="day-query" data-f="day-query" role="combobox" aria-autocomplete="list" aria-controls="day-options" aria-expanded="true"${active} autocomplete="off" placeholder="Find an existing task" value="${esc(entry.query)}"><div data-testid="day-matches">${entryOptions(v, entry)}</div><p class="scope-note" data-testid="day-selection" aria-live="polite">${selected ? `${signed(selected.value ?? 0)} ${esc(taskChoices(v.s.tasks, "").find((c) => c.task.id === selected.id)?.path ?? selected.name)} · at submission time` : "Choose a task and check its value. No task is created here."}</p><div class="day-entry-actions"><button class="btn ghost" type="button" data-act="day-cancel">Cancel</button><button class="btn ghost" type="button" data-act="day-tasks">Open Tasks</button><button class="btn" type="submit" data-testid="day-submit" ${selected ? "" : "disabled"}>Record ${selected ? signed(selected.value ?? 0) : "tap"}</button></div></form>`
}

// One tap is one line: icon, name, " - 20:40 - Mac" and the value (Q-A 20.7). The full text is the tooltip.
// hourRem is the height of one hour. Fit day and the spacing control both set it.
export function dayTimeline(v: ViewData, taps: readonly Tap[], name: (tap: Tap) => string, entry: DayEntry | null, now: number, hourRem = HOUR_REM): string {
  const day = dayStart(v.ui.calendarDay)
  const hours = dayHours(day)
  const items = timelineItems(day, taps, now, hourRem)
  const height = Math.max(timelinePosition(day, hours.at(-1)!, hourRem), ...items.map((item) => item.top + item.height))
  const dst = hours.length !== 25
  const tasks = new Map(v.s.tasks.map((t) => [t.id, t]))
  return `${entry ? dayEntryForm(v, entry, now) : ""}<p class="scope-note">${day === dayStart(now) ? "Select Now to record an existing task. Drag a Pending task to an hour to log a tap there." : "Recorded taps only. Use Today to record a tap."} Dots mark exact times. Nearby nodes stack.${dst ? " Clock change: repeated hours include their time zone." : ""}</p>
  <div class="day-scroll" tabindex="0" role="region" aria-label="Hourly tap timeline" data-day="${dateKey(day)}" data-testid="day-scroll"><div class="day-ruler" data-hour-rem="${hourRem}" style="height:${height}rem">
  ${hours.map((hour) => `<div class="day-hour" style="top:${timelinePosition(day, hour, hourRem)}rem"><span>${dst ? esc(zoneText(hour)) : hour === hours.at(-1) ? "24:00" : `${String(new Date(hour).getHours()).padStart(2, "0")}:00`}</span></div>`).join("")}
  ${items.map((item) => {
    const dot = `<i class="day-dot${item.tap ? item.tap.value < 0 ? " bad" : " good" : " now"}" style="top:${item.anchor}rem;height:${Math.max(0, item.top - item.anchor)}rem" aria-hidden="true"></i>`
    if (!item.tap) return dot + `<div class="day-now-line" style="top:${item.anchor}rem" aria-hidden="true"></div><button class="day-now" data-act="day-now" data-testid="day-now" style="top:${item.top}rem;height:${item.height}rem">${ic("plus", 18)} <span>Now <b>${timeText(now)}</b><small>Record a task</small></span></button>`
    const tap = item.tap
    const label = name(tap)
    const task = tasks.get(tap.taskId)
    const where = `${esc(tap.device)}${dst ? ` - ${esc(zoneText(item.time))}` : ""}`
    const full = `${label} - ${timeText(item.time)} - ${tap.device} ${signed(tap.value)}`
    return dot + `<div class="day-event" data-testid="day-event" data-tap-id="${esc(tap.id)}" data-time="${item.time}" data-anchor="${item.anchor}" title="${esc(full)}" style="top:${item.top}rem;height:${item.height}rem;--c:${esc(task?.color ?? "var(--ac)")}"><span class="ev-ico" aria-hidden="true">${ic(task?.icon ?? "spark", 14)}</span><b class="nm">${esc(label)}</b><span class="ev-meta"> - <time datetime="${new Date(item.time).toISOString()}">${minuteTime(item.time)}</time> - ${where}</span><b class="ev-val ${tap.value < 0 ? "neg" : "pos"}">${signed(tap.value)}</b></div>`
  }).join("")}</div></div>${taps.length ? "" : '<p class="scope-note">No taps on this day.</p>'}`
}
