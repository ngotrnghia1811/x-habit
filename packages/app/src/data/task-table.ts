import { chainTypeOf, DEFAULT_GAP, gapText, parseChainNumber, parseGap } from "./chain"
import { childrenOf } from "./derive"
import type { ChainType, Task } from "./types"

// The cells of the Tasks table (Q-A 30.6). One row is one task. A cell turns its text into a change
// of one task, or into a message. The Store saves each good cell as one Undo step and one log row.

export const CELLS = ["name", "value", "chain", "chainValue", "breakValue", "chainGap", "goal", "tags"] as const
export type Cell = typeof CELLS[number]
export const CELL_LABEL: Record<Cell, string> = {
  name: "Name",
  value: "Value",
  chain: "Chain",
  chainValue: "Chain value",
  breakValue: "Break value",
  chainGap: "Max gap",
  goal: "Goal",
  tags: "Tags",
}

export type CellResult =
  | { ok: true; patch: Partial<Pick<Task, "name" | "value" | "goal" | "chain" | "chainValue" | "breakValue" | "chainGap">>; tags?: undefined }
  | { ok: true; patch?: undefined; tags: string[] }
  | { ok: false; message: string }

// A cell shows a plain signed number such as +20 or -1000. It must parse back, so no thousands comma and no special minus.
const plain = (n: number): string => `${n < 0 ? "-" : "+"}${Math.abs(n)}`

// The text that a cell shows for a task.
export function cellText(task: Task, cell: Cell): string {
  switch (cell) {
    case "name": return task.name
    case "value": return task.value === null ? "" : plain(task.value)
    case "chain": return chainTypeOf(task)
    case "chainValue": return task.chainValue == null ? "" : plain(task.chainValue)
    case "breakValue": return task.breakValue == null ? "" : plain(task.breakValue)
    case "chainGap": return chainTypeOf(task) === "done" ? gapText(task.chainGap ?? DEFAULT_GAP) : ""
    case "goal": return task.goal === null ? "" : String(task.goal)
    case "tags": return task.tags.map((t) => `#${t}`).join(" ")
  }
}

// true: the cell has no meaning for this task, so the table shows it empty and locked.
// A one-off has a name and a value only. A group (no value) has no chain. Max gap needs the Done chain.
export function lockedCell(task: Task, cell: Cell): boolean {
  if (task.oneOff) return cell !== "name" && cell !== "value"
  if (cell === "chain" || cell === "chainValue" || cell === "breakValue") return task.value === null
  if (cell === "chainGap") return task.value === null || chainTypeOf(task) !== "done"
  return false
}

const WHOLE = "Use a whole number such as +20 or -40."

// text is what the user typed. "ok" with an empty patch means that nothing changes.
export function parseCell(task: Task, cell: Cell, text: string): CellResult {
  const clean = text.trim()
  switch (cell) {
    case "name":
      return clean ? { ok: true, patch: { name: clean } } : { ok: false, message: "The name is empty." }
    case "value": {
      if (clean === "") {
        if (task.oneOff) return { ok: false, message: "A one-off task needs a value. Use 0 for none." }
        if (chainTypeOf(task) !== "off") return { ok: false, message: "A group has no chain. Set Chain to off first." }
        return { ok: true, patch: { value: null } }
      }
      const n = parseChainNumber(clean)
      return n === "bad" || n === null ? { ok: false, message: `Bad value "${clean}". ${WHOLE}` } : { ok: true, patch: { value: n } }
    }
    case "chain": {
      const word = clean.toLowerCase()
      if (word !== "off" && word !== "days" && word !== "done") return { ok: false, message: `Bad chain "${clean}". Use off, days or done.` }
      if (word !== "off" && task.value === null) return { ok: false, message: "A group has no value, so it has no chain." }
      const next = word as ChainType
      if (next === chainTypeOf(task)) return { ok: true, patch: {} }
      // WHY the gap: a Done chain needs a maximum gap, so it gets the default one at once (Q-A 22.2).
      return { ok: true, patch: { chain: next, ...(next === "done" && !task.chainGap ? { chainGap: DEFAULT_GAP } : {}) } }
    }
    case "chainValue":
    case "breakValue": {
      const n = parseChainNumber(clean)
      if (n === "bad") return { ok: false, message: `Bad ${CELL_LABEL[cell].toLowerCase()} "${clean}". ${WHOLE}` }
      if ((task[cell] ?? null) === n) return { ok: true, patch: {} }
      return { ok: true, patch: { [cell]: n } }
    }
    case "chainGap": {
      if (clean === "") return { ok: true, patch: task.chainGap ? { chainGap: DEFAULT_GAP } : {} }
      const ms = parseGap(clean)
      return ms === null ? { ok: false, message: `Bad max gap "${clean}". Use 12h, 2d or 90m.` } : { ok: true, patch: { chainGap: ms } }
    }
    case "goal": {
      if (clean === "") return { ok: true, patch: (task.goal ?? null) === null ? {} : { goal: null } }
      if (!/^\d+$/.test(clean) || Number(clean) < 1 || !Number.isSafeInteger(Number(clean))) return { ok: false, message: `Bad goal "${clean}". Use a whole number of 1 or more.` }
      return { ok: true, patch: { goal: Number(clean) } }
    }
    case "tags": {
      const tags: string[] = []
      for (const word of clean.split(/[\s,]+/).filter(Boolean)) {
        const tag = word.replace(/^#/, "").toLowerCase()
        if (!tag || /[#|]/.test(tag)) return { ok: false, message: `Bad tag "${word}". Write tags as #word with no spaces.` }
        if (!tags.includes(tag)) tags.push(tag)
      }
      return { ok: true, tags }
    }
  }
}

export interface TableRow {
  task: Task
  depth: number
  // The sibling above in the table. Indent moves the row into it.
  prev: Task | null
}

// The repeated tasks in tree order. Hidden ones show. Archived and deleted ones do not, nor their items.
// A one-off task is not in the tree (Q-A 26.5, Q-A 30.4).
export function tableRows(tasks: readonly Task[]): TableRow[] {
  const kids = childrenOf(tasks)
  const rows: TableRow[] = []
  const walk = (parentId: string | null, depth: number): void => {
    let prev: Task | null = null
    for (const task of kids.get(parentId) ?? []) {
      if (task.oneOff || (task.state !== "active" && task.state !== "hidden")) continue
      rows.push({ task, depth, prev })
      prev = task
      walk(task.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
}
