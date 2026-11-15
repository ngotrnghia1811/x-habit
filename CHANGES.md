# Changes

Each entry names the unit, the Q-A records that it rests on, and the last commit. The newest entry comes first.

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
