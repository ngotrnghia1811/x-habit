# x-habit

## Never

- Do not write into `/Users/you/git_repo/x-pdf` or `/Users/you/git_repo/x-editor`. Read them only, as references for code and patterns.
- Do not import code from x-pdf or x-editor. Copy and adapt it.
- Do not read, print or commit the files in `.tls/`. Make them only with `pnpm cert`, and only when `.tls/` is missing or the user asks.
- Do not start a hub on ports 17037 or 17038. They belong to the hub of the user (Q-A 4.4). Checks use 17067 and 17068.
- Do not install or remove the background service, and do not write into `~/Library/LaunchAgents`. Use `scripts/install-hub-service.sh --dry-run`. aki-main installs it.
- Do not install into `/Applications`. aki-main runs `pnpm install-mac` after the commit (Q-A 6.4).
- Do not commit `check-logs/`, `release/` or `.opencode-v2/`.
- Do not ask the user for a manual test that a script can do.
- Do not push. The repo has no remote. aki-main commits each checked unit (Q-A 2.5).
- Do not add a UI framework or a CSS framework (Q-A 2.5).

## Stack

- Use TypeScript, pnpm, Vite, Yjs and y-indexeddb. Use Electron on the Mac (unit P6).
- Keep all shared data in one Yjs document. Keep per-device choices (theme, UI scale, open groups) in localStorage.
- Compute every total, subtotal, streak and bar from the taps. Never store a total.
- Follow `docs/mockup.html`, layout A (List), for the look and the behavior (Q-A 3.2).
- Put every user setting in Settings. Until unit P8 it is the Setting tab. From P8 it is a window behind the cog button, like x-pdf (Q-A 5.5, Q-A 6.3).

## Checks

- Run `pnpm typecheck` and `pnpm test` after each code change.
- Run `pnpm check:app` for each build. It drives a phone-size Chromium and a Mac-size WebKit, and saves screenshots in `check-logs/`.
- Run `pnpm check:sync` after a change to `packages/hub` or `packages/app/src/sync`. It starts a test hub with a temp data folder.
- Run `pnpm check:desktop` after a desktop change. It uses temp data and test ports 17097 and 17098.
- A check must never take the focus from the user's work. Run it headless, in the foreground of the shell, and wait for its result.
- Look at a screenshot with visual_inspect. Use overview first, then crop_cells or crop_box. Read a full image only when the crops are not enough.
- Finish one unit per round, with a check at the end of the unit.

## Writing

- Write docs, commit messages and reports in STE plain English.
- Write sentences of at most 20 words. Use the imperative for steps.
- Do not use semicolons, em-dashes or emphasis words such as IMPORTANT.
- Use bullets 3 to 4 levels deep for detail.
- Cite the Q-A record of each user decision, for example (Q-A 3.3).

## Guidelines

- [docs/manual.md](docs/manual.md): the product rules, the data, the tabs, the checks and the files. Code: `packages/app`, `packages/hub`, `packages/desktop`, `scripts/check-app.mjs`, `scripts/check-sync.mjs`, `scripts/check-desktop.mjs`, `scripts/install-mac.mjs`, `scripts/install-hub-service.sh`.
- `docs/mockup.html`: the target look of Main, Tasks, Stats and Setting. Layout B (Tiles) is not built.
