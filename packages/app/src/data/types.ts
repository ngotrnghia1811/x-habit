// The records of the shared Yjs document (docs/manual.md, Data).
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
  // A one-off task of the Pending panel (Q-A 21.5, Q-A 22.3). Main, Tasks and Text do not show it.
  oneOff?: boolean
  // The chain of the task (Q-A 21.2, Q-A 22.2). Missing: no chain. Each new tap copies these settings.
  chain?: ChainType
  chainValue?: number | null
  breakValue?: number | null
  // Done chain only: the longest time in ms between two taps that keeps the chain.
  chainGap?: number | null
}

export type ChainType = "off" | "days" | "done"

// The chain settings that a tap keeps from its tap time. A later change counts for new taps only (Q-A 2.5).
export interface ChainSpec {
  type: "days" | "done"
  value: number
  brk: number
  gap: number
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
  // Stored. Only when the task had a chain at tap time. Old taps have none.
  chain?: ChainSpec
  // Stored only when the user sets it. Epoch ms. Without it the end is the start plus 20 minutes (data/day.ts).
  end?: number
  // Derived, never stored (data/chain.ts). The chain bonus that this tap earns.
  bonus?: number
  // Derived, never stored. A chain break that counts like a tap at the break time.
  chainBreak?: boolean
}

export interface Round {
  id: string
  number: number
  start: number
  goal: number
}

export type LogKind =
  | "tap"
  | "undo"
  | "redo"
  | "tap-delete"
  | "tap-move"
  | "tap-end"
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
  // Old rows only. Plans are gone (Q-A 22.3). Stats still shows the saved rows.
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
  // Links a row to the task that it names. New rows only. Erase forever (Q-A 43.2) finds them by this id.
  // An old row has none, so Erase forever reads the task name in its text.
  taskId?: string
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
  // The default length of a new tap in minutes. A new tap saves its end with it (Q-A 30.3, Q-A 32.4).
  tapMin: number
  // The weather of Calendar (Q-A 36.7, Q-A 36.8). Shared, so both devices show the same place. The forecast itself is never saved here.
  weatherOn: boolean
  place: Place | null
  tempUnit: TempUnit
  // The alert rules of Settings, Notifications (Q-A 5.3). Shared, so the Mac and the phone use the same rules.
  // Only the switch "Alerts on this device" is per device. The alerts themselves are never saved here.
  alerts: AlertRules
}

// One reminder for one task. time is "HH:MM" in the local time of the device that alerts. days are JS weekdays: 0 is Sunday.
export interface TaskReminder { id: string; taskId: string; time: string; days: number[]; skip: boolean }
export interface AlertRules {
  streak: { on: boolean; time: string }
  focus: boolean
  goal: boolean
  record: boolean
  tasks: TaskReminder[]
}
export const DEFAULT_ALERTS: AlertRules = { streak: { on: true, time: "20:00" }, focus: true, goal: true, record: false, tasks: [] }

// A place that the geocoding service found. The coordinates and the time zone go to the forecast request.
export interface Place { name: string; lat: number; lon: number; tz: string }
export type TempUnit = "c" | "f"

export const DEFAULT_SETTINGS: Settings = { goal: 10_000, barZoom: true, focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4, autoBreak: true, sound: true, tapMin: 20, weatherOn: false, place: null, tempUnit: "c", alerts: DEFAULT_ALERTS }

// The order of the Pending panel (Q-A 30.5). It is shared, so the Mac and the phone show the same order.
// It changes only the view: it is no Undo step, writes no log row and never changes the task tree.
export type PendingGroup = "oneoff" | "repeated"
export interface PendingOrder {
  // The two groups, top to bottom. Missing: One-off above Repeated.
  groups: PendingGroup[]
  // The task ids of each section, top to bottom. The key is "oneoff" or "p:<parent id>" ("p:root" for top level).
  rows: Record<string, string[]>
}

// A plain copy of the whole document, for the pure rules in derive.ts.
export interface Snapshot {
  // Optional for old documents. snapshot() always supplies it.
  pending?: PendingOrder
  tasks: Task[]
  // Optional for old documents. snapshot() always supplies them.
  timers?: Timer[]
  focus?: FocusBlock[]
  taps: Tap[]
  rounds: Round[]
  tags: Record<string, string>
  settings: Settings
}

export type MapName = "tasks" | "taps" | "rounds" | "tags" | "log" | "settings" | "plans" | "timers" | "focus" | "pending"
