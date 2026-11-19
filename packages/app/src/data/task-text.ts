import { chainTypeOf, DEFAULT_GAP, gapText, parseChainNumber, parseGap } from "./chain"
import { childrenOf, nextTagColor } from "./derive"
import { COLORS } from "./palette"
import type { ChainType, Task } from "./types"

// The whole task tree as text (Q-A 17.8). One line is one task, in aligned columns (Q-A 26.7):
//   <indent><emoji> <name> | <value> | <chain> | <chain value> | <break value> | goal <N> #tag ... (hidden)
// For example:  🏋️ Push-ups | +20 | days | +5 | -20 | goal 600 #health
// chain is empty (no chain), "days", or "done 12h" (the max gap). An empty column keeps its bar.
// A line without a bar still reads in the old way: <emoji> <name> <+value> goal <N> #tag (hidden).
// Two spaces of indent make a child of the line above. The color is not in the text.
// The editor keeps a hidden id for each line, so a rename keeps the task and its points.

export const INDENT = "  "
export const HIDDEN_MARK = "(hidden)"

// The 16 task icons as emoji. The first emoji of a line is the icon.
export const ICON_EMOJI: Record<string, string> = {
  dumbbell: "🏋️", run: "🏃", lotus: "🧘", sun: "☀️", book: "📖", pen: "✏️", spark: "✨", drop: "💧",
  burger: "🍔", phone: "📱", moon: "🌙", warn: "⚠️", flame: "🔥", clock: "⏰", tag: "🏷️", trophy: "🏆",
}
const plain = (s: string): string => s.replace(/\uFE0F/g, "")
const EMOJI_ICON = new Map(Object.entries(ICON_EMOJI).map(([icon, e]) => [plain(e), icon]))
const EMOJI_TOKEN = /^(\p{Extended_Pictographic}|\uFE0F|\u200D|\p{Emoji_Modifier})+$/u

// ---- print ----

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim()
const tagText = (tag: string): string => tag.trim().toLowerCase().replace(/\s+/g, "-")

const signedText = (n: number): string => (n >= 0 ? `+${n}` : String(n))

// The six cells of a task line, without the indent.
function cellsOf(t: Task): string[] {
  const name: string[] = []
  const emoji = ICON_EMOJI[t.icon]
  if (emoji) name.push(emoji)
  // WHY: a bar in a name would split the columns.
  name.push(oneLine(t.name).replace(/\|/g, "\u00a6"))
  const type = chainTypeOf(t)
  const extra: string[] = []
  if (t.goal !== null) extra.push(`goal ${t.goal}`)
  for (const tag of t.tags) extra.push(`#${tagText(tag)}`)
  if (t.state === "hidden") extra.push(HIDDEN_MARK)
  return [
    name.join(" "),
    t.value !== null ? signedText(t.value) : "",
    type === "off" ? "" : type === "days" ? "days" : `done ${gapText(t.chainGap ?? DEFAULT_GAP)}`,
    t.chainValue === null || t.chainValue === undefined ? "" : signedText(t.chainValue),
    t.breakValue === null || t.breakValue === undefined ? "" : signedText(t.breakValue),
    extra.join(" "),
  ]
}

// One line, without alignment. Used to tell whether the user changed a line.
export function printLine(t: Task, depth: number): string {
  return (INDENT.repeat(depth) + cellsOf(t).join(" | ")).trimEnd()
}

// ---- alignment ----

const COLUMNS = 6
// The columns that hold numbers. They line up on the right, so the signs line up.
const NUMBER_COLUMNS = new Set([1, 3, 4])

// The width of text in a monospace box. An emoji is two cells wide. A variation selector has no width.
export function displayWidth(text: string): number {
  let n = 0
  for (const ch of text) n += ch === "\uFE0F" || ch === "\u200D" ? 0 : /\p{Extended_Pictographic}/u.test(ch) ? 2 : 1
  return n
}

const padTo = (text: string, width: number, right: boolean): string => {
  const gap = " ".repeat(Math.max(0, width - displayWidth(text)))
  return right ? gap + text : text + gap
}

// Put the bars of all lines with a bar in line. Other lines stay as they are. Only spaces change.
export function alignLines(lines: readonly string[]): string[] {
  const parsed = lines.map((raw) => {
    const line = raw.replace(/\r$/, "")
    if (!line.includes("|")) return null
    const cells = line.split("|")
    const indent = /^[ \t]*/.exec(cells[0] as string)?.[0] ?? ""
    if (cells.length > COLUMNS || indent.includes("\t")) return null
    const out = cells.map((c, i) => (i === 0 ? c.slice(indent.length) : c).trim().replace(/\s+/g, " "))
    while (out.length < COLUMNS) out.push("")
    return { indent, cells: out }
  })
  const widths = Array.from({ length: COLUMNS - 1 }, () => 0)
  for (const row of parsed) {
    if (!row) continue
    for (let k = 0; k < COLUMNS - 1; k++) widths[k] = Math.max(widths[k] as number, displayWidth(row.cells[k] as string) + (k === 0 ? row.indent.length : 0))
  }
  return lines.map((raw, i) => {
    const row = parsed[i]
    if (!row) return raw
    const cells = row.cells.map((c, k) => (k === COLUMNS - 1 ? c : padTo(c, (widths[k] as number) - (k === 0 ? row.indent.length : 0), NUMBER_COLUMNS.has(k))))
    return (row.indent + cells.join(" | ")).trimEnd()
  })
}

export const alignText = (text: string): string => alignLines(text.split("\n")).join("\n")

// Where the caret goes after an alignment. Alignment changes spaces only, so the caret keeps its line
// and its place after the same number of letters.
export function mapCaret(before: string, after: string, pos: number): number {
  const head = before.slice(0, pos)
  const line = head.split("\n").length - 1
  const oldLines = before.split("\n")
  const newLines = after.split("\n")
  const oldLine = oldLines[line] ?? ""
  const newLine = newLines[line] ?? ""
  const col = pos - (head.lastIndexOf("\n") + 1)
  let start = 0
  for (let i = 0; i < line; i++) start += (newLines[i] ?? "").length + 1
  const letters = (oldLine.slice(0, col).match(/\S/g) ?? []).length
  if (letters === 0) return start + Math.min(col, /^ */.exec(newLine)?.[0].length ?? 0)
  let seen = 0
  let at = 0
  while (at < newLine.length && seen < letters) { if (/\S/.test(newLine[at] as string)) seen++; at++ }
  // Spaces that followed the letters before the caret stay with the caret, as far as they exist.
  let extra = col - (oldLine.slice(0, col).trimEnd().length)
  while (extra > 0 && newLine[at] === " ") { at++; extra-- }
  return start + at
}

// A line without its alignment: the same value for the same cells. Trailing empty cells do not count.
export function canon(line: string): string {
  const t = line.trim()
  if (!t.includes("|")) return t
  const cells = t.split("|").map((c) => c.trim().replace(/\s+/g, " "))
  while (cells.length > 1 && cells[cells.length - 1] === "") cells.pop()
  return cells.join("|")
}

// Active and hidden tasks, in tree order. Archived and deleted tasks, and what is inside them, stay out.
// The lines are aligned.
export function printTree(tasks: readonly Task[]): { lines: string[]; ids: string[] } {
  const kids = childrenOf(tasks.filter((t) => !t.oneOff))
  const lines: string[] = []
  const ids: string[] = []
  const seen = new Set<string>()
  const walk = (parentId: string | null, depth: number): void => {
    for (const t of kids.get(parentId) ?? []) {
      if ((t.state !== "active" && t.state !== "hidden") || seen.has(t.id)) continue
      seen.add(t.id)
      lines.push(printLine(t, depth))
      ids.push(t.id)
      walk(t.id, depth + 1)
    }
  }
  walk(null, 0)
  return { lines: alignLines(lines), ids }
}

// ---- parse ----

export interface Row {
  // The index of the line in the text, from 0.
  line: number
  depth: number
  name: string
  value: number | null
  goal: number | null
  // null: the line has no emoji.
  icon: string | null
  tags: string[]
  hidden: boolean
  // true: the line has columns. Then the chain fields below are what the user typed.
  cols: boolean
  chain: ChainType
  chainValue: number | null
  breakValue: number | null
  // null: no gap typed.
  chainGap: number | null
}
export interface LineError { line: number; message: string }

export function parseText(text: string): { rows: Row[]; errors: LineError[] } {
  const rows: Row[] = []
  const errors: LineError[] = []
  let prev = -1
  text.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\r$/, "")
    if (!line.trim()) return
    const fail = (message: string): void => { errors.push({ line: index + 1, message }) }
    const lead = /^[ \t]*/.exec(line)?.[0] ?? ""
    if (lead.includes("\t")) { fail("Indent with 2 spaces, not a tab."); return }
    if (lead.length % 2 !== 0) { fail("Indent with 2 spaces for each level."); return }
    const depth = lead.length / 2
    if (depth > prev + 1) {
      fail(prev < 0 ? "The first line cannot be indented." : "The indent jumps more than one level.")
      prev = Math.min(depth, prev + 1)
      return
    }
    prev = depth
    const row: Row = { line: index, depth, name: "", value: null, goal: null, icon: null, tags: [], hidden: false, cols: false, chain: "off", chainValue: null, breakValue: null, chainGap: null }
    const name: string[] = []
    let bad = false
    const problem = (message: string): void => { bad = true; fail(message) }
    // The words of the last column, or of a whole line in the old way.
    const word = (token: string, tokens: string[], at: { k: number }, columns: boolean): void => {
      if (!columns && /^[+-]\d+$/.test(token)) {
        if (row.value !== null) problem("The line has two values.")
        else row.value = Number(token)
      } else if (!columns && /^[+-]\d/.test(token)) {
        problem(`Bad number "${token}". Use a whole number such as +20 or -40.`)
      } else if (token === "goal" && tokens[at.k + 1] !== undefined && /^[+-]?\d/.test(tokens[at.k + 1] as string)) {
        const next = tokens[++at.k] as string
        if (!/^\d+$/.test(next) || Number(next) < 1) problem(`Bad goal "${next}". Use a whole number of 1 or more.`)
        else row.goal = Number(next)
      } else if (token === HIDDEN_MARK) {
        row.hidden = true
      } else if (token.startsWith("#")) {
        if (token.length === 1) problem("A tag needs a word after #.")
        else if (!row.tags.includes(token.slice(1).toLowerCase())) row.tags.push(token.slice(1).toLowerCase())
      } else if (!columns && row.icon === null && EMOJI_TOKEN.test(token)) {
        const icon = EMOJI_ICON.get(plain(token))
        if (icon) row.icon = icon
        else problem(`${token} is not one of the 16 icons.`)
      } else if (columns) problem(`Unknown word "${token}" in the last column. Use goal 600, #tag or ${HIDDEN_MARK}.`)
      else name.push(token)
    }
    if (line.includes("|")) {
      row.cols = true
      const cells = line.split("|").map((c) => c.trim())
      if (cells.length > 6) { problem("The line has more than 5 bars. Use name | value | chain | chain value | break value | goal."); return }
      // Column 1: the icon and the name.
      for (const token of (cells[0] ?? "").split(/\s+/).filter(Boolean)) {
        if (row.icon === null && EMOJI_TOKEN.test(token)) {
          const icon = EMOJI_ICON.get(plain(token))
          if (icon) row.icon = icon
          else problem(`${token} is not one of the 16 icons.`)
        } else name.push(token)
      }
      const value = (cells[1] ?? "").replace(/^\u2212/, "-")
      if (value) {
        if (/^[+-]\d+$/.test(value)) row.value = Number(value)
        else problem(`Bad value "${cells[1]}". Use a whole number such as +20 or -40.`)
      }
      const chain = (cells[2] ?? "").toLowerCase().split(/\s+/).filter(Boolean)
      if (chain.length === 0 || (chain[0] === "off" && chain.length === 1)) row.chain = "off"
      else if (chain[0] === "days" && chain.length === 1) row.chain = "days"
      else if (chain[0] === "done" && chain.length <= 2) {
        row.chain = "done"
        if (chain[1] !== undefined) {
          const gap = parseGap(chain[1])
          if (gap === null) problem(`Bad max gap "${chain[1]}". Use 12h, 2d or 90m.`)
          else row.chainGap = gap
        }
      } else problem(`Bad chain "${cells[2]}". Use days, done 12h or leave it empty.`)
      for (const [k, label] of [[3, "chain value"], [4, "break value"]] as const) {
        const n = parseChainNumber(cells[k] ?? "")
        if (n === "bad") problem(`Bad ${label} "${cells[k]}". Use a whole number such as +5 or -20.`)
        else if (k === 3) row.chainValue = n
        else row.breakValue = n
      }
      if (!bad && row.value === null && (row.chain !== "off" || row.chainValue !== null || row.breakValue !== null)) problem("A group has no value, so it has no chain.")
      const last = (cells[5] ?? "").split(/\s+/).filter(Boolean)
      const at = { k: 0 }
      for (; at.k < last.length; at.k++) word(last[at.k] as string, last, at, true)
    } else {
      const tokens = line.trim().split(/\s+/)
      const at = { k: 0 }
      for (; at.k < tokens.length; at.k++) word(tokens[at.k] as string, tokens, at, false)
    }
    row.name = name.join(" ")
    if (!row.name && !bad) problem("The name is empty.")
    if (!bad) rows.push(row)
  })
  return { rows, errors }
}

// ---- hidden line ids ----

// Keeps one hidden id for each line while the user types. Compare the old and the new lines:
// the lines before and after the change keep their ids, and the changed lines keep them by position.
// A removed line parks its id in `grave` by its text. The same text that comes back (a cut and paste) takes it again.
export function reconcileIds(prevLines: readonly string[], prevIds: readonly (string | null)[], next: readonly string[], grave: Map<string, string>): (string | null)[] {
  let head = 0
  while (head < prevLines.length && head < next.length && prevLines[head] === next[head]) head++
  let tail = 0
  while (tail < prevLines.length - head && tail < next.length - head && prevLines[prevLines.length - 1 - tail] === next[next.length - 1 - tail]) tail++
  const out: (string | null)[] = prevIds.slice(0, head)
  const oldMid = prevLines.length - head - tail
  const newMid = next.length - head - tail
  for (let k = 0; k < newMid; k++) {
    const text = canon(next[head + k] as string)
    if (k < oldMid) out.push(prevIds[head + k] ?? null)
    else {
      const parked = text ? grave.get(text) : undefined
      if (parked) grave.delete(text)
      out.push(parked ?? null)
    }
  }
  for (let k = newMid; k < oldMid; k++) {
    const id = prevIds[head + k]
    const text = canon(prevLines[head + k] as string)
    if (id && text) grave.set(text, id)
  }
  out.push(...prevIds.slice(prevLines.length - tail))
  // One id belongs to one line.
  const used = new Set<string>()
  return out.map((id) => (id && !used.has(id) ? (used.add(id), id) : null))
}

// ---- save plan ----

export interface TreePlan {
  // The final records to write, for added, changed, moved, reordered and archived tasks.
  writes: Task[]
  tagColors: Record<string, string>
  added: string[]
  changed: string[]
  moved: string[]
  archived: string[]
  // For example "2 added, 1 moved". Empty when nothing changes.
  label: string
  empty: boolean
}

export interface PlanInput {
  rows: readonly Row[]
  // The text lines and the hidden id of each line, from the editor.
  lines: readonly string[]
  ids: readonly (string | null)[]
  // The tree as it was when the text was made. Only the lines that the user changed are applied.
  base: readonly Task[]
  current: readonly Task[]
  tags: Readonly<Record<string, string>>
  now: number
  newId: () => string
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export function planTree(input: PlanInput): TreePlan {
  const { rows, lines, ids, base, current } = input
  const baseById = new Map(base.map((t) => [t.id, t]))
  const curById = new Map(current.map((t) => [t.id, t]))
  const shown = printTree(base).ids
  const shownSet = new Set(shown)
  const baseKids = childrenOf(base)

  type Entry = { row: Row; id: string; existing: boolean; parent: string | null }
  const entries: Entry[] = []
  const stack: string[] = []
  for (const row of rows) {
    const id = ids[row.line] ?? null
    const existing = Boolean(id && shownSet.has(id) && curById.has(id))
    const entry: Entry = { row, id: existing ? (id as string) : input.newId(), existing, parent: row.depth > 0 ? stack[row.depth - 1] ?? null : null }
    stack[row.depth] = entry.id
    stack.length = row.depth + 1
    entries.push(entry)
  }

  // Which tasks moved, and which groups need new order numbers.
  const groups = new Map<string | null, Entry[]>()
  for (const e of entries) groups.set(e.parent, [...(groups.get(e.parent) ?? []), e])
  const moved = new Set<string>()
  const dirty = new Set<string | null>()
  for (const [parent, list] of groups) {
    const stay = new Set(list.filter((e) => e.existing && baseById.get(e.id)?.parentId === parent).map((e) => e.id))
    if (list.some((e) => !e.existing || !stay.has(e.id))) dirty.add(parent)
    for (const e of list) if (e.existing && !stay.has(e.id)) moved.add(e.id)
    const now = list.filter((e) => stay.has(e.id)).map((e) => e.id)
    const before = (baseKids.get(parent) ?? []).map((t) => t.id).filter((id) => stay.has(id))
    if (!sameJson(now, before)) {
      dirty.add(parent)
      now.forEach((id, i) => { if (before[i] !== id) moved.add(id) })
    }
  }

  const writes: Task[] = []
  const added: string[] = []
  const changed: string[] = []
  const archived: string[] = []
  const movedNames: string[] = []
  const created = new Map<string, Task>()
  let roots = current.filter((t) => t.parentId === null).length
  for (const e of entries) {
    const { row } = e
    const order = (groups.get(e.parent) ?? []).indexOf(e)
    if (!e.existing) {
      const parent = e.parent ? curById.get(e.parent) ?? created.get(e.parent) : undefined
      const task: Task = {
        id: e.id, parentId: parent ? parent.id : null, order, name: row.name, value: row.value, icon: row.icon ?? "spark",
        color: parent ? parent.color : (COLORS[roots++ % COLORS.length] ?? COLORS[0]), tags: row.tags, goal: row.goal,
        state: row.hidden ? "hidden" : "active", created: input.now,
      }
      if (row.chain !== "off") Object.assign(task, { chain: row.chain, chainValue: row.chainValue, breakValue: row.breakValue, ...(row.chain === "done" ? { chainGap: row.chainGap ?? DEFAULT_GAP } : {}) })
      else if (row.chainValue !== null || row.breakValue !== null) Object.assign(task, { chainValue: row.chainValue, breakValue: row.breakValue })
      created.set(task.id, task)
      writes.push(task)
      added.push(task.name)
      continue
    }
    const cur = curById.get(e.id) as Task
    const old = baseById.get(e.id) as Task
    let next: Task = { ...cur }
    // A line that the user did not touch keeps every field, even a name that the text cannot show as written.
    if (canon(lines[row.line] ?? "") !== canon(printLine(old, 0))) {
      const fields: string[] = []
      if (row.name !== oneLine(old.name)) { next.name = row.name; fields.push("name") }
      if (row.value !== old.value) { next.value = row.value; fields.push("value") }
      if (row.goal !== old.goal) { next.goal = row.goal; fields.push("goal") }
      if (row.icon !== null && row.icon !== old.icon) { next.icon = row.icon; fields.push("icon") }
      if (!sameJson(row.tags, old.tags.map(tagText))) { next.tags = row.tags; fields.push("tags") }
      if (row.cols) {
        // A line with columns sets the chain. A line without columns leaves it as it is.
        if (row.chain !== chainTypeOf(old)) { next.chain = row.chain; fields.push("chain") }
        if (row.chainValue !== (old.chainValue ?? null)) { next.chainValue = row.chainValue; fields.push("chain value") }
        if (row.breakValue !== (old.breakValue ?? null)) { next.breakValue = row.breakValue; fields.push("break value") }
        if (row.chain === "done") {
          const gap = row.chainGap ?? old.chainGap ?? DEFAULT_GAP
          if (gap !== (old.chainGap ?? DEFAULT_GAP)) { next.chainGap = gap; fields.push("max gap") }
          else if (next.chainGap == null) next.chainGap = gap
        }
      }
      if (row.hidden !== (old.state === "hidden") && (cur.state === "active" || cur.state === "hidden")) { next.state = row.hidden ? "hidden" : "active"; fields.push("state") }
      if (fields.length) changed.push(next.name)
    }
    if (moved.has(e.id)) { movedNames.push(next.name); if (e.parent !== old.parentId) next = { ...next, parentId: e.parent } }
    if (dirty.has(e.parent)) next = { ...next, order }
    if (!sameJson(next, cur)) writes.push(next)
  }
  const kept = new Set(entries.map((e) => e.id))
  for (const id of shown) {
    const cur = curById.get(id)
    if (kept.has(id) || !cur || (cur.state !== "active" && cur.state !== "hidden")) continue
    writes.push({ ...cur, state: "archived" })
    archived.push(cur.name)
  }

  const known: Record<string, string> = { ...input.tags }
  const tagColors: Record<string, string> = {}
  for (const t of writes) for (const tag of t.tags) if (!(tag in known)) known[tag] = tagColors[tag] = nextTagColor(known, COLORS)
  const label = [[added, "added"], [changed, "changed"], [movedNames, "moved"], [archived, "archived"]].filter(([list]) => (list as string[]).length).map(([list, word]) => `${(list as string[]).length} ${word as string}`).join(", ")
  return { writes, tagColors, added, changed, moved: movedNames, archived, label, empty: writes.length === 0 && Object.keys(tagColors).length === 0 }
}
