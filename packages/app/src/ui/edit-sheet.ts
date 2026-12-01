import { chainTypeOf, gapText, DEFAULT_GAP } from "../data/chain"
import { subtreeIds } from "../data/derive"
import { COLORS, TASK_ICONS } from "../data/palette"
import type { Task, TaskState } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import { reminderField, type ReminderDraft } from "./reminder-field"
import type { ViewData } from "./view-state"

// The edit sheet of a task: a bottom sheet on a narrow window, a panel at the
// right on a wide window (docs/manual.md, Tasks tab, Edit sheet fields).

const QUICK = [5, 10, 20, 50, 100]

function depthOf(v: ViewData, t: Task): number {
  let n = 0
  let at = t.parentId ? v.d.byId.get(t.parentId) : undefined
  while (at && n < 20) {
    n++
    at = at.parentId ? v.d.byId.get(at.parentId) : undefined
  }
  return n
}

// Hide, Archive and Delete. The button of the current state becomes Restore.
function stateButtons(t: Task): string {
  const b = (st: TaskState, icon: string, label: string, tone: string): string => {
    const restore = t.state === st
    return ibtn("state", restore ? "restore" : icon, restore ? "Restore" : label, { v: restore ? "active" : st, tone: restore ? "ok" : tone })
  }
  return `<div class="acts">${b("hidden", "hide", "Hide", "warn")}${b("archived", "archive", "Archive", "info")}${b("deleted", "trash", "Delete", "bad")}</div>`
}

// The chain of a task (Q-A 21.2, Q-A 22.2). Off, Days or Done. A new tap copies these values.
function chainField(t: Task): string {
  const type = chainTypeOf(t)
  const num = (f: string, label: string, value: number | null | undefined, hint: string): string =>
    `<label class="chain-own">${label}<input class="inp num" data-f="${f}" data-testid="${f}" inputmode="numeric" aria-label="${label}" placeholder="${hint}" value="${value === null || value === undefined ? "" : value > 0 ? `+${value}` : value}" autocomplete="off"></label>`
  const seg = (["off", "days", "done"] as const).map((k) => `<button data-act="chain-type" data-v="${k}" data-testid="chain-${k}" aria-pressed="${type === k}">${k === "off" ? "Off" : k === "days" ? "Days" : "Done"}</button>`).join("")
  const more = type === "off" ? "" : `<div class="vrow chain-row">${num("chain-value", "Chain value", t.chainValue, "+5")}${num("break-value", "Break value", t.breakValue, "-20")}${type === "done" ? `<label class="chain-own">Max gap<input class="inp num" data-f="chain-gap" data-testid="chain-gap" aria-label="Max gap" placeholder="24h" value="${gapText(t.chainGap ?? DEFAULT_GAP)}" autocomplete="off"></label>` : ""}</div><span class="mu sm">${type === "days" ? "Days in a row with a tap." : "Taps no more than the max gap apart."} A new tap copies these values. A change counts for new taps only.</span>`
  return `<div class="fld" data-testid="task-chain"><label>Chain</label><div class="vrow"><span class="seg" role="group" aria-label="Chain type">${seg}</span></div>${more}</div>`
}

// Own Pomodoro lengths. Empty uses Settings (Q-A 15.1).
function pomodoroField(v: ViewData, t: Task): string {
  const s = v.s.settings
  const f = (key: "focusMin" | "shortMin" | "longMin", label: string, shared: number): string =>
    `<label class="pomo-own">${label}<input class="inp num" data-f="task-${key}" inputmode="numeric" aria-label="${label} minutes for this task" placeholder="${shared}" value="${t[key] ?? ""}"></label>`
  return `<div class="fld" data-testid="task-pomodoro"><label>Pomodoro for this task, in minutes</label><div class="vrow pomo-own-row">${f("focusMin", "Focus", s.focusMin)}${f("shortMin", "Short break", s.shortMin)}${f("longMin", "Long break", s.longMin)}</div><span class="mu sm">Empty uses Settings.</span></div>`
}

// `draft` is the reminder that is open for editing (Q-A 40.5). The Reminders group sits under Pomodoro.
export function editSheet(v: ViewData, draft: ReminderDraft | null = null): string {
  const t = v.ui.editId ? v.d.byId.get(v.ui.editId) : undefined
  if (!t) return ""
  const has = t.value !== null
  const bad = has && (t.value ?? 0) < 0
  const inside = subtreeIds(v.s.tasks, t.id)
  const own = new Set(t.tags)
  const inherited = (v.d.info.get(t.id)?.tags ?? []).filter((x) => !own.has(x))
  const tagColor = (name: string): string => v.s.tags[name] ?? "#666"
  const ownChips = t.tags
    .map(
      (x) =>
        `<span class="chip tagc" style="--tc:${tagColor(x)}"><i></i>${esc(x)}<button data-act="rmtag" data-v="${esc(x)}" aria-label="Remove tag ${esc(x)}">${ic("x", 13)}</button></span>`,
    )
    .join("")
  const fromGroups = inherited
    .map((x) => `<span class="chip tagc inh" style="--tc:${tagColor(x)}" title="From a group"><i></i>${esc(x)}</span>`)
    .join("")
  const others = Object.keys(v.s.tags)
    .filter((x) => !own.has(x) && !inherited.includes(x))
    .map((x) => `<button class="chip ghost" data-act="addtag" data-v="${esc(x)}">+ ${esc(x)}</button>`)
    .join("")
  // The groups that the task can go into, in tree order: not the task, not
  // a task inside it, not a deleted task.
  const ordered: Task[] = []
  const walk = (parentId: string | null): void => {
    for (const o of v.d.kids.get(parentId) ?? []) {
      if (inside.has(o.id)) continue
      if (o.state !== "deleted") ordered.push(o)
      walk(o.id)
    }
  }
  walk(null)
  const options = ordered
    .map((o) => `<option value="${o.id}" ${t.parentId === o.id ? "selected" : ""}>${"\u00a0\u00a0".repeat(depthOf(v, o))}${esc(o.name)}</option>`)
    .join("")

  return `<div class="scrim" data-act="scrim"><div class="sheet" role="dialog" aria-label="Edit ${esc(t.name)}" data-testid="sheet" style="--c:${t.color}">
<div class="shd"><span class="ico">${ic(t.icon, 18)}</span><h3 data-testid="sheet-title">Edit: ${esc(t.name)}</h3>${ibtn("close", "x", "Close")}</div>
<div class="fld"><label for="f-name">Name</label><input id="f-name" class="inp" data-f="name" value="${esc(t.name)}" autocomplete="off"></div>
<div class="fld"><label>Each tap adds</label><div class="vrow"><span class="seg" role="group" aria-label="Kind of value"><button class="p" data-act="sign" data-v="1" aria-pressed="${has && !bad}">+ Good</button><button class="n" data-act="sign" data-v="-1" aria-pressed="${bad}">\u2212 Bad</button>${t.oneOff ? "" : `<button data-act="sign" data-v="0" aria-pressed="${!has}">No value</button>`}</span>${has ? `<input class="inp num" data-f="value" inputmode="numeric" aria-label="Value" value="${Math.abs(t.value ?? 0)}">` : ""}</div>${has ? `<div class="quick">${QUICK.map((q) => `<button data-act="quick" data-v="${q}">${q}</button>`).join("")}</div>` : ""}</div>
<div class="fld"><label for="f-goal">Goal this round</label><div class="vrow"><input id="f-goal" class="inp num wide" data-f="goal" inputmode="numeric" placeholder="none" value="${t.goal ?? ""}"><span class="mu sm">A thin bar under the row shows the points of this round toward it.</span></div></div>
${has && !t.oneOff ? chainField(t) : ""}
${has ? pomodoroField(v, t) : ""}
${reminderField(v, t, draft)}
<div class="fld"><label>Icon</label><div class="icgrid">${TASK_ICONS.map((k) => `<button data-act="icon" data-v="${k}" aria-pressed="${t.icon === k}" aria-label="Icon ${k}">${ic(k, 18)}</button>`).join("")}</div></div>
<div class="fld"><label>Color</label><div class="sw">${COLORS.map((k) => `<button data-act="color" data-v="${k}" style="background:${k}" aria-pressed="${t.color === k}" aria-label="Color ${k}"></button>`).join("")}</div></div>
<div class="fld"><label for="f-tag">Tags</label><div class="chips wrap">${ownChips}${fromGroups}${others}</div><input id="f-tag" class="inp sm" data-f="newtag" placeholder="New tag, then Enter" autocomplete="off" enterkeyhint="done"></div>
${t.oneOff ? "" : `<div class="fld"><label for="f-parent">Inside</label><select id="f-parent" class="inp" data-f="parent"><option value="">Top level</option>${options}</select></div>
<div class="fld">${ibtn("addsub", "plus", "Add an item inside", { tone: "ok" })}</div>`}
${stateButtons(t)}
<p class="hint">Hide: off Main for now. Archive: a finished habit. Delete: off every list. All three keep the points.</p>
</div></div>`
}
