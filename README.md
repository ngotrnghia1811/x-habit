# x-habit

x-habit is a habit tracker for one user, on a MacBook and an Android phone. You tap a habit, and its value adds to one total. The total grows toward a goal of 10,000 points in each round.

- The app is one web app (Q-A 1.2).
  - On the MacBook it runs as `/Applications/x-habit.app` (Electron, unit P6).
  - On the Android phone it runs as a web app installed from Chrome (unit P4).
  - Both sync through a hub on the MacBook my-mac on the same Wi-Fi. Taps made offline sync later (unit P4).
- The target look is `docs/mockup.html`, layout A (List) (Q-A 3.2). Open it in a browser. Layout B (Tiles) is not built.

## Status

| Unit | Content | State |
|---|---|---|
| P3 | Main, Tasks and Setting tabs, data on this device, Undo and Redo, click log data | done |
| P4 | Hub, sync, Android install | checked and committed, phone confirmed working (Q-A 6.1) |
| P5 | Rich Stats, Calendar Month and Week, click log view | checked, committed as 03247e9 (Q-A 8.1 to 8.3) |
| P6 | Mac app and install script | checked, committed as 2e20ff2, installed |
| P15 | Calendar Day timeline and task autocomplete | checked, committed as 238aadf (Q-A 9.1 to 9.4) |
| P8 | Settings window with display sizes | checked, committed as b44fa17 (Q-A 5.5, Q-A 11.5) |
| P18 | Mac desktop layout: sidebar, header line, task table | checked, committed as 5aa09ba, installed (Q-A 12.2) |
| P17 | Pending panel and Day planning | checked, committed as 2e338bc, installed (Q-A 11.2 to 11.4, Q-A 12.3) |
| P9 | Pomodoro timer | checked, committed as d24913a, installed (Q-A 5.4, Q-A 15.1 to 15.4) |
| P19 | Day as its own tab and narrow phone rows | checked, committed as 9bb36ed, installed (Q-A 17.2, Q-A 17.5) |
| P20 | Resizable panels and drag-only planning | checked, committed as 4467c96, installed (Q-A 17.6, Q-A 17.7) |
| P21 | Mac task tree as text | checked, committed as 937dfd0, installed (Q-A 17.8) |
| P25 | Unit A: plans removed, Daily tab, a drop logs a tap, repeated and one-off Pending | checked, committed as ade49be, installed (Q-A 22.3, Q-A 23.1 to 23.3, Q-A 25.1) |
| P24 | Unit B: folding sidebar, Pending square, Fit day, one-line nodes, Text colors | checked, committed as c6e7f03, installed (Q-A 20.7, Q-A 23.4, Q-A 25.2) |
| P26 | Unit E: small colorful icon buttons, Daily tap edit, one-off edit, One-off group in Tasks | checked, committed as dfaf287, installed (Q-A 25.1, Q-A 26.2 to 26.5, Q-A 27.3) |
| P22 | Unit C: chain and break values, aligned Text columns | checked, committed as 9cbbb7e, installed (Q-A 21.2, Q-A 21.3, Q-A 22.2, Q-A 26.6, Q-A 26.7, Q-A 29.5) |
| P27 | Small value button | checked, committed as d37757c, installed (Q-A 27.2, Q-A 29.6) |
| P28 | Daily tap end times and staircase | checked, committed as 1b61a8d, installed (Q-A 29.2, Q-A 29.3, Q-A 32.2) |
| P29 | Card menus, Pending edit and shared order, one-off plus in Tasks | checked, committed as 4ef4905, installed (Q-A 30.2, Q-A 30.4, Q-A 30.5, Q-A 36.3) |
| P31 | Daily yesterday and the default tap length | checked, committed as 9c12054, installed (Q-A 30.3, Q-A 30.7, Q-A 32.4, Q-A 36.4) |
| P30 | Tasks Table editor replaces the Text view | checked, committed as f614690, installed (Q-A 30.6, Q-A 36.5) |
| P32 | Weather forecast on Calendar | checked, committed as f5576cc, installed (Q-A 36.7 to Q-A 36.11, Q-A 37.3) |
| P33 | Hourly forecast in Calendar | checked, committed as c555100, installed (Q-A 36.10, Q-A 37.2, Q-A 38.3) |
| P10 | Notifications | checked, committed as 487afa8, installed, live hub restarted (Q-A 5.3, Q-A 37.5, Q-A 38.2) |
| P36 | Pending drag from the whole row, floating phone Pending | checked, committed as 95bd339, installed (Q-A 40.2, Q-A 40.3) |
| P34 | Top bar on every tab, typed zoom, phone keyboard | checked, committed as f29c0af, installed (Q-A 39.3, Q-A 40.4, Q-A 40.6) |
| P35 | Task reminders in the task Edit panel | checked, committed as 9384381, installed, live hub restarted (Q-A 39.3, Q-A 40.5) |
| P38 | Phone update button and served build | checked, committed as 42a2f7f, installed (Q-A 40.8) |
| P37 | New round hides older rounds | checked, committed as eba96b5, installed, live hub restarted (Q-A 40.7) |
| P39 | Stats without the twin card, day plural | checked, committed as 239bd46, installed (Q-A 42.4) |
| P40 | Tab buttons in the top bar | checked, committed as c6697ec, installed (Q-A 43.3) |
| P42 | Erase forever with one Undo step | checked, committed as 3292bf4, installed (Q-A 43.2) |
| P41 | Small cards of the other tabs on Main | checked, committed as ddf3140, installed (Q-A 43.4) |

- The plans of P17 and P20 are removed (Q-A 22.3).

## Words

- Task: one node of the tree. A task can hold a value, child tasks, or both. "Item" means the same thing.
- Group: a task with child tasks.
- Value: the number that one tap adds, for example +20 or -30. It has no unit (Q-A 1.8).
- Good task: a task with a value above 0. Bad task: a task with a value below 0 (Q-A 2.1).
- Tap: one press on a value button. It adds the value of the task at that time.
- Round: a period of about 10 to 20 days with its own total. Only the user starts a new round (Q-A 2.3, Q-A 3.3).
- Goal: the target total of a round, 10,000 by default (Q-A 1.8).

## Product rules

### Main tab

- Phone header card (`docs/mockup.html`, Main). The Mac header is in Layout (Q-A 12.2):
  - A Round pill ("Round 3") and a streak pill with a flame ("28 day streak"). Undo and Redo live in the top bar (Q-A 40.4).
  - The round total and the goal, for example "4,510 / 10,000", and a pill with the points of today.
  - One total bar for all tasks (Q-A 1.3).
- Total bar:
  - The bar counts all taps of the current round, of all tasks, also hidden, archived and deleted tasks (Q-A 2.4).
  - The scale zooms in steps: 0 to goal/100, then 0 to goal/10, then 0 to goal (Q-A 2.1, Q-A 3.4).
    - The scale is the smallest step that holds the round total.
    - A step change animates the bar and shows the message "Bar zoomed out: 0 to 1,000".
    - A switch "Bar zoom" in Settings, Goal and rounds turns the steps off. Then the scale is always 0 to goal.
  - The bar has a line at each 10% of the current scale. The 50% line is darker.
  - Bad taps lower the total. The bar stops at 0. The number can go below 0 and then shows in red (Q-A 3.7).
  - At the goal the bar is full and orange. A banner shows "Goal reached! Start round N". Points above the goal still count in the round (Q-A 3.3).
- Small cards of the other tabs (Q-A 42.7, Q-A 43.4):
  - The Mac shows three view-only cards under the header and the focus strip, above the tag chips.
    - Daily, today: a 06 to 24 strip with the tap blocks, the Now line and the points of today.
    - Calendar, this week: 7 days from Monday with their points and weather icons. Today is marked.
    - Stats, this round: the best streak and the top 2 tags.
  - The phone shows a Today strip and a Week strip. Stats stays in the header card. The strips have no hour labels, weekday letters or weather icons. Future days show a dot.
  - Each card head has a small title, for example "Daily · today" (Q-A 44.4).
  - A click on the Daily or Calendar card opens that tab on today. A click on a day opens Calendar on that day. The Stats card opens Stats.
  - The cards count the current round only. Days before the round start show 0 (Q-A 40.7). They take no drops.
  - In a narrow Mac window, the Calendar card moves to its own row.
- Tag chips: "All" and one chip for each tag. A chip filters the tree to the tasks with that tag (Q-A 2.1).
- Task tree, layout A (Q-A 1.5, Q-A 3.2):
  - Phone rows: a color strip, a chevron for a group, a colored icon, the name, and a small line "1,480 this round, 3x today". The Display controls set their size (Q-A 11.5).
  - The Mac uses a table instead. See Layout (Q-A 12.2).
  - The subtotal counts the current round for the task and all tasks inside it. The top rows add up to the bar total (Q-A 2.3).
  - The chevron opens or closes a group. Each device keeps its own open groups.
  - The value button sits at the right on the phone and in the Value column on the Mac. It shows the value, for example a green "+20" or a red "-30" (Q-A 2.2). It is as high as an icon button, and its width follows the number (Q-A 27.2).
  - A task with no value has no button.
  - Hidden, archived and deleted tasks do not show on Main.
- Pomodoro (Q-A 5.4, Q-A 15.1 to 15.3, Q-A 17.3):
  - A timer button ends each row with a value. One tap starts a focus block. One timer runs at a time.
  - A focus strip under the header shows the time left, the phase, Pause, Skip (Mac only) and Stop.
  - The timer syncs. The later start wins. The device that sees the end first writes the block once.
  - Stop early counts 1 minute or more. The next focus block after a break waits for a tap.
  - Focus adds no points. The open app beeps and shows a bottom message at the end of each phase. With alerts on, a system alert also shows when the x-habit window is not in front (Q-A 38.4).
- Task streak and task bar (Q-A 3.5, default until the user confirms it):
  - Each task row shows its own streak, a small flame and a number.
    - Good task or group: the days in a row with at least one good tap on it or inside it.
    - Bad task: the days in a row with no tap on it, shown as "N days clean".
  - A task can have its own goal for the round, set in the edit sheet. If it has one, a thin bar in the task color shows with "120 / 500". The phone shows it under the row. The Mac shows it in the Streak / goal column (Q-A 12.2).
- Chain (Q-A 21.2, Q-A 21.3, Q-A 22.2, Q-A 26.6):
  - A task has a chain type: Off, Days or Done. Days links taps on days in a row. Done links taps that come within the max gap.
  - Each next link adds the chain value. The first miss adds the break value once.
  - The chain shows from 2 links, for example "🔗 3 days" or "🔗 2, 11h left". The Mac shows it in the Streak / goal column. The phone shows it in the small row line (Q-A 29.5).
  - Days: the break comes at 00:00 two days after the last tap. Done: the break comes when the max gap passes. Without a typed gap, Done uses 24 hours (Q-A 29.5).
  - A chain value of 0 gives no bonus. A break value of 0 gives no break row.
- One tap (Q-A 1.6):
  - A tap adds at once. A small "+20" floats up from the button.
  - A message at the bottom shows "+20 Push-ups" with an Undo button for 5 seconds. A chain link adds ", chain +5" (Q-A 29.5).
- Card menu: right-click on the Mac, a hold of 400 ms on the phone that opens when the finger lifts, or the context-menu key or Shift+F10. It opens on Main, Pending and Tasks rows (Q-A 30.2, Q-A 30.4).
  - Items: Edit, Add subtask, Start focus, Hide from Main, Archive, Delete and Erase forever. Edit opens the Tasks Edit panel.
  - Tasks with a value offer Start focus, Pause focus or Resume focus (Q-A 20.2). Add subtask shows only for active tasks.
  - A hidden task shows Show on Main. An archived or deleted task shows Restore.
  - The card highlights during the hold. A hold and then a move of more than 8 px drags. A move before 400 ms scrolls.
  - Arrows move in the menu and Esc closes it. Delete asks no extra question (Q-A 36.3).
  - Erase forever (Q-A 42.8, Q-A 43.2, Q-A 44.2):
    - It is the last item of every task menu, in red, after a line. The menu of a single tap does not have it.
    - One confirm window names the task and counts its taps, points, rounds, focus blocks, reminders and log rows. A group also counts the tasks inside it.
    - The window says "Round totals change. Undo brings it back until you close the app." Cancel has the focus. The red icon button erases. Esc and a click outside cancel.
    - It removes the task, a group with its children, every tap in every round, the timer, the focus blocks, the reminders, the Pending place and the log rows of the task.
    - It writes no log row. Delete keeps the points. Erase does not (Q-A 2.4).
    - It is one Undo step on the device that erased, until the app closes (Q-A 3.7). Undo adds one row "Undo: Erase forever". Redo erases again.
  - On the Mac, Edit and a menu button show on hover or focus in the Actions column (Q-A 12.2).
- Pending has two groups that fold: One-off on top, then Repeated. The header shows "N left" (Q-A 21.4, Q-A 21.5, Q-A 30.5).
  - Drag a row among its siblings to reorder it. A drop line shows above or below. Siblings are the one-offs, or the repeated tasks of one parent.
  - Drag a group header onto another group to swap them. A click on a header folds it.
  - Pending keeps its own order in the shared document. Main and Tasks keep theirs. A new task goes to the end of its section.
  - A reorder is no Undo step and writes no log row (Q-A 30.5, Q-A 36.3).
  - The card menu of a one-off has Edit, Done, Delete and Erase forever. Pending rows open the same Edit panel as Tasks (Q-A 30.4).
  - A drag to Daily opens Daily when the pointer leaves Pending. On the phone, Daily opens when the pointer is not over a panel row (Q-A 40.3).
  - Repeated: active tasks with a value, grouped by parent. Exclude hidden branches, archived tasks, deleted tasks and groups with no value.
  - A repeated task stays after a tap. Its row shows the taps of today, for example "✓ 1" (Q-A 21.4).
  - One-off: type a task in the box at the top, for example "Call bank +10". A signed number at the end or the start is the value. The default is 0 (Q-A 21.5).
  - A one-off task never expires. It leaves Pending after a drop or Done. Undo brings it back (Q-A 22.3, Q-A 25.1).
  - Done on a one-off logs one tap at the press time.
  - The pencil on a one-off row edits its name and value in place. The tick saves and Esc cancels. It is one Undo step (Q-A 26.2, Q-A 26.5).
  - One-off tasks do not show on Main, in the Table tree or in the Daily search box. The Tasks tab lists the open ones in a One-off group (Q-A 26.5). Stats counts them.
  - Rows show the name once. The group name shows above the rows. The full path shows on hover (Q-A 25.2).
  - Each device keeps its folded groups in localStorage.
- Empty state: with no tasks, Main shows one line and a "New task" button.

### Daily streak

- A day counts when it has at least one good tap (Q-A 3.5).
- A day is a calendar day in the local time of the device.
- If today has no good tap yet, the streak shows the days up to yesterday. It breaks only after a full day with no good tap.
- Chain bonuses and breaks add points, but never make a day count (Q-A 29.7).
- After New round, every screen shows only the current round. The streak, task streaks, days clean and chains restart at the round start and give no break value. Stats keeps the round list. Nothing is deleted (Q-A 40.7).
  - The cut is the moment of New round, not midnight (Q-A 42.4).
  - A one-off done in an old round stays done (Q-A 42.4).

### Undo and Redo

- Undo and Redo work on taps, deleted taps, Hide, Archive, Delete, Restore, edits, moves and New round (Q-A 3.7).
- A change of the end of a Daily tap is one Undo step (Q-A 29.2).
  - One saved Table cell is one Undo step and one log row (Q-A 30.6).
  - A Pending reorder is no Undo step and writes no log row (Q-A 30.5).
  - A Daily drop, a tap move, a tap delete, a one-off add and a one-off edit are Undo steps with log rows (Q-A 23.2, Q-A 25.1, Q-A 26.4).
  - Erase forever is one Undo step. It restores everything with the same ids until the app closes (Q-A 43.2).
- Each device has its own history of the last 100 steps. It clears when the app restarts.
- The Mac keys are Cmd+Z and Shift+Cmd+Z. They do nothing while a text field has the focus.
- Undo of a tap does not erase it. The tap gets the mark "undone" and stops counting.
- Keep original log rows unchanged. Append separate Undo and Redo rows. Do not strike through taps (Q-A 7.2).

### Tasks tab

- A filter "Active, Hidden, Archived, Deleted" with counts, and the tag chips (Q-A 2.1, Q-A 2.4). The New task button is in the top bar (Q-A 43.3).
- Rows show a drag grip, the icon, the name, the tags, the value and an edit button.
- Drag the grip to reorder a row, or drop it onto a group to move it inside (Q-A 3.7).
- A One-off tasks group sits below the tree. It lists the open one-offs. A row opens the same Edit panel (Q-A 26.5).
  - Its header always shows, with a plus. The plus adds "New one-off" with value 0 and opens Edit with the name selected (Q-A 30.4, Q-A 36.3).
  - The Edit panel of a one-off hides "No value", "Inside" and "Add an item inside" (Q-A 27.3). It shows Reminders. The reminder of a done one-off stops (Q-A 42.3).
  - A done one-off leaves the group. Undo brings it back.
- Tap a row to open the edit sheet. On the phone it is a bottom sheet. On the Mac it is a panel at the right.
- Edit sheet fields:
  - Name.
  - Each tap adds: Good (+), Bad (-) or No value, a number, and quick values 5, 10, 20, 50, 100.
  - Goal this round: an optional number for the task bar (Q-A 3.5).
  - Chain type: Off, Days or Done, a small text switch. Chain value, Break value, and Max gap for Done, typed as 12h, 2d or 90m (Q-A 26.6, Q-A 29.5).
  - Icon: a grid of 16 icons. Color: 8 swatches.
  - Tags: chips, and a field to type a new tag. A new tag gets a color. A task also gets the tags of its groups (Q-A 3.7).
  - Inside: the parent group.
  - "Add an item inside".
  - Reminders: a list of times, weekdays and "skip if done today", with small pencil, trash and plus icon buttons (Q-A 39.3, Q-A 40.5).
    - Groups with no value get Reminders too (Q-A 42.3).
    - The reminders of a hidden, archived or deleted task stop. They stay in the list with a note, and only the trash shows. A save asks to restore the task first (Q-A 42.3).
    - Enter saves a reminder. Esc closes the panel and drops the draft.
  - Hide, Archive and Delete. In the Hidden, Archived and Deleted lists the sheet shows Restore.
- A changed value, chain value or break value counts for new taps only. Each tap keeps a copy of the chain settings. A break uses the settings of the last tap of its chain (Q-A 2.5, Q-A 29.5).
- Hide, Archive and Delete keep all points (Q-A 2.4). Erase forever removes the task, its taps, its focus blocks, its reminders and its log rows. A group takes its children (Q-A 43.2).
- The Mac has a List / Table switch in the top bar, after New task. The Table replaces the old Text view. The phone keeps List (Q-A 29.1, Q-A 30.6, Q-A 43.3).
  - Columns: Name, Value, Chain, Chain value, Break value, Max gap, Goal, Tags. The Name indents by depth. Hidden tasks show muted.
  - The One-off group sits below the tree, with its plus. A one-off row has only Name and Value.
  - Each cell saves when you leave it. One saved cell is one Undo step and one log row. An unchanged cell writes nothing. There is no Save button.
  - Tab goes to the next cell. Shift+Tab goes back. Enter goes to the next row. Esc drops the typed text of the cell.
  - Chain is Off, Days or Done. Max gap needs Done and takes 12h, 2d or 90m. Tags take words, saved in lowercase.
  - A bad cell gets a red outline and a tip, for example "Bad value "abc". Use a whole number such as +20 or -10." It keeps the text until you fix it or press Esc.
  - On hover a row shows outdent, indent and plus buttons. Indent and outdent keep the task id and points (Q-A 2.4).
  - Right-click on a cell opens the card menu.
  - A change from another device keeps the cell that you type in.
  - A changed value counts for new taps only (Q-A 2.5).
  - The Table needs the Mac layout. The app opens in List after a restart (Q-A 36.5).

### Stats tab

- Show compact cards for Today, current and best streak, and the current Round (Q-A 1.7). The All time card is removed. The Round card already shows the round total (Q-A 40.7, Q-A 42.4).
  - A count of one reads "1 day", not "1 days" (Q-A 42.4).
- Tag chips filter charts, the heat map, breakdowns, and the task streak list.
  - Cards, round history, and the click log always show all tags. A scope line explains this.
  - Points use the current inherited task tags. The data has no historical tag snapshots.
- Show real point bins for 30 calendar days, 12 Monday-based weeks, and six calendar months.
  - Good points sit above a visible zero line. Bad points sit below it.
  - Open Point values to read exact net, good, and bad values.
- Show 21 Monday-based weeks in the activity heat map.
  - Separate positive, negative, zero, and empty days. Give each day accessible date and point text.
  - A flame means at least one effective good tap, even when the net is negative (Q-A 3.5).
- Show points of the current round by tag and by task, including hidden, archived, deleted, and missing tasks (Q-A 40.7).
  - Task rows count own taps, not child subtotals. This prevents double-counting.
  - Tags overlap. Their totals need not equal the global total.
- Show individual task streaks. Good tasks and groups count good days. Bad tasks count clean days (Q-A 4.1). They count the current round only (Q-A 40.7).
- Show round history with derived totals. New round asks for confirmation and never starts automatically (Q-A 3.3). The list keeps every round, and each round is scored alone. So an old round total can differ a little from the total that it showed before (Q-A 40.7, Q-A 42.4).
- Show a Focus card: focus today, this week (Monday start), blocks done today, and minutes by task this week (Q-A 15.1).
  - The tag chips filter only the task bars. A block counts on the local day it ended. Deleted tasks keep their minutes (Q-A 15.3, Q-A 17.3).

### Click log

- The app saves each tap and each change with the time to the second and the device (Q-A 2.1, Q-A 3.6).
- Changes: Undo, Redo, delete of a tap, Hide, Archive, Delete, Restore, edits, Table cells, moves, New round, goal change, focus blocks.
- The Stats log shows the rows from the round start. Older rows stay saved (Q-A 40.7).
- Erase forever writes no row. It removes the rows of the task (Q-A 43.2, Q-A 44.2).
  - New rows carry the task id, so an erase finds them exactly.
  - Older rows are found by the task name. If two tasks have the same name, their old rows stay. Rows from before a rename stay.
  - Undo of an erase adds one row "Undo: Erase forever".
- A move of a tap adds a row of kind Move tap, for example "Moved +20 Read 09:15 → 10:30". The original tap row stays. The log filter has a Move tap entry (Q-A 7.2, Q-A 26.4).
- A change of the end of a tap adds a row of kind Change end, for example "End +20 Read 12:50 → 13:00". The log filter has a Change end entry (Q-A 7.2, Q-A 29.2).
- A focus block adds one row, for example "Focus 25 min, Write report". Undo and Redo do not change focus blocks (Q-A 15.3).
- A Daily drop adds a tap row with its time, for example "+20 Read at 09:15" (Q-A 23.2, Q-A 25.1).
- Chain bonuses and breaks come from the taps. They add no saved rows (Q-A 7.2).
  - A break shows as a row in Daily, the Calendar day list and the log, with no device and no tools. The Chain break filter shows only when a break exists (Q-A 29.5).
- Old "Plan" rows stay readable. The Plan filter shows only when such rows exist (Q-A 7.2, Q-A 22.3).
- Tab switches, filters and opening a group leave no row.
- Stats shows the saved text, local date, time to the second, action, and device.
  - Filter by action, local date, and exact device id. Devices can share a display name.
  - Show 30 rows first. Load more adds 40 rows.
  - Sort matching timestamps by id, so row order stays stable.
- Keep original rows unchanged after Undo, Redo, rename, and tap deletion (Q-A 7.2).
  - Undo and Redo append separate action rows. Never strike through old tap rows.
  - The tap's Delete button changes effective totals. Its saved row stays.

### Calendar tab

- Switch between Month and Week with two icons in the top bar. Both start on Monday (Q-A 8.2, Q-A 8.3, Q-A 20.2, Q-A 43.3).
- Show daily net points, green/red colors, and a flame for an effective good tap.
  - Distinguish balanced taps at zero from days without taps.
  - Outline the selected date in the accent color. Underline today.
- Month shows a seven-column date grid, month arrows, and Today.
- Week shows seven dates, the week range, week arrows, and Today. It adds no scheduling (Q-A 8.2).
- Weather: with Weather on, Calendar shows the forecast of today and the next 6 days (Q-A 36.7, Q-A 36.10).
  - A Month cell shows an icon, the high and the low, and the rain chance from 30%. A Week header shows the icon and the temperatures.
  - A tooltip gives the full text, for example "Light rain, high 18°, low 9°, rain 60%".
  - A header chip says "Forecast for <place>, updated HH:MM", or "No forecast yet". Other days show no weather.
  - Each device asks Open-Meteo at most once an hour. It keeps the last answer and its time in localStorage and shows it offline. The forecast never goes into the shared document (Q-A 36.8, Q-A 36.9).
- The selected-day panel shows a strip of hours for today and the next 6 days (Q-A 36.10, Q-A 37.2).
  - Each cell shows HH:00, a colored icon, the temperature, and the rain chance in blue from 30%. A missing temperature shows "–".
  - Today starts at the current hour of the device clock, with an accent outline. Other days show 00:00 to 23:00.
  - The strip scrolls sideways. On the Mac the wheel moves the strip until it reaches an end, then the page (Q-A 38.3).
  - A tooltip says, for example, "17:00, light rain, 29°, rain 40%". Night hours use the day icons.
  - No strip shows for other dates, with Weather off, or with no forecast for that date. Daily does not change.
- Select a date to see effective taps with saved names, values, time to the second, and device.
  - Exclude undone and deleted taps. Keep the full action history in Stats.
  - Use saved tap text when available. Fall back safely for missing tasks.
- "Open in Daily" opens the Daily tab on the selected date. Calendar and Daily share that date (Q-A 20.2, Q-A 25.1).
- Use local calendar arithmetic across clock changes, month ends, and year ends.
- At high UI scale, scroll the dates inside their panel. Keep the page within the window.

### Daily tab

- Daily was named Day. It has no plans (Q-A 22.3, Q-A 23.1).
- The net points of the open day show as a signed pill in the top bar, for example "+25". An empty day shows "+0" (Q-A 43.3, Q-A 44.3).
- Daily shows an hourly timeline with real time spacing and a Now line. Today opens near Now (Q-A 9.3).
  - The Daily box fills the free height of the window (Q-A 20.7).
  - Fit day shows 00:00 to 24:00 with no inner scroll. It is off at first. Minus and plus set the hour height from 2 to 10 rem, default 6 rem (Q-A 25.2).
  - With yesterday above, Fit day fits today. Yesterday is one scroll up (Q-A 30.7).
  - Each device keeps Fit day and the hour height in localStorage.
  - A tap shows on one line, on the timeline and in the list, for example "Night reading - 01:45 - Mac +20". A tooltip shows the full text (Q-A 20.7).
  - Dots mark exact tap times. A tap is a block from its start to its end (Q-A 29.2).
    - From P31 each new tap saves its end at tap time with the Daily default length. A tap without a saved end shows 20 minutes (Q-A 32.4).
    - Every tap saves its end: a Main tap, a Daily drop, a one-off Done and the Now entry. The end stops at 24:00 of its own day.
  - Overlapping blocks sit side by side, one column to the right each, like a staircase (Q-A 27.1, Q-A 29.3).
    - A block is at least one line high. A tall block also shows "12:30 → 13:00". Blocks that only touch do not overlap.
    - A block that overlaps nothing uses the full width. A free column is used again. At most 6 blocks sit side by side. A seventh steps down below the first free column (Q-A 32.2).
  - Only Today has the Now entry. Today shows yesterday above 00:00, with the sticky headers "Yesterday, <day>" and "Today, <day>" (Q-A 30.7, Q-A 36.4).
  - Yesterday and today take drops and edits. Taps two or more days back are read-only.
  - The date arrows show one day alone. Yesterday alone is editable too.
- A drop from Pending on an hour of yesterday or today logs one normal tap at the drop time (Q-A 23.2, Q-A 30.7).
  - The log row adds "yesterday" for a tap of yesterday, for example "+20 Read at 22:15 yesterday".
  - The drop snaps to 15 minutes. A mouse drags the whole row after a move of 6 px. A finger holds the row for 400 ms, then drags (Q-A 40.2).
  - Moving more than 8 px before the hold ends scrolls instead.
  - A drag keeps Daily where you scrolled it. It does not jump to Now. A normal tab switch still shows Now near the top third (Q-A 29.1, Q-A 32.2).
  - The timeline scrolls near its edges.
  - Show a drop highlight and the time label. A drop outside changes nothing. Escape cancels on the Mac.
  - Refuse a drop after Now, two or more days back, or before the round start. Show "Not logged: After now (HH:MM)", "Yesterday and today only" or "Before this round started" (Q-A 25.1, Q-A 36.4).
  - The tap counts like any tap. Undo and Redo work on it.
- Edit a tap of yesterday or today (Q-A 26.4, Q-A 30.7):
  - On the Mac, hover a tap to see a move grip, a pencil and a trash.
  - Drag the grip to move the tap. It snaps to 15 minutes. The label reads, for example, "Read → 10:30".
  - The pencil opens a time field. It keeps the exact minute that you type. Enter saves and Esc cancels (Q-A 27.3).
  - The trash deletes the tap. Undo brings it back.
  - Refuse a move after Now, two or more days back, before the round start, or to the same time. Show a red label and "Not moved: <reason>".
  - A move can cross midnight between yesterday and today. It keeps the length, but the end stops at the day line, so the length can shrink (Q-A 36.4).
  - A move is one Undo step. It adds a log row, for example "Moved +20 Read 09:15 → 10:30". The original row stays.
  - On the phone, tap a block to open it to full width over its neighbours, with the pencil and the trash. The phone has no move grip (Q-A 32.2).
  - On the phone, hold a block for 400 ms and lift to open its menu: Edit time, Edit task, Delete tap. Hold and then move to drag it (Q-A 30.2, Q-A 30.4).
  - On the Mac, right-click a block for the same menu. A block of a deleted task has no Edit task.
  - Taps two or more days back are read-only.
- Set the end of a tap of yesterday or today (Q-A 29.2, Q-A 30.7):
  - On the Mac, drag the bottom edge of a block. It snaps to 15 minutes. Escape cancels. The label reads, for example, "Read 12:30 → 13:15".
  - The pencil has a "to" field beside the start. It keeps the exact minute that you type. 24:00 is allowed.
  - The end must be after the start and not after 24:00. An end after Now is allowed. Refuse a bad end with a red label and "Not changed: <reason>".
  - A move keeps the length of the tap. If only the start changes in the pencil, the end moves with it in one Undo step. If both change, that is two Undo steps (Q-A 32.2).
  - An end change is one Undo step. It adds a log row, for example "End +20 Read 13:00 → 13:30". The original row stays.
- At Now, autocomplete selects an existing tappable task. Show its parent path and signed value (Q-A 9.2).
  - Do not create a task or guess a value. A task without a match links to Tasks.
- Submit one normal tap at submission time with the configured value of the selected task (Q-A 9.1).
  - Cancel records nothing. Totals, sync, Undo, Redo and the click log work as for a tap on Main.

### Settings window

- The cog button opens Settings (Q-A 5.5).
  - The cog sits at the right of the top bar on every tab (Q-A 40.4).
  - On the phone Settings opens as a full-screen sheet. On the Mac it opens as a centered dialog.
  - Cmd+, opens Settings on the Mac. Esc or the green Done tick closes it (Q-A 26.3).
- A search box filters the rows of all sections.
- Sections: Display, Goal and rounds, Daily, Calendar, Pomodoro, Notifications, Sync, Shortcuts, About.
- Calendar has a Weather switch, a Place field and °C or °F. A found place turns the weather on once. "Place not found" keeps the text and the switch (Q-A 36.8, Q-A 37.3).
  - These are shared settings. A change adds a log row, for example "Weather place Hanoi". It is no Undo step and adds no points.
- Daily: Default tap length, 20 min, from 5 to 240 in steps of 5 (Q-A 30.3, Q-A 36.4).
  - It is a shared setting. A change adds the log row "Default tap length N min" and is no Undo step.
  - It changes new taps only. Old taps keep their length (Q-A 32.4).
- Pomodoro: Focus 25 min, Short break 5 min, Long break 15 min, Long break after 4 blocks, Start break by itself On, Sound at the end On (Q-A 15.1).
  - These are shared settings. A task can have its own lengths in its edit sheet.
- Notifications (Q-A 5.3, Q-A 37.5, Q-A 38.4):
  - "Alerts on this Mac" or "Alerts on this phone" is a switch for each device. The first switch-on asks the system for permission.
  - The rules are shared: streak reminder at 20:00 only without a good tap today, Pomodoro focus and break end, round goal reached, and new record (off at first).
  - Task reminders are in each task's Edit panel. This section keeps only the app-wide alerts (Q-A 39.3, Q-A 40.5).
  - A rule change adds one log row and is no Undo step. An alert adds no log row and no points.
  - Alert rules read the current round only. The goal alert comes once per round. The record-streak alert compares with the best streak of all time (Q-A 40.7, Q-A 42.4).
  - A time alert can fire up to 2 hours after its time, never for an earlier day. A goal or record that is already true at switch-on does not alert.
  - New record: the net of today beats every earlier day of the round and is above 0, or the streak beats the best streak before today. A tie is no record.
  - Reminders of a hidden, archived or deleted task stop. The row stays with a note. The reminder of a done one-off stops too (Q-A 42.3).
  - The phone and the hub use one tag for each event, so the phone shows it once. The Mac and the phone can both alert.
- Display. Each device keeps its own choices (Q-A 11.5):
  - Theme: Light, Dark or System.
  - Text size: Small 90%, Normal 100% or Large 115%.
  - Button and row size: Compact, Normal or Large. It sets the icon button size on the Mac. On the phone icon buttons stay 28 px (Q-A 26.3).
  - Overall zoom: 80% to 150%, in 5% steps. The old UI scale moves into it.
    - The zoom number is a field. Type a number and press Enter or leave the field. It rounds to 5 and stays in 80 to 150. A text that is no number keeps the old zoom (Q-A 40.6).
  - A live sample task row shows the sizes.
  - Reset sizes sets Normal text, Normal rows and 100% zoom. It does not change the theme.
  - Size changes make no shared records and no log rows.
- Goal and rounds:
  - Goal per round, a number, 10,000 by default. A change applies to the current round (Q-A 1.8, Q-A 2.5).
  - Bar zoom: a switch, on by default.
  - Round: "Round N, started <date>" and a New round button with a confirm dialog.
- Sync: a dot and a line with the state and the hub address, for example "Synced with 192.0.2.237:17038".
  - The states are Synced, Syncing, Offline and Off. Off means this device only (Hub and sync).
- Shortcuts: a read-only list of Cmd+Z, Shift+Cmd+Z, Cmd+1 to Cmd+5, Cmd+\ (fold the sidebar), Cmd+, and Esc.
- About: the version and the build id.

### Layout

- Views: Main, Daily, Tasks, Calendar and Stats (Q-A 17.5, Q-A 20.2, Q-A 23.1).
- A top bar sits on every tab, on the Mac and the phone (Q-A 40.4):
  - Left: the buttons of the tab. The Mac also shows the tab name and the date (Q-A 43.3).
    - Main: the Pending button on the phone. Daily: the points pill, then the Pending button on the phone.
    - Calendar: the Month and Week icons. Tasks: New task, then the List and Table switch on the Mac. Stats: no buttons.
  - Right: the sync dot with its word, Undo, Redo and the cog. A click on the dot opens Settings at Sync.
  - The phone also shows an amber reload button before the cog when a new version waits (Q-A 40.8).
  - In a narrow bar, the date hides below 23 rem and the sync word below 18.5 rem.
  - Below 18 rem the gaps get tighter. The phone hides the tab name, because the bottom tab bar shows it (Q-A 43.3).
  - A Mac window under 1000 px uses the phone layout: the Pending button is in the bar and the tab name hides. A wide phone keeps the date after the tab buttons (Q-A 44.3).
  - The rows inside the tabs that held only buttons are removed. Daily, Calendar and Tasks start with their first block (Q-A 43.3).
- Phone keyboard: the page shrinks above the keyboard (`interactive-widget=resizes-content`). A focused field scrolls to the middle (Q-A 40.6).
- Phone and narrow windows: tabs at the bottom, where the thumb reaches.
  - Below 21 rem of bar width, only the active tab shows its label. All tabs keep accessible names (Q-A 20.2).
  - Below 17 rem of list width, hide the row timer button. Start focus stays in the row menu.
- Mac (Q-A 11.7, Q-A 12.2):
  - A window of 1000 px or wider, with a mouse or trackpad, gets a left sidebar. A narrower window falls back to bottom tabs.
  - The sidebar starts at 200 px and grows up to 260 px with zoom.
  - Drag its right edge from 160 to 320 px. Double-click resets it. Arrow keys change 16 px (Q-A 17.6).
  - Below 170 px, hide the shortcut hints (Q-A 20.3).
  - The fold button next to the x-habit name, or Cmd+\, folds the sidebar to a 52 px icon bar. The icons keep their titles. Each device keeps the state (Q-A 20.7, Q-A 25.2).
  - Cmd+1 to Cmd+5 switch the views. They do nothing while a text field has the focus.
  - The smallest Electron window is 1060 x 640 px.
  - Main has one header line: Round, total / goal, the bar and the streak. Undo and Redo are in the top bar (Q-A 40.4). Under it, the small cards of Daily, Calendar and Stats (Q-A 43.4).
  - Main tasks form a dense table: Name, Value, This round, Streak / goal, Actions, Focus. Focus shows the focus minutes of today (Q-A 15.1).
  - Row heights at 100%: Compact 38 px, Normal 46 px, Large 54 px.
  - Main and Daily have a right pending panel (Q-A 11.4, Q-A 20.3).
    - The fold button turns it into a 52 px square at the bottom right, with the open count. Drag the square to move it. A click opens the panel again (Q-A 20.7, Q-A 25.2).
    - On the Mac the square is the only opener. The phone has a Pending button in the top bar of Main and Daily, plus the square (Q-A 40.3, Q-A 43.3).
    - On the Mac a Pending row drags from anywhere on the row after a move of 6 px (Q-A 40.2).
    - Drag its left edge from 200 to 480 px. Double-click resets it. Arrow keys change 16 px.
    - Float puts it above every tab. Drag its title to move it. Drag its corner to resize it.
    - Dock puts it back at the right. Keep the floating panel inside the window.
    - The default floating box is 300 x 460 px, at the top right (Q-A 20.3).
    - Save widths, open state, floating state, place and size per device in localStorage (Q-A 11.5).
  - Settings keeps a fixed size (Q-A 17.6).
- Phone and narrow windows: Pending is a floating panel. It replaces the old sheet (Q-A 11.4, Q-A 40.3).
  - It opens at a default place and size the first time.
  - Drag its title to move it. Drag its corner to resize it. The fold button turns it into the square.
  - Each device keeps the place and size in localStorage.
  - The panel and the square never cover the tab bar (Q-A 42.2).
  - During a drag the panel goes see-through, so Daily shows under it. A panel row is still a place to reorder (Q-A 42.2).
  - The panel stays open after a drop. The folded square shows on every phone tab (Q-A 42.2).
- Display sizes apply to both layouts (Q-A 11.5).
- Design for the Mac desktop first. Adapt to the phone only where needed (Q-A 25.5).
- Buttons are small icon buttons with a hover tip. Done is a tick. On the Mac an icon button is 24 px at Normal size, 20 px at Compact and 28 px at Large. On the phone it is 28 px (Q-A 26.3). The value button has the same height. Its width follows the number (Q-A 27.2).
  - Icons keep meaning colors: green for Done and Save, red for Delete and Stop, amber for Revert and Pause, teal for Today and Skip (Q-A 26.2).
  - In Light, the good value button uses #0e8339, for a contrast of 4.5 or more (Q-A 29.6).
  - These stay text: the value buttons (small, with the icon button height), menu items, tag chips, sidebar and tab items, the Now button and the Pending group headers (Q-A 27.2, Q-A 27.3).
- Look: the colors, icons and spacing of `docs/mockup.html`. Text has high contrast. Every task has a color and an icon (Q-A 2.1).

## Data

- One Yjs document, saved in IndexedDB on each device with y-indexeddb (Q-A 2.5). The hub keeps one more copy (Hub and sync).
- Top-level maps of the document:
  - `tasks`: id to task. A task has id, parentId, order, name, value (number or null), icon, color, tags, goal (number or null), state (active, hidden, archived, deleted), created time.
  - `taps`: id to tap. A tap has id, taskId, value, time, deviceId, and a mark (none, undone, deleted).
    - A tap can have an optional `end` in milliseconds. Taps before P31 save it only when the user sets an end, and show 20 minutes. From P31 each new tap saves its end (Q-A 29.2, Q-A 32.4).
  - `rounds`: id to round. A round has id, number, start time, goal.
  - `tags`: name to color.
  - `log`: id to log entry. An entry has id, time, deviceId, kind and a short text. A log row can hold a task id (Q-A 44.2).
  - The keys of an erased task stay as empty ids. They hold no name, value or time (Q-A 44.2).
  - A task can have `oneOff: true`. Such a task lives in Pending until a counted tap (Q-A 21.5).
  - A task can have `chain` (days or done), `chainValue`, `breakValue` and `chainGap` (Q-A 26.6). Each tap keeps a `chain` copy of these settings at tap time (Q-A 29.5).
  - `plans`: not used. The app clears it at load and after the first hub sync, with no log row and no Undo step (Q-A 23.3).
  - `timers`: id to timer. A timer has taskId, created time, sequence, phase (focus, short, long), block number, length, start, time left when paused, and status (running, paused, waiting, stopped). The latest created timer wins (Q-A 15.2).
  - `focus`: block key to focus block. A block has taskId, minutes, end time, how it ended (done, skipped, stopped) and the device. Focus totals come from these blocks.
  - `pending`: the Pending order, the group order and `rows:<section>` lists. Old documents use the default order (Q-A 30.5).
  - `settings`: shared settings, for example the goal, the bar zoom switch, the Pomodoro lengths and `tapMin`, the default tap length (Q-A 30.3).
    - Weather: `weatherOn`, `place` (name, lat, lon, timezone) and `tempUnit` (Q-A 36.8). The forecast is no habit data. It stays in localStorage only (Q-A 36.9).
    - Notifications: `alerts`, one object with the rules and the task reminders (Q-A 37.5). The device switch and the fired alerts stay in localStorage `x-habit.alerts`.
- A tap belongs to the round with the latest start time at or before the tap time. A tap that syncs late still lands in the right round.
- Each device makes a random device id once and keeps it in localStorage, with a name such as "Mac" or "Phone".
- localStorage `x-habit.panels` keeps the panel widths and places. `phoneBox` and `phoneSquare` keep the floating Pending and its square on the phone (Q-A 40.3).
- A new round hides older rounds on every screen, but deletes nothing. Old taps and log rows stay in the document (Q-A 40.7).
- Totals, subtotals, streaks and bars come from the taps. The app stores no totals.

## Hub and sync

- The hub is a small sync server on the MacBook my-mac (Q-A 1.2). The code is `packages/hub`, copied and adapted from x-pdf.
- Ports (Q-A 4.4):
  - 17037, HTTP: the setup page at `/`, the CA file at `/ca.crt`, the app at `/index.html`, and the sync socket.
  - 17038, HTTPS: the app at `/` and the sync socket, for the phone. It starts only when `.tls/` holds the certificate.
  - The hub listens on all interfaces, so the phone on the Wi-Fi reaches it.
- Sync:
  - The hub keeps one Yjs room, `x-habit`, the name of the document. It refuses every other room name with close code 4400. Then the device stops asking.
  - It accepts a socket only from its own pages (its host names, `localhost`, `127.0.0.1`, the LAN IP address) and from the Mac app origin `x-habit://app`.
  - It saves the room 1 second after a change in `rooms/x-habit.ybin` of its data folder, and again when it stops.
  - After an erase the hub file holds no task name. Each device compacts its saved updates 250 ms after a task delete, also when the delete comes from the other device (Q-A 44.2).
  - The data folder is `~/Library/Application Support/x-habit/hub`. The variable `X_HABIT_DATA_DIR` changes it.
- Push (Q-A 5.3, Q-A 37.5):
  - The folder `push/` holds `vapid.json` and `subscriptions.json` with mode 600. They never go into the shared document. Never print or commit them.
  - Endpoints: `GET /push/key`, `POST /push/subscribe` and `POST /push/unsubscribe`.
  - Every 30 seconds the hub sends due alerts to each phone subscription, in the MacBook time zone. It reads the rules from `packages/app/src/data/alerts.ts`. The rules read the current round only (Q-A 40.7).
  - Phone alerts with the app closed need the MacBook awake and online.
  - `X_HABIT_PUSH_TICK_MS` and `X_HABIT_PUSH_ALLOW_HTTP` are for the test hub only.
  - Restart the hub after a change of `packages/hub`: `launchctl kickstart -k gui/$(id -u)/com.x-habit.hub`.
- On each device:
  - A page from the hub syncs with the hub that served it: `ws:` on HTTP, `wss:` on HTTPS.
  - The Vite dev server does not sync. The address parameter `?hub=off` turns sync off, for example in `pnpm check:app`.
  - IndexedDB keeps every tap. Taps made offline go to the hub when the device connects again (Q-A 1.2).
  - After a lost connection the device tries again after 0.1 s, then twice as long each time, up to 30 s. It tries at once when the page shows again or the network comes back.
  - A device with no round waits up to 4 s for the rounds of the hub before it makes Round 1. Else a second Round 1 starts later and takes the taps of the other device out of the current round.
- Certificate (Q-A 5.2):
  - Run `pnpm cert` to make `.tls/cert.pem`, `.tls/key.pem` and `.tls/ca.pem` (mode 600) with mkcert.
  - mkcert uses the CA in `~/Library/Application Support/mkcert`. The tool never runs `mkcert -install` and never reads the CA key.
  - The certificate names my-mac.local, `localhost`, `127.0.0.1` and the current Wi-Fi (en0) IP address. If the IP address changes, run `pnpm cert` again and restart the hub.

## Phone install

The setup page at http://192.0.2.237:17037/ gives these steps for Chrome on Android (Q-A 5.2). It shows the current IP address of the Mac.

1. Connect the phone to the same Wi-Fi network as the Mac.
2. Tap "Download the certificate". Chrome saves `x-habit-ca.crt` in Downloads.
3. Open Settings and go to the screen that installs a CA certificate. The names differ by phone maker.
   - Pixel: Security & privacy > More security settings > Encryption & credentials > Install a certificate > CA certificate.
   - Samsung: Security and privacy > More security settings > Install from device storage > CA certificate.
   - Other phones: search for "CA certificate" in Settings.
4. Tap "Install anyway". Unlock with the screen lock.
5. Pick `x-habit-ca.crt` in Downloads.
6. Open Chrome and go to https://192.0.2.237:17038/. If the page does not open, go to https://my-mac.local:17038/.
7. Tap the menu (three dots), then "Install app". On some phones, tap "Add to Home screen", then "Install".
8. Open x-habit from the home screen. Open Settings, then Sync. It shows Synced.

- The IP address comes first, because Chrome on Android may not resolve `.local` names. This is not verified.
- If the hub has no certificate, step 2 says to run `pnpm cert`. Without a certificate the phone can use http://192.0.2.237:17037/index.html. It syncs, but Chrome keeps no offline copy and can leave out "Install app".
- The service worker keeps the app files for an offline start. It runs only in a production build in a secure context (HTTPS, or `localhost` and `127.0.0.1`).
- Updates (Q-A 40.8, Q-A 42.3):
  - The phone looks for a new version at open, when it comes back to the front, and every 30 minutes. Offline it stays silent.
  - A new version shows an amber reload button on the top bar. A tap on it loads the new version. The app never reloads by itself.
  - The Mac app has no update button, because the install restarts it.
- The manifest gives the name x-habit, the colors of the Light theme, and icons of 192 px, 512 px and 512 px maskable. The build draws the icons: three rising bars on blue, the last bar orange.

## Background service

- The hub runs as a macOS LaunchAgent, label `com.x-habit.hub`. It starts at login and again after a crash (Q-A 4.4).
- It runs `node` and `tsx` by absolute path on `packages/hub/src/server.ts` of this folder. It serves the build in `packages/app/dist`.
- The log is `~/Library/Logs/x-habit-hub.log`.
- Commands:
  - `scripts/install-hub-service.sh --dry-run`: print the plist and the steps. Nothing changes.
  - `scripts/install-hub-service.sh`: build the app, write `~/Library/LaunchAgents/com.x-habit.hub.plist`, and start the service.
  - `scripts/install-hub-service.sh --uninstall`: stop the service and remove the plist. The data folder stays.
- After a code change, run the install again. It builds the app and starts the new hub.

## Mac app

- The Electron app loads its own web files at `x-habit://app/` (Q-A 6.4).
  - It opens without a hub and keeps taps in IndexedDB.
  - It syncs through `ws://127.0.0.1:17037/sync/x-habit` with the existing hub service.
  - It does not start a hub or need a certificate.
  - Settings, Sync shows Synced when the hub runs, or Offline when it stops.
- Run `pnpm install-mac` on this arm64 MacBook to install `/Applications/x-habit.app` (Q-A 6.4).
  - It builds the last commit, not uncommitted files, in a temporary clone.
  - It keeps the old app as `/Applications/x-habit.app.previous`.
  - A failed final move restores the old app.
  - It leaves app data and hub data unchanged.
  - Options:
    - `--dest <folder>`: install into another folder, for example a temporary test folder.
    - `--restart`: quit the target app and start the new app without focus, with `open -g`.
    - `--help`: print the use and options, then exit.
  - Without `--restart`, it opens nothing. If the target app runs, it skips the install and exits 1.
- For the first start, right-click `/Applications/x-habit.app` in Finder, then select Open (Q-A 6.4).
  - There is no code signing. macOS can ask for confirmation.
  - App data lives in `~/Library/Application Support/x-habit`, including IndexedDB and device preferences.
  - The hub keeps its separate copy in the `hub` subfolder.
  - Cmd+Z and Shift+Cmd+Z use the app history, not native text undo.
  - Cmd+Q quits. Closing the last window quits too, so a quit app shows no alerts. An alert never takes the focus. A click on it brings the window to the front (Q-A 38.4).
  - `X_HABIT_TEST_NOTIFY=1` records alerts instead of showing them. Only `check:desktop` sets it.

## Development

1. Run `pnpm install` in this folder.
2. Run `pnpm dev` to start the app on this Mac. Vite prints the address.
3. Run `pnpm build` to build `packages/app/dist` and the desktop main process and preload.
4. Run `pnpm hub` to build the app and start the hub in the foreground. Stop the background service first, because both use ports 17037 and 17038.
5. Run `pnpm cert` to make the certificate.
6. Run `pnpm build:served` after each checked commit. It rebuilds `packages/app/dist`, which the hub serves to the phone. It builds into `packages/app/.served-build` first and restores the old build on a failure. The hub needs no restart (Q-A 40.8).
- The variables `X_HABIT_HTTP_PORT`, `X_HABIT_HTTPS_PORT` and `X_HABIT_DATA_DIR` change the ports and the data folder of the hub.
- Desktop check switches:
  - `X_HABIT_USER_DATA_DIR`: replace the Electron profile folder with a temporary folder.
  - `X_HABIT_HTTP_PORT`: replace the local hub port. The main process passes it to the sandbox.
  - `X_HABIT_BACKGROUND=1`: keep the check window inactive, with no Dock icon and no timer throttling.
  - `--no-focus`: show only the first window without focus. The installer uses it with `open -g`.

## Checks

- `pnpm typecheck`: TypeScript in all packages.
- `pnpm test`: Vitest unit tests of the data rules (totals, rounds, bar scale, streaks, undo, moves), the hub URL and sync states, the room name, the origin policy and the setup page.
- `pnpm check:app`: builds the app, serves it on a free port with `?hub=off`, and drives it with Playwright 1.61.0.
  - It checks the chain text, the chain toast, break rows and the aligned Text columns (Q-A 26.6, Q-A 26.7).
  - It checks the value button height at Compact, Normal and Large, the row heights, the colors, the contrast and one tap per press (Q-A 27.2).
  - A phone-size Chromium with touch (the Pixel 7 profile), and a Mac-size WebKit (1280 x 800).
  - Each browser starts with an empty IndexedDB.
  - It prints one row per step: `PASS name - detail`, `FAIL name - detail` or `SKIP name - detail`. The last line is `PASS` or `FAIL: N step(s) failed`. SKIP is not a pass.
  - It saves screenshots in `check-logs/`, named `app-<browser>-<step>.png`.
  - It runs headless and never takes the focus.
  - It writes past taps through `window.__xhabitCheck`, because the UI cannot make them.
  - The hook also reads log kinds and round counts. Its Stats fixture runs only when the check calls it.
  - P5 checks use a fixed browser clock and a local time zone, with deterministic history in the isolated profile.
  - Check Stats cards, chart ranges, tags, historical points, rounds, log filters, pagination, and unchanged Undo/Redo rows.
  - Check Month and Week selection, arrows, Today, seconds, devices, empty days, negative days, and balanced days.
  - Save light and dark screenshots, plus 360px layouts at 150% scale. Save browser traces too.
  - Check the Settings cog, search, sections, Esc, display sizes, preview, Reset and touch targets (Q-A 5.5, Q-A 11.5).
  - Check the sidebar, five tabs, Cmd+1 to Cmd+5, Open in Daily, table columns and row menus (Q-A 20.5).
  - Check narrow phone rows and the Start focus menu at 360 px with 150% zoom (Q-A 17.2).
  - Check that a drop logs a tap, earlier hours, the refusals, one-off add and Done, folds and Undo (Q-A 23.2, Q-A 25.1).
  - Check that no Plan control exists, both themes, and 360 px with 150% zoom (Q-A 22.3).
  - Check Fit day, the hour height, the folded sidebar, the Pending square and one-line nodes (Q-A 25.2).
  - Check Table cells, keys, bad cells, indent, the One-off plus, Undo and Redo, and that the phone has no Table (Q-A 30.6).
  - Check card menus on Main, Pending, Tasks and Daily, the phone hold, Pending reorder and group swap (Q-A 30.2, Q-A 30.4, Q-A 30.5).
  - Check yesterday above today, drops and edits on yesterday, the refusals, and the default tap length (Q-A 30.3, Q-A 30.7).
  - Check that no text-label button is left, the icon sizes, Daily tap move, typed time, delete, the refusals, one-off edit and the One-off group (Q-A 26.2 to 26.5).
  - Check blocks with an end, the staircase, the bottom-edge drag, the "to" field, the refusals, and a Pending drag that keeps the Daily scroll (Q-A 29.1 to 29.3).
  - Check the weather in Month and Week, the chip, the Settings Calendar section and the offline cache, with mocked Open-Meteo hosts (Q-A 36.7 to 36.10). No check reaches the internet.
  - Check the hour strip: today and a later day, the outline, the rain rule, the tooltip, no strip outside 7 days or with Weather off, the sideways scroll, and 360 px at 150% (Q-A 37.2).
  - Check the Notifications section, search, the permission refusal line, and the alerts of an open app with a mocked Notification API and a fake clock (Q-A 37.5).
  - Check the whole-row Pending drag on the Mac, and the floating phone Pending: move, resize, fold, see-through drag and reorder (Q-A 40.2, Q-A 40.3).
  - Check the top bar on every tab, the narrow bar, the typed zoom field and the focused field above the phone keyboard (Q-A 40.4, Q-A 40.6).
  - Check Reminders in the task Edit panel: add, edit, delete, a stopped reminder and the Settings hint line (Q-A 40.5).
  - Check the phone update button with a mocked new service worker (Q-A 40.8).
  - Check that New round empties Main, Daily, Calendar and Stats, keeps the round list, and counts a new tap. Stats has three cards (Q-A 40.7, Q-A 42.4).
  - Check the buttons of each tab in the top bar, the removed head rows, Month and Week, New task, the Pending button, the points pill against the Calendar net, and the bar on one line at 360 px and 150% (Q-A 43.3).
  - Check Erase forever: the menu item, the window and its counts, Cancel, the erase, Undo, Redo, the saved IndexedDB and 360 px at 150% (Q-A 43.2).
  - Check the small cards on Main: the strip blocks, the Now line, the week points, the Stats card, the clicks, the weather icons and the fit at 360 px and 150% (Q-A 43.4).
- `pnpm check:sync`: builds the app and starts the real hub on the test ports 17067 and 17068 with a temp data folder.
  - The phone is a Chromium with the Pixel 7 profile. The Mac is a WebKit of 1280 x 800. Both load the app from the hub.
  - Steps: both show Synced. A task, taps, a dropped tap and a one-off task on one device show on the other. The second device makes no second round.
  - Check a phone long-press drop, cleared plans on both devices, and a Mac Table cell on the other device (Q-A 23.2, Q-A 23.3, Q-A 30.6).
  - Check that a Pending order, a tap of yesterday and the default tap length sync (Q-A 30.5, Q-A 30.7).
  - Check that a tap moved on the Mac and a one-off edited on the Mac show on the phone, and that Undo puts the tap back (Q-A 26.4, Q-A 26.5).
  - Check that an end set on one device shows on the other (Q-A 29.2).
  - Check that a weather place set on one device shows on the other, and that each device asks for its own forecast (Q-A 36.8, Q-A 36.9).
  - Check that alert rules sync, that the phone subscribes at the hub, and that the hub pushes a due reminder to a local mock push service (Q-A 37.5).
  - Check that the top bar sync dot follows the hub, that a reminder set in the Edit panel syncs, and that the served build gives the phone the update button (Q-A 40.4, Q-A 40.5, Q-A 40.8).
  - Check that a round started on one device hides the old data on the other (Q-A 40.7).
  - Check an erase on the Mac: no task name in the hub file or on the phone, and Undo brings the task back (Q-A 43.2).
  - Check that a tap on one device shows in the Main cards of the other (Q-A 43.4).
  - It stops the hub. Both show Offline and keep their taps. It starts the hub again, and both show the same total.
  - It restarts the hub, and a new device gets the total from `rooms/x-habit.ybin`.
  - It checks the refusal of a wrong room and of a foreign page, the setup page, the certificate or the `pnpm cert` hint, the manifest icons, and the service worker in Chromium.
  - It stops the hub instead of `setOffline`, because Playwright WebKit cannot go offline with a service worker.
  - It uses the same row format as `pnpm check:app`. Screenshots are `check-logs/sync-<browser>-<step>.png`.
- `pnpm check:desktop`: builds the working tree and drives Electron with Playwright `_electron` (Q-A 6.4).
  - It checks the chain, break rows, the Table chain columns and the value button sizes in Electron (Q-A 26.6, Q-A 27.2, Q-A 30.6).
  - It uses a temporary app profile and hub data folder. It never touches the real data.
  - The test hub uses HTTP 17097. Port 17098 is reserved for HTTPS, which stays off in this check.
  - It checks Main, a +20 tap, Cmd+Z, Shift+Cmd+Z, the native Undo menu, and the window theme.
  - It checks Settings with Cmd+, and Esc, and the sidebar, shortcuts, table, row menus, sizes and minimum window size (Q-A 5.5, Q-A 12.2).
  - Check Stats, immutable action rows, Calendar Month and Week, Daily, Pending, a drop to an earlier hour and Undo in Electron (Q-A 23.2).
  - Check Fit day, the sidebar fold with Cmd+\ and the Pending square (Q-A 25.2).
  - Check edge limits, double-click reset, arrow keys, Float, move, resize, Dock and persistence (Q-A 20.5).
  - Check a drag from the floating panel and the fixed Settings size.
  - Check Table cells, one Undo step per cell and a right-click card menu in Electron (Q-A 30.4, Q-A 30.6).
  - Check yesterday drops and edits, and the Settings Daily section (Q-A 30.3, Q-A 30.7).
  - Check icon buttons, Daily hover tools with a real drag move, one-off edit and the One-off group (Q-A 26.2 to 26.5).
  - Check blocks, the staircase, the bottom-edge drag, a refused end and a Pending drag that keeps the scroll in Electron (Q-A 29.1 to 29.3).
  - Check the Calendar weather and the hour strip in Electron with mocked Open-Meteo hosts and the narrow CSP (Q-A 36.9, Q-A 37.2).
  - Check an alert through the main process, with no double alert and no focus (Q-A 37.5).
  - Check the whole-row Pending drag, the top bar with no update button, the cog, the zoom field and Reminders in the Edit panel in Electron (Q-A 40.2, Q-A 40.4 to Q-A 40.6, Q-A 40.8).
  - Check New round in Electron: the screens show only the current round and Stats keeps the round list (Q-A 40.7).
  - Check the same bar buttons in Electron (Q-A 43.3).
  - Check Erase forever, Undo and Redo in Electron (Q-A 43.2).
  - Check the three cards and the clicks in Electron (Q-A 43.4).
  - It checks Synced, a second Chromium client, and an offline restart with the saved total.
  - It fails on page errors or unexpected console errors. Failed sockets after the hub stops are expected.
  - It watches focus with `lsappinfo`. The Electron window stays inactive and Chromium runs headless.
  - It uses the same result rows. SKIP is not a pass.
  - Screenshots are `check-logs/desktop-<step>.png`. Playwright traces are `check-logs/desktop-*-trace.zip`.
- Run a check from an agent shell through `scripts/dev/cleanenv.sh`, for example `scripts/dev/cleanenv.sh pnpm test`.
- pnpm 12 refuses `pnpm -s typecheck`. Write `pnpm -s run typecheck`, or leave out `-s`.

## Files

- `packages/app`: the app (Vite, plain TypeScript, no UI framework).
  - `src/main.ts`: the start. It loads the document from IndexedDB and makes Round 1 on the first start.
  - `src/data/`: the data and the pure rules, with no DOM.
    - `types.ts`: the records of the document. `doc.ts`: the document and its maps.
    - `derive.ts`: totals, rounds, bar scale, streaks, days clean, tags and moves, and `sinceRound`, the one filter for the current round (Q-A 40.7).
    - `chain.ts`: chain links, bonuses and breaks, worked out from the taps (Q-A 21.2, Q-A 22.2).
    - `stats.ts`: local Calendar dates, daily points, chart bins, best streak, breakdowns, rounds, and log filters.
    - `pending.ts`: repeated and one-off Pending, the one-off text and the drop rules (Q-A 21.4, Q-A 21.5, Q-A 23.2).
    - `panels.ts`: local panel widths, floating box limits, the folded sidebar and the square place (Q-A 17.6, Q-A 25.2).
    - `pending-order.ts`: the shared Pending order and the group swap (Q-A 30.5).
    - `task-table.ts`: the Table rows, cell parse and cell checks (Q-A 30.6).
    - `weather.ts`: the Open-Meteo URLs, the code-to-icon map, the one-hour rule, the hourly entries of one date and the hour list of the strip (Q-A 36.9, Q-A 36.10, Q-A 37.2).
    - `alerts.ts`: the due rules of each alert, used by the app and the hub (Q-A 5.3, Q-A 37.5).
    - `weather-feed.ts`: the forecast request, the localStorage cache and the place lookup (Q-A 36.8).
    - `focus.ts`: the timer phases, the time left, the current timer and the focus totals (Q-A 15.2).
    - `actions.ts`: shared actions and log entries. `Store.setTags` and `Store.addTask` serve the Table cells (Q-A 30.6).
    - `history.ts`: Undo and Redo, 100 steps in memory.
    - `erase.ts`: what an erase removes and how it counts it (Q-A 43.2).
    - `main-cards.ts`: the numbers of the Main cards (Q-A 43.4).
    - `prefs.ts`: the device id, the theme, the display sizes, the old scale migration, the closed groups and the pending panel state in localStorage (Q-A 11.5).
  - `src/sync/`: the hub link. `hub-url.ts`: the hub address and the sync states. `room-link.ts`: the y-websocket link with the retry.
    - `*.test.ts`: the Vitest unit tests. `data/round-view.test.ts` tests the round filter, the restart of streaks and chains, and the round list (Q-A 40.7).
  - `src/ui/`: the screen. `app.ts` draws the navigation, the views and the overlays, and handles the clicks.
    - `main-tab.ts`: the phone and Mac layouts of Main (Q-A 12.2).
    - `settings-window.ts`: the Settings sections, search, focus and keys (Q-A 5.5).
    - `top-bar.ts`: the top bar of every tab: name, date, the slot of the tab, sync dot, Undo, Redo, update button and cog (Q-A 40.4, Q-A 43.3).
    - `tab-slot.ts`: the buttons of each tab in the top bar (Q-A 43.3).
    - `main-cards.ts`: the small cards of Daily, Calendar and Stats on Main (Q-A 43.4).
    - `reminder-field.ts`: the Reminders list in the task Edit panel (Q-A 40.5).
    - `app-update.ts`: the phone update check and the reload button. The new service worker takes over only after the page asks (Q-A 40.8).
    - `focus-strip.ts`: the focus strip, its 1-second update and the end beep (Q-A 15.1).
    - `alert-runner.ts`: the alerts of the open app (Q-A 37.5).
    - `day-tab.ts`: the Daily tab, Fit day and date controls (Q-A 17.5, Q-A 25.2). `data/day.ts` has the end of a tap, the block columns and the staircase (Q-A 29.2, Q-A 29.3).
    - `pending-panel.ts`: pending groups, quick-add, Float and Dock. `tap-drag.ts`: mouse and long-press drops that log a tap (Q-A 23.2). It also drags the bottom edge of a block to set its end (Q-A 29.2).
    - `panels.ts`: panel edges, floating movement, the Pending square and keyboard controls (Q-A 17.6, Q-A 25.2).
    - `task-table.ts`: the Mac Table view and its keys (Q-A 30.6).
    - `row-menu.ts`: the one card menu for Main, Pending, Tasks and Daily. `press.ts`: the phone hold that opens the menu or starts a drag (Q-A 30.2, Q-A 30.4).
    - `icons.ts`: the icons and the `ibtn` helper for small icon buttons with a tip and an aria-label (Q-A 26.3). It also has eight weather icons (Q-A 36.7).
    - Other files: one for each view, the edit sheet, the row menu, the drag, the message, the dialog and the theme.
  - `src/style.css`: the phone look of `docs/mockup.html` and the approved Mac layout, in rem, Light and Dark (Q-A 3.2, Q-A 12.2).
  - `build/`: the icon drawing and the service worker text. `vite.config.ts` adds them, with the manifest, to the build.
- `packages/hub`: the hub (Node, run with tsx, no build step).
  - `src/server.ts`: the start. `src/hub-server.ts`: the HTTP and HTTPS servers. `src/sync-hub.ts`: the Yjs room over WebSocket.
  - `src/room-store.ts`: the room file. `src/room-name.ts`, `src/origin-policy.ts`: the rules of what gets in.
  - `src/setup-page.ts`: the Android setup page. `src/tls.ts`, `src/make-cert.ts`: the certificate.
  - `src/static-files.ts`, `src/config.ts`, `src/paths.ts`, `src/data-dir.ts`: files, ports and folders.
  - `src/push-crypto.ts`: web push encryption with `node:crypto` only. `src/push-service.ts`: the keys, the subscriptions and the due pushes (Q-A 37.5).
  - `tests/`: the Vitest unit tests.
- `packages/desktop`: the Electron shell, copied and adapted from x-pdf (Q-A 6.4).
  - `src/main/`: the window, secure app protocol, menu, local hub address, paths, theme color, and no-focus check mode.
    - `app-protocol.ts`: the page rules. They let the app reach only the two Open-Meteo hosts (Q-A 36.9).
    - `notify.ts` and `alert-payload.ts`: the macOS alerts from the main process (Q-A 37.5).
  - `src/preload/preload.ts`: the narrow bridge for the hub address, window color, and menu commands.
  - `build-resources/icon.png`: the three-bar app icon, generated from the web icon drawing.
  - `tests/`: the shell rules and installer tests, including backup and rollback.
- `scripts/install-mac.mjs`: build HEAD and install the unsigned Mac app, with one backup.
- `scripts/check-desktop.mjs`: the isolated Electron and Chromium check.
- `scripts/make-desktop-icon.ts`: draw the desktop icon without an image library.
- `scripts/check-app.mjs`: the Playwright check of the app. `scripts/check-sync.mjs`: the Playwright check of the hub and the sync.
- `scripts/install-hub-service.sh` and `scripts/com.x-habit.hub.plist.template`: the background service.
- `scripts/dev/cleanenv.sh`: runs a command with a clean environment and a temp folder.
- `scripts/build-served.mjs`: rebuilds `packages/app/dist` for the hub and the phone (Q-A 40.8).
- `docs/mockup.html`: the target look.
- `AGENTS.md`: the rules for agents. `CHANGES.md`: one entry per unit.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
