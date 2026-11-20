import type { Derived } from "../data/derive"
import type { Snapshot, TaskState } from "../data/types"
import type { ChartRange, LogFilter } from "../data/stats"

// The state of the screen on this device. Not saved, except the closed groups.

export type TabName = "main" | "day" | "tasks" | "calendar" | "stats"

export interface UiState {
  tab: TabName
  tag: string // "all" or one tag, for Main and Tasks
  filter: TaskState // the filter of the Tasks tab
  tasksView: "list" | "table" // the Mac can switch the Tasks tab to the Table view (Q-A 30.6)
  editId: string | null // the task of the edit sheet
  // The open card menu. id is a task id, or a tap id for a Daily block.
  menu: { kind: "task" | "oneoff" | "tap"; id: string; x: number; y: number } | null
  closed: Set<string> // closed groups, kept in localStorage
  focusName: boolean // select the name field of a new task once
  lastPct: number | null // the last fill of the total bar, for its animation
  statsTag: string
  statsRange: ChartRange
  logFilter: LogFilter
  logLimit: number
  calendarView: "month" | "week"
  calendarDay: number // the selected date of Calendar and the date of the Day tab
}

// What one render of a tab needs.
export interface ViewData {
  s: Snapshot
  d: Derived
  ui: UiState
  canUndo: boolean
  canRedo: boolean
}
