// The records of the shared Yjs document (README.md, Data).
// Each map of the document holds plain JSON values of these shapes.

export type TaskState = "active" | "hidden" | "archived" | "deleted"
export type TapMark = "none" | "undone" | "deleted"

export interface Task {
  id: string
  parentId: string | null
  order: number
  name: string
  // The number that one tap adds. null: the task has no value button.
  value: number | null
  icon: string
  color: string
  // The own tags of the task. The tags of its groups add to these.
  tags: string[]
  // The goal of the task bar for the round. null: no task bar.
  goal: number | null
  state: TaskState
  created: number
}

export interface Tap {
  id: string
  taskId: string
  value: number
  time: number
  deviceId: string
  // "Mac" or "Phone", for the click log (Q-A 3.6).
  device: string
  mark: TapMark
}

export interface Round {
  id: string
  number: number
  start: number
  goal: number
}

export type PlanBand = "morning" | "afternoon" | "evening"
export type PlanTarget = { minute: number; band?: never } | { band: PlanBand; minute?: never }
export type Plan = PlanTarget & {
  id: string
  taskId: string
  date: string
  created: number
  deviceId: string
  mark: "none" | "removed" | "done"
}

export type LogKind =
  | "tap"
  | "undo"
  | "redo"
  | "tap-delete"
  | "hide"
  | "archive"
  | "delete"
  | "restore"
  | "add"
  | "edit"
  | "move"
  | "round"
  | "goal"
  | "setting"
  | "plan"

export interface LogEntry {
  id: string
  time: number
  deviceId: string
  device: string
  kind: LogKind
  text: string
  // Links an action to its tap. Saved log rows never change (Q-A 7.2).
  tapId?: string
}

export interface Settings {
  // The goal of the next round. A change also sets the goal of the current round.
  goal: number
  barZoom: boolean
}

export const DEFAULT_SETTINGS: Settings = { goal: 10_000, barZoom: true }

// A plain copy of the whole document, for the pure rules in derive.ts.
export interface Snapshot {
  tasks: Task[]
  // Optional for old documents and clients. snapshot() always supplies it.
  plans?: Plan[]
  taps: Tap[]
  rounds: Round[]
  tags: Record<string, string>
  settings: Settings
}

export type MapName = "tasks" | "taps" | "rounds" | "tags" | "log" | "settings" | "plans"
