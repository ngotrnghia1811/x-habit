import { describe, expect, it } from "vitest"
import { cleanAlert } from "../src/main/alert-payload"

// Unit P10.1 (Q-A 5.3): the page is not trusted. The main process shows only a title, a body and a tag.
describe("the alert from the page", () => {
  it("accepts a title, a body and a tag", () => {
    expect(cleanAlert({ title: "Keep your streak", body: "No good tap yet today.", tag: "streak:2026-11-15" })).toEqual({ title: "Keep your streak", body: "No good tap yet today.", tag: "streak:2026-11-15" })
  })
  it("cuts long text and drops other fields", () => {
    const alert = cleanAlert({ title: "a".repeat(900), body: "b".repeat(900), tag: "c".repeat(900), url: "file:///etc/passwd", actions: [1] })!
    expect(alert.title).toHaveLength(300)
    expect(alert.body).toHaveLength(300)
    expect(alert.tag).toHaveLength(300)
    expect(Object.keys(alert).sort()).toEqual(["body", "tag", "title"])
  })
  it("refuses anything else", () => {
    for (const value of [null, "x", 5, [], {}, { title: "", body: "b", tag: "t" }, { title: "  ", body: "b", tag: "t" }, { title: "t", body: 1, tag: "t" }, { title: "t", body: "b" }]) expect(cleanAlert(value)).toBeNull()
  })
})
