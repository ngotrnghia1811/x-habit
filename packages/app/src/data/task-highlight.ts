// The color layer behind the Text editor (Q-A 20.7, Q-A 17.8). It only paints. The textarea owns the text.
// Each line becomes one block with its indent depth, so the editor can draw one guide for each level.

export type Kind = "pos" | "neg" | "tag" | "goal" | "hidden" | "bar" | "chain"
export interface Token { text: string; kind: Kind | null }

const VALUE = /^[+\-\u2212]\d+$/

// Split the part of a line after its indent into words and spaces. Words get a kind or null.
export function tokenize(body: string): Token[] {
  const parts = body.split(/(\s+|\|)/).filter((p) => p !== "")
  const tokens: Token[] = []
  // The column number, from the bars. Column 3 holds the chain type and its max gap.
  let col = 0
  for (let i = 0; i < parts.length; i++) {
    const text = parts[i]!
    if (/^\s+$/.test(text)) tokens.push({ text, kind: null })
    else if (text === "|") { col++; tokens.push({ text, kind: "bar" }) }
    else if (col === 2 && /^(days|done|off|\d+[mhd])$/i.test(text)) tokens.push({ text, kind: "chain" })
    else if (VALUE.test(text)) tokens.push({ text, kind: text.startsWith("+") ? "pos" : "neg" })
    else if (text.length > 1 && text.startsWith("#")) tokens.push({ text, kind: "tag" })
    else if (text === "(hidden)") tokens.push({ text, kind: "hidden" })
    else if (text.toLowerCase() === "goal" && /^\d+$/.test(parts[i + 2] ?? "")) tokens.push({ text, kind: "goal" })
    else if (/^\d+$/.test(text) && parts[i - 2]?.toLowerCase() === "goal") tokens.push({ text, kind: "goal" })
    else tokens.push({ text, kind: null })
  }
  return tokens
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export interface Line { depth: number; indent: string; tokens: Token[] }
export function highlightLines(text: string): Line[] {
  return text.split("\n").map((raw) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    const indent = /^ */.exec(line)![0]
    return { depth: Math.floor(indent.length / 2), indent, tokens: tokenize(line.slice(indent.length)) }
  })
}

// One block for each line, in the same order as the lines of the textarea.
export function highlightHtml(text: string): string {
  return highlightLines(text).map(({ depth, indent, tokens }) => {
    const body = tokens.map((t) => (t.kind ? `<span class="hl-${t.kind}">${escape(t.text)}</span>` : escape(t.text))).join("")
    return `<div class="hl-line" style="--d:${depth}">${indent}${body || (indent ? "" : "<br>")}</div>`
  }).join("")
}
