import { addDays, dayStart } from "../data/derive"
import { dayHours, editableDay, endClock, entryTask, HOUR_REM, NODE_REM, taskChoices, tapEnd, timelineItems, timelinePosition, type DayEntry } from "../data/day"
import { signed } from "../data/format"
import { dateKey } from "../data/stats"
import type { Tap } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

const timeText = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
export const minuteTime = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })
const zoneText = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { timeZoneName: "short", hour: "2-digit", minute: "2-digit", hour12: false })

export function entryOptions(v: ViewData, entry: DayEntry): string {
  const choices = taskChoices(v.s.tasks, entry.query)
  const selected = choices.find(({ task }) => task.id === entry.selectedId)
  return `<div id="day-options" role="listbox" aria-label="Matching tasks">${choices.map(({ task, path }, i) => `<button type="button" role="option" id="day-option-${i}" aria-selected="${i === entry.active}" class="day-option${task.id === selected?.task.id ? " chosen" : ""}" data-act="day-choice" data-id="${esc(task.id)}"><span>${esc(path)}</span><b class="${(task.value ?? 0) < 0 ? "neg" : "pos"}">${signed(task.value ?? 0)}</b></button>`).join("") || '<p class="scope-note">No matching tappable task. Open Tasks to add or restore one.</p>'}</div>`
}

export function dayEntryForm(v: ViewData, entry: DayEntry, now: number): string {
  const selected = entryTask(v.s.tasks, entry, v.ui.calendarDay, now)
  const active = taskChoices(v.s.tasks, entry.query).length ? ` aria-activedescendant="day-option-${entry.active}"` : ""
  return `<form class="day-entry" data-testid="day-entry"><label for="day-query">Record a tap now</label><input id="day-query" data-f="day-query" role="combobox" aria-autocomplete="list" aria-controls="day-options" aria-expanded="true"${active} autocomplete="off" placeholder="Find an existing task" value="${esc(entry.query)}"><div data-testid="day-matches">${entryOptions(v, entry)}</div><p class="scope-note" data-testid="day-selection" aria-live="polite">${selected ? `${signed(selected.value ?? 0)} ${esc(taskChoices(v.s.tasks, "").find((c) => c.task.id === selected.id)?.path ?? selected.name)} · at submission time` : "Choose a task and check its value. No task is created here."}</p><div class="day-entry-actions">${ibtn("day-cancel", "x", "Cancel")}${ibtn("day-tasks", "tasks", "Open Tasks", { tone: "ac" })}${ibtn("", "tick", `Record ${selected ? signed(selected.value ?? 0) : "tap"}`, { type: "submit", tone: "ok", testid: "day-submit", disabled: !selected })}</div></form>`
}

// One tap is one line: icon, name, " - 20:40 - Mac" and the value (Q-A 20.7). The full text is the tooltip.
// hourRem is the height of one hour. Fit day and the spacing control both set it.
// The tap that has its time field open (Q-A 26.4) and the tap that a finger selected to show its tools.
// edit has the start and the end text of the open form (Q-A 29.2).
export interface TapUi { edit: { id: string; value: string; to: string } | null; sel: string | null }
// The day header of the Daily scroll: "Yesterday, Thu 19 Nov" (Q-A 30.7). It sticks to the top while its day is in view.
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
export const dayHeadText = (day: number, now: number): string => {
  const d = new Date(day)
  return `${dayStart(day) === dayStart(now) ? "Today" : "Yesterday"}, ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

// The day that Daily shows. For today, yesterday sits above it in the same scroll (Q-A 30.7). Another day shows alone.
// Yesterday and today take drops and edits. Any other day is read-only.
export function dayTimeline(v: ViewData, taps: readonly Tap[], name: (tap: Tap) => string, entry: DayEntry | null, now: number, hourRem = HOUR_REM, tapUi: TapUi = { edit: null, sel: null }): string {
  const day = dayStart(v.ui.calendarDay)
  const days = day === dayStart(now) ? [addDays(day, -1), day] : [day]
  const tasks = new Map(v.s.tasks.map((t) => [t.id, t]))
  const section = (d: number): string => {
    const hours = dayHours(d)
    const items = timelineItems(d, taps, now, hourRem)
    const height = Math.max(timelinePosition(d, hours.at(-1)!, hourRem), ...items.map((item) => item.top + item.height))
    const cell = (item: { col: number; cols: number }): string => `--col:${item.col};--cols:${item.cols}`
    const dst = hours.length !== 25
    const editable = editableDay(d, now)
    const head = days.length > 1 ? `<div class="day-sec-head ${d === day ? "today" : "yesterday"}" data-testid="day-head" data-day-head="${dateKey(d)}">${esc(dayHeadText(d, now))}</div>` : ""
    return `<section class="day-sec" data-day="${dateKey(d)}">${head}<div class="day-ruler${d === day ? " main" : ""}" data-hour-rem="${hourRem}" style="height:${height}rem">
  ${hours.map((hour) => `<div class="day-hour" style="top:${timelinePosition(d, hour, hourRem)}rem"><span>${dst ? esc(zoneText(hour)) : hour === hours.at(-1) ? "24:00" : `${String(new Date(hour).getHours()).padStart(2, "0")}:00`}</span></div>`).join("")}
  ${items.map((item) => {
    const dot = `<i class="day-dot${item.tap ? item.tap.value < 0 ? " bad" : " good" : " now"}" style="top:${item.anchor}rem;height:${Math.max(0, item.top - item.anchor)}rem" aria-hidden="true"></i>`
    if (!item.tap) return dot + `<div class="day-now-line" style="top:${item.anchor}rem" aria-hidden="true"></div><button class="day-now" data-act="day-now" data-testid="day-now" style="top:${item.top}rem;height:${item.height}rem;${cell(item)}">${ic("plus", 18)} <span>Now <b>${timeText(now)}</b><small>Record a task</small></span></button>`
    const tap = item.tap
    const label = name(tap)
    const task = tasks.get(tap.taskId)
    const where = `${esc(tap.device)}${dst ? ` - ${esc(zoneText(item.time))}` : ""}`
    // The block runs from the start to the end. A chain break is worked out and has no end.
    const end = tapEnd(tap)
    const range = tap.chainBreak ? "" : `${minuteTime(item.time)} \u2192 ${endClock(end, item.time)}`
    const full = `${label}${tap.chainBreak ? " - chain broken" : ""} - ${tap.chainBreak ? timeText(item.time) : `${range} (${timeText(item.time)})`}${tap.chainBreak ? "" : ` - ${tap.device}`} ${signed(tap.value + (tap.bonus ?? 0))}`
    // Taller than one line: the range shows beside the start time. The tooltip always has it.
    const tall = !tap.chainBreak && item.height > NODE_REM + 0.01
    const real = !tap.chainBreak
    const editing = real && editable && tapUi.edit?.id === tap.id
    const tools = real && editable ? `<span class="ev-tools">${editing ? "" : `<button type="button" class="ib t-pu ev-grip" data-move-tap="${esc(tap.id)}" title="Drag to move ${esc(label)} to another time" aria-label="Move ${esc(label)}">${ic("grip", 16)}</button>${ibtn("tap-edit", "edit", `Edit the time of ${label}`, { id: tap.id, tone: "ac" })}${ibtn("tap-del", "trash", `Delete ${label} at ${minuteTime(item.time)}`, { id: tap.id, tone: "bad" })}`}</span>` : ""
    const body = editing
      ? `<span class="ev-ico" aria-hidden="true">${ic(task?.icon ?? "spark", 14)}</span><b class="nm">${esc(label)}</b><form class="ev-edit" data-testid="tap-edit-form" data-id="${esc(tap.id)}"><input class="inp" data-f="tap-time" data-testid="tap-time" aria-label="New time of ${esc(label)}" inputmode="numeric" placeholder="HH:MM" value="${esc(tapUi.edit?.value ?? "")}" autocomplete="off"><span class="ev-arrow" aria-hidden="true">\u2192</span><input class="inp" data-f="tap-end" data-testid="tap-end" aria-label="New end of ${esc(label)}" inputmode="numeric" placeholder="to HH:MM" value="${esc(tapUi.edit?.to ?? "")}" autocomplete="off">${ibtn("", "tick", "Save the time", { type: "submit", tone: "ok", testid: "tap-time-save" })}${ibtn("tap-edit-cancel", "x", "Cancel", { testid: "tap-time-cancel" })}</form>`
      : `<span class="ev-ico" aria-hidden="true">${ic(task?.icon ?? "spark", 14)}</span><b class="nm">${esc(label)}</b><span class="ev-meta">${tap.chainBreak ? " - chain broken" : ""} - <time datetime="${new Date(item.time).toISOString()}">${minuteTime(item.time)}</time>${tall ? `<span class="ev-to"> \u2192 ${endClock(end, item.time)}</span>` : ""}${tap.chainBreak ? "" : ` - ${where}`}</span>${tap.bonus ? `<span class="ev-chain ${tap.bonus < 0 ? "neg" : "pos"}" title="Chain bonus">\u{1F517} ${signed(tap.bonus)}</span>` : ""}<b class="ev-val ${tap.value < 0 ? "neg" : "pos"}">${signed(tap.value)}</b>${tools}`
    return dot + `<div class="day-event${real && editable ? " editable" : ""}${tap.chainBreak ? " chain-break" : ""}${item.cols > 1 ? " stair" : ""}${tapUi.sel === tap.id ? " sel" : ""}${editing ? " editing" : ""}" data-testid="${tap.chainBreak ? "day-break" : "day-event"}" data-tap-id="${esc(tap.id)}" data-time="${item.time}" data-anchor="${item.anchor}"${tap.chainBreak ? "" : ` data-end="${end}"`} title="${esc(full)}" style="top:${item.top}rem;height:${item.height}rem;${cell(item)};--c:${esc(task?.color ?? "var(--ac)")}">${body}${real && editable && !editing ? `<span class="ev-resize" data-resize-tap="${esc(tap.id)}" title="Drag to change the end of ${esc(label)}" aria-hidden="true"></span>` : ""}</div>`
  }).join("")}</div></section>`
  }
  const note = day === dayStart(now) ? "Select Now to record an existing task. Drag a Pending task to an hour to log a tap there. Scroll up for yesterday." : editableDay(day, now) ? "Drag a Pending task to an hour to log a tap there. Use Today to record a tap now." : "Recorded taps only. Use Today to record a tap."
  return `${entry ? dayEntryForm(v, entry, now) : ""}<p class="scope-note">${note} Dots mark exact times. A block runs from its start to its end. Blocks that overlap sit side by side.${days.some((d) => dayHours(d).length !== 25) ? " Clock change: repeated hours include their time zone." : ""}</p>
  <div class="day-scroll" tabindex="0" role="region" aria-label="Hourly tap timeline" data-day="${dateKey(day)}" data-testid="day-scroll">${days.map(section).join("")}</div>${taps.length ? "" : '<p class="scope-note">No taps on this day.</p>'}`
}
