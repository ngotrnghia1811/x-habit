import { describe, expect, it } from "vitest"
import { LONG_PRESS_MS, MOVE_LIMIT_PX, pressDecision } from "./plan-drag"

describe("long press or scroll", () => {
  it("waits while the finger rests before the time is up", () => {
    expect(pressDecision(0, 0)).toBe("wait")
    expect(pressDecision(LONG_PRESS_MS - 1, MOVE_LIMIT_PX)).toBe("wait")
  })
  it("scrolls when the finger moves past the limit too early", () => {
    expect(pressDecision(120, MOVE_LIMIT_PX + 1)).toBe("scroll")
    expect(pressDecision(LONG_PRESS_MS - 1, 40)).toBe("scroll")
  })
  it("drags once the press lasts 400 ms", () => {
    expect(LONG_PRESS_MS).toBe(400)
    expect(pressDecision(LONG_PRESS_MS, 0)).toBe("drag")
    expect(pressDecision(900, MOVE_LIMIT_PX)).toBe("drag")
  })
})
