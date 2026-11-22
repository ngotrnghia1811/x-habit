import { chainTypeOf, DEFAULT_GAP, gapText, parseChainNumber, parseGap } from "../data/chain"
import { LOCAL, type Store } from "../data/actions"
import { derive, roundChains, type Derived } from "../data/derive"
import { logEntries, snapshot } from "../data/doc"
import { addDays, dayStart } from "../data/derive"
import { stripPercent } from "../data/main-cards"
import { moveMonth, type ChartRange } from "../data/stats"
import { clampHour, editableDay, EDIT_DAYS_TEXT, endCheck, endClock, endFromText, entryTask, fitHourRem, HEAD_REM, hourRemFor, loadDayView, RULER_PAD_REM, saveDayView, tapEnd, TAP_LEN_RANGE, taskChoices, type DayEntry } from "../data/day"
import { fmt, signed } from "../data/format"
import { deviceId, saveClosedGroups, loadClosedGroups, loadPendingFolds, loadPendingOpen, savePendingFolds, savePendingOpen } from "../data/prefs"
import { dropCheck, leftCount } from "../data/pending"
import type { PendingGroup, Tap, TaskState, Timer } from "../data/types"
import { focusMinutes, phaseLength, POMODORO_RANGE, type PomodoroNumber } from "../data/focus"
import { AlertRunner, makeNotifier, makePush } from "./alert-runner"
import { beep, taskPath, updateStrip, wakeAudio } from "./focus-strip"
import { dateKey } from "../data/stats"
import { pendingPanel, type OneOffEdit, type PanelMode } from "./pending-panel"
import { wireTapDrag } from "./tap-drag"
import { Panels } from "./panels"
import { askErase, askOk } from "./ask-dialog"
import { ERASE_WARNING, eraseLines } from "../data/erase"
import { wireDrag } from "./drag"
import { editSheet } from "./edit-sheet"
import { newReminderDraft, reminderDraft, type ReminderDraft } from "./reminder-field"
import { ic } from "./icons"
import { mainTab } from "./main-tab"
import { cardMenu, fitMenu, wireCardMenu, type CardRef } from "./row-menu"
import type { SyncView } from "../sync/room-link"
import { defaultFetcher, lookupPlace, WeatherFeed } from "../data/weather-feed"
import { SettingsWindow, syncRow } from "./settings-window"
import { tabSlot } from "./tab-slot"
import { tasksTab } from "./tasks-tab"
import { TaskTable } from "./task-table"
import { statsTab } from "./stats-tab"
import { calendarTab } from "./calendar-tab"
import { dayTab } from "./day-tab"
import type { Look } from "./theme"
import { fly, Toast } from "./toast"
import type { UpdateWatch } from "./app-update"
import { topBar, wireKeyboardScroll } from "./top-bar"
import type { TabName, UiState, ViewData } from "./view-state"

// The screen: the tabs, the view of the current tab and the overlays (row
// menu, edit sheet). One delegated click handler reads data-act.

const TABS: [TabName, string, string][] = [
  ["main", "home", "Main"],
  ["day", "clock", "Daily"],
  ["tasks", "tasks", "Tasks"],
  ["calendar", "calendar", "Calendar"],
  ["stats", "stats", "Stats"],
]

const DESKTOP_LAYOUT = "(min-width: 1000px) and (hover: hover) and (pointer: fine)"

const STATE_DONE: Record<TaskState, string> = { active: "restored", hidden: "hidden", archived: "archived", deleted: "deleted" }

// The inputs that keep their focus and caret over a redraw.
const FIELDS = ["oneoff", "oo-name", "oo-value", "tap-time", "tap-end"]

export class App {
  private readonly ui: UiState = {
    tab: "main",
    tag: "all",
    filter: "active",
    tasksView: "list",
    editId: null,
    menu: null,
    closed: loadClosedGroups(),
    focusName: false,
    lastPct: null,
    statsTag: "all",
    statsRange: "day",
    logFilter: { action: "all", date: "", device: "all" },
    logLimit: 30,
    calendarView: "month",
    calendarDay: dayStart(Date.now()),
  }
  private readonly tabs = document.createElement("nav")
  private readonly view = document.createElement("main")
  // The top bar and the view share one column, so the sidebar of the Mac stays full height (Q-A 40.4).
  private readonly main = document.createElement("div")
  private readonly bar = document.createElement("header")
  private barHtml = ""
  // The buttons of the open tab in the top bar (Q-A 43.3). render() sets it. The sync dot and the update button redraw the bar with the last one.
  private barSlot = ""
  // Set by main.ts when a page from the hub watches for a new build (Q-A 40.8). The Mac app has none.
  private updates: UpdateWatch | null = null
  private readonly ovl = document.createElement("div")
  private readonly toast: Toast
  private readonly settings: SettingsWindow
  private pendingOpen = loadPendingOpen()
  private readonly panels: Panels
  private readonly table: TaskTable
  // While a drag from Pending runs, the floating panel keeps its old rows so the touched row stays in the page.
  private dragging = false
  // The reminder that is open in the Edit panel (Q-A 40.5). It belongs to the task of the open panel.
  private remDraft: ReminderDraft | null = null
  private readonly tapDrag: { takeSuppress: () => boolean }
  // The folded groups of Pending (Q-A 21.4) and the text of the one-off field. Both survive a redraw.
  private readonly folds = loadPendingFolds()
  private oneOffDraft = ""
  // The one-off row that is open for editing (Q-A 26.5), the tap with its time field open and the tap that a finger selected (Q-A 26.4).
  private oneOffEdit: OneOffEdit | null = null
  private tapEdit: { id: string; value: string; to: string } | null = null
  // The last scroll position of the Daily timeline. A drag from Pending keeps it (Q-A 29.1).
  private daySaved: { day: string; top: number } | null = null
  private selTap: string | null = null
  private readonly weather: WeatherFeed
  // The alerts of this device (Q-A 5.3).
  private readonly alerts: AlertRunner
  // Daily: Fit day and the hour spacing are per device (Q-A 20.7). fitRem is the last hour height that Fit day measured.
  private dayView = loadDayView()
  private fitRem = 0
  private resizeTimer: ReturnType<typeof setTimeout> | undefined
  private d!: Derived
  private lastScale: number | null = null
  private pointerDown = false
  private dayEntry: DayEntry | null = null
  private clockDay = dayStart(Date.now())
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  // The timer at the last look. undefined: not looked yet, so no end message at start.
  private seenTimer: Timer | null | undefined
  private readonly menuWire: { takeSuppress: () => boolean }
  private readonly dragWire: { takeSuppress: () => boolean }

  constructor(
    private readonly root: HTMLElement,
    private readonly store: Store,
    private readonly look: Look,
    private readonly sync: SyncView,
  ) {
    this.tabs.className = "tabs"
    this.tabs.setAttribute("aria-label", "Tabs")
    this.view.className = "view"
    this.ovl.className = "ovl"
    this.main.className = "main-col"
    this.bar.className = "topbar"
    this.bar.setAttribute("aria-label", "Top bar")
    this.main.append(this.bar, this.view)
    root.append(this.tabs, this.main, this.ovl)
    // A field that opens the phone keyboard scrolls into view (Q-A 40.6).
    wireKeyboardScroll()
    this.toast = new Toast(() => this.undo())
    this.settings = new SettingsWindow(root, look, sync)
    this.weather = new WeatherFeed(defaultFetcher, () => this.render())
    // The hub is the page that served the app. A page with ?hub=off, the dev server and the Mac app (x-habit://app) have none to ask for push.
    const hubBase = !import.meta.env.DEV && /^https?:$/.test(location.protocol) && new URLSearchParams(location.search).get("hub") !== "off" ? location.origin : null
    this.alerts = new AlertRunner(store, makeNotifier(window.xHabitDesktop, () => matchMedia(DESKTOP_LAYOUT).matches), makePush(hubBase, deviceId()))
    this.panels = new Panels(root, this.tabs, () => matchMedia(DESKTOP_LAYOUT).matches)
    this.table = new TaskTable(store, () => this.refresh())
    // A drag shows Daily, so the hours are on screen. A drag that ends without a tap puts the screen back.
    let before: { tab: TabName; day: number } | null = null
    this.tapDrag = wireTapDrag(root, {
      // The drag of a Pending row keeps the rows of the floating panel until it ends (Q-A 30.2).
      start: () => { this.dragging = true },
      // The pointer left Pending. Daily comes into view, so the hours are under the pointer.
      begin: () => {
        before = { tab: this.ui.tab, day: this.ui.calendarDay }
        this.dragging = true
        this.ui.tab = "day"
        this.ui.calendarDay = dayStart(Date.now())
        this.render()
      },
      check: (date, minute) => {
        const check = dropCheck(snapshot(this.store.doc), date, minute, Date.now())
        return check.ok ? null : check.reason
      },
      drop: (task, date, minute) => this.dropTap(task, date, minute),
      move: (tapId, date, minute) => this.moveTap(tapId, date, minute),
      checkEnd: (tapId, end) => {
        const tap = snapshot(this.store.doc).taps.find((x) => x.id === tapId)
        if (!tap || tap.mark !== "none") return "Not a counted tap"
        if (!editableDay(tap.time, Date.now())) return EDIT_DAYS_TEXT
        const check = endCheck(tap, tap.time, end)
        return check.ok ? null : check.reason
      },
      end: (tapId, end) => this.endTap(tapId, end),
      reorder: (task, target, place) => this.reorderPending(task, target, place),
      swap: (from, to) => this.swapGroups(from, to),
      menu: (card, x, y) => this.openMenu(card, x, y),
      refused: (reason, kind) => this.refresh(`${kind === "drop" ? "Not logged" : kind === "move" ? "Not moved" : "Not changed"}: ${reason}.`),
      finish: (dropped, kind) => {
        if (kind !== "drop" && kind !== "group") return
        this.dragging = false
        const back = before
        before = null
        if (dropped || !back) return
        this.ui.tab = back.tab
        this.ui.calendarDay = back.day
        this.render()
      },
    })
    // The wheel and the trackpad scroll the hour strip of Calendar sideways (Q-A 37.2). The page keeps still while the strip can move.
    this.view.addEventListener("wheel", (e) => {
      const strip = (e.target as HTMLElement).closest?.<HTMLElement>(".hour-strip")
      if (!strip || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const max = strip.scrollWidth - strip.clientWidth
      if (max <= 0 || (e.deltaY < 0 && strip.scrollLeft <= 0) || (e.deltaY > 0 && strip.scrollLeft >= max - 1)) return
      strip.scrollLeft += e.deltaY
      e.preventDefault()
    }, { passive: false })
    this.view.addEventListener("scroll", (e) => {
      const t = e.target as HTMLElement
      if (t.matches?.(".day-scroll")) this.daySaved = { day: t.dataset["day"] ?? "", top: t.scrollTop }
    }, true)
    root.addEventListener("click", (e) => { wakeAudio(); this.onClick(e) })
    root.addEventListener("change", (e) => this.onChange(e))
    root.addEventListener("keydown", (e) => this.onFieldKey(e))
    root.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement
      if (el.dataset["f"] === "ui-zoom") {
        this.look.setUiScale(Number(el.value) / 100)
        this.settings.dialog.querySelector<HTMLInputElement>('[data-testid="zoom-field"]')!.value = String(Math.round(this.look.uiScale * 100))
      } else if (el.dataset["f"] === "ui-zoom-num") {
        // The typed number counts when it is entered (Q-A 40.6). While you type, nothing changes.
      } else if (el.dataset["f"] === "oneoff") this.oneOffDraft = el.value
      else if (el.dataset["f"] === "oo-name" && this.oneOffEdit) this.oneOffEdit.name = el.value
      else if (el.dataset["f"] === "oo-value" && this.oneOffEdit) this.oneOffEdit.value = el.value
      else if (el.dataset["f"] === "tap-time" && this.tapEdit) this.tapEdit.value = el.value
      else if (el.dataset["f"] === "tap-end" && this.tapEdit) this.tapEdit.to = el.value
      else if (el.dataset["f"] === "rem-time" && this.remDraft) this.remDraft.time = el.value
      else this.onDayInput(e)
    })
    root.addEventListener("submit", (e) => {
      if ((e.target as Element).matches(".day-entry")) {
        e.preventDefault()
        this.submitDay()
      } else if ((e.target as Element).matches(".pending-add")) {
        e.preventDefault()
        this.addOneOff()
      } else if ((e.target as Element).matches(".pending-edit")) {
        e.preventDefault()
        this.saveOneOffEdit()
      } else if ((e.target as Element).matches(".ev-edit")) {
        e.preventDefault()
        this.saveTapEdit()
      }
    })
    document.addEventListener("keydown", (e) => this.onKey(e))
    document.addEventListener("pointerdown", () => (this.pointerDown = true), true)
    document.addEventListener("pointerup", () => (this.pointerDown = false), true)
    document.addEventListener("pointercancel", () => (this.pointerDown = false), true)
    // One menu for every card (Q-A 30.4). The root sees Main, Pending, the floating panels, Tasks and Daily.
    this.menuWire = wireCardMenu(root, (card, x, y) => this.openMenu(card, x, y))
    this.dragWire = wireDrag(this.view, (id, targetId, place) => {
      const name = this.store.task(id)?.name ?? "Task"
      if (this.store.moveTask(id, targetId, place)) {
        const target = this.store.task(targetId)?.name ?? ""
        this.refresh(place === "inside" ? `${name} moved into ${target}` : `${name} moved`, true)
      } else {
        this.refresh(`${name} cannot go inside itself`)
      }
    })
    // WHY only the row: a full redraw would reset a field that the user types in.
    sync.onChange(() => {
      const el = this.settings.dialog.querySelector('[data-testid="sync-row"]')
      if (el) el.outerHTML = syncRow(sync)
      this.drawBar()
    })
    // Changes from another origin (the saved data, the hub) redraw too.
    store.doc.on("afterTransaction", (tr) => {
      if (tr.origin !== LOCAL) this.refresh()
    })
    this.refresh()
    matchMedia(DESKTOP_LAYOUT).addEventListener("change", () => this.render())
    // A new window size gives Fit day a new box height.
    addEventListener("resize", () => {
      clearTimeout(this.resizeTimer)
      this.resizeTimer = setTimeout(() => { if (this.ui.tab === "day") this.render() }, 120)
    })
    // A clock refresh preserves the timeline position and the input caret.
    window.setInterval(() => { this.tickDay(); this.alerts.check() }, 15_000)
    // The Pomodoro tick changes only the strip, unless a phase ends.
    window.setInterval(() => this.tickFocus(), 1000)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) { this.tickDay(); this.tickFocus() }
      this.alerts.check()
    })
    // Back online after a failed forecast request: ask again now.
    addEventListener("online", () => this.weather.retry())
  }

  // ---- drawing ----

  private data(): ViewData {
    const s = snapshot(this.store.doc)
    this.d = derive(s, Date.now())
    if (this.ui.editId && !this.d.byId.has(this.ui.editId)) this.ui.editId = null
    const menu = this.ui.menu
    if (menu && (menu.kind === "tap" ? !s.taps.some((t) => t.id === menu.id) : !this.d.byId.has(menu.id))) this.ui.menu = null
    return { s, d: this.d, ui: this.ui, canUndo: this.store.history.canUndo, canRedo: this.store.history.canRedo }
  }

  render(): void {
    clearTimeout(this.renderTimer)
    this.renderTimer = undefined
    const v = this.data()
    // A request starts only when the weather is on, has a place and this device must ask (Q-A 36.9).
    this.weather.sync(v.s.settings)
    const focusedEdge = document.activeElement?.closest(".planning-workspace [data-edge]") ? "pending" : null
    const pendingPanelScroll = this.view.querySelector(".pending-panel")?.scrollTop ?? 0
    const floatScroll = this.panels.body.querySelector(".pending-groups")?.scrollTop ?? 0
    const oldTimeline = this.view.querySelector<HTMLElement>(".day-scroll")
    const dayScroll = oldTimeline?.scrollTop
    const oldStrip = this.view.querySelector<HTMLElement>(".hour-strip")
    const stripKeep = oldStrip ? this.stripAnchor(oldStrip) : null
    const oldDay = oldTimeline?.dataset["day"]
    const input = this.view.querySelector<HTMLInputElement>("#day-query")
    const editingDay = input === document.activeElement
    const focusedDayButton = document.activeElement?.closest<HTMLElement>(".day-entry button")
    const caret = input?.selectionStart ?? 0
    const typing = document.activeElement instanceof HTMLInputElement && FIELDS.includes(document.activeElement.dataset["f"] ?? "") ? document.activeElement : null
    const typingField = typing?.dataset["f"] ?? ""
    const typingCaret = typing?.selectionStart ?? 0
    if (this.dayEntry && (this.dayEntry.day !== dayStart(Date.now()) || this.ui.tab !== "day" || dayStart(this.ui.calendarDay) !== this.dayEntry.day)) this.dayEntry = null
    const collapsed = this.panels.collapsed
    const menuHtml = cardMenu(v)
    this.tabs.innerHTML = `<div class="sidebar-head"><span class="sidebar-brand" aria-hidden="true">${ic("spark", 22)} x-habit</span><button class="ib side-toggle" data-act="side-toggle" data-testid="side-toggle" aria-expanded="${!collapsed}" aria-label="${collapsed ? "Expand sidebar" : "Collapse sidebar"}" title="${collapsed ? "Expand sidebar" : "Collapse sidebar"} (Cmd+\\)">${ic("chev", 18)}</button></div>` + TABS.map(
      ([k, icon, label], index) =>
        `<button class="tab nav-${k}" data-act="tab" data-v="${k}" data-testid="tab-${k}" title="${label} (Cmd+${index + 1})" ${this.ui.tab === k ? 'aria-current="page"' : ""}><span class="nav-icon">${ic(icon, 22)}</span><span>${label}</span><kbd class="nav-key" aria-hidden="true">⌘${index + 1}</kbd></button>`,
    ).join("")
    this.barSlot = tabSlot(v, { desktop: matchMedia(DESKTOP_LAYOUT).matches, pendingOpen: this.pendingOpen })
    this.drawBar()
    // WHY: Daily, Calendar and Tasks lost their head row (P40). Their first block must not keep the gap that sat under it.
    this.view.dataset["tab"] = this.ui.tab
    const scroll = this.view.scrollTop
    let pct: number | null = null
    if (this.ui.tab === "main") {
      // The small cards of Daily, Calendar and Stats (Q-A 43.4). The weather is the cache that Calendar uses. No extra request.
      const m = mainTab(v, Date.now(), { desktop: matchMedia(DESKTOP_LAYOUT).matches, weather: this.weather.view() })
      this.view.innerHTML = m.html
      pct = m.pct
    } else if (this.ui.tab === "tasks") {
      const desktopLayout = matchMedia(DESKTOP_LAYOUT).matches
      if (desktopLayout && this.ui.tasksView === "table") {
        // The table element stays in place, so a redraw keeps the focus and the cell that you type in (Q-A 30.6).
        this.table.sync(v)
        if (this.view.firstElementChild !== this.table.root || this.view.childElementCount !== 1) this.view.replaceChildren(this.table.root)
      } else this.view.innerHTML = tasksTab(v)
    }
    else if (this.ui.tab === "stats") this.view.innerHTML = statsTab(v, logEntries(this.store.doc), Date.now())
    else if (this.ui.tab === "calendar") this.view.innerHTML = calendarTab(v, logEntries(this.store.doc), this.weather.view())
    else if (this.ui.tab === "day") this.view.innerHTML = dayTab(v, logEntries(this.store.doc), this.dayEntry, Date.now(), this.dayView, hourRemFor(this.dayView, this.fitRem), { edit: this.tapEdit, sel: this.selTap })
    const withPending = this.ui.tab === "main" || this.ui.tab === "day"
    const desktop = matchMedia(DESKTOP_LAYOUT).matches
    const floating = this.panels.floating
    const docked = desktop && this.pendingOpen && !floating
    if (withPending) {
      const content = this.view.innerHTML
      // WHY no button on the Mac: a folded Pending is the floating square, so there is one opener (Q-A 20.7).
      // The phone button sits in the top bar (ui/tab-slot.ts). It opens and folds the floating panel (Q-A 40.3, Q-A 43.3).
      this.view.innerHTML = `<div class="planning-workspace"><div class="planning-content">${content}</div>${docked ? this.panels.pendingEdge() : ""}<aside id="pending-panel" class="pending-panel${docked ? " is-open" : ""}" aria-label="Pending tasks">${docked ? pendingPanel(v, Date.now(), "docked", this.folds, this.oneOffDraft, this.oneOffEdit) : ""}</aside></div>`
    }
    // The floating panel lives outside the view, so it stays over every tab. On the phone it always floats (Q-A 40.3).
    const showFloat = floating && this.pendingOpen
    const left = leftCount(v.s, Date.now())
    const square = this.panels.square
    const showSquare = !this.pendingOpen && (withPending || floating)
    square.hidden = !showSquare
    if (showSquare) {
      square.dataset["act"] = "pending-toggle"
      square.setAttribute("aria-expanded", "false")
      square.setAttribute("aria-label", `Open pending tasks, ${left} left`)
      square.title = `Pending tasks, ${left} left. Click to open. Drag to move.`
      square.innerHTML = `${ic("tasks", 22)}<b class="pending-badge" data-testid="pending-badge">${left}</b>`
    } else delete square.dataset["act"]
    this.panels.float.hidden = !showFloat
    // A drag from the floating panel keeps its rows. A finger that touched a removed row would lose its events.
    if (!this.dragging || !showFloat) {
      this.panels.body.innerHTML = showFloat ? pendingPanel(v, Date.now(), desktop ? "float" : "phone", this.folds, this.oneOffDraft, this.oneOffEdit) : ""
      const floatGroups = this.panels.body.querySelector(".pending-groups")
      if (floatGroups) floatGroups.scrollTop = floatScroll
    }
    // The tab bar has its height now, and the layout may have changed. Place the floating panel and the square again.
    this.panels.apply()
    const nextPanel = this.view.querySelector(".pending-panel")
    if (nextPanel) nextPanel.scrollTop = pendingPanelScroll
    if (focusedEdge) this.view.querySelector<HTMLElement>('[data-edge="pending"]')?.focus({ preventScroll: true })
    if (typing) {
      const next = this.fieldOf(typingField)
      next?.focus({ preventScroll: true })
      next?.setSelectionRange(typingCaret, typingCaret)
    }
    this.view.scrollTop = scroll
    // A redraw keeps the place in the hour strip. The first hour in view stays in view (Q-A 37.2).
    const strip = this.view.querySelector<HTMLElement>(".hour-strip")
    if (strip && stripKeep && strip.dataset["date"] === stripKeep.date) this.restoreStrip(strip, stripKeep)
    if (this.sizeDay()) return
    const timeline = this.view.querySelector<HTMLElement>(".day-scroll")
    if (timeline) {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const now = this.view.querySelector<HTMLElement>(".day-now")
      // A drag from Pending keeps the place where the user left Daily. It does not jump to Now (Q-A 29.1).
      const saved = this.daySaved
      const kept = this.dragging && saved && saved.day === timeline.dataset["day"] ? saved.top : undefined
      timeline.scrollTop = oldDay === timeline.dataset["day"] && dayScroll !== undefined ? dayScroll : kept ?? this.startScroll(timeline, now, rem)
    }
    if (editingDay && this.dayEntry) {
      const next = this.view.querySelector<HTMLInputElement>("#day-query")
      next?.focus({ preventScroll: true })
      next?.setSelectionRange(caret, caret)
    } else if (focusedDayButton && this.dayEntry) {
      const act = focusedDayButton.dataset["act"]
      const id = focusedDayButton.dataset["id"]
      const selector = act ? `[data-act="${act}"]${id ? `[data-id="${CSS.escape(id)}"]` : ""}` : '[type="submit"]'
      this.view.querySelector<HTMLElement>(`.day-entry ${selector}`)?.focus({ preventScroll: true })
    }
    const sheetScroll = this.ovl.querySelector(".sheet")?.scrollTop ?? 0
    if (this.remDraft && this.remDraft.taskId !== this.ui.editId) this.remDraft = null
    this.ovl.innerHTML = menuHtml + editSheet(v, this.remDraft)
    const sheet = this.ovl.querySelector(".sheet")
    if (sheet) sheet.scrollTop = sheetScroll
    fitMenu(this.ovl.querySelector<HTMLElement>(".menu"))
    this.settings.alertUi.on = this.alerts.on
    this.settings.alertUi.device = this.alerts.notifier.device
    this.settings.update(v)
    this.alerts.check()
    if (pct !== null) {
      this.ui.lastPct = pct
      const fill = this.view.querySelector<HTMLElement>(".fill")
      // WHY two frames: the bar first paints at the old width, then it grows.
      if (fill) requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = `${fill.dataset["to"] ?? 0}%`)))
    }
    if (this.ui.focusName) {
      this.ui.focusName = false
      const name = this.ovl.querySelector<HTMLInputElement>('[data-f="name"]')
      name?.focus()
      name?.select()
    }
    this.watchFocus()
  }

  // ---- the card menu (Q-A 30.4) ----

  // The menu of a card, at the place of the click or the lift. The first item takes the focus, so the keys work.
  private openMenu(card: CardRef, x: number, y: number): void {
    this.ui.menu = { ...card, x, y }
    this.render()
    this.ovl.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }

  // Edit opens the same Edit panel from every tab.
  private openEdit(taskId: string): void {
    this.ui.editId = taskId
    this.render()
  }

  // A move inside Pending (Q-A 30.5). It changes only the view: no Undo step and no log row.
  private reorderPending(taskId: string, targetId: string, place: "before" | "after"): void {
    const name = this.store.task(taskId)?.name ?? "Task"
    if (this.store.reorderPending(taskId, targetId, place)) this.refresh(`${name} moved ${place === "before" ? "above" : "below"} ${this.store.task(targetId)?.name ?? "the row"}`)
    else this.render()
  }

  private swapGroups(from: PendingGroup, to: PendingGroup): void {
    if (this.store.swapPendingGroups(from, to)) this.refresh(`${from === "oneoff" ? "One-off" : "Repeated"} tasks moved ${snapshot(this.store.doc).pending?.groups[0] === from ? "above" : "below"} ${to === "oneoff" ? "One-off" : "Repeated"} tasks`)
    else this.render()
  }

  // The pencil of a Daily block: its time field opens, with the start and the end in it (Q-A 26.4, Q-A 29.2).
  private startTapEdit(id: string): void {
    const tap = snapshot(this.store.doc).taps.find((x) => x.id === id)
    if (!tap) return
    const when = new Date(tap.time)
    this.tapEdit = { id, value: `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`, to: endClock(tapEnd(tap), tap.time) }
    this.selTap = id
    this.render()
    const field = this.fieldOf("tap-time")
    field?.focus({ preventScroll: true })
    field?.select()
  }

  // ---- Pomodoro (Q-A 15.2, Q-A 15.3) ----

  private tickFocus(): void {
    if (this.store.tickFocus().length) this.refreshSoon()
    else updateStrip(this.view, this.store.focusTimer(), Date.now())
  }

  // A phase that ended at its planned time gets a beep and a bottom message
  // on each open device. A Skip, a Stop or an old end (a sleeping Mac) does not.
  private watchFocus(): void {
    const t = this.store.focusTimer()
    const prev = this.seenTimer
    this.seenTimer = t
    if (!prev || !t || prev.id !== t.id || prev.status !== "running" || t.seq !== prev.seq + 1) return
    const end = prev.start + prev.length
    if (t.start !== end || Date.now() - end > 60_000) return
    const s = snapshot(this.store.doc).settings
    const task = this.store.task(t.taskId)
    const text = prev.phase === "focus"
      ? `Focus done: ${Math.round(prev.length / 60_000)} min, ${task?.name ?? "Deleted task"}. ${t.status === "running" ? `Break ${Math.round(t.length / 60_000)} min.` : "Start the break when you are ready."}`
      : "Break done. Start focus when you are ready."
    if (s.sound) beep()
    this.toast.show(text, false)
    // The system alert shows only when the window is not in front (Q-A 5.3).
    this.alerts.focusEnded(prev, task?.name)
  }

  // ⏱ on a row. On the task of the timer it pauses or resumes. On another
  // task it asks first, because only one timer runs (Q-A 15.3).
  private async startFocus(id: string): Promise<void> {
    const task = this.store.task(id)
    const t = this.store.focusTimer()
    if (!task || task.value === null) return
    if (t?.taskId === id) {
      if (t.status === "running") this.store.pauseFocus()
      else this.store.resumeFocus()
      this.render()
      return
    }
    if (t && !(await askOk(`A timer runs for ${taskPath(this.d.byId, t.taskId)}. Stop it and start ${task.name}?`, "Stop and start", true))) return
    this.store.startFocus(id)
    this.refresh(`Focus ${Math.round(phaseLength("focus", task, snapshot(this.store.doc).settings) / 60_000)} min: ${task.name}`)
  }

  // Stop and Skip say what counted: 1 minute or more of focus (Q-A 15.3).
  private endFocus(how: "stop" | "skip"): void {
    const t = this.store.focusTimer()
    if (!t) return
    const min = focusMinutes(t, Date.now())
    const name = this.store.task(t.taskId)?.name ?? "Deleted task"
    if (!(how === "stop" ? this.store.stopFocus() : this.store.skipFocus())) return
    const done = how === "stop" ? "stopped" : "skipped"
    this.refresh(t.phase !== "focus" ? (how === "stop" ? "Timer stopped." : "Break skipped. Start focus when you are ready.")
      : t.status === "waiting" ? "Timer stopped."
      : min >= 1 ? `Focus ${done}: ${min} min, ${name}.` : `Focus ${done}. Less than 1 minute does not count.`)
  }

  // Redraws, and shows the message with the bar zoom note when the scale changed.
  private refresh(message?: string, withUndo = false): void {
    this.render()
    const scale = this.d.scale
    let zoom: string | null = null
    if (this.lastScale !== null && scale !== this.lastScale) {
      zoom = `Bar zoomed ${scale > this.lastScale ? "out" : "in"}: 0 to ${fmt(scale)}`
    }
    this.lastScale = scale
    const text = message ? (zoom ? `${message} \u00b7 ${zoom}` : message) : zoom
    if (text) this.toast.show(text, withUndo && Boolean(message))
  }

  // After a field change: wait until the click that moved the focus ends,
  // because a redraw under the pointer would lose that click.
  private refreshSoon(): void {
    const run = (): void => {
      if (this.pointerDown) {
        document.addEventListener("pointerup", () => setTimeout(run, 0), { once: true })
        return
      }
      this.refresh()
    }
    clearTimeout(this.renderTimer)
    this.renderTimer = setTimeout(run, 0)
  }

  // ---- actions ----

  // The top bar changes only when its text changes, so a button that has the focus keeps it.
  private drawBar(): void {
    const label = TABS.find(([k]) => k === this.ui.tab)?.[2] ?? ""
    const html = topBar({ label, now: Date.now(), sync: this.sync, canUndo: this.store.history.canUndo, canRedo: this.store.history.canRedo, update: this.updates?.state, slot: this.barSlot })
    if (html === this.barHtml) return
    // A button that changes (Month, Week, List, Table, Pending) is a new element. The focus goes to the same button again (Q-A 43.3).
    const held = document.activeElement instanceof HTMLElement && this.bar.contains(document.activeElement) ? document.activeElement : null
    const sel = held?.dataset["act"] ? `[data-act="${held.dataset["act"]}"]${held.dataset["v"] !== undefined ? `[data-v="${CSS.escape(held.dataset["v"])}"]` : ""}` : null
    this.barHtml = html
    this.bar.innerHTML = html
    if (sel) this.bar.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true })
  }

  // The reload button of the top bar shows while a new build waits (Q-A 40.8).
  watchUpdates(watch: UpdateWatch): void {
    this.updates = watch
    watch.onChange(() => this.drawBar())
    this.drawBar()
  }

  private tickDay(): void {
    const today = dayStart(Date.now())
    const changed = today !== this.clockDay
    this.clockDay = today
    if (changed) this.dayEntry = null
    if (this.pointerDown && !changed) return
    if (changed || this.ui.tab === "day") this.render()
    // Main only moves the Now line of its Today strip. A full redraw would drop a hover or an open field (Q-A 43.4).
    else if (this.ui.tab === "main") {
      const percent = `${stripPercent(Date.now(), today)}%`
      for (const line of this.view.querySelectorAll<HTMLElement>(".mini-now")) line.style.left = percent
    }
  }

  // The Daily box takes the free height of the view. Fit day sets the hour height from that box,
  // so all 24 hours show without a scroll. Returns true when it redrew with a new hour height.
  private sizeDay(): boolean {
    const box = this.view.querySelector<HTMLElement>(".day-scroll")
    if (!box) return false
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const below = (el: Element | null, side: "paddingBottom" | "marginBottom"): number => el ? parseFloat(getComputedStyle(el)[side]) || 0 : 0
    const top = box.getBoundingClientRect().top - this.view.getBoundingClientRect().top + this.view.scrollTop
    const free = this.view.clientHeight - top - below(this.view, "paddingBottom") - below(box, "marginBottom") - below(box.parentElement, "paddingBottom")
    // Fit day never needs an inner scroll: if the view is too short, the page scrolls instead.
    // Today has a day header above its ruler when yesterday shows too (Q-A 30.7). Fit day fits today only.
    const head = box.querySelector(".day-sec-head") ? HEAD_REM * rem : 0
    const least = this.dayView.fit ? (24 + RULER_PAD_REM) * rem + 2 + head : 14 * rem
    box.style.height = `${Math.ceil(Math.max(least, free))}px`
    if (!this.dayView.fit) return false
    const next = fitHourRem(box.clientHeight - head, rem)
    if (next <= 0 || Math.abs(next - this.fitRem) < 0.005) return false
    this.fitRem = next
    this.render()
    return true
  }

  // The hour strip of Calendar keeps its place over a redraw. The first hour in view is the anchor, so an hour that
  // leaves at the front (the clock moved on) does not shift the cells (Q-A 37.2).
  private stripAnchor(strip: HTMLElement): { date: string; hour: string; off: number } | null {
    const box = strip.getBoundingClientRect()
    const cell = [...strip.querySelectorAll<HTMLElement>(".hr-cell")].find((c) => c.getBoundingClientRect().right > box.left + 1)
    return cell ? { date: strip.dataset["date"] ?? "", hour: cell.dataset["hour"] ?? "", off: cell.getBoundingClientRect().left - box.left } : null
  }

  private restoreStrip(strip: HTMLElement, keep: { hour: string; off: number }): void {
    const cell = strip.querySelector<HTMLElement>(`.hr-cell[data-hour="${keep.hour}"]`)
    // The anchor hour is gone (the clock passed it): start at the first cell.
    strip.scrollLeft = cell ? strip.scrollLeft + cell.getBoundingClientRect().left - strip.getBoundingClientRect().left - keep.off : 0
  }

  private centerNow(): void {
    const timeline = this.view.querySelector<HTMLElement>(".day-scroll")
    if (!timeline || dayStart(this.ui.calendarDay) !== dayStart(Date.now())) return
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    timeline.scrollTop = this.startScroll(timeline, timeline.querySelector<HTMLElement>(".day-now"), rem)
  }

  // The distance of an element from the top of the scrolled content of the timeline, in px.
  private offsetIn(timeline: HTMLElement, el: HTMLElement): number {
    return el.getBoundingClientRect().top - timeline.getBoundingClientRect().top + timeline.scrollTop
  }

  // Where the timeline starts (Q-A 30.7). Fit day starts at today, so yesterday is one scroll up. Otherwise Now sits 35% from the top.
  // The rects count the day header and yesterday above today, so this holds with one day or two.
  private startScroll(timeline: HTMLElement, now: HTMLElement | null, rem: number): number {
    const today = timeline.querySelector<HTMLElement>(".day-sec-head.today")
    if (this.dayView.fit) return today ? this.offsetIn(timeline, today.parentElement!) : 0
    return now ? this.offsetIn(timeline, now) - timeline.clientHeight * 0.35 : today ? this.offsetIn(timeline, today.parentElement!) : 0
  }

  private onDayInput(e: Event): void {
    const input = e.target as HTMLInputElement
    if (input.dataset["f"] !== "day-query" || !this.dayEntry) return
    this.dayEntry.query = input.value
    this.dayEntry.selectedId = null
    this.dayEntry.value = null
    this.dayEntry.active = 0
    this.render()
  }

  private chooseDay(id: string): void {
    if (!this.dayEntry) return
    const choices = taskChoices(snapshot(this.store.doc).tasks, this.dayEntry.query)
    const index = choices.findIndex((c) => c.task.id === id)
    const choice = choices[index]
    if (!choice) return
    this.dayEntry.selectedId = id
    this.dayEntry.value = choice.task.value
    this.dayEntry.active = index
    this.render()
    this.view.querySelector<HTMLInputElement>("#day-query")?.focus({ preventScroll: true })
  }

  private submitDay(): void {
    const task = entryTask(snapshot(this.store.doc).tasks, this.dayEntry, this.ui.calendarDay, Date.now())
    if (!task) {
      this.dayEntry = null
      this.refresh("Choose a current task from Today before recording a tap.")
      return
    }
    // Clear first, so a second Submit cannot record another tap.
    this.dayEntry = null
    const tap = this.store.tap(task.id)
    if (tap) this.refresh(this.chainText(tap.id, `${signed(tap.value)} ${task.name}`), true)
  }

  // The toast of a tap names its chain bonus: "+20 Push-ups, chain +5" (Q-A 22.2).
  private chainText(tapId: string, text: string): string {
    const bonus = roundChains(snapshot(this.store.doc), Date.now()).bonus.get(tapId)
    return bonus ? `${text}, chain ${signed(bonus)}` : text
  }

  private undo(): void {
    const step = this.store.undo()
    if (step) this.refresh(`Undone: ${step.label}`)
  }

  private panelButton(act: string): HTMLElement | null {
    return this.panels.body.querySelector<HTMLElement>(`[data-act="${act}"]`) ?? this.view.querySelector<HTMLElement>(`.pending-panel [data-act="${act}"]`)
  }

  private closePending(): void {
    this.pendingOpen = false
    savePendingOpen(false)
    this.render()
    // The folded panel is the square on both layouts. The phone also keeps its toolbar button.
    this.panels.square.focus({ preventScroll: true })
  }

  // A drop on a Daily hour logged a normal tap at that time (Q-A 23.2). A refused drop only shows the reason.
  private dropTap(taskId: string, date: string, minute: number): void {
    const tap = this.store.dropTap(taskId, date, minute)
    if (typeof tap === "string") { this.refresh(`Not logged: ${tap}.`); return }
    this.ui.tab = "day"
    this.ui.calendarDay = dayStart(Date.now())
    const when = new Date(tap.time)
    this.refresh(this.chainText(tap.id, `${signed(tap.value)} ${this.store.task(tap.taskId)?.name ?? "Task"} at ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`), true)
    this.view.querySelector<HTMLElement>(`.day-event[data-tap-id="${CSS.escape(tap.id)}"]`)?.scrollIntoView({ block: "nearest" })
  }

  // The one-off field of Pending (Q-A 21.5). A name with an optional signed number.
  private addOneOff(): void {
    const task = this.store.addOneOff(this.oneOffDraft)
    if (!task) { this.refresh("Type a name, for example Call bank +10."); return }
    this.oneOffDraft = ""
    this.folds.delete("oneoff")
    savePendingFolds(this.folds)
    this.refresh(`${task.name} added to One-off tasks`, true)
  }

  // The input with this field name, in the panel of Pending or in the Daily timeline.
  private fieldOf(f: string): HTMLInputElement | null {
    const q = `[data-f="${f}"]`
    return this.panels.body.querySelector<HTMLInputElement>(q) ?? this.view.querySelector<HTMLInputElement>(`.pending-panel ${q}, .day-event ${q}`)
  }

  private pendingField(): HTMLInputElement | null {
    return this.fieldOf("oneoff")
  }

  // The pencil of a one-off row opens its name and value in place (Q-A 26.5). Save is one Undo step.
  private saveOneOffEdit(): void {
    const edit = this.oneOffEdit
    if (!edit) return
    const value = edit.value.trim() === "" ? 0 : Number(edit.value.trim().replace("\u2212", "-"))
    if (!edit.name.trim() || !Number.isInteger(value)) { this.refresh("Type a name and a whole number, for example Call bank and +10."); return }
    this.oneOffEdit = null
    if (this.store.editOneOff(edit.id, edit.name, value)) this.refresh(`Saved: ${edit.name.trim()}`, true)
    else this.refresh("This task is no longer open.")
  }

  // Move a tap of today to another time (Q-A 26.4). The log gets one new row. Undo puts the old time back.
  private moveTap(tapId: string, date: string, minute: number): void {
    const tap = this.store.moveTap(tapId, date, minute)
    if (typeof tap === "string") { this.refresh(`Not moved: ${tap}.`); return }
    const when = new Date(tap.time)
    this.selTap = null
    this.refresh(`Moved ${signed(tap.value)} ${this.store.task(tap.taskId)?.name ?? "Task"} to ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`, true)
  }

  // The time fields of a tap: the start and the end, HH:MM of today (Q-A 26.4, Q-A 29.2). The exact minute counts, a drag snaps to 15 minutes.
  // A new start moves the end with it. Both fields changed make two steps: the move, then the end.
  private saveTapEdit(): void {
    const edit = this.tapEdit
    if (!edit) return
    const tap = snapshot(this.store.doc).taps.find((x) => x.id === edit.id)
    const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(edit.value)
    const minute = m ? Number(m[1]) * 60 + Number(m[2]) : -1
    if (!tap || !m || Number(m[1]) > 23 || Number(m[2]) > 59) { this.refresh("Type a time like 14:30."); return }
    const to = edit.to.trim() === "" ? null : endFromText(edit.to, tap.time)
    if (edit.to.trim() !== "" && to === null) { this.refresh("Type an end like 13:00."); return }
    const when = new Date(tap.time)
    const startChanged = minute !== when.getHours() * 60 + when.getMinutes()
    // The field shows the end to the minute, so compare to the minute. A default end has seconds.
    const sameEnd = (a: number, b: number): boolean => endClock(a, tap.time) === endClock(b, tap.time)
    const endChanged = to !== null && !sameEnd(to, tapEnd(tap))
    if (!startChanged && !endChanged) { this.refresh("Not changed: Same time."); return }
    const name = this.store.task(tap.taskId)?.name ?? "Task"
    // Check the end against the new start first, so that a refused end leaves the tap as it is.
    if (endChanged && to !== null) {
      const newStart = new Date(dayStart(tap.time))
      newStart.setHours(0, startChanged ? minute : when.getHours() * 60 + when.getMinutes(), 0, 0)
      const check = endCheck(startChanged ? { ...tap, time: newStart.getTime() } : tap, newStart.getTime(), to)
      if (!check.ok) { this.refresh(`Not changed: ${check.reason}.`); return }
    }
    let result: Tap = tap
    if (startChanged) {
      const moved = this.store.moveTap(edit.id, dateKey(tap.time), minute)
      if (typeof moved === "string") { this.refresh(`Not moved: ${moved}.`); return }
      result = moved
    }
    if (endChanged && to !== null && !sameEnd(to, tapEnd(result))) {
      const ended = this.store.setTapEnd(edit.id, to)
      if (typeof ended === "string") { this.refresh(`Not changed: ${ended}.`); return }
      result = ended
    }
    this.tapEdit = null
    this.selTap = null
    const at = new Date(result.time)
    const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
    this.refresh(startChanged ? `Moved ${signed(result.value)} ${name} to ${clock}${endChanged ? `, ends ${endClock(tapEnd(result), result.time)}` : ""}` : `${signed(result.value)} ${name} ends at ${endClock(tapEnd(result), result.time)}`, true)
  }

  // The end of a tap from a drag of its bottom edge (Q-A 29.2). One new log row. Undo puts the old end back.
  private endTap(tapId: string, end: number): void {
    const tap = this.store.setTapEnd(tapId, end)
    if (typeof tap === "string") { this.refresh(`Not changed: ${tap}.`); return }
    this.selTap = null
    this.refresh(`${signed(tap.value)} ${this.store.task(tap.taskId)?.name ?? "Task"} ends at ${endClock(tapEnd(tap), tap.time)}`, true)
  }

  private redo(): void {
    const step = this.store.redo()
    if (step) this.refresh(`Redone: ${step.label}`)
  }

  private setState(id: string, state: TaskState): void {
    const name = this.store.task(id)?.name ?? "Task"
    if (this.store.setState(id, state)) this.refresh(`${name}: ${STATE_DONE[state]}`, true)
    else this.render()
  }

  // Erase forever (Q-A 43.2): the window names the task and counts what goes. A cancel changes nothing.
  // The erase is one Undo step. The toast offers it, because the window says that Undo brings it back.
  private async eraseTask(id: string): Promise<void> {
    const preview = this.store.erasePreview(id)
    if (!preview) { this.render(); return }
    if (!(await askErase(preview.name, eraseLines(preview.counts), ERASE_WARNING))) return
    const plan = this.store.eraseTask(id)
    if (!plan) { this.refresh("This task is gone already."); return }
    // Nothing on the screen may point at an erased task or tap any more.
    const gone = new Set(plan.ids)
    if (this.ui.editId && gone.has(this.ui.editId)) this.ui.editId = null
    if (this.oneOffEdit && gone.has(this.oneOffEdit.id)) this.oneOffEdit = null
    if (this.dayEntry?.selectedId && gone.has(this.dayEntry.selectedId)) this.dayEntry = null
    this.tapEdit = null
    this.selTap = null
    let closed = false
    for (const x of plan.ids) if (this.ui.closed.delete(x)) closed = true
    if (closed) saveClosedGroups(this.ui.closed)
    this.refresh(`Erased ${plan.name} forever. Undo brings it back until you close the app.`, true)
  }

  private startRound(): void {
    if (this.settings.open) this.settings.close()
    const r = this.store.newRound()
    this.ui.tab = "main"
    this.refresh(`Round ${r.number} started. The bar starts again at 0.`, true)
  }

  private async askNewRound(): Promise<void> {
    const n = this.d.round?.number ?? 1
    const ok = await askOk(`Start round ${n + 1}? Round ${n} ends at ${fmt(this.d.total)} points.`, `Start round ${n + 1}`)
    if (ok) this.startRound()
  }

  private addTask(parentId: string | null): void {
    const t = this.store.addTask(parentId)
    if (parentId) this.ui.closed.delete(parentId)
    saveClosedGroups(this.ui.closed)
    this.ui.filter = "active"
    this.ui.editId = t.id
    this.ui.focusName = true
    this.refresh()
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as Element
    if (this.tapDrag.takeSuppress() || this.panels.takeSuppress() || this.menuWire.takeSuppress() || this.dragWire.takeSuppress()) {
      e.preventDefault()
      return
    }
    const a = target.closest<HTMLElement>("[data-act]")
    if (this.ui.menu && !target.closest(".menu")) {
      this.ui.menu = null
      if (!a || a.dataset["act"] === "tap" || a.dataset["act"] === "toggle") {
        this.render()
        return
      }
    }
    if (!a) {
      // A finger taps a tap of today on Daily to show its pencil and trash (Q-A 26.4). A mouse shows them on hover.
      const node = target.closest<HTMLElement>(".day-event.editable[data-tap-id]")
      if (node && !target.closest("form") && !matchMedia(DESKTOP_LAYOUT).matches) {
        const id = node.dataset["tapId"] ?? ""
        this.selTap = this.selTap === id ? null : id
        this.render()
      }
      return
    }
    const act = a.dataset["act"] ?? ""
    const v = a.dataset["v"] ?? ""
    const id = a.dataset["id"] ?? a.closest<HTMLElement>("[data-id]")?.dataset["id"] ?? ""
    const edit = this.ui.editId ? this.store.task(this.ui.editId) : undefined
    switch (act) {
      case "tasks-view":
        this.ui.tasksView = v === "table" ? "table" : "list"
        this.render()
        if (this.ui.tasksView === "table") this.table.focus()
        return
      // New task of the top bar, while the Table shows (Q-A 43.3).
      case "tt-add-top":
        this.table.addTop()
        return
      case "side-toggle":
        this.panels.setCollapsed(!this.panels.collapsed)
        this.render()
        this.tabs.querySelector<HTMLElement>('[data-act="side-toggle"]')?.focus({ preventScroll: true })
        return
      case "day-fit":
      case "day-hour": {
        this.dayView = act === "day-fit" ? { ...this.dayView, fit: !this.dayView.fit } : { ...this.dayView, hour: clampHour(this.dayView.hour + Number(v)) }
        saveDayView(this.dayView)
        this.render()
        this.centerNow()
        this.view.querySelector<HTMLElement>(`[data-act="${act}"]${act === "day-hour" ? `[data-v="${v}"]` : ""}`)?.focus({ preventScroll: true })
        return
      }
      case "pending-toggle":
        this.pendingOpen = !this.pendingOpen
        savePendingOpen(this.pendingOpen)
        this.render()
        return
      case "pending-close": return this.closePending()
      case "pending-float":
      case "pending-dock":
        this.panels.setFloat(act === "pending-float")
        this.render()
        this.panelButton(act === "pending-float" ? "pending-dock" : "pending-float")?.focus({ preventScroll: true })
        return
      case "pending-fold": {
        if (this.folds.has(v)) this.folds.delete(v)
        else this.folds.add(v)
        savePendingFolds(this.folds)
        this.render()
        for (const root of [this.panels.body, this.view]) root.querySelector<HTMLElement>(`[data-act="pending-fold"][data-v="${CSS.escape(v)}"]`)?.focus({ preventScroll: true })
        return
      }
      case "pending-edit": {
        const t = this.store.task(id)
        if (!t?.oneOff) return
        this.oneOffEdit = { id, name: t.name, value: String(t.value ?? 0) }
        this.render()
        const name = this.fieldOf("oo-name")
        name?.focus({ preventScroll: true })
        name?.select()
        return
      }
      case "pending-edit-cancel":
        this.oneOffEdit = null
        this.render()
        return
      case "tap-edit":
        this.startTapEdit(id)
        return
      case "tap-edit-cancel":
        this.tapEdit = null
        this.render()
        return
      case "tap-del":
        this.selTap = null
        if (this.store.deleteTap(id)) this.refresh("Tap deleted. Saved log rows stay unchanged.", true)
        else this.refresh("This tap does not count. Undo or Redo can restore it.")
        return
      case "pending-done": {
        // Done on a one-off is a normal tap at press time. The task leaves Pending.
        const t = this.store.task(id)
        const tap = this.store.tap(id)
        if (!t || !tap) { this.refresh("This task is no longer open."); return }
        fly(a, signed(tap.value), tap.value < 0)
        this.refresh(this.chainText(tap.id, `${signed(tap.value)} ${t.name}`), true)
        return
      }
      case "settings":
        this.settings.show(this.data(), a)
        return
      // A click on the sync dot of the top bar opens Settings at Sync (Q-A 40.4).
      case "sync-open":
        this.settings.show(this.data(), a, "sync")
        return
      // The reload button of the top bar (Q-A 40.8). Leave the field first, so that a cell or a form with typing saves before the page reloads.
      case "app-update":
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        this.updates?.apply()
        return
      case "tab":
        this.ui.tab = v as TabName
        this.ui.menu = null
        this.render()
        this.view.scrollTop = 0
        return
      case "tap": {
        const t = this.store.task(id)
        if (!t || t.value === null) return
        fly(a, signed(t.value), t.value < 0)
        const done = this.store.tap(id)
        this.refresh(done ? this.chainText(done.id, `${signed(t.value)} ${t.name}`) : `${signed(t.value)} ${t.name}`, true)
        return
      }
      case "toggle":
        if (this.ui.closed.has(id)) this.ui.closed.delete(id)
        else this.ui.closed.add(id)
        saveClosedGroups(this.ui.closed)
        this.render()
        return
      case "row-menu": {
        const box = a.getBoundingClientRect()
        this.ui.menu = { kind: "task", id, x: box.right - 190, y: box.bottom }
        this.render()
        this.ovl.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
        return
      }
      case "undo":
        return this.undo()
      case "redo":
        return this.redo()
      case "tag":
        this.ui.tag = this.ui.tag === v ? "all" : v
        this.render()
        return
      case "filter":
        this.ui.filter = v as TaskState
        this.render()
        return
      case "stats-tag":
        this.ui.statsTag = v
        this.render()
        return
      case "stats-range":
        this.ui.statsRange = v as ChartRange
        this.render()
        return
      // A small card of Main opens its tab (Q-A 43.4). Daily and Calendar open on today, like the card shows.
      case "mini-open":
        if (v === "day" || v === "calendar" || v === "stats") {
          if (v !== "stats") this.ui.calendarDay = dayStart(Date.now())
          this.ui.tab = v
          this.ui.menu = null
          this.render()
          this.view.scrollTop = 0
        }
        return
      // A day of the Week card opens Calendar on that day (Q-A 43.4).
      case "mini-day":
        this.ui.calendarDay = dayStart(Number(v))
        this.ui.tab = "calendar"
        this.ui.menu = null
        this.render()
        this.view.scrollTop = 0
        return
      case "calendar-view":
        this.ui.calendarView = v === "week" ? "week" : "month"
        this.render()
        return
      case "calendar-day":
        this.ui.calendarDay = Number(v)
        this.render()
        return
      case "calendar-move":
        this.ui.calendarDay = this.ui.calendarView === "month" ? moveMonth(this.ui.calendarDay, Number(v)) : addDays(this.ui.calendarDay, Number(v) * 7)
        this.render()
        return
      case "calendar-today":
        this.ui.calendarDay = dayStart(Date.now())
        this.render()
        return
      // The "Open day" button of the selected date in Month and Week (Q-A 17.5).
      case "calendar-open":
        this.ui.tab = "day"
        this.render()
        this.view.scrollTop = 0
        return
      case "day-move":
        this.ui.calendarDay = addDays(this.ui.calendarDay, Number(v))
        this.render()
        return
      case "day-today":
        this.ui.calendarDay = dayStart(Date.now())
        this.dayEntry = null
        this.render()
        this.centerNow()
        return
      case "day-now":
        if (dayStart(this.ui.calendarDay) !== dayStart(Date.now())) return
        this.dayEntry = { day: dayStart(Date.now()), query: "", selectedId: null, value: null, active: 0 }
        this.render()
        this.view.querySelector<HTMLInputElement>("#day-query")?.focus()
        return
      case "day-choice":
        this.chooseDay(id)
        return
      case "day-cancel":
        this.dayEntry = null
        this.render()
        this.view.querySelector<HTMLButtonElement>(".day-now")?.focus({ preventScroll: true })
        return
      case "day-tasks":
        this.dayEntry = null
        this.ui.tab = "tasks"
        this.ui.filter = "active"
        this.render()
        this.view.scrollTop = 0
        return
      case "log-more":
        this.ui.logLimit += 40
        this.render()
        return
      case "log-clear":
        this.ui.logFilter = { action: "all", date: "", device: "all" }
        this.ui.logLimit = 30
        this.render()
        return
      case "delete-tap":
        if (this.store.deleteTap(id)) this.refresh("Tap deleted. Saved log rows stay unchanged.", true)
        else this.toast.show("This tap does not count. Undo or Redo can restore it.", false)
        return
      case "newround-now":
        return this.startRound()
      case "newround":
        void this.askNewRound()
        return
      case "m-edit": {
        const mid = this.ui.menu?.id ?? id
        this.ui.menu = null
        this.openEdit(mid)
        return
      }
      case "m-sub": {
        const mid = this.ui.menu?.id
        this.ui.menu = null
        if (mid) this.addTask(mid)
        return
      }
      case "m-focus": {
        const mid = this.ui.menu?.id
        this.ui.menu = null
        this.render()
        if (mid) void this.startFocus(mid)
        return
      }
      case "m-state": {
        const mid = this.ui.menu?.id
        this.ui.menu = null
        if (mid) this.setState(mid, v as TaskState)
        return
      }
      case "m-erase": {
        const mid = this.ui.menu?.id ?? ""
        this.ui.menu = null
        this.render()
        void this.eraseTask(mid)
        return
      }
      // Done on a one-off card: one tap at the press time, like the tick in Pending.
      case "m-done": {
        const mid = this.ui.menu?.id ?? ""
        this.ui.menu = null
        const t = this.store.task(mid)
        const tap = this.store.tap(mid)
        if (!t || !tap) { this.refresh("This task is no longer open."); return }
        this.refresh(this.chainText(tap.id, `${signed(tap.value)} ${t.name}`), true)
        return
      }
      case "m-tap-time": {
        const mid = this.ui.menu?.id ?? ""
        this.ui.menu = null
        this.startTapEdit(mid)
        return
      }
      case "m-tap-task": {
        const tap = snapshot(this.store.doc).taps.find((x) => x.id === this.ui.menu?.id)
        this.ui.menu = null
        if (tap) this.openEdit(tap.taskId)
        else this.render()
        return
      }
      case "m-tap-del": {
        const mid = this.ui.menu?.id ?? ""
        this.ui.menu = null
        this.selTap = null
        if (this.store.deleteTap(mid)) this.refresh("Tap deleted. Saved log rows stay unchanged.", true)
        else this.refresh("This tap does not count. Undo or Redo can restore it.")
        return
      }
      // The plus of the One-off group in Tasks: a new one-off task with 0 points, and its Edit panel (Q-A 30.4).
      case "addoneoff": {
        const task = this.store.addOneOff("New one-off")
        if (!task) return
        this.ui.filter = "active"
        this.ui.editId = task.id
        this.ui.focusName = true
        this.refresh()
        return
      }
      case "edit":
        this.ui.editId = id
        this.render()
        return
      case "close":
        this.ui.editId = null
        this.render()
        return
      case "scrim":
        if (target === a) {
          this.ui.editId = null
          this.render()
        }
        return
      case "addtask":
        return this.addTask(null)
      case "addsub":
        if (edit) this.addTask(edit.id)
        return
      case "zoom":
        this.store.setBarZoom(!snapshot(this.store.doc).settings.barZoom)
        this.refresh()
        return
      case "theme":
        this.look.setTheme(v === "light" || v === "dark" ? v : "system")
        this.render()
        return
      case "row-size":
        this.look.setRowSize(v === "compact" || v === "large" ? v : "normal")
        this.render()
        return
      case "sizes-reset":
        this.look.resetSizes()
        this.render()
        return
      case "focus-start":
        void this.startFocus(id)
        return
      case "focus-pause":
        this.store.pauseFocus()
        this.render()
        return
      case "focus-resume":
        this.store.resumeFocus()
        this.render()
        return
      case "focus-skip":
        return this.endFocus("skip")
      case "focus-stop":
        return this.endFocus("stop")
      case "pomo-step": {
        const [key, by] = v.split(":") as [PomodoroNumber, string]
        const range = POMODORO_RANGE[key]
        if (!range) return
        const [min, max] = range
        this.store.setPomodoro(key, Math.min(max, Math.max(min, snapshot(this.store.doc).settings[key] + Number(by))))
        this.refresh()
        return
      }
      // The stepper of Settings, Daily: the default length of a new tap (Q-A 30.3, Q-A 32.4). A change counts for new taps only.
      case "tap-len-step": {
        const [min, max, step] = TAP_LEN_RANGE
        const now = snapshot(this.store.doc).settings.tapMin
        this.store.setTapMin(Math.min(max, Math.max(min, now + Number(v) * step)))
        this.refresh()
        return
      }
      case "weather-switch":
        this.store.setWeather(!snapshot(this.store.doc).settings.weatherOn)
        this.refresh()
        return
      case "weather-unit":
        if (v === "c" || v === "f") this.store.setTempUnit(v)
        this.refresh()
        return
      // Settings, Notifications (Q-A 5.3).
      case "alerts-device":
        void this.toggleAlerts()
        return
      case "alert-switch":
        if (v === "streak" || v === "focus" || v === "goal" || v === "record") {
          const rules = snapshot(this.store.doc).settings.alerts
          this.store.setAlertSwitch(v, !(v === "streak" ? rules.streak.on : rules[v]))
        }
        this.refresh()
        return
      // The Reminders group of the Edit panel (Q-A 40.5). The draft is the line that is open. The rules are saved in the shared setting.
      case "reminder-add":
        if (this.ui.editId) this.remDraft = newReminderDraft(this.ui.editId)
        this.render()
        this.ovl.querySelector(".reminder-form")?.scrollIntoView({ block: "nearest" })
        return
      case "reminder-edit": {
        const r = snapshot(this.store.doc).settings.alerts.tasks.find((x) => x.id === a?.dataset["id"])
        if (r) this.remDraft = reminderDraft(r)
        this.render()
        return
      }
      case "reminder-del":
        if (a?.dataset["id"]) this.store.removeTaskReminder(a.dataset["id"])
        this.remDraft = null
        this.refresh()
        return
      case "reminder-cancel":
        this.remDraft = null
        this.render()
        return
      case "rem-day": {
        const day = Number(v)
        if (this.remDraft) this.remDraft.days = this.remDraft.days.includes(day) ? this.remDraft.days.filter((x) => x !== day) : [...this.remDraft.days, day].sort((x, y) => x - y)
        this.render()
        return
      }
      case "rem-skip":
        if (this.remDraft) this.remDraft.skip = !this.remDraft.skip
        this.render()
        return
      case "reminder-save":
        this.saveReminder()
        return
      case "pomo-switch":
        if (v === "autoBreak" || v === "sound") this.store.setPomodoro(v, !snapshot(this.store.doc).settings[v])
        this.refresh()
        return
    }
    if (!edit) return
    // The fields of the edit sheet.
    switch (act) {
      case "sign": {
        const size = Math.abs(edit.value ?? 10) || 10
        this.store.editTask(edit.id, { value: v === "0" ? null : v === "1" ? size : -size })
        break
      }
      case "quick":
        this.store.editTask(edit.id, { value: (edit.value !== null && edit.value < 0 ? -1 : 1) * Number(v) })
        break
      case "chain-type": {
        if (chainTypeOf(edit) === v || !["off", "days", "done"].includes(v)) return
        this.store.editTask(edit.id, { chain: v as "off" | "days" | "done", ...(v === "done" && !edit.chainGap ? { chainGap: DEFAULT_GAP } : {}) })
        break
      }
      case "icon":
        this.store.editTask(edit.id, { icon: v })
        break
      case "color":
        this.store.editTask(edit.id, { color: v })
        break
      case "addtag":
        this.store.addTag(edit.id, v)
        break
      case "rmtag":
        this.store.removeTag(edit.id, v)
        break
      case "state":
        this.ui.editId = null
        return this.setState(edit.id, v as TaskState)
      default:
        return
    }
    this.refresh()
  }

  // "Alerts on this device" (Q-A 5.3). The first switch-on asks the system. A refusal keeps the switch off and shows one line.
  private async toggleAlerts(): Promise<void> {
    if (this.alerts.on) {
      this.alerts.disable()
      this.settings.alertUi.note = ""
    } else {
      this.settings.alertUi.note = await this.alerts.enable()
    }
    this.render()
  }

  // The Place field of Settings (Q-A 36.8). The geocoding service finds the city. A found place is a shared setting.
  private async findPlace(text: string): Promise<void> {
    const name = text.trim()
    if (!name) {
      this.settings.place = { text: null, note: "" }
      this.store.setPlace(null)
      this.refresh()
      return
    }
    if (name === snapshot(this.store.doc).settings.place?.name) {
      this.settings.place = { text: null, note: "" }
      this.settings.update()
      return
    }
    this.settings.place = { text: name, note: "Looking up…" }
    this.settings.update()
    try {
      const place = await lookupPlace(name)
      if (!place) this.settings.place = { text: name, note: "Place not found" }
      else {
        this.settings.place = { text: null, note: "" }
        this.store.setPlace(place)
      }
    } catch {
      this.settings.place = { text: name, note: "The place lookup needs the internet. Try again." }
    }
    this.refresh()
  }

  // The number field of Overall zoom (Q-A 40.6): 80 to 150, a number outside snaps to the edge, text keeps the old value.
  private commitZoom(el: HTMLInputElement): void {
    const text = el.value.trim().replace(/%$/, "").trim()
    const n = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN
    if (Number.isFinite(n)) this.look.setUiScale(n / 100)
    const percent = String(Math.round(this.look.uiScale * 100))
    el.value = percent
    const slider = this.settings.dialog.querySelector<HTMLInputElement>('[data-f="ui-zoom"]')
    if (slider) slider.value = percent
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement | HTMLSelectElement
    const f = el.dataset["f"]
    if (f === "ui-zoom-num") {
      this.commitZoom(el as HTMLInputElement)
      return
    }
    if (f === "text-size") {
      this.look.setTextSize(el.value === "small" || el.value === "large" ? el.value : "normal")
      this.render()
      return
    }
    if (f === "log-action" || f === "log-date" || f === "log-device") {
      this.ui.logFilter[f === "log-action" ? "action" : f === "log-date" ? "date" : "device"] = el.value
      this.ui.logLimit = 30
      this.render()
      return
    }
    const edit = this.ui.editId ? this.store.task(this.ui.editId) : undefined
    const whole = (text: string): number => parseInt(text.replace(/[^\d]/g, ""), 10)
    if (f === "alert-streak-time") {
      if (!this.store.setStreakTime(el.value)) el.value = snapshot(this.store.doc).settings.alerts.streak.time
      this.refresh()
      return
    }
    if (f === "weather-place") {
      void this.findPlace(el.value)
      return
    }
    if (f === "goal-round") {
      const goal = whole(el.value)
      if (goal >= 100) {
        this.store.setGoal(goal)
        this.refresh(`Goal per round: ${fmt(goal)}`, true)
      } else {
        el.value = String(this.d.goal)
        this.toast.show("The goal must be 100 or more.", false)
      }
      return
    }
    if (!edit) return
    if (f === "name") {
      const name = el.value.trim()
      if (name) this.store.editTask(edit.id, { name })
    } else if (f === "value" && edit.value !== null) {
      const n = whole(el.value)
      if (n > 0) this.store.editTask(edit.id, { value: edit.value < 0 ? -n : n })
    } else if (f === "goal") {
      const n = whole(el.value)
      this.store.editTask(edit.id, { goal: n > 0 ? n : null })
    } else if (f === "task-focusMin" || f === "task-shortMin" || f === "task-longMin") {
      // Empty uses Settings. 1 to 180 minutes.
      const n = whole(el.value)
      const key = f === "task-focusMin" ? "focusMin" : f === "task-shortMin" ? "shortMin" : "longMin"
      this.store.editTask(edit.id, { [key]: n > 0 ? Math.min(180, n) : null } as Partial<Record<typeof key, number | null>>)
    } else if (f === "chain-value" || f === "break-value") {
      const n = parseChainNumber(el.value)
      if (n === "bad") {
        el.value = String((f === "chain-value" ? edit.chainValue : edit.breakValue) ?? "")
        this.toast.show("Type a whole number like +5 or -20.", false)
        return
      }
      this.store.editTask(edit.id, f === "chain-value" ? { chainValue: n } : { breakValue: n })
    } else if (f === "chain-gap") {
      const ms = parseGap(el.value)
      if (ms === null) {
        el.value = gapText(edit.chainGap ?? DEFAULT_GAP)
        this.toast.show("Type a gap like 12h, 2d or 90m.", false)
        return
      }
      this.store.editTask(edit.id, { chainGap: ms })
    } else if (f === "parent") {
      const parentId = el.value || null
      if (!this.store.setParent(edit.id, parentId)) this.toast.show(`${edit.name} cannot go inside itself`, false)
    } else return
    this.refreshSoon()
  }

  // Enter in a field: a new tag is added, any other field is done.
  // Save the open reminder. A refusal shows as one line under the form and keeps the draft (Q-A 40.5).
  private saveReminder(): void {
    const draft = this.remDraft
    if (!draft) return
    const saved = this.store.saveTaskReminder({ ...(draft.id ? { id: draft.id } : {}), taskId: draft.taskId, time: draft.time, days: draft.days, skip: draft.skip })
    if (typeof saved === "string") {
      draft.note = saved
      this.render()
      return
    }
    this.remDraft = null
    this.refresh()
  }

  private onFieldKey(e: KeyboardEvent): void {
    const el = e.target as HTMLInputElement
    if (el.dataset?.["f"] === "ui-zoom-num") {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); this.commitZoom(el) }
      return
    }
    if (el.matches?.('.chv[role="button"]') && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault()
      el.click()
      return
    }
    if (el.dataset["f"] === "rem-time") {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); this.remDraft && (this.remDraft.time = el.value); this.saveReminder() }
      return
    }
    if (el.dataset["f"] === "settings-search" || el.type === "range") return
    if (el.dataset["f"] === "day-query" && this.dayEntry) {
      if (e.isComposing) return
      const choices = taskChoices(snapshot(this.store.doc).tasks, this.dayEntry.query)
      if (e.key === "Escape") {
        e.preventDefault()
        this.dayEntry = null
        this.render()
        this.view.querySelector<HTMLButtonElement>(".day-now")?.focus({ preventScroll: true })
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        this.dayEntry.active = choices.length ? (this.dayEntry.active + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length : 0
        this.dayEntry.selectedId = null
        this.dayEntry.value = null
        this.render()
        this.view.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
      } else if (e.key === "Enter") {
        e.preventDefault()
        if (this.dayEntry.selectedId) this.submitDay()
        else {
          const choice = choices[this.dayEntry.active]
          if (choice) this.chooseDay(choice.task.id)
        }
      }
      return
    }
    // The one-off field and the open edit fields submit their form with Enter. Esc cancels an edit.
    const field = el.dataset?.["f"] ?? ""
    if (field === "oo-name" || field === "oo-value" || field === "tap-time" || field === "tap-end") {
      if (e.key === "Escape") {
        e.preventDefault()
        const id = this.oneOffEdit?.id ?? this.tapEdit?.id
        this.oneOffEdit = null
        this.tapEdit = null
        this.render()
        if (id) document.querySelector<HTMLElement>(`.pending-row[data-task-id="${CSS.escape(id)}"] [data-act="pending-edit"], .day-event[data-tap-id="${CSS.escape(id)}"] [data-act="tap-edit"]`)?.focus({ preventScroll: true })
      }
      return
    }
    if (el.dataset["f"] === "oneoff") return
    if (e.key !== "Enter" || !el.matches?.("input")) return
    e.preventDefault()
    if (el.dataset["f"] === "newtag") {
      const tag = el.value.trim()
      if (tag && this.ui.editId) this.store.addTag(this.ui.editId, tag)
      this.refresh()
      this.ovl.querySelector<HTMLInputElement>('[data-f="newtag"]')?.focus()
      return
    }
    el.blur()
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as Element
    const editing = Boolean(target.closest?.("input,select,textarea,[contenteditable]"))
    if (e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey && /^[1-5]$/.test(e.key) && !editing && !document.querySelector('dialog[open],.sheet') && matchMedia(DESKTOP_LAYOUT).matches) {
      e.preventDefault()
      this.ui.tab = TABS[Number(e.key) - 1]![0]
      this.ui.menu = null
      this.render()
      this.view.scrollTop = 0
      this.tabs.querySelector<HTMLElement>(`[data-v="${this.ui.tab}"]`)?.focus({ preventScroll: true })
      return
    }
    // Cmd+\ folds the Mac sidebar into an icon bar and back. It needs the same quiet as Cmd+1 to Cmd+5.
    if (e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey && e.key === "\\" && !editing && !document.querySelector('dialog[open],.sheet') && matchMedia(DESKTOP_LAYOUT).matches) {
      e.preventDefault()
      this.panels.setCollapsed(!this.panels.collapsed)
      this.render()
      return
    }
    if (e.metaKey && e.key === "," && !e.altKey) {
      e.preventDefault()
      if (!document.querySelector(".ask-dialog[open]")) this.settings.show(this.data())
      return
    }
    if (e.key === "Escape" && (this.ui.menu || this.ui.editId) && !document.querySelector("dialog[open]")) {
      const menuId = this.ui.menu?.id
      this.ui.menu = null
      this.ui.editId = null
      this.render()
      if (menuId) {
        const q = CSS.escape(menuId)
        document.querySelector<HTMLElement>(`.row[data-id="${q}"] [data-act="row-menu"], .pending-row[data-task-id="${q}"] .pending-drag, .day-event[data-tap-id="${q}"] .ev-grip`)?.focus({ preventScroll: true })
      }
      return
    }
    // The arrow keys move through the items of the open menu.
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && target.closest?.(".menu")) {
      e.preventDefault()
      const items = [...target.closest(".menu")!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      const at = items.indexOf(document.activeElement as HTMLElement)
      items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus({ preventScroll: true })
      return
    }
    // Cmd+Z and Shift+Cmd+Z, but not while a text field has the focus.
    if (!e.metaKey || e.key.toLowerCase() !== "z") return
    const t = e.target as Element
    // A cell of the Tasks table with no typed text lets Cmd+Z undo the last save (Q-A 30.6).
    const plainCell = this.table.inTable(t) && !this.table.dirty(t)
    if ((t.matches?.("input,select,textarea,[contenteditable]") && !plainCell) || document.querySelector("dialog[open]")) return
    e.preventDefault()
    if (e.shiftKey) this.redo()
    else this.undo()
  }
}
