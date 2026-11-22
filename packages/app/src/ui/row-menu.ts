import { currentTimer } from "../data/focus"
import { signed } from "../data/format"
import type { Task, TaskState, Timer } from "../data/types"
import { esc, ic } from "./icons"
import { LONG_PRESS_MS, MOVE_LIMIT_PX } from "./press"
import type { ViewData } from "./view-state"

// The one card menu (Q-A 30.4). Right-click on the Mac, a hold of 400 ms on the phone, or the menu key.
// It opens on Main rows, Tasks rows, Pending rows and Daily blocks. Menu items are text with a small colored icon.

export type CardKind = "task" | "oneoff" | "tap"
export interface CardRef { kind: CardKind; id: string }
export interface MenuItem { act: string; label: string; icon: string; tone: string; v?: string; testid?: string; danger?: boolean; divider?: boolean }

// The last item of every task menu, in red after a divider (Q-A 43.2). It asks first, so it is no accident.
const ERASE: MenuItem = { act: "m-erase", label: "Erase forever\u2026", icon: "erase", tone: "bad", danger: true, divider: true, testid: "menu-erase" }

// The text of the focus item, or "" for a task that has no value button.
export function focusLabel(t: Pick<Task, "id" | "value">, timer: Timer | null): string {
  if (t.value === null) return ""
  return timer?.taskId === t.id ? (timer.status === "running" ? "Pause focus" : "Resume focus") : "Start focus"
}

// The items of a card, in order. One place decides them, so every tab shows the same menu.
export function menuItems(kind: CardKind, o: { state?: TaskState; focus?: string; taskKnown?: boolean } = {}): MenuItem[] {
  if (kind === "tap") {
    return [
      { act: "m-tap-time", label: "Edit time", icon: "clock", tone: "ac", testid: "menu-tap-time" },
      ...(o.taskKnown === false ? [] : [{ act: "m-tap-task", label: "Edit task", icon: "edit", tone: "ac", testid: "menu-tap-task" }]),
      { act: "m-tap-del", label: "Delete tap", icon: "trash", tone: "bad", danger: true, testid: "menu-tap-del" },
    ]
  }
  const edit: MenuItem = { act: "m-edit", label: "Edit", icon: "edit", tone: "ac", testid: "menu-edit" }
  if (kind === "oneoff") {
    return [
      edit,
      { act: "m-done", label: "Done", icon: "tick", tone: "ok", testid: "menu-done" },
      { act: "m-state", label: "Delete", icon: "trash", tone: "bad", v: "deleted", danger: true, testid: "menu-delete" },
      ERASE,
    ]
  }
  const state = o.state ?? "active"
  const set = (v: TaskState, label: string, icon: string, tone: string, danger = false): MenuItem => ({ act: "m-state", label, icon, tone, v, danger, ...(danger ? { testid: "menu-delete" } : {}) })
  if (state === "deleted") return [edit, set("active", "Restore", "restore", "ok"), ERASE]
  if (state === "archived") return [edit, set("active", "Restore", "restore", "ok"), set("deleted", "Delete (keeps points)", "trash", "bad", true), ERASE]
  return [
    edit,
    ...(state === "active" ? [{ act: "m-sub", label: "Add subtask", icon: "plus", tone: "ok", testid: "menu-sub" }] : []),
    ...(o.focus && state === "active" ? [{ act: "m-focus", label: o.focus, icon: "timer", tone: "info", testid: "menu-focus" }] : []),
    state === "hidden" ? set("active", "Show on Main", "restore", "ok") : set("hidden", "Hide from Main", "hide", "warn"),
    set("archived", "Archive", "archive", "pu"),
    set("deleted", "Delete (keeps points)", "trash", "bad", true),
    ERASE,
  ]
}

// The menu at the place of the click. It sits in the page, or in the Pending sheet on the phone (the sheet makes the page inert).
export function cardMenu(v: ViewData): string {
  const m = v.ui.menu
  if (!m) return ""
  let title = ""
  let items: MenuItem[]
  if (m.kind === "tap") {
    const tap = v.s.taps.find((x) => x.id === m.id)
    if (!tap) return ""
    const task = v.d.byId.get(tap.taskId)
    title = `${task?.name ?? "Tap"} ${signed(tap.value)}`
    items = menuItems("tap", { taskKnown: Boolean(task) })
  } else {
    const t = v.d.byId.get(m.id)
    if (!t) return ""
    title = t.name
    items = menuItems(m.kind, { state: t.state, focus: focusLabel(t, currentTimer(v.s.timers ?? [])) })
  }
  // WHY a fallback: the unit tests run without a window.
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth
  const vh = typeof window === "undefined" ? 800 : window.innerHeight
  const x = Math.max(4, Math.min(m.x, vw - 200))
  const y = Math.max(4, Math.min(m.y, vh - (items.length * 34 + 46)))
  const rows = items.map((i) => `<button type="button" role="menuitem" class="${i.danger ? "dz " : ""}${i.divider ? "sep " : ""}t-${i.tone}" data-act="${i.act}"${i.v ? ` data-v="${i.v}"` : ""}${i.testid ? ` data-testid="${i.testid}"` : ""}>${ic(i.icon, 16)}<span>${esc(i.label)}</span></button>`).join("\n")
  return `<div class="menu" role="menu" data-testid="row-menu" data-kind="${m.kind}" aria-label="${esc(title)}" style="left:${x}px;top:${y}px"><div class="mh">${esc(title)}</div>\n${rows}</div>`
}

// WHY after the draw: the menu width and height follow the zoom and the text size, so only the drawn box tells the size.
// Move the menu inside the window. A menu taller than the window scrolls.
export function fitMenu(menu: HTMLElement | null): void {
  if (!menu) return
  const gap = 4
  menu.style.maxHeight = `${innerHeight - 2 * gap}px`
  menu.style.overflowY = "auto"
  const r = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(gap, Math.min(r.left, innerWidth - r.width - gap))}px`
  menu.style.top = `${Math.max(gap, Math.min(r.top, innerHeight - r.height - gap))}px`
}

// The card under an element, or null. Chain break rows and rows that are being edited have no menu.
export function cardOf(from: Element | null): CardRef | null {
  if (!from) return null
  const block = from.closest<HTMLElement>(".day-event[data-tap-id]")
  if (block) return block.classList.contains("editable") && !block.classList.contains("chain-break") && !block.classList.contains("editing") ? { kind: "tap", id: block.dataset["tapId"] ?? "" } : null
  const pending = from.closest<HTMLElement>(".pending-row[data-task-id]")
  if (pending) return pending.classList.contains("editing") ? null : { kind: pending.dataset["oneOff"] === "true" ? "oneoff" : "task", id: pending.dataset["taskId"] ?? "" }
  // A row of the Tasks table is a card too (Q-A 30.6). Its cells keep the native menu.
  const trow = from.closest<HTMLElement>(".trow[data-id], .tt-row[data-id]")
  if (trow) return trow.classList.contains("oneoff-head") ? null : { kind: trow.classList.contains("oneoff") ? "oneoff" : "task", id: trow.dataset["id"] ?? "" }
  const row = from.closest<HTMLElement>(".row[data-id]")
  return row ? { kind: "task", id: row.dataset["id"] ?? "" } : null
}

const NATIVE = "input,textarea,select,[contenteditable]"

// Opens the menu on a right-click and on the menu key. On the phone it opens a hold of Main and Tasks rows when the finger lifts.
// Pending rows and Daily blocks also drag, so tap-drag.ts decides their hold and calls the same open().
// After a hold the next click does nothing, so the lift does not also tap.
export function wireCardMenu(root: HTMLElement, open: (card: CardRef, x: number, y: number) => void): { takeSuppress: () => boolean } {
  let suppress = false
  let lastPointer = "mouse"
  // WHY on the document: the next press anywhere, also on a tab, ends the suppress.
  document.addEventListener("pointerdown", (e) => { suppress = false; lastPointer = e.pointerType }, true)
  root.addEventListener("contextmenu", (e) => {
    const target = e.target as Element
    // A cell of the Tasks table is an input, but a right-click on it opens the card menu of its row (Q-A 30.6).
    if (target.closest(NATIVE) && !target.closest(".tt-row")) return
    const card = cardOf(target)
    if (!card) return
    e.preventDefault()
    // A touch hold is handled below and in tap-drag.ts. The browser menu event of the hold must not open a second menu.
    if (lastPointer !== "mouse" || suppress) return
    open(card, e.clientX, e.clientY)
  })
  // The menu key and Shift+F10 open the menu of the card that holds the focus.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return
    const from = document.activeElement
    if (!from || from.closest(`${NATIVE},.menu`)) return
    const card = cardOf(from)
    if (!card) return
    e.preventDefault()
    const box = from.getBoundingClientRect()
    open(card, box.left + Math.min(24, box.width / 2), box.bottom)
  })
  // The hold of a Main row or a Tasks row.
  root.addEventListener("pointerdown", (e) => {
    const from = e.target as Element
    if (e.pointerType === "mouse" || e.button !== 0 || from.closest(`${NATIVE},.grip,.pending-row,.day-event`)) return
    const card = from.closest(".row[data-id], .trow[data-id]") ? cardOf(from) : null
    const el = from.closest<HTMLElement>(".row[data-id], .trow[data-id]")
    if (!card || !el) return
    const start = { x: e.clientX, y: e.clientY }
    let last = { ...start }
    let held = false
    const timer = window.setTimeout(() => { held = true; el.classList.add("held") }, LONG_PRESS_MS)
    const stop = (): void => {
      clearTimeout(timer)
      el.classList.remove("held")
      document.removeEventListener("pointermove", move)
      document.removeEventListener("pointerup", up)
      document.removeEventListener("pointercancel", stop)
    }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      last = { x: ev.clientX, y: ev.clientY }
      // A move past the limit is a scroll before the hold ends. After it, a Main row has nothing to drag, so no menu opens.
      if (Math.hypot(last.x - start.x, last.y - start.y) > MOVE_LIMIT_PX) stop()
    }
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      const opens = held
      stop()
      if (!opens) return
      suppress = true
      open(card, last.x, last.y)
    }
    document.addEventListener("pointermove", move)
    document.addEventListener("pointerup", up)
    document.addEventListener("pointercancel", stop)
  })
  return { takeSuppress: () => { const s = suppress; suppress = false; return s } }
}
