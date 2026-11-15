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
| P3 | Main, Tasks and Setting tabs, data on this device, Undo and Redo, click log data | built, waits for the check of aki-main |
| P4 | Hub, sync, Android install | later |
| P5 | Stats tab and the click log view | later |
| P6 | Mac app and install script | later |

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

- Header card (`docs/mockup.html`, Main):
  - A Round pill ("Round 3"), a streak pill with a flame ("28 day streak"), and Undo and Redo buttons at the right.
  - The round total and the goal, for example "4,510 / 10,000", and a pill with the points of today.
  - One total bar for all tasks (Q-A 1.3).
- Total bar:
  - The bar counts all taps of the current round, of all tasks, also hidden, archived and deleted tasks (Q-A 2.4).
  - The scale zooms in steps: 0 to goal/100, then 0 to goal/10, then 0 to goal (Q-A 2.1, Q-A 3.4).
    - The scale is the smallest step that holds the round total.
    - A step change animates the bar and shows the message "Bar zoomed out: 0 to 1,000".
    - A switch "Bar zoom" in Setting turns the steps off. Then the scale is always 0 to goal.
  - The bar has a line at each 10% of the current scale. The 50% line is darker.
  - Bad taps lower the total. The bar stops at 0. The number can go below 0 and then shows in red (Q-A 3.7).
  - At the goal the bar is full and orange. A banner shows "Goal reached! Start round N". Points above the goal still count in the round (Q-A 3.3).
- Tag chips: "All" and one chip for each tag. A chip filters the tree to the tasks with that tag (Q-A 2.1).
- Task tree, layout A (Q-A 1.5, Q-A 3.2):
  - Rows of 48 px: a color strip, a chevron for a group, a colored icon, the name, and a small line "1,480 this round, 3x today".
  - The subtotal counts the current round for the task and all tasks inside it. The top rows add up to the bar total (Q-A 2.3).
  - The chevron opens or closes a group. Each device keeps its own open groups.
  - The value button sits at the right. It shows the value, for example a green "+20" or a red "-30" (Q-A 2.2).
  - A task with no value has no button.
  - Hidden, archived and deleted tasks do not show on Main.
- Task streak and task bar (Q-A 3.5, default until the user confirms it):
  - Each task row shows its own streak, a small flame and a number.
    - Good task or group: the days in a row with at least one good tap on it or inside it.
    - Bad task: the days in a row with no tap on it, shown as "N days clean".
  - A task can have its own goal for the round, set in the edit sheet. If it has one, a thin bar in the task color shows under its row, with "120 / 500".
- One tap (Q-A 1.6):
  - A tap adds at once. A small "+20" floats up from the button.
  - A message at the bottom shows "+20 Push-ups" with an Undo button for 5 seconds.
- Row menu: right-click on the Mac, or a long press of 520 ms on the phone. Items: Edit, Hide from Main, Archive, Delete (Q-A 1.8, Q-A 2.4).
- Empty state: with no tasks, Main shows one line and a "New task" button.

### Daily streak

- A day counts when it has at least one good tap (Q-A 3.5).
- A day is a calendar day in the local time of the device.
- If today has no good tap yet, the streak shows the days up to yesterday. It breaks only after a full day with no good tap.

### Undo and Redo

- Undo and Redo work on taps, deleted taps, Hide, Archive, Delete, Restore, edits, moves and New round (Q-A 3.7).
- Each device has its own history of the last 100 steps. It clears when the app restarts.
- The Mac keys are Cmd+Z and Shift+Cmd+Z. They do nothing while a text field has the focus.
- Undo of a tap does not erase it. The tap gets the mark "undone" and stops counting. The click log keeps it with a line through it.

### Tasks tab

- A "New task" button, a filter "Active, Hidden, Archived, Deleted" with counts, and the tag chips (Q-A 2.1, Q-A 2.4).
- Rows show a drag grip, the icon, the name, the tags, the value and an edit button.
- Drag the grip to reorder a row, or drop it onto a group to move it inside (Q-A 3.7).
- Tap a row to open the edit sheet. On the phone it is a bottom sheet. On the Mac it is a panel at the right.
- Edit sheet fields:
  - Name.
  - Each tap adds: Good (+), Bad (-) or No value, a number, and quick values 5, 10, 20, 50, 100.
  - Goal this round: an optional number for the task bar (Q-A 3.5).
  - Icon: a grid of 16 icons. Color: 8 swatches.
  - Tags: chips, and a field to type a new tag. A new tag gets a color. A task also gets the tags of its groups (Q-A 3.7).
  - Inside: the parent group.
  - "Add an item inside".
  - Hide, Archive and Delete. In the Hidden, Archived and Deleted lists the sheet shows Restore.
- A changed value counts for new taps only. Old taps keep their value (Q-A 2.5).
- Hide, Archive and Delete keep all points (Q-A 2.4).

### Stats tab

- Unit P5 builds it. Until then the tab shows "Stats come in a later build".
- Target (Q-A 1.7): cards Today, Streak (and best), Round, All time; a points chart for 30 days, 12 weeks and 6 months; a 21-week heat map; points by tag and by item; the task streaks; the rounds with New round; the click log.

### Click log

- The app saves each tap and each change with the time to the second and the device (Q-A 2.1, Q-A 3.6).
- Changes: Undo, Redo, delete of a tap, Hide, Archive, Delete, Restore, edits, moves, New round, goal change.
- Tab switches, filters and opening a group leave no row.
- Unit P3 saves the log. Unit P5 shows it in Stats.

### Setting tab

- Goal per round, a number, 10,000 by default. A change applies to the current round (Q-A 1.8, Q-A 2.5).
- Bar zoom: a switch, on by default.
- Round: "Round N, started <date>" and a New round button with a confirm dialog.
- Theme: Light, Dark, System. UI scale: 80% to 150%. Both are per device.
- Sync: "This device only" until unit P4.
- About: the version and the build id.

### Layout

- Tabs: Main, Tasks, Stats, Setting (Q-A 1.8, Q-A 2.1).
  - On a narrow window (the phone) the tabs sit at the bottom, where the thumb reaches.
  - On a wide window (the Mac) they sit at the top. Setting sits at the right end.
- Tap targets are at least 44 px, or 40 px for the value buttons inside a 48 px row.
- Look: the colors, icons and spacing of `docs/mockup.html`. Text has high contrast. Every task has a color and an icon (Q-A 2.1).

## Data

- One Yjs document, saved in IndexedDB on each device with y-indexeddb (Q-A 2.5). Unit P4 adds the hub connection.
- Top-level maps of the document:
  - `tasks`: id to task. A task has id, parentId, order, name, value (number or null), icon, color, tags, goal (number or null), state (active, hidden, archived, deleted), created time.
  - `taps`: id to tap. A tap has id, taskId, value, time, deviceId, and a mark (none, undone, deleted).
  - `rounds`: id to round. A round has id, number, start time, goal.
  - `tags`: name to color.
  - `log`: id to log entry. An entry has id, time, deviceId, kind and a short text.
  - `settings`: shared settings, for example the goal and the bar zoom switch.
- A tap belongs to the round with the latest start time at or before the tap time. A tap that syncs late still lands in the right round.
- Each device makes a random device id once and keeps it in localStorage, with a name such as "Mac" or "Phone".
- Totals, subtotals, streaks and bars come from the taps. The app stores no totals.

## Development

1. Run `pnpm install` in this folder.
2. Run `pnpm dev` to start the app on this Mac. Vite prints the address.
3. Run `pnpm build` to build it into `packages/app/dist`.

## Checks

- `pnpm typecheck`: TypeScript in all packages.
- `pnpm test`: Vitest unit tests of the data rules (totals, rounds, bar scale, streaks, undo, moves).
- `pnpm check:app`: builds the app, serves it on a free port, and drives it with Playwright 1.61.0.
  - A phone-size Chromium with touch (the Pixel 7 profile), and a Mac-size WebKit (1280 x 800).
  - Each browser starts with an empty IndexedDB.
  - It prints one row per step: `PASS name - detail`, `FAIL name - detail` or `SKIP name - detail`. The last line is `PASS` or `FAIL: N step(s) failed`. SKIP is not a pass.
  - It saves screenshots in `check-logs/`, named `app-<browser>-<step>.png`.
  - It runs headless and never takes the focus.
  - It writes taps on past days through `window.__xhabitCheck`, because the UI cannot make them. The hook also reads the kinds of the click log.
- Run a check from an agent shell through `scripts/dev/cleanenv.sh`, for example `scripts/dev/cleanenv.sh pnpm test`.
- pnpm 12 refuses `pnpm -s typecheck`. Write `pnpm -s run typecheck`, or leave out `-s`.

## Files

- `packages/app`: the app (Vite, plain TypeScript, no UI framework).
  - `src/main.ts`: the start. It loads the document from IndexedDB and makes Round 1 on the first start.
  - `src/data/`: the data and the pure rules, with no DOM.
    - `types.ts`: the records of the document. `doc.ts`: the document and its maps.
    - `derive.ts`: totals, rounds, bar scale, streaks, days clean, tags and moves.
    - `actions.ts`: every user action as one transaction with a log entry and an Undo step.
    - `history.ts`: Undo and Redo, 100 steps in memory.
    - `prefs.ts`: the device id, the theme, the UI scale and the closed groups in localStorage.
    - `*.test.ts`: the Vitest unit tests.
  - `src/ui/`: the screen. `app.ts` draws the tabs and handles the clicks. One file for each tab, the edit sheet, the row menu, the drag, the message, the dialog, the icons and the theme.
  - `src/style.css`: the look of `docs/mockup.html` in rem, Light and Dark.
- `scripts/check-app.mjs`: the Playwright check.
- `scripts/dev/cleanenv.sh`: runs a command with a clean environment and a temp folder.
- `docs/mockup.html`: the target look.
- `AGENTS.md`: the rules for agents. `CHANGES.md`: one entry per unit.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
