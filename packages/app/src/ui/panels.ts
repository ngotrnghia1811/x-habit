import { clampWidth, EDGE_STEP, fitFloat, fitSquare, FLOAT_MIN, loadPanelPrefs, PENDING_RANGE, phoneFloat, savePanelPrefs, SIDE_RANGE, type FloatBox, type Spot } from "../data/panels"

// The Mac panels (Q-A 17.6): the sidebar and the docked pending panel resize at an edge.
// The pending panel can float: move it by the title, resize it at the corner.
// The sidebar can fold into an icon bar. Pending can fold into a small square that you can move (Q-A 20.7).
// The phone has no docked panel. Its Pending always floats, with the same title, corner and square (Q-A 40.3).
// Sizes live in localStorage of this device. Drags change CSS directly, with no redraw.
const SQUARE_DRAG_PX = 4

type Edge = "side" | "pending"
const RANGE = { side: SIDE_RANGE, pending: PENDING_RANGE }
const VAR = { side: "--side-w", pending: "--pending-w" }

export class Panels {
  private prefs = loadPanelPrefs()
  readonly float = document.createElement("aside")
  readonly body = document.createElement("div")
  readonly sideEdge = document.createElement("div")
  // The folded Pending square. The app fills it and shows it. A click on it opens Pending again.
  readonly square = document.createElement("button")
  private suppress = false

  constructor(private readonly root: HTMLElement, private readonly tabs: HTMLElement, private readonly desktop: () => boolean) {
    this.sideEdge.className = "edge edge-side"
    this.setupEdge(this.sideEdge, "side")
    tabs.after(this.sideEdge)
    this.float.className = "pending-float"
    this.float.id = "pending-float"
    this.float.hidden = true
    this.float.setAttribute("aria-label", "Pending tasks, floating")
    this.body.className = "float-body"
    const corner = document.createElement("div")
    corner.className = "float-corner"
    corner.dataset["float"] = "resize"
    corner.title = "Resize"
    this.float.append(this.body, corner)
    root.append(this.float)
    this.square.type = "button"
    this.square.className = "pending-square"
    this.square.setAttribute("data-testid", "pending-square")
    this.square.hidden = true
    root.append(this.square)
    root.addEventListener("pointerdown", (e) => this.onPointerDown(e))
    root.addEventListener("dblclick", (e) => this.onDouble(e))
    root.addEventListener("keydown", (e) => this.onKey(e))
    addEventListener("resize", () => this.apply())
    // A phone keyboard shrinks the visual viewport only. The panel stays above it (Q-A 40.3).
    window.visualViewport?.addEventListener("resize", () => this.apply())
    this.apply()
  }

  get floating(): boolean { return !this.desktop() || this.prefs.float }
  get collapsed(): boolean { return this.prefs.collapsed && this.desktop() }

  setCollapsed(on: boolean): void {
    this.prefs = { ...this.prefs, collapsed: on }
    savePanelPrefs(this.prefs)
    this.apply()
  }

  // True once after a drag of the square, so that the click which ends the drag does nothing.
  takeSuppress(): boolean { const value = this.suppress; this.suppress = false; return value }

  setFloat(on: boolean): void {
    this.prefs = { ...this.prefs, float: on }
    if (on && !this.prefs.box) this.prefs.box = fitFloat(null, this.win())
    savePanelPrefs(this.prefs)
  }

  // The resize handle at the left edge of the docked pending panel.
  pendingEdge(): string {
    return `<div class="edge edge-pending" data-edge="pending" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize pending panel" aria-valuemin="${PENDING_RANGE.min}" aria-valuemax="${PENDING_RANGE.max}" aria-valuenow="${this.width("pending")}" title="Drag to resize. Double-click to reset."></div>`
  }

  // Set the widths and the float place. Called at start, after a draw and after a window resize.
  apply(): void {
    const style = document.documentElement.style
    for (const edge of ["side", "pending"] as const) {
      const w = this.prefs[edge]
      if (w === null) style.removeProperty(VAR[edge])
      else style.setProperty(VAR[edge], `${w}px`)
    }
    const box = this.boxNow()
    Object.assign(this.float.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` })
    this.float.classList.toggle("phone", !this.desktop())
    const spot = this.spotNow()
    Object.assign(this.square.style, { left: `${spot.x}px`, top: `${spot.y}px` })
    this.root.classList.toggle("side-collapsed", this.collapsed)
  }

  // The window that the panels must stay inside. On the phone it is the visual viewport, so a keyboard does not hide the panel.
  private win(): { w: number; h: number } {
    const view = this.desktop() ? undefined : window.visualViewport
    return { w: innerWidth, h: view ? Math.min(innerHeight, Math.round(view.height)) : innerHeight }
  }

  // The height of the tab bar at the bottom of the phone, in px. The first place of the phone panel and the square stay above it.
  private bottom(): number {
    if (this.desktop()) return 0
    const bar = this.tabs.getBoundingClientRect()
    return bar.height > 0 && bar.top > innerHeight / 2 ? Math.max(0, Math.round(innerHeight - bar.top)) : 0
  }

  // The places of this layout. The Mac and the phone keep their own (Q-A 40.3).
  private boxNow(): FloatBox { return this.fitBox(this.desktop() ? this.prefs.box : this.prefs.phoneBox) }
  // The Mac panel stays inside the window. The phone panel stays above the tab bar too (Q-A 40.3).
  private fitBox(box: FloatBox | null): FloatBox { return this.desktop() ? fitFloat(box, this.win()) : phoneFloat(box, this.win(), this.bottom()) }
  private spotNow(): Spot { return fitSquare(this.desktop() ? this.prefs.square : this.prefs.phoneSquare, this.win(), this.bottom()) }
  private keepBox(box: FloatBox): void { this.prefs = this.desktop() ? { ...this.prefs, box } : { ...this.prefs, phoneBox: box } }
  private keepSpot(spot: Spot): void { this.prefs = this.desktop() ? { ...this.prefs, square: spot } : { ...this.prefs, phoneSquare: spot } }

  private width(edge: Edge): number {
    const el = edge === "side" ? this.root.querySelector<HTMLElement>(".tabs") : this.root.querySelector<HTMLElement>(".pending-panel.is-open")
    return Math.round(el?.getBoundingClientRect().width || this.prefs[edge] || 0)
  }

  private setupEdge(el: HTMLElement, edge: Edge): void {
    el.dataset["edge"] = edge
    el.setAttribute("role", "separator")
    el.setAttribute("aria-orientation", "vertical")
    el.setAttribute("aria-label", edge === "side" ? "Resize sidebar" : "Resize pending panel")
    el.setAttribute("aria-valuemin", String(RANGE[edge].min))
    el.setAttribute("aria-valuemax", String(RANGE[edge].max))
    el.tabIndex = 0
    el.title = "Drag to resize. Double-click to reset."
  }

  private setWidth(edge: Edge, value: number | null, save: boolean): void {
    this.prefs = { ...this.prefs, [edge]: value === null ? null : clampWidth(value, RANGE[edge]) }
    this.apply()
    const handle = this.root.querySelector<HTMLElement>(`[data-edge="${edge}"]`)
    handle?.setAttribute("aria-valuenow", String(this.width(edge)))
    if (save) savePanelPrefs(this.prefs)
  }

  private track(e: PointerEvent, move: (dx: number, dy: number) => void, done: () => void): void {
    document.documentElement.classList.add("panel-dragging")
    const stop = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return
      document.removeEventListener("pointermove", onMove)
      document.removeEventListener("pointerup", stop)
      document.removeEventListener("pointercancel", stop)
      document.documentElement.classList.remove("panel-dragging")
      done()
    }
    const onMove = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) move(ev.clientX - e.clientX, ev.clientY - e.clientY) }
    document.addEventListener("pointermove", onMove)
    document.addEventListener("pointerup", stop)
    document.addEventListener("pointercancel", stop)
  }

  private onPointerDown(e: PointerEvent): void {
    this.suppress = false
    if (e.button !== 0) return
    const from = e.target as Element
    const edge = this.desktop() ? from.closest<HTMLElement>("[data-edge]")?.dataset["edge"] as Edge | undefined : undefined
    if (edge) {
      e.preventDefault()
      const start = this.width(edge)
      const sign = edge === "side" ? 1 : -1
      const handle = from.closest<HTMLElement>("[data-edge]")!
      handle.classList.add("dragging")
      this.track(e, (dx) => this.setWidth(edge, start + sign * dx, false), () => { handle.classList.remove("dragging"); savePanelPrefs(this.prefs) })
      return
    }
    const square = from.closest<HTMLElement>(".pending-square")
    if (square) {
      const start = this.spotNow()
      let moved = false
      this.track(e, (dx, dy) => {
        if (!moved && Math.hypot(dx, dy) < SQUARE_DRAG_PX) return
        moved = true
        this.keepSpot(fitSquare({ x: start.x + dx, y: start.y + dy }, this.win(), this.bottom()))
        this.apply()
      }, () => { if (moved) { this.suppress = true; savePanelPrefs(this.prefs) } })
      return
    }
    const resize = from.closest("[data-float=resize]")
    const title = from.closest(".float-body .pending-heading")
    if (!resize && (!title || from.closest("button"))) return
    if (!this.floating) return
    e.preventDefault()
    const start = this.boxNow()
    const apply = (box: FloatBox): void => { this.keepBox(this.fitBox(box)); this.apply() }
    this.track(e, (dx, dy) => apply(resize
      ? { ...start, w: Math.max(FLOAT_MIN.w, start.w + dx), h: Math.max(FLOAT_MIN.h, start.h + dy) }
      : { ...start, x: start.x + dx, y: start.y + dy }), () => savePanelPrefs(this.prefs))
  }

  // A double-click on an edge goes back to the default width.
  private onDouble(e: MouseEvent): void {
    const edge = (e.target as Element).closest<HTMLElement>("[data-edge]")?.dataset["edge"] as Edge | undefined
    if (edge) this.setWidth(edge, null, true)
  }

  // Left and Right change the width by 16 px. The pending edge is at the left of its panel, so Left widens it.
  private onKey(e: KeyboardEvent): void {
    const edge = (e.target as Element).closest<HTMLElement>("[data-edge]")?.dataset["edge"] as Edge | undefined
    if (!edge || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return
    e.preventDefault()
    const grow = (e.key === "ArrowRight") === (edge === "side")
    this.setWidth(edge, this.width(edge) + (grow ? EDGE_STEP : -EDGE_STEP), true)
  }
}
