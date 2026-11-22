import { daysText } from "../data/alerts"
import type { Task, TaskReminder } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

// The Reminders group of the task Edit panel (Q-A 39.3, Q-A 40.5). A reminder is edited where its task shows.
// The rules stay in the shared setting `alerts` (Q-A 37.5), so the alerts fire as before. Only the place of the editor moved.

// The draft of the reminder that is open for editing. A new draft has no id.
export interface ReminderDraft { id: string | null; taskId: string; time: string; days: number[]; skip: boolean; note: string }

export const newReminderDraft = (taskId: string): ReminderDraft => ({ id: null, taskId, time: "09:00", days: [0, 1, 2, 3, 4, 5, 6], skip: true, note: "" })
export const reminderDraft = (r: TaskReminder): ReminderDraft => ({ id: r.id, taskId: r.taskId, time: r.time, days: [...r.days], skip: r.skip, note: "" })

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"]

function form(d: ReminderDraft): string {
  const days = [1, 2, 3, 4, 5, 6, 0].map((day) => `<button type="button" class="day-chip" data-act="rem-day" data-v="${day}" aria-pressed="${d.days.includes(day)}" aria-label="${DAY_NAMES[day]}" title="${DAY_NAMES[day]}">${DAY_LETTERS[day]}</button>`).join("")
  const skip = `<button class="sw2" data-act="rem-skip" data-v="skip" data-testid="rem-skip" aria-pressed="${d.skip}" aria-label="Skip if done today"><i></i></button>`
  return `<div class="reminder-form" data-testid="reminder-form"><div class="rem-grid"><input class="inp" type="time" data-f="rem-time" data-testid="rem-time" aria-label="Reminder time" value="${esc(d.time)}"><span class="days" role="group" aria-label="Days">${days}</span><span class="rem-skip">Skip if done today ${skip}</span><span class="rem-actions">${ibtn("reminder-save", "tick", "Save the reminder", { tone: "ok", testid: "rem-save" })}${ibtn("reminder-cancel", "close", "Cancel", { testid: "rem-cancel" })}</span></div><small class="alert-note bad" data-testid="rem-note" role="status">${esc(d.note)}</small></div>`
}

// One line for each reminder: time, days, "skip if done today" or "always", a pencil and a trash can (panel B of the look).
function line(r: TaskReminder, live: boolean): string {
  const buttons = `${live ? ibtn("reminder-edit", "edit", "Edit the reminder", { id: r.id, tone: "ac", testid: "reminder-edit" }) : ""}${ibtn("reminder-del", "trash", "Delete the reminder", { id: r.id, tone: "bad", testid: "reminder-del" })}`
  return `<div class="rem-line" data-testid="reminder-line" data-id="${esc(r.id)}"><b class="rem-at">${esc(r.time)}</b><span class="rem-days">${daysText(r.days)}</span><span class="mu sm">${r.skip ? "skip if done today" : "always"}</span><span class="rem-actions">${buttons}</span></div>`
}

export function reminderField(v: ViewData, t: Task, draft: ReminderDraft | null): string {
  const mine = v.s.settings.alerts.tasks.filter((r) => r.taskId === t.id)
  const live = t.state === "active"
  const open = draft && draft.taskId === t.id ? draft : null
  const lines = mine.map((r) => open?.id === r.id ? form(open) : line(r, live)).join("")
  const adding = open && open.id === null ? form(open) : ""
  const plus = !open && live ? `<div class="rem-add">${ibtn("reminder-add", "plus", "Add a reminder", { tone: "ok", testid: "reminder-add" })}</div>` : ""
  const note = !live && mine.length ? `<span class="mu sm" data-testid="reminder-off">These reminders are off while the task is hidden, archived or deleted. Restore the task to turn them on.</span>` : ""
  return `<div class="fld" data-testid="task-reminders"><label><span class="rem-bell">${ic("bell", 15)}</span> Reminders</label><div class="rem-list">${lines}${adding}</div>${note}${plus}</div>`
}
