import { describe, expect, it } from "vitest"
import { LONG_PRESS_MS, MOVE_LIMIT_PX, pressDecision } from "./tap-drag"
import { MOUSE_DRAG_PX, mouseDragStarts, releaseDecision, rowPressDrags } from "./press"

describe("hold, drag or scroll (Q-A 30.2)", () => {
  it("waits while the finger rests before the time is up", () => {
    expect(pressDecision(0, 0)).toBe("wait")
    expect(pressDecision(LONG_PRESS_MS - 1, MOVE_LIMIT_PX)).toBe("wait")
  })
  it("scrolls when the finger moves past the limit too early", () => {
    expect(pressDecision(120, MOVE_LIMIT_PX + 1)).toBe("scroll")
    expect(pressDecision(LONG_PRESS_MS - 1, 40)).toBe("scroll")
  })
  it("holds when the press lasts 400 ms and the finger stays", () => {
    expect(LONG_PRESS_MS).toBe(400)
    expect(MOVE_LIMIT_PX).toBe(8)
    expect(pressDecision(LONG_PRESS_MS, 0)).toBe("hold")
    expect(pressDecision(900, MOVE_LIMIT_PX)).toBe("hold")
  })
  it("drags when the finger moves past the limit after the hold", () => {
    expect(pressDecision(LONG_PRESS_MS, MOVE_LIMIT_PX + 1)).toBe("drag")
    expect(pressDecision(900, 60)).toBe("drag")
  })
})

describe("what a lift does (Q-A 30.2)", () => {
  it("opens the menu after a hold in place", () => {
    expect(releaseDecision(LONG_PRESS_MS, 0, false)).toBe("menu")
    expect(releaseDecision(1500, MOVE_LIMIT_PX, false)).toBe("menu")
  })
  it("opens no menu after a quick tap or a scroll", () => {
    expect(releaseDecision(80, 0, false)).toBe("none")
    expect(releaseDecision(LONG_PRESS_MS - 1, 2, false)).toBe("none")
    expect(releaseDecision(200, 50, false)).toBe("none")
  })
  it("opens no menu after a hold and a move: the lift ends the drag", () => {
    expect(releaseDecision(LONG_PRESS_MS, MOVE_LIMIT_PX + 1, true)).toBe("drop")
    expect(releaseDecision(900, 0, true)).toBe("drop")
  })
})

// Unit P36 (Q-A 40.2): a mouse drags a Pending row from anywhere on the row.
describe("mouse drag of a Pending row (Q-A 40.2)", () => {
  it("starts after 6 px and not before", () => {
    expect(MOUSE_DRAG_PX).toBe(6)
    expect(mouseDragStarts(0)).toBe(false)
    expect(mouseDragStarts(5.9)).toBe(false)
    expect(mouseDragStarts(6)).toBe(true)
    expect(mouseDragStarts(40)).toBe(true)
  })
  it("lets any part of the row start a drag", () => {
    expect(rowPressDrags({ onControl: false, editing: false, ctrl: false })).toBe(true)
  })
  it("keeps the click of a button or a field of the row", () => {
    expect(rowPressDrags({ onControl: true, editing: false, ctrl: false })).toBe(false)
  })
  it("does not drag a row that is open for editing", () => {
    expect(rowPressDrags({ onControl: false, editing: true, ctrl: false })).toBe(false)
  })
  it("leaves Ctrl+click to the right-click menu", () => {
    expect(rowPressDrags({ onControl: false, editing: false, ctrl: true })).toBe(false)
  })
})
