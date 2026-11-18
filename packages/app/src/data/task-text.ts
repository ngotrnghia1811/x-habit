import { childrenOf, nextTagColor } from "./derive"
import { COLORS } from "./palette"
import type { Task } from "./types"

// The whole task tree as text (Q-A 17.8). One line is one task:
//   <indent> <emoji> <name> <+value|-value> goal <N> #tag ... (hidden)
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

export function printLine(t: Task, depth: number): string {
  const parts: string[] = []
  const emoji = ICON_EMOJI[t.icon]
  if (emoji) parts.push(emoji)
  parts.push(oneLine(t.name))
  if (t.value !== null) parts.push(t.value >= 0 ? `+${t.value}` : String(t.value))
  if (t.goal !== null) parts.push(`goal ${t.goal}`)
  for (const tag of t.tags) parts.push(`#${tagText(tag)}`)
  if (t.state === "hidden") parts.push(HIDDEN_MARK)
  return INDENT.repeat(depth) + parts.join(" ")
}

// Active and hidden tasks, in tree order. Archived and deleted tasks, and what is inside them, stay out.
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
  return { lines, ids }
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
    const tokens = line.trim().split(/\s+/)
    const name: string[] = []
    const row: Row = { line: index, depth, name: "", value: null, goal: null, icon: null, tags: [], hidden: false }
    let bad = false
    const problem = (message: string): void => { bad = true; fail(message) }
    for (let k = 0; k < tokens.length; k++) {
      const token = tokens[k] as string
      if (/^[+-]\d+$/.test(token)) {
        if (row.value !== null) problem("The line has two values.")
        else row.value = Number(token)
      } else if (/^[+-]\d/.test(token)) {
        problem(`Bad number "${token}". Use a whole number such as +20 or -40.`)
      } else if (token === "goal" && tokens[k + 1] !== undefined && /^[+-]?\d/.test(tokens[k + 1] as string)) {
        const next = tokens[++k] as string
        if (!/^\d+$/.test(next) || Number(next) < 1) problem(`Bad goal "${next}". Use a whole number of 1 or more.`)
        else row.goal = Number(next)
      } else if (token === HIDDEN_MARK) {
        row.hidden = true
      } else if (token.startsWith("#")) {
        if (token.length === 1) problem("A tag needs a word after #.")
        else if (!row.tags.includes(token.slice(1).toLowerCase())) row.tags.push(token.slice(1).toLowerCase())
      } else if (row.icon === null && EMOJI_TOKEN.test(token)) {
        const icon = EMOJI_ICON.get(plain(token))
        if (icon) row.icon = icon
        else problem(`${token} is not one of the 16 icons.`)
      } else name.push(token)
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
    const text = (next[head + k] as string).trim()
    if (k < oldMid) out.push(prevIds[head + k] ?? null)
    else {
      const parked = text ? grave.get(text) : undefined
      if (parked) grave.delete(text)
      out.push(parked ?? null)
    }
  }
  for (let k = newMid; k < oldMid; k++) {
    const id = prevIds[head + k]
    const text = (prevLines[head + k] as string).trim()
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
      created.set(task.id, task)
      writes.push(task)
      added.push(task.name)
      continue
    }
    const cur = curById.get(e.id) as Task
    const old = baseById.get(e.id) as Task
    let next: Task = { ...cur }
    // A line that the user did not touch keeps every field, even a name that the text cannot show as written.
    if (lines[row.line]?.trim() !== printLine(old, 0).trim()) {
      const fields: string[] = []
      if (row.name !== oneLine(old.name)) { next.name = row.name; fields.push("name") }
      if (row.value !== old.value) { next.value = row.value; fields.push("value") }
      if (row.goal !== old.goal) { next.goal = row.goal; fields.push("goal") }
      if (row.icon !== null && row.icon !== old.icon) { next.icon = row.icon; fields.push("icon") }
      if (!sameJson(row.tags, old.tags.map(tagText))) { next.tags = row.tags; fields.push("tags") }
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
