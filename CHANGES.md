# Changes

Each entry names the unit, the Q-A records that it rests on, and the last commit. The newest entry comes first.

## 2026-11-22 Unit P41 Small cards of the other tabs on Main (ddf3140)

- Show small cards of Daily, Calendar and Stats under the Main header on the Mac. The phone shows a Today strip and a Week strip (Q-A 42.7, Q-A 43.4).
- A click on a card opens its tab. A click on a day opens Calendar on that day. The cards only show data.
- Keep the builder details and the small text titles (Q-A 44.4).
- Fix the flaky WebKit check row of the floating Pending at 360 px. The check opened the panel before the redraw ended.
- Main verification: unit_check P41.1 passed four checks. check:app passed on a direct run of 927 s, over the 900 s limit of unit_check. A real-data copy test gave 18 PASS.

## 2026-11-22 Unit P42 Erase forever (3292bf4)

- Add "Erase forever…" to the card menu of every task. One window shows the counts and asks once (Q-A 42.8, Q-A 43.2).
- An erase removes the task, its group children, all taps of all rounds, focus blocks, timer, reminders, Pending place and log rows. It writes no log row.
- One Undo step brings it all back on that device until the app closes (Q-A 43.2).
- Keep the builder details, also the empty ids that stay in the document (Q-A 44.2).
- Main verification: unit_check P42.1 passed. One old WebKit row failed once and passed on the rerun. A real-data copy test gave 22 PASS.
- Not verified: an offline device that taps an erased task.

## 2026-11-22 Unit P40 Tab buttons in the top bar (c6697ec)

- Move the buttons of each tab into the left of the top bar, on the phone and the Mac (Q-A 42.6, Q-A 43.3).
- Remove the rows that held only buttons. The phone hides the tab name in the bar.
- Keep the builder details (Q-A 44.3).
- Main verification: unit_check P40.1 passed. One WebKit row failed once and passed on the rerun. A real-data copy test gave 15 PASS.

## 2026-11-22 Unit P39 Stats without the twin card (239bd46)

- Remove the Stats card "This round". The Round card shows the same number (Q-A 42.4).
- Write "1 day" for a count of one in the Streak card and the task streak rows (Q-A 42.4).
- Main verification: unit_check P39.1 passed five scripted checks. aki-main looked at the phone at 360 px 150% and at Electron.

## 2026-11-22 Unit P37 New round hides older rounds (eba96b5)

- After New round, every screen shows only the current round. Stats keeps the round list. Nothing is deleted (Q-A 40.7).
  - Streaks, days clean and chains restart at the round start with no break value.
  - One filter, `sinceRound` in `derive.ts`, serves every view and the hub alerts.
- Keep the builder details: the cut is the moment of New round, each round is scored alone, a done one-off stays done (Q-A 42.4).
- Main verification: unit_check P37.1 passed five scripted checks. A test on a read-only copy of the real data gave 22 PASS.
- The live hub restarted with the new shared code.

## 2026-11-22 Unit P38 Phone update button (42a2f7f)

- Show an amber reload button on the phone top bar when a new version waits. Only a tap reloads (Q-A 40.8).
- Add `pnpm build:served`. It rebuilds the app that the hub serves to the phone.
- Keep the builder details (Q-A 42.3).
- Main verification: unit_check P38.1 passed. Two old drag rows of check:app failed once and passed on the rerun.
- Not verified: a real Android update over HTTPS.

## 2026-11-21 Unit P35 Task reminders in the task Edit panel (9384381)

- Move task reminders from Settings into the Reminders field of the task Edit panel (Q-A 39.3, Q-A 40.5).
- Settings, Notifications keeps only the app-wide alerts.
- Keep the builder details (Q-A 42.3). The live hub restarted.
- Main verification: unit_check P35.1 passed five scripted checks. A real-data copy test gave 14 PASS.
- Not verified: a real phone alert.

## 2026-11-21 Unit P34 Top bar on every tab (f29c0af)

- Add a top bar to every tab: tab name, date, sync dot, Undo, Redo and the cog (Q-A 39.3, Q-A 40.4).
- Make the zoom number a typed field (Q-A 40.6).
- Let the phone page shrink above the keyboard. A focused field scrolls into view (Q-A 40.6).
- Keep the builder details (Q-A 42.2).
- Main verification: unit_check P34.1 passed five scripted checks. A real-data copy test gave 21 PASS.
- Not verified: a real Android keyboard.

## 2026-11-21 Unit P36 Pending drag fix and floating phone Pending (95bd339)

- On the Mac, drag a Pending row from anywhere on the row (Q-A 40.2).
- On the phone, Pending is a floating panel that moves, resizes and folds into a square (Q-A 40.3).
- Keep the builder details (Q-A 42.2).
- Main verification: unit_check P36.1 passed. A drag on a real-data copy logged a tap.
- Not verified: real phone touch and a real trackpad.

## 2026-11-21 Unit P10 Notifications (487afa8)

- Add a Notifications section in Settings with a switch for each device (Q-A 5.3, Q-A 37.5).
  - Shared rules: streak reminder at 20:00, Pomodoro end, round goal, new record (off at first), and task reminders.
- Show macOS alerts from the Electron main process without focus. A quit app shows no alerts.
- Send web push from the hub to the closed phone app, with `node:crypto` only. The MacBook must be awake and online.
- Keep the builder details (Q-A 38.4). Restart the live hub with the new code (Q-A 38.2). It answered on 17037 and served `/push/key`.
- Main verification: unit_check P10.1 passed five scripted checks. The builder reported 370 app, 23 hub and 11 desktop tests.
- Not verified: a real macOS alert, a real Android push, and a push from the live hub.

## 2026-11-21 Unit P33 Hourly forecast in Calendar (c555100)

- Show a strip of hours in the selected-day panel for today and the next 6 days (Q-A 36.10, Q-A 37.2).
  - Use the P32 cache. Make no new request. Daily does not change.
- Keep the builder details (Q-A 38.3).
- Main verification: unit_check P33.1 passed five scripted checks. The builder reported 327 app tests.
- Not verified: a real trackpad, the real phone, a clock-change day, and a place in another time zone.

## 2026-11-20 Unit P32 Weather forecast on Calendar (f5576cc)

- Show the forecast of today and the next 6 days in Month cells and Week headers (Q-A 32.5, Q-A 36.7, Q-A 36.10).
  - Show an icon, the high and the low, and the rain chance from 30%. A chip names the place and the update time.
- Add a Calendar section to Settings: Weather switch, Place field and °C or °F (Q-A 36.8).
- Each device asks Open-Meteo at most once an hour and keeps the last answer in localStorage (Q-A 36.9).
  - Keep the hourly data in the cache for P33. Show no hourly screen yet.
  - Let Electron reach only the two Open-Meteo hosts.
- Keep the builder details (Q-A 37.3): one auto-on at the first found place, first match, unit change refetches, one retry when online.
- Main verification: unit_check P32.1 passed five scripted checks. The builder reported 315 app tests.
  - Inspect Electron Month in light and the phone Month at 360 px and 150% in dark.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real Open-Meteo service, the real phone, and a city with a time zone other than the device zone.

## 2026-11-20 Unit P30 Tasks Table editor (f614690)

- Replace the Mac Text view with a Table: Name, Value, Chain, Chain value, Break value, Max gap, Goal, Tags (Q-A 29.1, Q-A 30.6).
- Save each cell when you leave it, as one Undo step and one log row. Remove Save, Revert and the summary.
- Add Tab, Shift+Tab, Enter and Esc keys, red bad cells, hover outdent, indent and plus, and the card menu on right-click.
- Remove `task-text.ts`, `task-highlight.ts` and `text-editor.ts`. Add `data/task-table.ts` and `ui/task-table.ts`.
- Keep all builder details (Q-A 36.5). Update README.md (Q-A 36.6).
- The builder stopped once on a card rate limit and went on after the 5-hour reset.
- Main verification: unit_check P30.1 passed five scripted checks. The builder reported 279 app tests.
  - Inspect the Electron Table in Light and a bad cell in Mac WebKit in Dark.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real Mac by hand, IME in cells, a large tree. One WebKit row about narrow Pending icon sizes failed once and passed twice.

## 2026-11-20 Unit P31 Daily yesterday and default tap length (9c12054)

- Show yesterday above 00:00 on Daily, with sticky day headers. Allow drops and edits on yesterday and today (Q-A 30.7).
- Add Settings, Daily, Default tap length: 20 min, from 5 to 240 (Q-A 30.3).
- Save the end of each new tap at tap time. Old taps keep 20 minutes (Q-A 32.4).
- Keep all builder details (Q-A 36.4). Update README.md (Q-A 36.6).
- Main verification: unit_check P31.1 passed five scripted checks. The builder reported 297 app tests.
  - Inspect Mac WebKit Daily with yesterday in Light and the Electron Settings Daily section.
- Install with `--restart` (Q-A 14.3).
- Not verified: a real midnight, the real phone, the live hub with old data.

## 2026-11-20 Unit P29 Card menus and Pending order (4ef4905)

- Add one card menu for Main, Pending, Tasks and Daily: right-click on the Mac, a hold on the phone (Q-A 30.2, Q-A 30.4).
- Put One-off above Repeated in Pending. Keep a shared Pending order with row reorder and group swap (Q-A 30.5).
- Add a plus to the Tasks One-off group (Q-A 29.1, Q-A 30.4).
- Keep all builder details (Q-A 36.3). Update README.md (Q-A 36.6).
- The builder stopped once on a sign-in failure of its card and went on after the user wrote "Continue".
- Main verification: unit_check P29.1 passed five scripted checks. The builder reported 281 app tests.
  - Inspect the Electron Pending menu in Light and the phone menu at 360 px and 150% in Dark.
- Install with `--restart` (Q-A 14.3).
- Not verified: a real Android hold, a real context-menu key, the live hub with old data.

## 2026-11-19 Unit P28 Daily tap end times and staircase (1b61a8d)

- Show a tap as a block from its start to its end. The default end is 20 minutes after the start and is not saved (Q-A 29.2).
- Put overlapping blocks side by side as a staircase, at most 6 columns (Q-A 27.1, Q-A 29.3).
- Set an end by a bottom-edge drag on the Mac or by the "to" field of the pencil. An end change is one Undo step and adds a "Change end" log row (Q-A 7.2).
- Keep the Daily scroll during a Pending drag (Q-A 29.1).
- Keep all builder details (Q-A 32.2). Update README.md (Q-A 32.3).
- Main verification: unit_check P28.1 passed five scripted checks. The builder reported 249 app tests.
  - Inspect the Mac and Electron staircase in light and the phone at 360 px and 150% in dark.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real phone, a real finger tap on a narrow block, a daylight-saving day.

## 2026-11-18 Unit P27 Small value button (d37757c)

- Give the value button the icon button height: Mac 24, 20 and 28 px, phone 28 px. Its width follows the number (Q-A 27.2).
- Use #0e8339 for the good value button in Light, for a contrast of 4.5 or more. Keep all builder details (Q-A 29.6).
- Aim the check drops 7 minutes into a quarter in `scripts/check-app.mjs` and `scripts/check-desktop.mjs`.
- Main verification: unit_check P27.1 passed five scripted checks. Inspect Electron Main in Light and the phone at 360 px and 150% in Dark.
- Install with `--restart` (Q-A 14.3). Not verified: the real phone, the System theme with a dark Mac, and numbers above +1,000.

## 2026-11-18 Unit P22 Chain and break values (9cbbb7e)

- Add a chain type for each task: Off, Days or Done with a max gap (Q-A 21.2, Q-A 22.2, Q-A 26.6).
  - Each next link adds the chain value. The first miss adds the break value once (Q-A 21.3).
  - Each tap keeps a copy of the chain settings. Bonuses and breaks come from the taps and add no saved rows (Q-A 7.2).
- Show the chain on Main from 2 links, a chain part in the tap message, and break rows in Daily, Calendar and the log.
- Make the Text view aligned columns: `name | value | chain | chain value | break value | goal N #tag (hidden)` (Q-A 25.1, Q-A 26.7).
- Keep all builder details (Q-A 29.5). Update README.md (Q-A 29.7).
- Main verification: unit_check P22.1 failed once on an old sync row that aimed at a quarter edge. aki-main fixed the aim in `scripts/check-sync.mjs`, and the rerun passed.
  - Inspect Mac Main with a chain and the aligned Text columns in Light.
- Install with `--restart` (Q-A 14.3). Not verified: the real phone and a real midnight break on a device.

## 2026-11-18 Unit P26 Icon buttons, Daily tap edit, one-off edit (dfaf287)

- Replace text buttons with small colorful icon buttons with a hover tip. Done is a tick (Q-A 25.1, Q-A 26.2, Q-A 26.3).
  - Mac 24 px at Normal, 20 px at Compact, 28 px at Large. Phone 28 px. The 44 px rule goes.
- Edit taps of today on Daily: move by drag, type a time, or delete. A move is one Undo step and adds a Moved row (Q-A 26.4).
- Edit one-off tasks in Pending with a pencil. Show the open one-offs in a One-off group in Tasks (Q-A 26.5).
- Keep the builder details (Q-A 27.3). Update README.md (Q-A 27.4).
- Main verification: unit_check P26.1 passed five scripted checks. The builder reported 184 app tests.
  - Inspect Electron Main, a Daily drag move, the Tasks One-off group and the phone Daily at 360 px and 150%.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real phone, a real finger long press, a move across a daylight-saving change, and screen readers.

## 2026-11-18 Unit P24 Compact workspace (c6e7f03)

- Fold the sidebar to a 52 px icon bar with a button or Cmd+\ (Q-A 20.7, Q-A 23.4).
- Fold Pending to a 52 px square with the open count. Drag the square. A click opens the panel.
- Let Daily fill the free height. Add Fit day and an hour height of 2 to 10 rem.
- Show taps and Pending rows on one line. Show the full path on hover.
- Color the Text view: values, tags, goals and hidden marks. Add indent guides and one help line.
- Keep the builder details (Q-A 25.2). Fit day is off at first.
- Main verification: unit_check P24.2 passed five scripted checks. The builder reported 168 app tests.
  - Inspect Electron Daily with Fit day and a dropped tap in dark.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real phone, Fit day on a clock change day, dense days at small hour heights, IME.

## 2026-11-18 Unit P25 Remove plans, Daily tab, drop logs a tap (ade49be)

- Remove every plan feature: the Planned group, dashed slots, bands, plan Done and Remove (Q-A 22.3, Q-A 23.1).
  - Clear the `plans` records at load and after the first sync (Q-A 23.3). Keep old Plan log rows.
- Rename Day to Daily.
- A drop on an hour of today logs one normal tap at the drop time (Q-A 23.2).
  - Refuse a drop after Now, on another date, or before the round start.
  - Fix the report that a drop on an earlier hour did nothing. The cause was the plan rule and a short timeline.
- Split Pending into Repeated and One-off groups that fold (Q-A 21.4, Q-A 21.5).
  - Repeated tasks stay after a tap. One-off tasks come from a quick-add box, default 0, no expiry.
- Keep the builder details (Q-A 25.1).
- Main verification: unit_check P25.1 passed five scripted checks. The builder reported 154 app tests.
  - Inspect Electron Daily with a dropped tap, and the phone Pending at 360 px and 150%.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real phone, and the real hub with old plan records.

## 2026-11-17 Unit P21 Mac task tree text editor (937dfd0)

- Add List/Text on Mac Tasks. Keep List on the phone (Q-A 15.1, Q-A 17.8).
  - Support indent, signed values, tags, goals, icons and hidden tasks.
  - Show a summary before Save. Archive removed lines and keep their points.
  - Keep unsaved edits when another device changes the tree.
  - Make each Save one Undo step and one log row.
- Earlier verification: main ran all five P21.1 command checks successfully and inspected the Save summary screenshot.
  - The builder reported 143 app tests, 405 app rows and 111 desktop rows.
- Install commit 937dfd0 with restart (Q-A 14.3).
- Accept builder choices and approve these documentation changes (Q-A 20.4, Q-A 20.5).
- Not verified: large trees, IME, real-phone behavior and installed-app visuals.

## 2026-11-17 Unit P20 Resizable panels and drag planning (4467c96)

- Resize the Mac sidebar and Pending panel by dragging their edges (Q-A 17.6).
  - Float Pending over every tab. Move, resize or dock it. Keep preferences per device.
  - Remove Plan and Move buttons. Use a mouse grip or phone long-press drag (Q-A 17.7).
- Earlier verification: main ran all five P20.1 command checks successfully and inspected floating-panel and phone-drag screenshots.
  - The builder reported 122 app tests, 388 app rows, 32 sync rows and 86 desktop rows.
- Install commit 4467c96 with restart (Q-A 14.3).
- Accept builder choices and approve these documentation changes (Q-A 20.3, Q-A 20.5).
- Not verified: real Android touch, WebKit panel edges and Mac zoom above 100%.

## 2026-11-17 Unit P19 Day tab and narrow phone rows (9bb36ed)

- Add Day beside Main, Tasks, Calendar and Stats. Add Cmd+1 to Cmd+5 (Q-A 17.5).
  - Keep Month and Week in Calendar. Open day uses the selected date.
  - Hide narrow phone timer buttons. Keep Start focus in the row menu (Q-A 17.2).
- Earlier verification: main ran all five P19.1 command checks successfully and inspected Mac and phone screenshots.
  - The builder reported 107 app tests, 369 app rows, 31 sync rows and 59 desktop rows.
- Install commit 9bb36ed with restart (Q-A 14.3).
- Accept builder choices and approve these documentation changes (Q-A 20.2, Q-A 20.5).
- Not verified: real Android operation and installed-app visuals.

## 2026-11-17 Unit P9 Pomodoro timer (d24913a)

- Add a timer button to each task row with a value, and a focus strip with Pause, Skip and Stop (Q-A 15.1).
  - Mac Main gets a Focus column. Stats gets a Focus card. Settings gets a Pomodoro section.
- Sync the timer through the shared document. The later start wins (Q-A 15.2).
- Keep the timer defaults and builder details (Q-A 15.3, Q-A 17.3). Focus adds no points (Q-A 5.4).
- Main verification: unit_check P9.1 passed five scripted checks. The builder reported 120 tests.
  - Inspect the Electron strip and Focus column, Settings Pomodoro, phone Stats Focus card, and a 360 px phone at 150%.
- Install with `--restart` (Q-A 14.3).
- Not verified: the real phone, a beep that a person hears, and a Mac that sleeps through a block end.
- Known issue: on a 360 px phone at 150%, row names shrink. P19 fixes it (Q-A 17.2).

## 2026-11-17 Unit P17 Pending panel and Day planning (2e338bc)

- Add Pending: active tasks with a value and no tap today, by group (Q-A 11.4).
  - Mac: a right panel on Main and Calendar Day that you can close. Phone: a sheet from a button.
- Plan a task for today by a drag to a Day time or to Morning, Afternoon or Evening (Q-A 11.2, Q-A 11.3).
  - Plans are dashed slots with no points. Done records one normal tap at press time (Q-A 12.3).
  - Plans sync, move, and hide at midnight. A Plan menu works without a drag.
- Keep the builder details (Q-A 14.2): bands 05-12, 12-17, 17-24, 15-minute snap, past times today, one plan per task per day.
- Main verification: unit_check P17.1 passed five scripted checks. The builder reported 97 tests.
  - Inspect Electron Main and Day with the panel, and the phone sheet at 150% in dark.
- Install with `--restart`. Restart after each checked unit from now on (Q-A 14.3).
- Not verified: HTTPS sync, the real phone, and two offline devices that press Done on one plan.

## 2026-11-17 Unit P18 Mac desktop layout (5aa09ba)

- Replace the top tabs on the Mac with a left sidebar: Main, Tasks, Calendar, Stats, and Settings at the bottom (Q-A 11.7, Q-A 12.2).
  - Show the sidebar at 1000 px or wider with a mouse or trackpad. Fall back to bottom tabs on narrow windows.
  - Add Cmd+1 to Cmd+4. Ignore them while a text field has the focus.
  - Set the smallest Electron window to 1060 x 640 px.
- Put Round, total, bar, streak, Undo and Redo in one header line on the Mac.
- Show Main tasks as a dense table: Name, Value, This round, Streak / goal, Actions.
  - Show Edit and the menu on hover, focus and right-click.
  - Keep the phone layout and bottom tabs unchanged.
- Main verification: unit_check P18.1 passed five scripted checks. The builder reported 87 tests.
  - Inspect Electron Main and dark Calendar, and the Mac WebKit right-click menu.
- Install `/Applications/x-habit.app` from 5aa09ba with `--restart` (Q-A 13.2). The app started without focus.
- Keep the builder details (Q-A 13.3). Update README.md Settings, Layout, Checks and Files (Q-A 13.1).
- Not verified: HTTPS sync in check:sync, the real phone, and a manual look at the installed app.

## 2026-11-16 Unit P8 Settings window (b44fa17)

- Replace the Setting tab with a Settings window behind a cog (Q-A 5.5).
  - Phone: a full-screen sheet. Mac: a centered dialog with a section sidebar.
  - Add search, Cmd+, and Esc. Sections: Display, Goal and rounds, Sync, Shortcuts, About.
- Add Display sizes for each device: Text size, Button and row size, Overall zoom 80% to 150% in 5% steps, a live preview, and Reset sizes (Q-A 11.5).
  - Move the old UI scale into Overall zoom. Reset sizes keeps the theme.
- Main verification: unit_check P8.1 passed five scripted checks. The builder reported 85 tests.
  - Inspect Electron Settings in light and phone Settings in dark.
  - check:sync ran without the certificate. HTTPS stays unverified.

## 2026-11-15 Unit P15 Calendar Day (238aadf)

- Add Day beside Month and Week, with an hourly downward timeline (Q-A 9.1, Q-A 9.3).
  - Show exact-time dots. Stack nearby cards without hiding taps.
  - Open Today near Now. Preserve timeline scroll and input focus during clock updates.
  - Keep other dates read-only. Handle midnight and daylight saving changes.
- Add existing-task autocomplete at Now, with parent paths and signed values (Q-A 9.2).
  - Keep duplicate names tied to distinct task IDs. Exclude untappable tasks and hidden branches.
  - Recheck the selected value and task state before submission. Cancel records nothing.
  - Record one ordinary tap at submission time. Keep sync, Undo and Redo unchanged (Q-A 9.1).
  - Keep saved log rows unchanged. Append Undo and Redo rows separately (Q-A 7.2).
- Main verification passed all four scripted P15.1 checks. The builder reported 78 passing tests.
  - Inspect phone Chromium and Mac WebKit Day and autocomplete in light and dark.
  - Inspect close-time cards and narrow autocomplete controls at 150% scale.
  - Install `/Applications/x-habit.app` from commit 238aadf. Keep the previous app and open nothing.
  - Check the installed bundle with a temporary profile. Day autocomplete records one +20 tap in Stats and the log.
  - Confirm the packaged origin, correct build, inactive window, and no page errors. Remove the temporary profile afterward.
  - Real-phone operation, normal Finder launch and installer `--restart` remain unverified.
- Hold the README Calendar update for user approval. Quote its old rule and Q-A 9.1 to 9.3.

## 2026-11-15 Unit P5 Stats and Calendar (03247e9)

- Add Rich Stats with cards, point charts, activity, breakdowns, task streaks and rounds (Q-A 1.7).
  - Derive every total from effective taps. Keep historical points for hidden, archived and deleted tasks.
  - Show all-time own points in breakdowns. Do not count child subtotals twice.
  - Use current inherited tags. Explain overlapping tags and the scope of each section.
- Add Calendar Month and Week, with Monday starts (Q-A 7.3, Q-A 8.2, Q-A 8.3).
  - Show net points, good-tap flames, and selected-day taps with exact times and devices.
  - Distinguish balanced days from empty days. Use local calendar arithmetic across daylight saving changes.
  - Keep narrow, large-scale date grids inside their own scroll area.
- Add click-log filters and pagination. Keep original saved rows unchanged after Undo and Redo (Q-A 7.2).
  - Append separate Undo and Redo rows. Retain the Delete tap action.
- Main verification passed all five scripted P5.1 checks. The builder reported 68 passing tests.
  - Inspect phone Chromium and Mac WebKit Stats, Month and Week screenshots in light and dark.
  - Inspect narrow, large-scale Week and the click-log filters and rows.
  - Update the Mac installation with P15, commit 238aadf. Real-phone use remains unverified for P5.
- Day timeline and task autocomplete are approved, but not built in this unit (Q-A 9.1 to 9.4).

## 2026-11-15 Unit P6 Mac app (2e20ff2)

- Add the sandboxed Electron app at `x-habit://app/`, adapted from x-pdf (Q-A 6.4).
  - Bundle the web app. Keep offline data and sync through the existing local hub.
  - Support Mac Undo and Redo, native menus, and theme-matched windows.
  - Quit when the last window closes. Background work comes in P10.
- Add `pnpm install-mac`. Build committed HEAD and keep one previous app (Q-A 6.4).
  - Stage the new bundle. Restore the previous app if the final move fails.
  - Open nothing by default. Use an inactive window with `--restart`.
- Add isolated desktop checks on ports 17097 and 17098, with screenshots and focus checks.
  - Main verification passed all seven scripted card checks through `unit_check`.
  - Inspect Main, light and dark Settings, Synced and Offline screenshots.
  - Install `/Applications/x-habit.app` from commit 2e20ff2. The installer passed and opened nothing.
  - Check the installed bundle with a temporary profile. Packaged Main and Settings load without page errors.
  - Confirm the packaged window stays inactive. Normal Finder launch and installer `--restart` remain unverified.
- Confirm phone installation works, reported by the user (Q-A 6.1).
- Keep original log rows unchanged and append separate Undo and Redo rows (Q-A 7.2).
- Schedule Calendar with P5: month points, streak flames and selected-day taps. Mockup first (Q-A 7.3).

## 2026-11-15 Unit P4 hub, sync and phone setup (53f1410)

- Hub in packages/hub, copied from the x-pdf hub. One room "x-habit". HTTP on 17037, HTTPS on 17038 with the mkcert certificate (Q-A 4.4, Q-A 5.2).
- The app syncs through the hub with y-websocket and keeps working offline with IndexedDB. The Sync row in Setting shows Synced, Syncing, Offline or Off (Q-A 1.2).
- Install as an app: manifest, 192 px, 512 px and maskable icons, service worker with a build id.
- Setup page on http://192.0.2.237:17037/ with 8 Android steps for the certificate and Install app (Q-A 5.2).
- Background service: scripts/install-hub-service.sh with --dry-run and --uninstall. aki-main installed it as com.x-habit.hub (Q-A 4.4).
- check:sync: 23 PASS rows in a phone-size Chromium and a Mac-size WebKit, with a test hub on 17067 and 17068.
- Builder choices: `?hub=off` turns sync off, a new device waits up to 4 s for the hub before it makes Round 1, the icon is three rising bars.

## 2026-11-15 Unit P3 Main, Tasks and Setting (fd78aff)

- Main tab in layout A: header with Round, streak, Undo and Redo, total bar with zoom steps and 10% lines, goal banner, tag chips, task tree with value buttons (Q-A 1.3, Q-A 2.2, Q-A 3.2, Q-A 3.4).
- One tap adds, with a message and Undo for 5 s. Cmd+Z and Shift+Cmd+Z on the Mac (Q-A 1.6, Q-A 2.1).
- Good and bad values, tags with inheritance, Hide, Archive, Delete and Restore that keep the points (Q-A 2.1, Q-A 2.4, Q-A 3.7).
- Task streak, "N days clean" for bad tasks, and an optional task goal with a thin bar (Q-A 3.5, default until confirmed).
- Only the user starts a round. The banner button starts it at once with Undo. Setting asks first (Q-A 3.3).
- Tasks tab with filter, drag to reorder or move into a group, and the edit sheet. Setting tab with goal, bar zoom, round, theme, UI scale.
- Click log data for taps and changes, with the time and the device (Q-A 3.6). Stats shows it in unit P5.
- Checks: 32 Vitest tests, `pnpm check:app` with 27 steps in a phone-size Chromium and 27 in a Mac-size WebKit, all PASS.

## 2026-11-15 Unit P2 repo setup (4637f86)

- Git repo, AGENTS.md, README.md spec, CHANGES.md and docs/mockup.html (Q-A 1.8, Q-A 2.5, Q-A 3.2).
