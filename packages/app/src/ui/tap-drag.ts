import { HOUR_REM } from "../data/day"
import { endClock } from "../data/day"
import { endAtOffset, minuteAtOffset, minuteText } from "../data/pending"
import { dateKey, parseDateKey } from "../data/stats"

// A drop on a Daily hour logs a tap at that time (Q-A 23.2). A mouse drags the grip.
// A finger presses a pending row for 400 ms, then drags. A normal tap or scroll does nothing.
// The same drag moves a tap of today on the Daily timeline to another time (Q-A 26.4): the grip of the
// node with a mouse, a long press on the node with a finger.
// A mouse also drags the bottom edge of a block to set its end (Q-A 29.2). The end snaps to 15 minutes.
export const LONG_PRESS_MS = 400
export const MOVE_LIMIT_PX = 8
const MOUSE_START_PX = 6

export type Press = "wait" | "drag" | "scroll"
// Before the time is up, a move past the limit is a scroll. After it, the press is a drag.
export function pressDecision(elapsedMs: number, movedPx: number): Press {
  if (elapsedMs >= LONG_PRESS_MS) return "drag"
  return movedPx > MOVE_LIMIT_PX ? "scroll" : "wait"
}

// The height of one hour of this ruler, in rem. Fit day and the spacing control change it.
const hourRemOf = (ruler: HTMLElement): number => parseFloat(ruler.dataset["hourRem"] ?? "") || HOUR_REM

// What a drag does: a drop from Pending logs a tap, a move changes the start, an end changes the end.
export type DragKind = "drop" | "move" | "end"

// The minute of the day under a point of the day ruler, snapped to 15 minutes.
function minuteAt(date: string, ruler: HTMLElement, clientY: number): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  return minuteAtOffset(parseDateKey(date), Math.max(0, clientY - ruler.getBoundingClientRect().top), rem, hourRemOf(ruler))
}

// Pointer events support both mouse and touch. Capture survives a sheet closing.
// check(date, minute) gives the reason to refuse a drop, or null. A refused drop records nothing.
// finish(false) tells the app that the drag ended without a tap, so it can restore the screen.
export interface TapDragHooks {
  begin: () => void
  check: (date: string, minute: number) => string | null
  drop: (task: string, date: string, minute: number) => void
  move: (tapId: string, date: string, minute: number) => void
  checkEnd: (tapId: string, end: number) => string | null
  end: (tapId: string, end: number) => void
  refused: (reason: string, kind: DragKind) => void
  finish: (dropped: boolean, kind: DragKind) => void
}
export function wireTapDrag(root: HTMLElement, { begin, check, drop, move: moveTo, checkEnd, end: endTo, refused, finish }: TapDragHooks): { takeSuppress: () => boolean } {
  let suppress = false
  document.addEventListener("pointerdown", () => { suppress = false }, true)
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return
    const from = e.target as Element
    const touch = e.pointerType !== "mouse"
    const row = from.closest<HTMLElement>(".pending-row[data-task-id]")
    const node = from.closest<HTMLElement>(".day-event.editable[data-tap-id]")
    const resizeId = touch ? undefined : from.closest<HTMLElement>("[data-resize-tap]")?.dataset["resizeTap"]
    const moveId = resizeId ? undefined : touch ? (from.closest("[data-act], form") ? undefined : node?.dataset["tapId"]) : from.closest<HTMLElement>("[data-move-tap]")?.dataset["moveTap"]
    const task = moveId ? undefined : touch ? (from.closest("[data-act]") ? undefined : row?.dataset["taskId"]) : from.closest<HTMLElement>("[data-drag-task]")?.dataset["dragTask"]
    if (!task && !moveId && !resizeId) return
    const kind: DragKind = resizeId ? "end" : moveId ? "move" : "drop"
    const moving = kind !== "drop"
    if (!touch) { e.preventDefault(); root.setPointerCapture(e.pointerId) }
    const date = dateKey(Date.now())
    const sourceNode = node ?? from.closest<HTMLElement>(".day-event")
    const name = (moving ? sourceNode?.querySelector(".nm")?.textContent : row?.querySelector(".nm b")?.textContent) ?? "Task"
    let last = { x: e.clientX, y: e.clientY }
    let armed = false
    let target: HTMLElement | null = null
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
    const clear = (): void => { target?.classList.remove("tap-drop", "refuse"); ghost.classList.remove("refuse"); target = null; line.remove() }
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
      target = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>(".day-ruler") ?? null
      let label = "Drop on a Daily hour"
      if (target) {
        const day = target.closest("[data-day]")?.getAttribute("data-day") ?? date
        const minute = minuteAt(day, target, last.y)
        const reason = check(day, minute)
        label = reason ?? minuteText(minute)
        target.classList.add("tap-drop")
        if (reason) { target.classList.add("refuse"); ghost.classList.add("refuse") }
        line.style.top = `${minute / 60 * hourRemOf(target)}rem`
        target.append(line)
      }
      ghost.textContent = `${name} → ${label}`
    }
    // WHY a frame loop: the timeline must keep scrolling while the finger rests near an edge.
    const scrollLoop = (): void => {
      const scroller = document.querySelector<HTMLElement>(".day-scroll")
      if (scroller) {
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
      if (touch) root.setPointerCapture(e.pointerId)
      if (resizeId) sourceNode?.classList.add("resizing")
      else if (moving) node?.classList.add("moving")
      else begin()
      document.body.append(ghost)
      update()
      frame = requestAnimationFrame(scrollLoop)
    }
    // WHY a timer and no clock reads: the timer firing means that the time is up.
    const timer = touch ? window.setTimeout(() => { if (pressDecision(LONG_PRESS_MS, moved()) === "drag") arm(); else stop(false) }, LONG_PRESS_MS) : 0
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      last = { x: ev.clientX, y: ev.clientY }
      if (!armed) {
        // The timer has not fired yet, so the time is not up: a move past the limit is a scroll.
        if (touch) { if (pressDecision(0, moved()) === "scroll") { stop(false); return } }
        else if (moved() >= MOUSE_START_PX) arm()
      }
      if (armed) update()
    }
    // The browser must not scroll or open a menu once the drag has started.
    const block = (ev: Event): void => { if (armed && ev.cancelable) ev.preventDefault() }
    const noMenu = (ev: Event): void => { if (touch) ev.preventDefault() }
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      if (resizeId) {
        const reason = ev.type === "pointerup" && armed ? checkEnd(resizeId, endAt(last.y)) : null
        const ok = ev.type === "pointerup" && armed && !reason
        const finalEnd = endAt(last.y)
        stop(ok)
        if (reason) refused(reason, "end")
        else if (ok) endTo(resizeId, finalEnd)
        return
      }
      const to = target
      const day = to?.closest("[data-day]")?.getAttribute("data-day") ?? date
      const minute = to ? minuteAt(day, to, last.y) : 0
      const reason = to ? check(day, minute) : null
      const ok = ev.type === "pointerup" && armed && Boolean(to) && !reason
      const asked = ev.type === "pointerup" && armed && Boolean(to) && reason
      stop(ok)
      if (asked && reason) refused(reason, kind)
      else if (ok) { if (moveId) moveTo(moveId, day, minute); else drop(task!, day, minute) }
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
