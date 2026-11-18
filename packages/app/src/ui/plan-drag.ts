import { HOUR_REM } from "../data/day"
import { BANDS, minuteText, snapMinute } from "../data/plans"
import { dateKey, parseDateKey } from "../data/stats"
import type { PlanBand, PlanTarget } from "../data/types"

// Planning is by drag only (Q-A 17.7). A mouse drags the grip. A finger presses
// a pending or planned row for 400 ms, then drags. A normal tap or scroll does nothing.
export const LONG_PRESS_MS = 400
export const MOVE_LIMIT_PX = 8
const MOUSE_START_PX = 6

export type Press = "wait" | "drag" | "scroll"
// Before the time is up, a move past the limit is a scroll. After it, the press is a drag.
export function pressDecision(elapsedMs: number, movedPx: number): Press {
  if (elapsedMs >= LONG_PRESS_MS) return "drag"
  return movedPx > MOVE_LIMIT_PX ? "scroll" : "wait"
}

// The minute of today under a point of the day ruler, snapped to 15 minutes.
function minuteAt(date: string, ruler: HTMLElement, clientY: number): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const time = new Date(parseDateKey(date) + Math.max(0, clientY - ruler.getBoundingClientRect().top) / rem / HOUR_REM * 3_600_000)
  return snapMinute(time.getHours() * 60 + time.getMinutes())
}

// Pointer events support both mouse and touch. Capture survives a sheet closing.
// finish(false) tells the app that the drag ended without a plan, so it can restore the screen.
export function wirePlanDrag(root: HTMLElement, begin: () => void, drop: (task: string, date: string, target: PlanTarget) => void, finish: (dropped: boolean) => void): { takeSuppress: () => boolean } {
  let suppress = false
  document.addEventListener("pointerdown", () => { suppress = false }, true)
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return
    const from = e.target as Element
    const touch = e.pointerType !== "mouse"
    const row = from.closest<HTMLElement>(".pending-row[data-task-id]")
    const task = touch ? (from.closest("[data-act]") ? undefined : row?.dataset["taskId"]) : from.closest<HTMLElement>("[data-drag-task]")?.dataset["dragTask"]
    if (!task) return
    if (!touch) { e.preventDefault(); root.setPointerCapture(e.pointerId) }
    const date = dateKey(Date.now())
    const name = row?.querySelector(".nm b")?.textContent ?? "Task"
    let last = { x: e.clientX, y: e.clientY }
    let armed = false
    let target: HTMLElement | null = null
    let frame = 0
    const ghost = document.createElement("div")
    ghost.className = "plan-drag-ghost"
    const line = document.createElement("div")
    line.className = "plan-drop-line"
    const moved = (): number => Math.hypot(last.x - e.clientX, last.y - e.clientY)
    const clear = (): void => { target?.classList.remove("plan-drop"); target = null; line.remove() }
    const update = (): void => {
      ghost.style.left = `${Math.min(innerWidth - 190, Math.max(0, last.x + 12))}px`
      ghost.style.top = `${Math.max(0, last.y - (touch ? 64 : 38))}px`
      clear()
      target = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>("[data-plan-band],.day-ruler") ?? null
      target?.classList.add("plan-drop")
      let label = "Drop on a time or band"
      if (target?.dataset["planBand"]) label = BANDS.find((b) => b.id === target?.dataset["planBand"])?.label ?? label
      else if (target?.closest("[data-day]")?.getAttribute("data-day") === date) {
        const minute = minuteAt(date, target, last.y)
        label = minuteText(minute)
        line.style.top = `${minute / 60 * HOUR_REM}rem`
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
      begin()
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
      const to = target
      const ok = ev.type === "pointerup" && armed && Boolean(to) && date === dateKey(Date.now())
      const point = last
      stop(ok)
      if (!ok || !to) return
      if (to.dataset["planBand"]) drop(task, date, { band: to.dataset["planBand"] as PlanBand })
      else if (to.closest("[data-day]")?.getAttribute("data-day") === date) drop(task, date, { minute: minuteAt(date, to, point.y) })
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
      if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
      if (!armed) return
      suppress = true
      armed = false
      finish(dropped)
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
