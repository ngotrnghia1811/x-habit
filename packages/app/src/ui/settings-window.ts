import { daysText } from "../data/alerts"
import { TAP_LEN_RANGE } from "../data/day"
import { POMODORO_RANGE, type PomodoroNumber } from "../data/focus"
import { fmt, shortDate } from "../data/format"
import { SYNC_WORDS, syncLine } from "../sync/hub-url"
import type { SyncView } from "../sync/room-link"
import { esc, ibtn, ic } from "./icons"
import type { Look } from "./theme"
import type { ViewData } from "./view-state"

const SECTIONS = [
  ["display", "Display", "sun", "#8b4fe0"],
  ["goal", "Goal and rounds", "trophy", "#c26c00"],
  ["daily", "Daily", "clock", "#0a7f95"],
  ["calendar", "Calendar", "calendar", "#0e8fa8"],
  ["pomodoro", "Pomodoro", "timer", "#b4489a"],
  ["notifications", "Notifications", "bell", "#d6336c"],
  ["sync", "Sync", "sync", "#16824b"],
  ["shortcuts", "Shortcuts", "tasks", "#1f4fbf"],
  ["about", "About", "spark", "#c73375"],
] as const
export type SettingsSection = typeof SECTIONS[number][0]
// lead: a small icon before the label. note: a line under the hint. raw: the control is the whole row.
interface Row { key: string; label: string; hint: string; words: string; control: string; lead?: string; note?: string; raw?: boolean }

export function matchesSetting(query: string, text: string): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return words.every((word) => text.toLocaleLowerCase().includes(word))
}

// The sync listener replaces only this row. Search and fields keep their state.
export function syncRow(sync: SyncView): string {
  return `<div class="sr" data-testid="sync-row"><span class="lab">Sync<small>${esc(syncLine(sync.state, sync.address))}</small></span><span class="dot ${sync.state}" data-testid="sync-state" data-state="${sync.state}" title="${SYNC_WORDS[sync.state]}" aria-label="${SYNC_WORDS[sync.state]}"></span></div>`
}

// The Place field (Q-A 36.8): the text that the user typed, and the answer under it.
export interface PlaceState { text: string | null; note: string }

// The Notifications section (Q-A 5.3): the switch of this device, one line when the system refuses, and the draft of a task reminder.
export interface ReminderDraft { id: string | null; taskId: string; time: string; days: number[]; skip: boolean; note: string }
export interface AlertUi { on: boolean; device: "Mac" | "phone"; note: string; edit: ReminderDraft | null }
export const NO_ALERT_UI: AlertUi = { on: false, device: "Mac", note: "", edit: null }
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"]

export function settingsContent(v: ViewData, look: Pick<Look, "theme" | "displaySizes">, sync: SyncView, section: SettingsSection, query: string, place: PlaceState = { text: null, note: "" }, alertUi: AlertUi = NO_ALERT_UI): string {
  const { d, s } = v
  const sizes = look.displaySizes
  const step = (key: PomodoroNumber, label: string, unit: string): string => {
    const [min, max, by] = POMODORO_RANGE[key]
    const value = s.settings[key]
    return `<span class="stepper" role="group" aria-label="${label}"><button class="ib" data-act="pomo-step" data-v="${key}:-${by}" aria-label="${label}: less" ${value <= min ? "disabled" : ""}>${ic("minus", 18)}</button><b data-testid="pomo-${key}">${value} ${unit}</b><button class="ib" data-act="pomo-step" data-v="${key}:${by}" aria-label="${label}: more" ${value >= max ? "disabled" : ""}>${ic("plus", 18)}</button></span>`
  }
  // The stepper of the default tap length (Q-A 30.3). It looks like the Pomodoro steppers.
  const tapLength = (): string => {
    const [min, max, by] = TAP_LEN_RANGE
    const value = s.settings.tapMin
    return `<span class="stepper" role="group" aria-label="Default tap length"><button class="ib" data-act="tap-len-step" data-v="-1" aria-label="Default tap length: less" ${value <= min ? "disabled" : ""}>${ic("minus", 18)}</button><b data-testid="tap-len">${value} min</b><button class="ib" data-act="tap-len-step" data-v="1" aria-label="Default tap length: more" ${value >= max ? "disabled" : ""}>${ic("plus", 18)}</button></span>`
  }
  // The three weather settings of Calendar (Q-A 36.7, Q-A 36.8). They are shared, so both devices show the same place.
  const found = s.settings.place
  const placeControl = `<span class="place-field"><input class="inp wide" data-f="weather-place" data-testid="weather-place" type="text" autocomplete="off" spellcheck="false" placeholder="Type a city" aria-label="Place" value="${esc(place.text ?? found?.name ?? "")}"><small class="place-note${place.note === "Place not found" ? " bad" : ""}" data-testid="weather-place-note" role="status">${esc(place.note || (found ? found.name : ""))}</small></span>`
  const unitControl = `<span class="seg" role="group" aria-label="Units">${(["c", "f"] as const).map((u) => `<button data-act="weather-unit" data-v="${u}" data-testid="weather-unit-${u}" aria-pressed="${s.settings.tempUnit === u}">°${u.toUpperCase()}</button>`).join("")}</span>`
  const switchControl = (key: "autoBreak" | "sound", label: string): string => `<button class="sw2" data-act="pomo-switch" data-v="${key}" data-testid="pomo-${key}" aria-pressed="${s.settings[key]}" aria-label="${label}"><i></i></button>`
  const seg = (label: string, act: string, choices: readonly string[], value: string): string => `<span class="seg" role="group" aria-label="${label}">${choices.map((key) => `<button data-act="${act}" data-v="${key}" aria-pressed="${value === key}">${key[0]!.toUpperCase() + key.slice(1)}</button>`).join("")}</span>`
  const rules = s.settings.alerts
  const badge = (icon: string, color: string): string => `<span class="sicon sm" style="background:${esc(color)}">${ic(icon, 15)}</span>`
  const alertSwitch = (act: string, v: string, label: string, on: boolean, testid: string): string => `<button class="sw2" data-act="${act}" data-v="${v}" data-testid="${testid}" aria-pressed="${on}" aria-label="${esc(label)}"><i></i></button>`
  const taskLine = (id: string): string => {
    const names: string[] = []
    for (let t = d.byId.get(id), n = 0; t && n < 20; t = t.parentId ? d.byId.get(t.parentId) : undefined, n++) names.unshift(t.name)
    return names.join(" › ")
  }
  const reminderRows = (): Row[] => {
    const out: Row[] = [{ key: "reminders", label: "Task reminders", hint: "An alert at a time, on the days you pick", words: "notifications alerts reminders task time weekdays add", control: ibtn("reminder-add", "plus", "Add a reminder", { tone: "ok", testid: "reminder-add" }) }]
    const edit = alertUi.edit
    if (edit) {
      const tasks = s.tasks.filter((t) => t.state === "active")
      const options = tasks.map((t) => `<option value="${esc(t.id)}" ${t.id === edit.taskId ? "selected" : ""}>${esc(taskLine(t.id))}</option>`).join("")
      const days = [1, 2, 3, 4, 5, 6, 0].map((day) => `<button type="button" class="day-chip" data-act="rem-day" data-v="${day}" aria-pressed="${edit.days.includes(day)}" aria-label="${DAY_NAMES[day]}" title="${DAY_NAMES[day]}">${DAY_LETTERS[day]}</button>`).join("")
      out.push({ key: "reminder-edit", label: "", hint: "", words: "notifications alerts reminders task time weekdays edit", raw: true, control: `<div class="settings-row reminder-form" data-setting="reminder-edit" data-testid="reminder-form"><div class="rem-grid"><select class="inp" data-f="rem-task" data-testid="rem-task" aria-label="Task">${options || '<option value="">No active task</option>'}</select><input class="inp" type="time" data-f="rem-time" data-testid="rem-time" aria-label="Reminder time" value="${esc(edit.time)}"><span class="days" role="group" aria-label="Days">${days}</span><span class="rem-skip">Skip if done today ${alertSwitch("rem-skip", "skip", "Skip if done today", edit.skip, "rem-skip")}</span><span class="rem-actions">${ibtn("reminder-save", "tick", "Save the reminder", { tone: "ok", testid: "rem-save" })}${ibtn("reminder-cancel", "close", "Cancel", { testid: "rem-cancel" })}</span></div><small class="alert-note bad" data-testid="rem-note" role="status">${esc(edit.note)}</small></div>` })
    }
    for (const r of rules.tasks) {
      const task = d.byId.get(r.taskId)
      const live = task?.state === "active"
      out.push({
        key: `reminder-${r.id}`,
        label: task?.name ?? "Deleted task",
        lead: badge(task?.icon ?? "bell", live ? task?.color ?? "#6b7280" : "#8a8f98"),
        hint: `${r.time} · ${daysText(r.days)} · ${r.skip ? "skip if done today" : "always"}${live ? "" : " · task is not active, so no alerts"}`,
        words: `notifications alerts reminders task ${task?.name ?? ""} ${r.time}`,
        control: `${ibtn("reminder-edit", "edit", "Edit the reminder", { id: r.id, tone: "ac", testid: "reminder-edit" })}${ibtn("reminder-del", "trash", "Delete the reminder", { id: r.id, tone: "bad", testid: "reminder-del" })}`,
      })
    }
    return out
  }
  const rows: Record<SettingsSection, Row[]> = {
    display: [
      { key: "theme", label: "Theme", hint: "Light, Dark or follow this device", words: "appearance color colour system", control: seg("Theme", "theme", ["light", "dark", "system"], look.theme) },
      { key: "text", label: "Text size", hint: "Change text without changing the row size", words: "size font type reading small normal large", control: `<select class="inp" data-f="text-size" aria-label="Text size">${["small", "normal", "large"].map((key) => `<option value="${key}" ${sizes.text === key ? "selected" : ""}>${key[0]!.toUpperCase() + key.slice(1)}</option>`).join("")}</select>` },
      { key: "rows", label: "Button and row size", hint: "Compact is denser only with a mouse on the Mac", words: "size density spacing touch compact normal large", control: seg("Button and row size", "row-size", ["compact", "normal", "large"], sizes.rows) },
      { key: "zoom", label: "Overall zoom", hint: "80% to 150%. Slide, or type a number.", words: "size scale magnify interface", control: `<span class="zoom-control"><input type="range" min="80" max="150" step="5" value="${Math.round(sizes.zoom * 100)}" data-f="ui-zoom" aria-label="Overall zoom"><input class="inp zoom-num" type="text" inputmode="numeric" autocomplete="off" value="${Math.round(sizes.zoom * 100)}" data-f="ui-zoom-num" data-testid="zoom-field" aria-label="Overall zoom in percent, 80 to 150"><span class="zoom-pct" aria-hidden="true">%</span></span>` },
      { key: "preview", label: "Live preview", hint: "These sizes stay on this device", words: "size sample reset defaults", control: `<div class="size-preview" data-testid="size-preview"><div class="row" style="--d:0;--c:var(--ac)"><span class="nm"><b>Read a book</b><small>120 this round</small></span><button class="vb" type="button" aria-label="Sample +20" tabindex="-1">+20</button></div></div>${ibtn("sizes-reset", "undo", "Reset sizes", { tone: "warn" })}` },
    ],
    goal: [
      { key: "goal", label: "Goal per round", hint: "Applies to the current round", words: "points target total", control: `<input class="inp num wide" data-f="goal-round" inputmode="numeric" aria-label="Goal per round" value="${fmt(d.goal)}">` },
      { key: "bar", label: "Bar zoom", hint: `0 to ${fmt(d.goal / 100)}, then ${fmt(d.goal / 10)}, then ${fmt(d.goal)}`, words: "scale progress switch", control: `<button class="sw2" data-act="zoom" aria-pressed="${s.settings.barZoom}" aria-label="Bar zoom"><i></i></button>` },
      { key: "round", label: `Round ${d.round?.number ?? 1}`, hint: `Started ${d.round ? shortDate(d.round.start) : "today"}. Only you start a new round.`, words: "new round reset start history", control: `${ibtn("newround", "round", "New round", { tone: "warn" })}` },
    ],
    daily: [
      { key: "tapMin", label: "Default tap length", hint: "Default 20 min. A new tap gets this length. Old taps keep theirs.", words: "daily tap block length end minutes duration default timeline", control: tapLength() },
    ],
    calendar: [
      { key: "weather", label: "Weather forecast", hint: "Show 7 days of weather in Calendar. Off until you set a place.", words: "calendar weather forecast rain temperature switch on off", control: `<button class="sw2" data-act="weather-switch" data-testid="weather-switch" aria-pressed="${s.settings.weatherOn}" aria-label="Weather forecast"><i></i></button>` },
      { key: "place", label: "Place", hint: "Type a city. The forecast comes from Open-Meteo.", words: "calendar weather place city location town map open-meteo", control: placeControl },
      { key: "units", label: "Units", hint: "Temperature in Celsius or Fahrenheit", words: "calendar weather units temperature celsius fahrenheit degrees", control: unitControl },
    ],
    pomodoro: [
      { key: "focusMin", label: "Focus length", hint: "Default 25 min. A task can have its own length in its edit sheet.", words: "pomodoro timer focus block work minutes length", control: step("focusMin", "Focus length", "min") },
      { key: "shortMin", label: "Short break", hint: "Default 5 min", words: "pomodoro timer break rest minutes length", control: step("shortMin", "Short break", "min") },
      { key: "longMin", label: "Long break", hint: "Default 15 min", words: "pomodoro timer break rest minutes length", control: step("longMin", "Long break", "min") },
      { key: "longEvery", label: "Long break after", hint: "Default 4 focus blocks", words: "pomodoro timer break cycle blocks count", control: step("longEvery", "Long break after", "blocks") },
      { key: "autoBreak", label: "Start break by itself", hint: "The next focus block always waits for your tap", words: "pomodoro timer break auto automatic switch", control: switchControl("autoBreak", "Start break by itself") },
      { key: "sound", label: "Sound at the end", hint: "A short beep when a block or a break ends, while the app is open", words: "pomodoro timer sound beep audio alert switch", control: switchControl("sound", "Sound at the end") },
    ],
    notifications: [
      { key: "alerts-device", label: `Alerts on this ${alertUi.device}`, hint: `Alerts show on this ${alertUi.device} only. The rules below are shared.`, words: "notifications alerts push permission device switch on off phone mac", lead: badge("bell", "#d6336c"), note: alertUi.note, control: alertSwitch("alerts-device", "device", `Alerts on this ${alertUi.device}`, alertUi.on, "alerts-device") },
      { key: "alert-streak", label: "Streak reminder", hint: "If you have no good tap yet today", words: "notifications alerts streak daily time good tap reminder evening", lead: badge("flame", "#e8590c"), control: `<input class="inp" type="time" data-f="alert-streak-time" data-testid="alert-streak-time" aria-label="Streak reminder time" value="${esc(rules.streak.time)}">${alertSwitch("alert-switch", "streak", "Streak reminder", rules.streak.on, "alert-streak")}` },
      { key: "alert-focus", label: "Pomodoro: focus and break end", hint: "A system alert when the window is not in front", words: "notifications alerts pomodoro focus break timer end", lead: badge("timer", "#b4489a"), control: alertSwitch("alert-switch", "focus", "Pomodoro alerts", rules.focus, "alert-focus") },
      { key: "alert-goal", label: "Round goal reached", hint: "One alert when the round total reaches the goal", words: "notifications alerts goal round total target reached", lead: badge("target", "#2f9e44"), control: alertSwitch("alert-switch", "goal", "Round goal alert", rules.goal, "alert-goal") },
      { key: "alert-record", label: "New record: best day or best streak", hint: "Off at first", words: "notifications alerts record best day streak trophy", lead: badge("trophy", "#c26c00"), control: alertSwitch("alert-switch", "record", "New record alert", rules.record, "alert-record") },
      ...reminderRows(),
      { key: "alerts-note", label: "", hint: "", words: "notifications alerts phone closed hub mac awake online", raw: true, control: `<p class="alert-foot">The phone has the same section. With the phone app closed, alerts come from the hub on this Mac, so the Mac must be awake and online.</p>` },
    ],
    sync: [{ key: "sync", label: "Sync", hint: "Hub address and connection state", words: "synced syncing offline off hub address connection wifi device", control: syncRow(sync) }],
    shortcuts: [
      ...["Main", "Daily", "Tasks", "Calendar", "Stats"].map((label, index) => ({ key: `view-${index + 1}`, label: `Open ${label}`, hint: "Switch views on a wide Mac window", words: "keyboard shortcut cmd command view navigation", control: `<kbd>Cmd+${index + 1}</kbd>` })),
      { key: "sidebar", label: "Fold the sidebar", hint: "Switch the Mac sidebar between full and icons", words: "keyboard shortcut cmd command backslash collapse sidebar icons", control: "<kbd>Cmd+\\</kbd>" },
      { key: "undo", label: "Undo", hint: "Undo the last action on this device", words: "keyboard shortcut cmd command z", control: "<kbd>Cmd+Z</kbd>" },
      { key: "redo", label: "Redo", hint: "Redo the last undone action", words: "keyboard shortcut shift cmd command z", control: "<kbd>Shift+Cmd+Z</kbd>" },
      { key: "settings", label: "Open Settings", hint: "Open this window on the Mac", words: "keyboard shortcut cmd command comma ,", control: "<kbd>Cmd+,</kbd>" },
      { key: "close", label: "Close window", hint: "Close the top dialog", words: "keyboard shortcut escape esc", control: "<kbd>Esc</kbd>" },
    ],
    about: [{ key: "about", label: "x-habit", hint: `Version ${__X_HABIT_VERSION__}`, words: "about version build app", control: `<span class="build-id">Build ${esc(__X_HABIT_COMMIT__)}</span>` }],
  }
  const searching = Boolean(query.trim())
  const result = SECTIONS.flatMap(([key, label]) => {
    if (!searching && key !== section) return []
    const found = rows[key].filter((r) => !searching || matchesSetting(query, `${label} ${r.label} ${r.hint} ${r.words}`))
    if (!found.length) return []
    return [`<section aria-label="${label}"><h3>${label}</h3>${found.map((r) => r.key === "sync" || r.raw ? r.control : `<div class="settings-row${r.key === "preview" ? " preview-setting" : ""}" data-setting="${r.key}"><span class="lab">${r.lead ?? ""}<span class="lab-text">${esc(r.label)}<small>${esc(r.hint)}</small>${r.note ? `<small class="alert-note bad" data-testid="alerts-note" role="status">${esc(r.note)}</small>` : ""}</span></span><div class="settings-control">${r.control}</div></div>`).join("")}</section>`]
  }).join("")
  return result || `<p class="empty" role="status">No settings match “${esc(query)}”. Try theme, size, zoom or goal.</p>`
}

export class SettingsWindow {
  readonly dialog = document.createElement("dialog")
  private section: SettingsSection = "display"
  private query = ""
  private view: ViewData | undefined
  private opener: HTMLElement | null = null
  // The Place field: the typed text until a place is found, and the line under it.
  place: PlaceState = { text: null, note: "" }
  // The Notifications section: this device's switch, its refusal line and the open reminder form.
  alertUi: AlertUi = { ...NO_ALERT_UI }

  constructor(root: HTMLElement, private readonly look: Look, private readonly sync: SyncView) {
    this.dialog.className = "settings-window"
    this.dialog.setAttribute("aria-labelledby", "settings-title")
    this.dialog.dataset["testid"] = "settings-window"
    this.dialog.innerHTML = `<header class="settings-head"><h2 id="settings-title">Settings</h2><label class="settings-search"><span class="sr-only">Search settings</span><input class="inp" type="search" aria-label="Search settings" placeholder="Search settings" data-f="settings-search"></label>${ibtn("settings-close", "tick", "Done", { tone: "ok", testid: "settings-done" })}</header><div class="settings-layout"><nav class="settings-sections" aria-label="Settings sections">${SECTIONS.map(([key, label, icon, color]) => `<button data-act="settings-section" data-v="${key}"><span class="sicon" style="background:${color}">${ic(icon, 17)}</span><span>${label}</span></button>`).join("")}</nav><div class="settings-content" tabindex="-1"></div></div>`
    root.append(this.dialog)
    this.dialog.addEventListener("cancel", (e) => { e.preventDefault(); this.close() })
    this.dialog.addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLElement>("[data-act]")
      if (button?.dataset["act"] === "settings-close") this.close()
      if (button?.dataset["act"] === "settings-section") {
        this.section = button.dataset["v"] as SettingsSection
        this.query = ""
        this.dialog.querySelector<HTMLInputElement>('[data-f="settings-search"]')!.value = ""
        this.update()
        this.dialog.querySelector(".settings-content")!.scrollTop = 0
      }
    })
    this.dialog.addEventListener("input", (e) => {
      const input = e.target as HTMLInputElement
      if (input.dataset["f"] !== "settings-search") return
      this.query = input.value
      this.update()
      this.dialog.querySelector(".settings-content")!.scrollTop = 0
    })
    this.dialog.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        this.close()
        return
      }
      if (e.key === "Tab") {
        // WebKit can otherwise skip buttons when macOS keyboard access is off.
        const controls = [...this.dialog.querySelectorAll<HTMLElement>("button, input, select, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length)
        const index = controls.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        controls[(index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus()
        return
      }
      const button = (e.target as Element).closest<HTMLButtonElement>('[data-act="settings-section"]')
      if (!button || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return
      e.preventDefault()
      const buttons = [...this.dialog.querySelectorAll<HTMLButtonElement>('[data-act="settings-section"]')]
      const index = buttons.indexOf(button)
      const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
      buttons[next]?.click()
      buttons[next]?.focus()
    })
  }

  get open(): boolean { return this.dialog.open }

  show(v: ViewData, opener?: HTMLElement, section: SettingsSection = "display"): void {
    if (!this.open) {
      this.opener = opener ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null)
      this.section = section
      this.query = ""
      this.dialog.querySelector<HTMLInputElement>('[data-f="settings-search"]')!.value = ""
      this.dialog.showModal()
    }
    this.update(v)
    this.dialog.querySelector<HTMLInputElement>('[data-f="settings-search"]')?.focus()
  }

  close(): void {
    this.dialog.close()
    const fallback = [...document.querySelectorAll<HTMLElement>('[data-act="settings"]')].find((el) => el.getClientRects().length)
    const focus = this.opener?.isConnected ? this.opener : fallback
    focus?.focus({ preventScroll: true })
  }

  update(v = this.view): void {
    if (v) this.view = v
    if (!this.open || !this.view) return
    const pane = this.dialog.querySelector<HTMLElement>(".settings-content")!
    const scroll = pane.scrollTop
    const focused = document.activeElement as HTMLElement | null
    const field = focused?.dataset["f"]
    const draft = focused instanceof HTMLInputElement && (field === "goal-round" || field === "weather-place") ? { text: focused.value, start: focused.selectionStart, end: focused.selectionEnd } : null
    const act = focused?.dataset["act"]
    const value = focused?.dataset["v"]
    pane.innerHTML = settingsContent(this.view, this.look, this.sync, this.section, this.query, this.place, this.alertUi)
    pane.scrollTop = scroll
    for (const button of this.dialog.querySelectorAll<HTMLElement>('[data-act="settings-section"]')) {
      const chosen = !this.query.trim() && button.dataset["v"] === this.section
      button.setAttribute("aria-current", String(chosen))
      button.tabIndex = chosen || this.query.trim() && button.dataset["v"] === this.section ? 0 : -1
    }
    if (focused && !focused.isConnected) {
      const selector = field ? `[data-f="${CSS.escape(field)}"]` : act ? `[data-act="${CSS.escape(act)}"]${value ? `[data-v="${CSS.escape(value)}"]` : ""}` : ""
      const next = selector ? pane.querySelector<HTMLElement>(selector) : null
      if (draft && next instanceof HTMLInputElement) {
        next.value = draft.text
        next.setSelectionRange(draft.start, draft.end)
      }
      next?.focus({ preventScroll: true })
    }
  }
}
