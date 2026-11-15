import type { Derived } from "../data/derive"
import type { Snapshot, TaskState } from "../data/types"

// The state of the screen on this device. Not saved, except the closed groups.

export type TabName = "main" | "tasks" | "stats" | "setting"

export interface UiState {
  tab: TabName
  tag: string // "all" or one tag, for Main and Tasks
  filter: TaskState // the filter of the Tasks tab
  editId: string | null // the task of the edit sheet
  menu: { id: string; x: number; y: number } | null
  closed: Set<string> // closed groups, kept in localStorage
  focusName: boolean // select the name field of a new task once
  lastPct: number | null // the last fill of the total bar, for its animation
}

// What one render of a tab needs.
export interface ViewData {
  s: Snapshot
  d: Derived
  ui: UiState
  canUndo: boolean
  canRedo: boolean
}
