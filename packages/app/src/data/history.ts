import type * as Y from "yjs"
import type { MapName } from "./types"

// Undo and Redo of this device (docs/manual.md, Undo and Redo): the last 100 steps,
// in memory only, so a restart clears them (Q-A 3.7).
//
// A step is the list of map entries that one user action changed, with the
// value before and after. undefined means "no entry". Undo writes the values
// before, Redo writes the values after.

export interface Change {
  map: MapName
  key: string
  before: unknown
  after: unknown
}

export interface Step {
  label: string
  changes: Change[]
  // The task that the step names. The Undo and Redo rows of the step carry it too.
  taskId?: string
}

export const HISTORY_LIMIT = 100

export class History {
  private readonly undos: Step[] = []
  private readonly redos: Step[] = []

  get canUndo(): boolean {
    return this.undos.length > 0
  }

  get canRedo(): boolean {
    return this.redos.length > 0
  }

  // A new step clears the Redo stack.
  push(step: Step): void {
    this.undos.push(step)
    if (this.undos.length > HISTORY_LIMIT) this.undos.shift()
    this.redos.length = 0
  }

  takeUndo(): Step | null {
    const step = this.undos.pop()
    if (!step) return null
    this.redos.push(step)
    return step
  }

  takeRedo(): Step | null {
    const step = this.redos.pop()
    if (!step) return null
    this.undos.push(step)
    return step
  }
}

// Writes one side of the changes into the document. Call it inside a transaction.
export function applySide(doc: Y.Doc, changes: readonly Change[], side: "before" | "after"): void {
  const list = side === "before" ? [...changes].reverse() : changes
  for (const c of list) {
    const m = doc.getMap<unknown>(c.map)
    const value = c[side]
    if (value === undefined) m.delete(c.key)
    else m.set(c.key, structuredClone(value))
  }
}
