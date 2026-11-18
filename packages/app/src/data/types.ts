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
  // Own Pomodoro lengths in minutes. Missing or null: use Settings.
  focusMin?: number | null
  shortMin?: number | null
  longMin?: number | null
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
  | "focus"

// Pomodoro (Q-A 5.4, Q-A 15.2): one shared timer record per start of ⏱.
// The record never holds a ticking value. Each device computes the time left.
export type FocusPhase = "focus" | "short" | "long"
export interface Timer {
  id: string
  taskId: string
  // The press of ⏱. The latest record wins, also after an offline sync.
  created: number
  // The phase number of this timer. `${id}:${seq}` names one phase on every device.
  seq: number
  phase: FocusPhase
  // The focus block in the cycle, 1 to "long break after" (Settings).
  block: number
  // The phase length in ms.
  length: number
  // Running: the time when the phase would have started without pauses. Left = start + length - now.
  start: number
  // Paused or waiting: the ms left.
  left: number
  status: "running" | "paused" | "waiting" | "stopped"
}

// One finished, skipped or stopped focus block. The key is the phase key, so
// two devices that end the same block write the same record.
export interface FocusBlock {
  id: string
  taskId: string
  // Whole minutes of focus. Pauses do not count.
  minutes: number
  end: number
  how: "done" | "skipped" | "stopped"
  deviceId: string
  device: string
}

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
  // Pomodoro, in minutes. Shared, so both devices agree (Q-A 15.1).
  focusMin: number
  shortMin: number
  longMin: number
  longEvery: number
  autoBreak: boolean
  sound: boolean
}

export const DEFAULT_SETTINGS: Settings = { goal: 10_000, barZoom: true, focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4, autoBreak: true, sound: true }

// A plain copy of the whole document, for the pure rules in derive.ts.
export interface Snapshot {
  tasks: Task[]
  // Optional for old documents and clients. snapshot() always supplies it.
  plans?: Plan[]
  // Optional for old documents. snapshot() always supplies them.
  timers?: Timer[]
  focus?: FocusBlock[]
  taps: Tap[]
  rounds: Round[]
  tags: Record<string, string>
  settings: Settings
}

export type MapName = "tasks" | "taps" | "rounds" | "tags" | "log" | "settings" | "plans" | "timers" | "focus"
