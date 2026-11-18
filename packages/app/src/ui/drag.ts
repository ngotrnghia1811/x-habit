import type { DropPlace } from "../data/derive"

// The drag of the Tasks tab with pointer events, for the mouse and for touch
// (Q-A 3.7). Drag the grip of a row. Drop on the upper or lower part of a row
// to put the task before or after it. Drop on the middle of a group to move
// the task inside.

const START_PX = 4

export function wireDrag(root: HTMLElement, drop: (id: string, targetId: string, place: DropPlace) => void): { takeSuppress: () => boolean } {
  let suppress = false
  // WHY on the document: the next press anywhere, also on a tab, ends the suppress.
  document.addEventListener("pointerdown", () => (suppress = false), true)
  root.addEventListener("pointerdown", (e) => {
    const grip = (e.target as Element).closest(".grip")
    const row = grip?.closest<HTMLElement>(".trow[data-id]")
    const list = row?.parentElement
    if (!grip || !row || !list || e.button !== 0) return
    e.preventDefault()
    // WHY capture on the list: the moving row has pointer-events: none, so
    // elementFromPoint finds the row under it.
    list.setPointerCapture(e.pointerId)
    const y0 = e.clientY
    let moved = false
    let target: HTMLElement | null = null
    let place: DropPlace = "after"
    const clear = (): void => {
      for (const el of list.querySelectorAll(".drop-before,.drop-after,.drop-inside")) el.classList.remove("drop-before", "drop-after", "drop-inside")
    }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      if (!moved && Math.abs(ev.clientY - y0) < START_PX) return
      moved = true
      row.classList.add("dragging")
      row.style.transform = `translateY(${ev.clientY - y0}px)`
      clear()
      const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>(".trow[data-id]:not(.oneoff)") ?? null
      target = under && under !== row ? under : null
      if (!target) return
      const r = target.getBoundingClientRect()
      const at = (ev.clientY - r.top) / r.height
      place = target.classList.contains("g") ? (at < 0.25 ? "before" : at > 0.75 ? "after" : "inside") : at < 0.5 ? "before" : "after"
      target.classList.add(`drop-${place}`)
    }
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      list.removeEventListener("pointermove", move)
      list.removeEventListener("pointerup", end)
      list.removeEventListener("pointercancel", end)
      clear()
      row.classList.remove("dragging")
      row.style.transform = ""
      if (moved) suppress = true
      const id = row.dataset["id"]
      const targetId = target?.dataset["id"]
      if (moved && ev.type === "pointerup" && id && targetId) drop(id, targetId, place)
    }
    list.addEventListener("pointermove", move)
    list.addEventListener("pointerup", end)
    list.addEventListener("pointercancel", end)
  })
  return {
    takeSuppress: () => {
      const s = suppress
      suppress = false
      return s
    },
  }
}
