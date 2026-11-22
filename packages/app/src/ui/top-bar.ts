import { SYNC_WORDS, syncLine } from "../sync/hub-url"
import type { SyncView } from "../sync/room-link"
import { UPDATE_LABEL, type UpdateState } from "./app-update"
import { esc, ibtn } from "./icons"

// The top bar (Q-A 40.4): one thin bar above every tab, on the Mac and the phone.
// Left: the tab name and today's date (the Mac only, Q-A 43.3), then the buttons of the tab (ui/tab-slot.ts).
// Right: the sync dot with its word, Undo, Redo, the reload button of a new version (Q-A 40.8) and the Settings cog.
// The Settings cog and Undo and Redo live here only, so there is one of each on screen.
// The phone hides the name, because the tab bar at the bottom shows it. The name stays in the page for a screen reader (style.css).

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// "Sat 21 Nov"
export function barDate(time: number): string {
  const d = new Date(time)
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export interface BarState {
  label: string
  now: number
  sync: Pick<SyncView, "state" | "address">
  canUndo: boolean
  canRedo: boolean
  // A new build waits on the hub. "none" or no value: no button.
  update?: UpdateState
  // The buttons of the open tab, from tabSlot(). No value: an empty slot.
  slot?: string
}

export function topBar(b: BarState): string {
  const word = SYNC_WORDS[b.sync.state]
  const line = syncLine(b.sync.state, b.sync.address)
  return `<h1 class="top-title" data-testid="top-title">${esc(b.label)}</h1><span class="top-date" data-testid="top-date">${barDate(b.now)}</span><span class="top-slot" data-testid="top-slot">${b.slot ?? ""}</span><span class="sp"></span>`
    + `<button type="button" class="top-sync" data-act="sync-open" data-testid="top-sync" data-state="${b.sync.state}" title="${esc(line)}. Open the sync settings" aria-label="Sync: ${word}. Open the sync settings"><span class="dot ${b.sync.state}" aria-hidden="true"></span><span class="top-sync-word">${word}</span></button>`
    + ibtn("undo", "undo", "Undo (Cmd+Z)", { tone: "ac", testid: "undo", disabled: !b.canUndo })
    + ibtn("redo", "redo", "Redo (Shift+Cmd+Z)", { tone: "ac", testid: "redo", disabled: !b.canRedo })
    + (b.update && b.update !== "none" ? ibtn("app-update", "reload", b.update === "updating" ? "Updating" : UPDATE_LABEL, { tone: "warn", testid: "app-update", disabled: b.update === "updating" }) : "")
    + ibtn("settings", "cog", "Settings (Cmd+,)", { tone: "pu", testid: "top-settings" })
}

// Phone keyboard (Q-A 40.6): a field that gets the focus on a touch device scrolls to the middle of its box,
// after the page shrinks above the keyboard. These are the fields that open a keyboard.
const KEYBOARD_TYPES = new Set(["text", "search", "number", "tel", "email", "url", "password", "time", "date", ""])
export interface FieldLike { tagName: string; type?: string; readOnly?: boolean; disabled?: boolean }
export function opensKeyboard(el: FieldLike | null): boolean {
  if (!el || el.readOnly || el.disabled) return false
  const tag = el.tagName.toLowerCase()
  return tag === "textarea" || (tag === "input" && KEYBOARD_TYPES.has(el.type ?? ""))
}

// Scroll a focused field into view now, and once more when the page size changes (the keyboard opens).
export function wireKeyboardScroll(coarse: () => boolean = () => matchMedia("(pointer: coarse)").matches): void {
  const center = (el: HTMLElement): void => { if (el.isConnected && document.activeElement === el) el.scrollIntoView({ block: "center", inline: "nearest" }) }
  document.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement
    if (!coarse() || !opensKeyboard(el as unknown as FieldLike)) return
    center(el)
    const again = (): void => { center(el) }
    addEventListener("resize", again, { once: true })
    visualViewport?.addEventListener("resize", again, { once: true })
    // The listeners go away at once if no resize comes.
    el.addEventListener("blur", () => { removeEventListener("resize", again); visualViewport?.removeEventListener("resize", again) }, { once: true })
  })
}
