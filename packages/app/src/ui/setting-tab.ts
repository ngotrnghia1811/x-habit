import { fmt, shortDate } from "../data/format"
import type { ThemeChoice } from "../data/prefs"
import { SYNC_WORDS, syncLine } from "../sync/hub-url"
import type { SyncView } from "../sync/room-link"
import { ic } from "./icons"
import type { ViewData } from "./view-state"

// The Setting tab (README.md, Setting tab). Every user setting lives here.

const row = (icon: string, color: string, label: string, sub: string, control: string, testId = ""): string =>
  `<div class="sr"${testId ? ` data-testid="${testId}"` : ""}><span class="sicon" style="background:${color}">${ic(icon, 18)}</span><span class="lab">${label}${sub ? `<small>${sub}</small>` : ""}</span>${control}</div>`

const SYNC_COLORS = { synced: "#2f9e44", syncing: "#1f4fbf", offline: "#d0222f", off: "#5c6370" }

// The Sync row: a dot, the state word and the hub address (docs/mockup.html).
// app.ts redraws only this row when the state changes.
export function syncRow(sync: SyncView): string {
  const state = sync.state
  const dot = `<span class="dot ${state}" data-testid="sync-state" data-state="${state}" title="${SYNC_WORDS[state]}" aria-label="${SYNC_WORDS[state]}"></span>`
  return row("sync", SYNC_COLORS[state], "Sync", syncLine(state, sync.address), dot, "sync-row")
}

export function settingTab(v: ViewData, theme: ThemeChoice, uiScale: number, sync: SyncView): string {
  const { d, s } = v
  const goal = d.goal
  const round = d.round
  const themes: [ThemeChoice, string][] = [
    ["light", "Light"],
    ["dark", "Dark"],
    ["system", "System"],
  ]
  const themeSeg = `<span class="seg sm" role="group" aria-label="Theme">${themes.map(([k, l]) => `<button data-act="theme" data-v="${k}" aria-pressed="${theme === k}">${l}</button>`).join("")}</span>`
  const pct = Math.round(uiScale * 100)
  const scale = `<span class="stepper"><button class="ib" data-act="scale" data-v="-1" aria-label="Smaller" ${pct <= 80 ? "disabled" : ""}>${ic("minus", 18)}</button><b data-testid="ui-scale">${pct}%</b><button class="ib" data-act="scale" data-v="1" aria-label="Larger" ${pct >= 150 ? "disabled" : ""}>${ic("plus", 18)}</button></span>`
  return `<h2 class="vh">Setting</h2><div class="list">
${row("trophy", "#f07a1a", "Goal per round", "The bar fills to this number", `<input class="inp num sm" data-f="goal-round" inputmode="numeric" aria-label="Goal per round" value="${fmt(goal)}">`)}
${row("stats", "#2f6fec", "Bar zoom", `0 to ${fmt(goal / 100)}, then ${fmt(goal / 10)}, then ${fmt(goal)}`, `<button class="sw2" data-act="zoom" aria-pressed="${s.settings.barZoom}" aria-label="Bar zoom"><i></i></button>`)}
${row("flame", "#c99400", `Round ${round?.number ?? 1}`, `Started ${round ? shortDate(round.start) : "today"}. Only you start a new round.`, `<button class="btn sm" data-act="newround">New round</button>`)}
${row("sun", "#8b4fe0", "Theme", "", themeSeg)}
${row("tasks", "#0fa3a3", "UI scale", "", scale)}
${syncRow(sync)}
${row("spark", "#e0458b", "About", `x-habit ${__X_HABIT_VERSION__}, build ${__X_HABIT_COMMIT__}`, "")}
</div>`
}
