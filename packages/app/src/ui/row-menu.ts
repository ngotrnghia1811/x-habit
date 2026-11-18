import { currentTimer } from "../data/focus"
import { esc, ic } from "./icons"
import type { ViewData } from "./view-state"

// The row menu of Main: a right-click on the Mac or a long press of 520 ms
// on the phone (README.md, Row menu).

export const LONG_PRESS_MS = 520
const MOVE_LIMIT_PX = 8

export function rowMenu(v: ViewData): string {
  const m = v.ui.menu
  const t = m ? v.d.byId.get(m.id) : undefined
  if (!m || !t) return ""
  const x = Math.max(4, Math.min(m.x, window.innerWidth - 200))
  const y = Math.max(4, Math.min(m.y, window.innerHeight - 290))
  // Focus is here at every width. The ⏱ button on a narrow phone row is hidden (Q-A 17.2).
  const timer = currentTimer(v.s.timers ?? [])
  const focus = t.value === null ? "" : timer?.taskId === t.id ? (timer.status === "running" ? "Pause focus" : "Resume focus") : "Start focus"
  return `<div class="menu" role="menu" data-testid="row-menu" style="left:${x}px;top:${y}px"><div class="mh">${esc(t.name)}</div>
<button role="menuitem" data-act="m-edit">${ic("edit", 18)} Edit\u2026</button>
${focus ? `<button role="menuitem" data-act="m-focus" data-testid="menu-focus">${ic("timer", 18)} ${focus}</button>` : ""}
<button role="menuitem" data-act="m-state" data-v="hidden">${ic("hide", 18)} Hide from Main</button>
<button role="menuitem" data-act="m-state" data-v="archived">${ic("archive", 18)} Archive</button>
<button role="menuitem" class="dz" data-act="m-state" data-v="deleted">${ic("trash", 18)} Delete (keeps points)</button></div>`
}

// Opens the menu on a right-click or a long press of a Main row. After a long
// press the next click does nothing, so the press does not also tap.
export function wireRowMenu(root: HTMLElement, open: (id: string, x: number, y: number) => void): { takeSuppress: () => boolean } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let start: [number, number] | null = null
  let suppress = false
  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  // WHY on the document: the next press anywhere, also on a tab, ends the suppress.
  document.addEventListener("pointerdown", () => (suppress = false), true)
  root.addEventListener("pointerdown", (e) => {
    const row = (e.target as Element).closest<HTMLElement>(".row[data-id]")
    if (!row || e.button !== 0) return
    start = [e.clientX, e.clientY]
    const id = row.dataset["id"] ?? ""
    timer = setTimeout(() => {
      timer = undefined
      suppress = true
      open(id, start?.[0] ?? 0, start?.[1] ?? 0)
    }, LONG_PRESS_MS)
  })
  root.addEventListener("pointermove", (e) => {
    if (timer && start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > MOVE_LIMIT_PX) cancel()
  })
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) root.addEventListener(type, cancel)
  root.addEventListener("contextmenu", (e) => {
    const row = (e.target as Element).closest<HTMLElement>(".row[data-id]")
    e.preventDefault()
    if (!row || suppress) return
    open(row.dataset["id"] ?? "", e.clientX, e.clientY)
  })
  return {
    takeSuppress: () => {
      const s = suppress
      suppress = false
      return s
    },
  }
}
