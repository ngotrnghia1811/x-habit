import { describe, expect, it } from "vitest"
import { highlightHtml, highlightLines, tokenize } from "./task-highlight"

describe("Text editor colors (Q-A 20.7)", () => {
  it("marks values, tags, goals and the hidden mark", () => {
    const kinds = (body: string): (string | null)[] => tokenize(body).filter((t) => !/^\s+$/.test(t.text)).map((t) => t.kind)
    expect(kinds("✨ Read +20")).toEqual([null, null, "pos"])
    expect(kinds("Junk -30")).toEqual([null, "neg"])
    expect(kinds("Junk \u221230")).toEqual([null, "neg"])
    expect(kinds("Run +5 #body #health goal 600 (hidden)")).toEqual([null, "pos", "tag", "tag", "goal", "goal", "hidden"])
  })
  it("leaves words that only look like marks as plain text", () => {
    const kinds = tokenize("Plan 2027 goal # +x -  hidden").filter((t) => !/^\s+$/.test(t.text)).map((t) => t.kind)
    expect(kinds.every((k) => k === null)).toBe(true)
  })
  it("keeps every character, so the layer has the same text as the textarea", () => {
    const text = "Group\n  ✨ Read +20 #a  goal 5\n\n    (hidden) -1"
    const plain = highlightLines(text).map((l) => l.indent + l.tokens.map((t) => t.text).join(""))
    expect(plain.join("\n")).toBe(text)
  })
  it("gives one block for each line with its indent depth", () => {
    const html = highlightHtml("A\n  B\n    C\n\n  D")
    expect(html.match(/class="hl-line"/g)).toHaveLength(5)
    expect(html).toContain('style="--d:0"')
    expect(html).toContain('style="--d:1"')
    expect(html).toContain('style="--d:2"')
    expect(html).toContain("<br>")
  })
  it("escapes the text", () => {
    const html = highlightHtml("<b>x</b> &amp; #<i>")
    expect(html).not.toContain("<b>x")
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
    expect(html).toContain("&amp;amp;")
    expect(html).toContain("#&lt;i&gt;")
  })
})
