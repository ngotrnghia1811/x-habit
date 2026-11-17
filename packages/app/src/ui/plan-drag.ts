import { HOUR_REM } from "../data/day"
import { snapMinute } from "../data/plans"
import { dateKey, parseDateKey } from "../data/stats"
import type { PlanBand, PlanTarget } from "../data/types"

// Pointer events support both mouse and touch. Capture survives a sheet closing.
export function wirePlanDrag(root: HTMLElement, begin: () => void, drop: (task: string, date: string, target: PlanTarget) => void): { takeSuppress: () => boolean } {
  let suppress = false
  document.addEventListener("pointerdown", () => { suppress = false }, true)
  root.addEventListener("pointerdown", (e) => {
    const handle = (e.target as Element).closest<HTMLElement>("[data-drag-task]")
    const task = handle?.dataset["dragTask"]
    if (!handle || !task || e.button !== 0) return
    e.preventDefault()
    const date = dateKey(Date.now())
    root.setPointerCapture(e.pointerId)
    let moved = false
    let target: HTMLElement | null = null
    const ghost = document.createElement("div")
    ghost.className = "plan-drag-ghost"
    ghost.textContent = "Drop on a time or band"
    const clear = (): void => { target?.classList.remove("plan-drop"); target = null }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return
      if (!moved) { moved = true; begin(); document.body.append(ghost) }
      ghost.style.left = `${Math.min(innerWidth - 180, Math.max(0, ev.clientX + 12))}px`
      ghost.style.top = `${Math.max(0, ev.clientY - 38)}px`
      clear()
      target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-plan-band],.day-ruler") ?? null
      target?.classList.add("plan-drop")
      const scroller = target?.closest<HTMLElement>(".day-scroll")
      if (scroller) { const b = scroller.getBoundingClientRect(); if (ev.clientY > b.bottom - 35) scroller.scrollTop += 24; else if (ev.clientY < b.top + 35) scroller.scrollTop -= 24 }
    }
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      document.removeEventListener("pointermove", move)
      document.removeEventListener("pointerup", end)
      document.removeEventListener("pointercancel", end)
      document.removeEventListener("keydown", cancel)
      ghost.remove()
      const to = target
      clear()
      if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
      if (!moved) return
      suppress = true
      if (ev.type !== "pointerup" || !to || date !== dateKey(Date.now())) return
      if (to.dataset["planBand"]) drop(task, date, { band: to.dataset["planBand"] as PlanBand })
      else if (to.closest("[data-day]")?.getAttribute("data-day") === date) {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
        const time = new Date(parseDateKey(date) + Math.max(0, ev.clientY - to.getBoundingClientRect().top) / rem / HOUR_REM * 3_600_000)
        drop(task, date, { minute: snapMinute(time.getHours() * 60 + time.getMinutes()) })
      }
    }
    const cancel = (ev: KeyboardEvent): void => { if (ev.key === "Escape") end(new PointerEvent("pointercancel", { pointerId: e.pointerId })) }
    document.addEventListener("pointermove", move)
    document.addEventListener("pointerup", end)
    document.addEventListener("pointercancel", end)
    document.addEventListener("keydown", cancel)
  })
  return { takeSuppress: () => { const value = suppress; suppress = false; return value } }
}
