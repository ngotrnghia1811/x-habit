import { dayStart } from "../data/derive"
import { signed } from "../data/format"
import { dailyPoints } from "../data/stats"
import { ibtn } from "./icons"
import type { ViewData } from "./view-state"

// The tab slot of the top bar (Q-A 42.6, Q-A 43.3): the buttons of the open tab, at the left of the bar.
// Each tab fills the slot, so no tab keeps a row that holds only buttons.
//   Main: Pending (phone only). Daily: the points of the day and Pending (phone only).
//   Calendar: Month and Week. Tasks: New task, and on the Mac the List / Table switch. Stats: nothing.
// Every button keeps its data-act, so the click handler of app.ts and the keys work as before.

// The List / Table switch of the Mac (Q-A 30.6).
export const viewSwitch = (now: "list" | "table"): string => `<span class="ibg" role="group" aria-label="Tasks view" data-testid="tasks-view">${ibtn("tasks-view", "list", "List", { v: "list", pressed: now === "list", testid: "tasks-view-list", tone: "ac" })}${ibtn("tasks-view", "table", "Table", { v: "table", pressed: now === "table", testid: "tasks-view-table", tone: "ac" })}</span>`

// Month and Week, two small icons like a segmented control (Q-A 43.3).
const calendarSwitch = (now: "month" | "week"): string => `<span class="ibg" role="group" aria-label="Calendar view" data-testid="calendar-view">${ibtn("calendar-view", "cal-month", "Month", { v: "month", pressed: now === "month", testid: "calendar-view-month", tone: "ac" })}${ibtn("calendar-view", "cal-week", "Week", { v: "week", pressed: now === "week", testid: "calendar-view-week", tone: "ac" })}</span>`

// The phone button. It opens and folds the floating Pending panel (Q-A 40.3). The Mac has the square only (Q-A 20.7).
const pendingButton = (open: boolean): string => ibtn("pending-toggle", "tasks", "Pending tasks", { tone: "ac", expanded: open, testid: "pending-toolbar-btn", extra: 'aria-controls="pending-float"' })

// The net points of the open day. Only the signed number shows. The word is for a screen reader.
const pointsPill = (net: number): string => `<span class="pill ${net < 0 ? "neg" : "pos"}" data-testid="day-points" title="Net points of this day">${signed(net)}<span class="sr-only"> points</span></span>`

export interface SlotLook {
  // The Mac layout (a wide window with a mouse). Everything else is the phone layout.
  desktop: boolean
  pendingOpen: boolean
}

export function tabSlot(v: ViewData, look: SlotLook): string {
  switch (v.ui.tab) {
    case "main":
      return look.desktop ? "" : pendingButton(look.pendingOpen)
    case "day": {
      const net = dailyPoints(v.d.points).get(dayStart(v.ui.calendarDay))?.net ?? 0
      return pointsPill(net) + (look.desktop ? "" : pendingButton(look.pendingOpen))
    }
    case "calendar":
      return calendarSwitch(v.ui.calendarView)
    case "tasks": {
      // The Table adds a row and puts the cursor in its name. The List opens the Edit panel of a new task.
      const table = look.desktop && v.ui.tasksView === "table"
      const add = table ? ibtn("tt-add-top", "plus", "New task", { tone: "ok", testid: "tt-add-top" }) : ibtn("addtask", "plus", "New task", { tone: "ok" })
      return add + (look.desktop ? viewSwitch(table ? "table" : "list") : "")
    }
    default:
      return ""
  }
}
