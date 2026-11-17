import { dayStart } from "../data/derive"
import { CARD_REM, PLAN_REM, dayHours, entryTask, taskChoices, timelineItems, timelinePosition, type DayEntry } from "../data/day"
import { signed } from "../data/format"
import { dateKey } from "../data/stats"
import type { Tap } from "../data/types"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"
import { BANDS, minuteText, planLabel, planTime, todayPlans } from "../data/plans"

const timeText = (time: number): string => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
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

export function dayTimeline(v: ViewData, taps: readonly Tap[], name: (tap: Tap) => string, entry: DayEntry | null, now: number): string {
  const day = dayStart(v.ui.calendarDay)
  const hours = dayHours(day)
  const today = day === dayStart(now)
  const items = timelineItems(day, taps, now, today ? todayPlans(v.s, now) : [])
  const height = Math.max(timelinePosition(day, hours.at(-1)!) + 1, ...items.map((item) => item.top + (item.plan ? PLAN_REM : CARD_REM) + 1))
  const dst = hours.length !== 25
  return `${entry ? dayEntryForm(v, entry, now) : ""}<p class="scope-note">${day === dayStart(now) ? "Select Now to record an existing task." : "Recorded taps only. Use Today to record a tap."} Dots mark exact times. Nearby cards stack.${dst ? " Clock change: repeated hours include their time zone." : ""}</p>
  ${today ? `<div class="day-band-targets" aria-label="Plan by time of day">${BANDS.map((b) => `<button class="btn ghost" data-plan-band="${b.id}" title="Drop a task here to plan it"><b>${b.label}</b><small>${minuteText(b.start)}–${minuteText(b.end)}</small></button>`).join("")}</div>` : ""}
  <div class="day-scroll" tabindex="0" role="region" aria-label="Hourly tap timeline" data-day="${dateKey(day)}" data-testid="day-scroll"><div class="day-ruler" style="height:${height}rem">
  ${today ? BANDS.map((b) => { const top = timelinePosition(day, planTime({ date: dateKey(day), band: b.id })); const end = new Date(day); end.setHours(0, b.end, 0, 0); return `<div class="day-band" style="top:${top}rem;height:${timelinePosition(day, end.getTime()) - top}rem" aria-hidden="true"><span>${b.label}</span></div>` }).join("") : ""}
  ${hours.map((hour) => `<div class="day-hour" style="top:${timelinePosition(day, hour)}rem"><span>${dst ? esc(zoneText(hour)) : hour === hours.at(-1) ? "24:00" : `${String(new Date(hour).getHours()).padStart(2, "0")}:00`}</span></div>`).join("")}
  ${items.map((item) => {
    if (item.plan) {
      const plan = item.plan
      const task = v.d.byId.get(plan.taskId)
      return `<i class="day-dot planned" style="top:${item.anchor}rem;height:${Math.max(0, item.top - item.anchor)}rem" aria-hidden="true"></i><div class="day-plan" data-testid="day-plan" data-plan-id="${esc(plan.id)}" data-time="${item.time}" style="top:${item.top}rem;--c:${esc(task?.color ?? "#657084")}"><b>${esc(task?.name ?? "Missing task")}</b><small>${esc(planLabel(plan))} · Planned · No points</small><span><button class="btn ghost" data-act="plan-done" data-id="${esc(plan.id)}">Done</button><button class="ib" data-act="plan-remove" data-id="${esc(plan.id)}" aria-label="Remove plan">${ic("close", 16)}</button></span></div>`
    }
    const dot = `<i class="day-dot${item.tap ? item.tap.value < 0 ? " bad" : " good" : " now"}" style="top:${item.anchor}rem;height:${Math.max(0, item.top - item.anchor)}rem" aria-hidden="true"></i>`
    return dot + (item.tap ? `<div class="day-event" data-testid="day-event" data-tap-id="${esc(item.tap.id)}" data-time="${item.time}" data-anchor="${item.anchor}" style="top:${item.top}rem"><b class="nm" title="${esc(name(item.tap))}">${esc(name(item.tap))}</b><b class="${item.tap.value < 0 ? "neg" : "pos"}">${signed(item.tap.value)}</b><small><time datetime="${new Date(item.time).toISOString()}">${timeText(item.time)}</time> · ${esc(item.tap.device)}${dst ? ` · ${esc(zoneText(item.time))}` : ""}</small></div>` : `<div class="day-now-line" style="top:${item.anchor}rem" aria-hidden="true"></div><button class="day-now" data-act="day-now" data-testid="day-now" style="top:${item.top}rem">${ic("plus", 18)} <span>Now <b>${timeText(now)}</b><small>Record a task</small></span></button>`)
  }).join("")}</div></div>${taps.length ? "" : '<p class="scope-note">No taps on this day.</p>'}`
}
