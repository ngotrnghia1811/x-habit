import { HOUR_REM } from "../data/day"
import { endClock } from "../data/day"
import { endAtOffset, minuteAtOffset, minuteText } from "../data/pending"
import type { PendingGroup } from "../data/types"
import { dateKey, parseDateKey } from "../data/stats"
import { LONG_PRESS_MS, MOVE_LIMIT_PX, mouseDragStarts, pressDecision, releaseDecision, rowPressDrags } from "./press"
import { cardOf, type CardRef } from "./row-menu"

// A drop on a Daily hour logs a tap at that time (Q-A 23.2). A mouse drags from any part of a Pending row (Q-A 40.2).
// A finger presses a pending row and holds it. Then it moves to drag. A hold without a move opens the card menu (Q-A 30.2).
// A normal tap or scroll does nothing here.
// The same drag moves a tap of today on the Daily timeline to another time (Q-A 26.4): the grip of the
// node with a mouse, a hold on the node with a finger.
// A mouse also drags the bottom edge of a block to set its end (Q-A 29.2). The end snaps to 15 minutes.
// A drag inside Pending moves the row among its siblings (a drop line shows where), or swaps the two groups (Q-A 30.5).
export { LONG_PRESS_MS, MOVE_LIMIT_PX, pressDecision }

// The height of one hour of this ruler, in rem. Fit day and the spacing control change it.
const hourRemOf = (ruler: HTMLElement): number => parseFloat(ruler.dataset["hourRem"] ?? "") || HOUR_REM

// What a drag does: a drop from Pending logs a tap or reorders, a move changes the start, an end changes the end, a group swaps.
export type DragKind = "drop" | "move" | "end" | "group"

// The minute of the day under a point of the day ruler, snapped to 15 minutes.
function minuteAt(date: string, ruler: HTMLElement, clientY: number): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  return minuteAtOffset(parseDateKey(date), Math.max(0, clientY - ruler.getBoundingClientRect().top), rem, hourRemOf(ruler))
}

// The docked panel and the floating Mac panel. A drag inside their box never shows Daily.
const PENDING = ".pending-panel, .pending-float:not(.phone)"
const hits = (el: HTMLElement, x: number, y: number): boolean => {
  const b = el.getBoundingClientRect()
  return b.width > 0 && b.height > 0 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
}
const insidePending = (x: number, y: number): boolean => [...document.querySelectorAll<HTMLElement>(PENDING)].some((el) => hits(el, x, y))
// The floating phone panel is see-through while a drag runs (Q-A 40.3). Daily under it takes the drop. Only a row of the panel is
// a place of Pending, so the row under the pointer comes from the boxes of the rows, not from a hit test.
// A row that is scrolled out of the list box is clipped, so it is not under the pointer even when its box is (Q-A 40.3).
const phoneRowAt = (x: number, y: number): HTMLElement | null => {
  const list = document.querySelector<HTMLElement>(".pending-float.phone .pending-groups")
  if (!list || !hits(list, x, y)) return null
  return [...list.querySelectorAll<HTMLElement>(".pending-row[data-task-id]")].find((row) => hits(row, x, y)) ?? null
}
// The page class that makes the phone panel see-through. It is on only while a drag of a row, a block or an end runs.
const SEE_THROUGH = "tap-dragging"

// Pointer events support both mouse and touch. Capture survives a sheet closing.
// check(date, minute) gives the reason to refuse a drop, or null. A refused drop records nothing.
// start() tells the app that a drag from Pending began, so it keeps its rows.
// begin() tells the app that the pointer left Pending, so it can show Daily.
// finish(false) tells the app that the drag ended without a tap, so it can restore the screen.
export interface TapDragHooks {
  start: () => void
  begin: () => void
  check: (date: string, minute: number) => string | null
  drop: (task: string, date: string, minute: number) => void
  move: (tapId: string, date: string, minute: number) => void
  checkEnd: (tapId: string, end: number) => string | null
  end: (tapId: string, end: number) => void
  reorder: (task: string, target: string, place: "before" | "after") => void
  swap: (from: PendingGroup, to: PendingGroup) => void
  menu: (card: CardRef, x: number, y: number) => void
  refused: (reason: string, kind: DragKind) => void
  finish: (dropped: boolean, kind: DragKind) => void
}
export function wireTapDrag(root: HTMLElement, { start, begin, check, drop, move: moveTo, checkEnd, end: endTo, reorder, swap, menu, refused, finish }: TapDragHooks): { takeSuppress: () => boolean } {
  let suppress = false
  document.addEventListener("pointerdown", () => { suppress = false }, true)
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return
    const from = e.target as Element
    const touch = e.pointerType !== "mouse"
    // A group header drags too, and a click on it still folds the group.
    const header = from.closest<HTMLElement>('.pending-fold:not(.sub)[data-act="pending-fold"]')
    const groupId = header ? (header.dataset["v"] === "oneoff" ? "oneoff" : header.dataset["v"] === "repeated" ? "repeated" : undefined) as PendingGroup | undefined : undefined
    const row = from.closest<HTMLElement>(".pending-row[data-task-id]")
    const node = from.closest<HTMLElement>(".day-event.editable[data-tap-id]")
    const resizeId = touch || groupId ? undefined : from.closest<HTMLElement>("[data-resize-tap]")?.dataset["resizeTap"]
    const moveId = resizeId || groupId ? undefined : touch ? (from.closest("[data-act], form") ? undefined : node?.dataset["tapId"]) : from.closest<HTMLElement>("[data-move-tap]")?.dataset["moveTap"]
    // A mouse drags from the grip or from any other part of the row. A finger holds the row. Buttons and fields keep their click.
    const onControl = Boolean(from.closest("[data-act], form, input, select, textarea, a"))
    const editing = Boolean(row?.classList.contains("editing"))
    const task = moveId || groupId ? undefined : touch ? (onControl || editing ? undefined : row?.dataset["taskId"]) : from.closest<HTMLElement>("[data-drag-task]")?.dataset["dragTask"] ?? (rowPressDrags({ onControl, editing, ctrl: e.ctrlKey }) ? row?.dataset["taskId"] : undefined)
    if (!task && !moveId && !resizeId && !groupId) return
    const kind: DragKind = groupId ? "group" : resizeId ? "end" : moveId ? "move" : "drop"
    const moving = kind === "move" || kind === "end"
    if (!touch) { e.preventDefault(); if (!groupId) root.setPointerCapture(e.pointerId) }
    const date = dateKey(Date.now())
    const sourceNode = node ?? from.closest<HTMLElement>(".day-event")
    // The row that the pointer pressed. A mouse presses the grip, which is inside the row.
    const sourceRow = row ?? (task ? root.querySelector<HTMLElement>(`.pending-row[data-task-id="${CSS.escape(task)}"]`) : null)
    const section = sourceRow?.dataset["section"] ?? ""
    const name = (moving ? sourceNode?.querySelector(".nm")?.textContent : groupId ? header?.querySelector("span")?.textContent : sourceRow?.querySelector(".nm b")?.textContent) ?? "Task"
    // The card that a hold opens a menu for. A group header has none.
    const card = groupId ? null : cardOf(moving ? sourceNode ?? from : sourceRow ?? from)
    const holdEl = groupId ? header : moving ? sourceNode : sourceRow
    let last = { x: e.clientX, y: e.clientY }
    let armed = false
    let held = false
    let begun = false
    let target: HTMLElement | null = null
    let place: "before" | "after" = "after"
    let frame = 0
    const ghost = document.createElement("div")
    ghost.className = `tap-drag-ghost${moving ? " move" : ""}`
    // The end drag works on the ruler of its own block, so the pointer may leave the block.
    const endRuler = resizeId ? sourceNode?.closest<HTMLElement>(".day-ruler") ?? null : null
    const endDay = endRuler?.closest("[data-day]")?.getAttribute("data-day") ?? date
    const startTime = Number(sourceNode?.dataset["time"] ?? 0)
    const endAt = (y: number): number => endAtOffset(parseDateKey(endDay), Math.max(0, y - (endRuler?.getBoundingClientRect().top ?? 0)), parseFloat(getComputedStyle(document.documentElement).fontSize), hourRemOf(endRuler!))
    let endNow = 0
    const line = document.createElement("div")
    line.className = "tap-drop-line"
    const moved = (): number => Math.hypot(last.x - e.clientX, last.y - e.clientY)
    // The pending row or group that shows a drop line, and the place of the line.
    let lineEl: HTMLElement | null = null
    const clear = (): void => {
      target?.classList.remove("tap-drop", "refuse")
      lineEl?.classList.remove("drop-before", "drop-after")
      ghost.classList.remove("refuse")
      target = null
      lineEl = null
      line.remove()
    }
    const update = (): void => {
      ghost.style.left = `${Math.min(innerWidth - 190, Math.max(0, last.x + 12))}px`
      ghost.style.top = `${Math.max(0, last.y - (touch ? 64 : 38))}px`
      clear()
      if (resizeId && endRuler) {
        endNow = endAt(last.y)
        const reason = checkEnd(resizeId, endNow)
        ghost.classList.toggle("refuse", Boolean(reason))
        line.classList.toggle("refuse-line", Boolean(reason))
        line.style.top = `${(endNow - parseDateKey(endDay)) / 3_600_000 * hourRemOf(endRuler)}rem`
        endRuler.append(line)
        ghost.textContent = `${name} ${endClock(startTime, startTime)} \u2192 ${reason ?? endClock(endNow, startTime)}`
        return
      }
      let under = document.elementFromPoint(last.x, last.y)
      if (groupId) {
        // Over the other group: a line at its far edge. A drop swaps the two groups.
        const over = under?.closest<HTMLElement>(".pending-group[data-group]")
        const other = over && over.dataset["group"] !== groupId ? over : null
        if (other) {
          const mine = root.querySelector<HTMLElement>(`.pending-group[data-group="${groupId}"]`)
          const below = Boolean(mine && mine.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)
          place = below ? "after" : "before"
          other.classList.add(place === "after" ? "drop-after" : "drop-before")
          lineEl = other
          target = other
        }
        ghost.textContent = other ? `${name} \u2194 ${other.dataset["group"] === "oneoff" ? "One-off tasks" : "Repeated tasks"}` : "Drop on the other group"
        return
      }
      const phoneRow = kind === "drop" ? phoneRowAt(last.x, last.y) : null
      const inPending = insidePending(last.x, last.y) || Boolean(phoneRow)
      if (kind === "drop" && !begun && !inPending) {
        // The pointer left Pending: Daily comes into view, so the hours are under the pointer.
        begun = true
        begin()
        under = document.elementFromPoint(last.x, last.y)
      }
      const ruler = inPending ? null : under?.closest<HTMLElement>(".day-ruler") ?? null
      let label = kind === "drop" && inPending ? "Drop between rows" : "Drop on a Daily hour"
      if (ruler) {
        target = ruler
        const day = target.closest("[data-day]")?.getAttribute("data-day") ?? date
        const minute = minuteAt(day, target, last.y)
        const reason = check(day, minute)
        label = reason ?? minuteText(minute)
        target.classList.add("tap-drop")
        if (reason) { target.classList.add("refuse"); ghost.classList.add("refuse") }
        line.style.top = `${minute / 60 * hourRemOf(target)}rem`
        target.append(line)
      } else if (kind === "drop") {
        // Inside Pending: a row of the same section is a place. Other rows are not.
        const over = phoneRow ?? under?.closest<HTMLElement>(".pending-row[data-task-id]")
        if (over && over.dataset["taskId"] !== task && over.dataset["section"] === section && !over.classList.contains("editing")) {
          const box = over.getBoundingClientRect()
          place = last.y < box.top + box.height / 2 ? "before" : "after"
          over.classList.add(place === "before" ? "drop-before" : "drop-after")
          lineEl = over
          target = over
          label = `${place === "before" ? "above" : "below"} ${over.querySelector(".nm b")?.textContent ?? "row"}`
        }
      }
      ghost.textContent = `${name} \u2192 ${label}`
    }
    // WHY a frame loop: the timeline must keep scrolling while the finger rests near an edge.
    const scrollLoop = (): void => {
      const scroller = document.querySelector<HTMLElement>(".day-scroll")
      if (scroller && !(kind === "drop" && !begun)) {
        const b = scroller.getBoundingClientRect()
        const zone = 44
        if (last.x >= b.left && last.x <= b.right) {
          const before = scroller.scrollTop
          if (last.y > b.bottom - zone && last.y < b.bottom + zone) scroller.scrollTop += Math.min(18, (last.y - (b.bottom - zone)) / 3 + 3)
          else if (last.y < b.top + zone && last.y > b.top - zone) scroller.scrollTop -= Math.min(18, (b.top + zone - last.y) / 3 + 3)
          if (scroller.scrollTop !== before) update()
        }
      }
      frame = requestAnimationFrame(scrollLoop)
    }
    const arm = (): void => {
      armed = true
      holdEl?.classList.remove("held")
      if (touch || groupId) root.setPointerCapture(e.pointerId)
      if (resizeId) sourceNode?.classList.add("resizing")
      else if (moving) node?.classList.add("moving")
      else start()
      // A group drag swaps the groups inside the panel, so the panel keeps the pointer then.
      if (!groupId) document.documentElement.classList.add(SEE_THROUGH)
      document.body.append(ghost)
      update()
      frame = requestAnimationFrame(scrollLoop)
    }
    // WHY a timer and no clock reads: the timer firing means that the time is up. A hold is not a drag yet.
    const timer = touch ? window.setTimeout(() => { held = true; if (pressDecision(LONG_PRESS_MS, moved()) === "drag") arm(); else holdEl?.classList.add("held") }, LONG_PRESS_MS) : 0
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      last = { x: ev.clientX, y: ev.clientY }
      if (!armed) {
        // Before the hold, a move past the limit is a scroll. After it, the same move is a drag.
        if (touch) {
          const p = pressDecision(held ? LONG_PRESS_MS : 0, moved())
          if (p === "scroll") { stop(false); return }
          if (p === "drag") arm()
        } else if (mouseDragStarts(moved())) arm()
      }
      if (armed) update()
    }
    // The browser must not scroll or open a menu once the hold or the drag has started.
    const block = (ev: Event): void => { if ((armed || held) && ev.cancelable) ev.preventDefault() }
    const noMenu = (ev: Event): void => { if (touch) ev.preventDefault() }
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      const lifted = ev.type === "pointerup"
      // A hold that ends in place opens the menu of the card.
      if (touch && !armed && lifted && card && releaseDecision(held ? LONG_PRESS_MS : 0, moved(), false) === "menu") {
        stop(false)
        suppress = true
        menu(card, ev.clientX, ev.clientY)
        return
      }
      if (groupId) {
        const to = target?.dataset["group"] as PendingGroup | undefined
        const ok = lifted && armed && Boolean(to)
        stop(false)
        if (ok && to) swap(groupId, to)
        return
      }
      if (resizeId) {
        const reason = lifted && armed ? checkEnd(resizeId, endAt(last.y)) : null
        const ok = lifted && armed && !reason
        const finalEnd = endAt(last.y)
        stop(ok)
        if (reason) refused(reason, "end")
        else if (ok) endTo(resizeId, finalEnd)
        return
      }
      const to = target?.classList.contains("day-ruler") ? target : null
      const row = target && !to ? target : null
      const rowPlace = place
      const day = to?.closest("[data-day]")?.getAttribute("data-day") ?? date
      const minute = to ? minuteAt(day, to, last.y) : 0
      const reason = to ? check(day, minute) : null
      const ok = lifted && armed && Boolean(to) && !reason
      const asked = lifted && armed && Boolean(to) && reason
      stop(ok)
      if (asked && reason) refused(reason, kind)
      else if (ok) { if (moveId) moveTo(moveId, day, minute); else drop(task!, day, minute) }
      else if (lifted && row && task && kind === "drop") reorder(task, row.dataset["taskId"] ?? "", rowPlace)
    }
    const stop = (dropped: boolean): void => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      document.removeEventListener("pointermove", move)
      document.removeEventListener("pointerup", end)
      document.removeEventListener("pointercancel", end)
      document.removeEventListener("keydown", cancel)
      document.removeEventListener("touchmove", block)
      document.removeEventListener("contextmenu", noMenu)
      ghost.remove()
      document.documentElement.classList.remove(SEE_THROUGH)
      holdEl?.classList.remove("held")
      clear()
      node?.classList.remove("moving")
      sourceNode?.classList.remove("resizing")
      if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
      if (!armed) return
      suppress = true
      armed = false
      finish(dropped, kind)
    }
    const cancel = (ev: KeyboardEvent): void => { if (ev.key === "Escape") stop(false) }
    document.addEventListener("pointermove", move)
    document.addEventListener("pointerup", end)
    document.addEventListener("pointercancel", end)
    document.addEventListener("keydown", cancel)
    if (touch) {
      document.addEventListener("touchmove", block, { passive: false })
      document.addEventListener("contextmenu", noMenu)
    }
  })
  return { takeSuppress: () => { const value = suppress; suppress = false; return value } }
}
