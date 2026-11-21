// What a finger press means (Q-A 30.2). One rule for every card: Main, Pending, Tasks and Daily.
// - A move of more than 8 px before 400 ms is a scroll.
// - A hold of 400 ms without a move opens the menu when the finger lifts.
// - A move of more than 8 px after the hold is a drag.
// - A short tap keeps its own action.
// The Mac mouse does not use this rule. It right-clicks for the menu and drags from anywhere on a Pending row (Q-A 40.2).
export const LONG_PRESS_MS = 400
export const MOVE_LIMIT_PX = 8
// A mouse press on a Pending row becomes a drag after this many px. A click without a move does nothing new.
export const MOUSE_DRAG_PX = 6
export const mouseDragStarts = (movedPx: number): boolean => movedPx >= MOUSE_DRAG_PX

// Which mouse press on a Pending row can start a drag. Any part of the row starts one, the grip included.
// A button or a field of the row keeps its own click. A row that is open for editing does not drag. Ctrl+click is the Mac right-click.
export interface RowPress { onControl: boolean; editing: boolean; ctrl: boolean }
export const rowPressDrags = ({ onControl, editing, ctrl }: RowPress): boolean => !onControl && !editing && !ctrl

export type Press = "wait" | "hold" | "drag" | "scroll"
export function pressDecision(elapsedMs: number, movedPx: number): Press {
  const held = elapsedMs >= LONG_PRESS_MS
  if (movedPx > MOVE_LIMIT_PX) return held ? "drag" : "scroll"
  return held ? "hold" : "wait"
}

// What a lift of the finger does. "drop": a drag ends. "menu": a hold ends in place. "none": a tap or a scroll.
export type Release = "none" | "menu" | "drop"
export function releaseDecision(elapsedMs: number, movedPx: number, armed: boolean): Release {
  if (armed) return "drop"
  return pressDecision(elapsedMs, movedPx) === "hold" ? "menu" : "none"
}
