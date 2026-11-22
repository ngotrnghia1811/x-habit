import type { Store } from "../data/actions"
import { snapshot } from "../data/doc"
import { openOneOffs } from "../data/pending"
import { CELL_LABEL, CELLS, cellText, lockedCell, parseCell, tableRows, type Cell } from "../data/task-table"
import type { Task } from "../data/types"
import { esc, ibtn, ic } from "./icons"
import type { ViewData } from "./view-state"

// The Table view of the Tasks tab, on the Mac (Q-A 30.6). One row is one task. Each cell saves when you
// leave it, as one Undo step and one log row. The element lives as long as the app and a redraw only
// patches values, so a redraw never moves the focus or drops a cell that you are typing in.

const COLUMNS = CELLS.length + 1
// The New task button and the List / Table switch sit in the top bar (ui/tab-slot.ts, Q-A 43.3).
const SKELETON = `<div class="tt-wrap"><table class="task-table" data-testid="task-table"><thead><tr>${CELLS.map((c) => `<th class="tt-h tt-h-${c}" scope="col">${CELL_LABEL[c]}</th>`).join("")}<th class="tt-h tt-h-acts" scope="col" aria-label="Row actions"></th></tr></thead><tbody></tbody></table></div>
<p class="tt-tip" data-testid="tt-tip" role="alert" hidden></p>
<p class="hint tt-help">Click a cell and type. Tab goes to the next cell and Enter to the next row. Esc drops the edit of a cell. Each cell saves when you leave it. Right-click a row for more.</p>`

const CHAINS = [["off", "Off"], ["days", "Days"], ["done", "Done"]] as const

export class TaskTable {
  readonly root = document.createElement("section")
  private readonly body: HTMLTableSectionElement
  private readonly tip: HTMLElement
  // A cell that holds text that is not saved yet, by "taskId:cell". error: the message of a bad cell.
  private readonly drafts = new Map<string, { text: string; error: string | null }>()
  private shape = ""
  private focusAfter: string | null = null

  constructor(private readonly store: Store, private readonly changed: () => void) {
    this.root.className = "task-table-view"
    this.root.innerHTML = SKELETON
    this.body = this.root.querySelector("tbody") as HTMLTableSectionElement
    this.tip = this.root.querySelector(".tt-tip") as HTMLElement
    this.root.addEventListener("input", (e) => this.onInput(e))
    this.root.addEventListener("change", (e) => {
      const el = this.cellOf(e.target)
      if (el instanceof HTMLSelectElement) this.commit(el)
    })
    this.root.addEventListener("focusout", (e) => {
      const el = this.cellOf(e.target)
      if (el instanceof HTMLInputElement) this.commit(el)
    })
    this.root.addEventListener("keydown", (e) => this.onKey(e))
    this.root.addEventListener("click", (e) => this.onClick(e))
  }

  // true: the cell holds typed text that is not saved. Cmd+Z must then undo the typing, not the last save.
  dirty(el: Element | null): boolean {
    const cell = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-cell]") : null
    return Boolean(cell && this.drafts.has(this.keyOf(cell)))
  }

  inTable(el: Element | null): boolean { return Boolean(el && this.root.contains(el) && el.closest("[data-cell]")) }

  focus(): void {
    this.body.querySelector<HTMLElement>('[data-cell="name"]')?.focus({ preventScroll: true })
  }

  // The New task button of the top bar (act tt-add-top): a new row at the end, with the cursor in its name.
  addTop(): void {
    this.focusAfter = `${this.store.addTask(null).id}:name`
    this.changed()
  }

  // ---- drawing ----

  sync(v: ViewData): void {
    const rows = tableRows(v.s.tasks)
    const ones = openOneOffs(v.s)
    const listed = new Set([...rows.map((r) => r.task.id), ...ones.map((t) => t.id)])
    for (const key of [...this.drafts.keys()]) if (!listed.has(key.slice(0, key.lastIndexOf(":")))) this.drafts.delete(key)
    const shape = JSON.stringify([rows.map((r) => [r.task.id, r.depth, r.prev?.id ?? "", r.task.icon, r.task.color, r.task.state]), ones.map((t) => [t.id, t.icon, t.color])])
    if (shape !== this.shape) this.rebuild(rows.map((r) => ({ ...r, outdent: r.depth > 0 })), ones, shape)
    this.patch()
    this.updateTip()
    if (this.focusAfter) {
      const key = this.focusAfter
      this.focusAfter = null
      this.focusKey(key, true)
    }
  }

  private rebuild(rows: { task: Task; depth: number; prev: Task | null; outdent: boolean }[], ones: Task[], shape: string): void {
    const active = document.activeElement
    const key = active && this.body.contains(active) ? (active as HTMLElement).dataset["key"] ?? null : null
    const sel = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] as const : null
    const html = rows.map((r) => this.rowHtml(r.task, r.depth, false, r.prev !== null, r.outdent)).join("")
      + `<tr class="tt-group" data-testid="tt-oneoff-group"><td colspan="${COLUMNS}"><span class="tt-ico" style="--c:var(--ac)">${ic("spark", 16)}</span><b>One-off tasks (${ones.length})</b><small>Open ones. They are in Pending too.</small>${ibtn("tt-add-oneoff", "plus", "Add a one-off task", { tone: "ok", testid: "tt-oneoff-add" })}</td></tr>`
      + ones.map((t) => this.rowHtml(t, 1, true, false, false)).join("")
    this.body.innerHTML = html
    this.shape = shape
    if (key) {
      this.patch()
      this.focusKey(key, false)
      const now = document.activeElement
      if (sel && now instanceof HTMLInputElement && sel[0] !== null && sel[1] !== null) now.setSelectionRange(sel[0], sel[1])
    }
  }

  private rowHtml(t: Task, depth: number, oneOff: boolean, canIndent: boolean, canOutdent: boolean): string {
    const id = esc(t.id)
    const cells = CELLS.map((c) => {
      const attrs = `class="tt-in" data-cell="${c}" data-id="${id}" data-key="${id}:${c}" aria-label="${CELL_LABEL[c]} of ${esc(t.name)}" autocomplete="off" spellcheck="false"`
      if (c === "chain") return `<td class="tt-c tt-c-chain"><select ${attrs}>${CHAINS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></td>`
      const input = `<input type="text" ${attrs}>`
      if (c !== "name") return `<td class="tt-c tt-c-${c}">${input}</td>`
      return `<td class="tt-c tt-c-name"><div class="tt-name"><span class="tt-ind" aria-hidden="true"></span><span class="tt-ico">${ic(t.icon, 16)}</span>${input}${t.state === "hidden" ? `<span class="tt-hid" title="Hidden" aria-label="Hidden">${ic("hide", 14)}</span>` : ""}</div></td>`
    }).join("")
    const acts = oneOff ? "" : `${ibtn("tt-outdent", "outdent", "Outdent", { id: t.id, tone: "ac", disabled: !canOutdent, testid: "tt-outdent", extra: `data-key="${id}:outdent"` })}${ibtn("tt-indent", "indent", "Indent", { id: t.id, tone: "ac", disabled: !canIndent, testid: "tt-indent", extra: `data-key="${id}:indent"` })}${ibtn("tt-add", "plus", "Add a row below", { id: t.id, tone: "ok", testid: "tt-add", extra: `data-key="${id}:add"` })}`
    return `<tr class="tt-row${t.state === "hidden" ? " hid" : ""}${oneOff ? " oneoff" : ""}" data-id="${id}" data-name="${esc(t.name)}" data-depth="${depth}" data-testid="tt-row" style="--d:${depth};--c:${esc(t.color)}">${cells}<td class="tt-c tt-acts">${acts}</td></tr>`
  }

  // Puts the saved text in each cell, but never over a cell that holds typed text.
  private patch(): void {
    for (const row of this.body.querySelectorAll<HTMLElement>("tr.tt-row")) {
      const task = this.store.task(row.dataset["id"] ?? "")
      if (!task) continue
      row.dataset["name"] = task.name
      for (const el of row.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-cell]")) {
        const cell = el.dataset["cell"] as Cell
        const locked = lockedCell(task, cell)
        const draft = this.drafts.get(this.keyOf(el))
        el.disabled = locked
        el.closest("td")?.classList.toggle("locked", locked)
        // A cell with typed text keeps it. A rebuild of the rows puts the typed text back (Q-A 30.6).
        if (draft) { if (el.value !== draft.text) el.value = draft.text; this.mark(el, draft.error); continue }
        const text = locked ? "" : cellText(task, cell)
        if (el.value !== text) el.value = text
        this.mark(el, null)
      }
    }
  }

  private mark(el: HTMLElement, error: string | null): void {
    el.classList.toggle("bad", error !== null)
    if (error) { el.setAttribute("aria-invalid", "true"); el.title = error } else { el.removeAttribute("aria-invalid"); el.removeAttribute("title") }
  }

  // One line below the table names the first bad cell.
  private updateTip(): void {
    for (const [key, draft] of this.drafts) {
      if (!draft.error) continue
      const at = key.lastIndexOf(":")
      const task = this.store.task(key.slice(0, at))
      this.tip.textContent = `${CELL_LABEL[key.slice(at + 1) as Cell]} of ${task?.name ?? "task"}: ${draft.error}`
      this.tip.hidden = false
      return
    }
    this.tip.hidden = true
    this.tip.textContent = ""
  }

  // ---- events ----

  private cellOf(target: EventTarget | null): HTMLInputElement | HTMLSelectElement | null {
    const el = target instanceof Element ? target.closest("[data-cell]") : null
    return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el : null
  }

  private keyOf(el: HTMLElement): string { return `${el.dataset["id"]}:${el.dataset["cell"]}` }

  private focusKey(key: string, select: boolean): void {
    const el = this.body.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
    if (!el || (el as HTMLInputElement).disabled) return
    el.focus({ preventScroll: false })
    if (select && el instanceof HTMLInputElement) el.select()
  }

  private onInput(e: Event): void {
    const el = this.cellOf(e.target)
    if (!el || el instanceof HTMLSelectElement) return
    const task = this.store.task(el.dataset["id"] ?? "")
    if (!task) return
    const key = this.keyOf(el)
    if (el.value === cellText(task, el.dataset["cell"] as Cell)) this.drafts.delete(key)
    else this.drafts.set(key, { text: el.value, error: null })
    this.mark(el, null)
    this.updateTip()
  }

  // Saves one cell. true: it is saved, or it did not change. false: the text is bad, so it stays as typed.
  private commit(el: HTMLInputElement | HTMLSelectElement): boolean {
    const id = el.dataset["id"] ?? ""
    const cell = el.dataset["cell"] as Cell
    const task = this.store.task(id)
    if (!task || lockedCell(task, cell)) return true
    const key = this.keyOf(el)
    if (el.value === cellText(task, cell)) { this.drafts.delete(key); this.mark(el, null); this.updateTip(); return true }
    const result = parseCell(task, cell, el.value)
    if (!result.ok) {
      this.drafts.set(key, { text: el.value, error: result.message })
      this.mark(el, result.message)
      this.updateTip()
      return false
    }
    this.drafts.delete(key)
    const wrote = result.tags ? this.store.setTags(id, result.tags) : this.store.editTask(id, result.patch)
    const fresh = this.store.task(id)
    if (fresh) el.value = cellText(fresh, cell)
    this.mark(el, null)
    this.updateTip()
    if (wrote) this.changed()
    return true
  }

  private onKey(e: KeyboardEvent): void {
    const el = this.cellOf(e.target)
    if (!el || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === "Escape") {
      const task = this.store.task(el.dataset["id"] ?? "")
      if (task && this.drafts.has(this.keyOf(el))) {
        e.preventDefault()
        this.drafts.delete(this.keyOf(el))
        el.value = cellText(task, el.dataset["cell"] as Cell)
        this.mark(el, null)
        this.updateTip()
        if (el instanceof HTMLInputElement) el.select()
      }
      return
    }
    if (e.key !== "Tab" && e.key !== "Enter") return
    const cells = [...this.body.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-cell]:not(:disabled)")]
    const column = e.key === "Enter" ? cells.filter((c) => c.dataset["cell"] === el.dataset["cell"]) : cells
    const next = column[column.indexOf(el) + (e.key === "Tab" && e.shiftKey ? -1 : 1)]
    // The first and last cell keep the browser Tab, so the focus can leave the table.
    if (!next && e.key === "Tab") return
    e.preventDefault()
    if (!this.commit(el)) return
    if (next) this.focusKey(next.dataset["key"] ?? "", true)
  }

  private onClick(e: MouseEvent): void {
    const button = (e.target as Element).closest<HTMLElement>("[data-act]")
    const act = button?.dataset["act"]
    if (!button || !act?.startsWith("tt-") || (button as HTMLButtonElement).disabled) return
    const id = button.dataset["id"] ?? ""
    let ok = false
    if (act === "tt-add") {
      this.focusAfter = `${this.store.addTask(null, id).id}:name`
      ok = true
    } else if (act === "tt-add-oneoff") {
      const task = this.store.addOneOff("New one-off")
      if (task) { this.focusAfter = `${task.id}:name`; ok = true }
    } else if (act === "tt-indent") {
      const row = tableRows(snapshot(this.store.doc).tasks).find((r) => r.task.id === id)
      ok = Boolean(row?.prev && this.store.moveTask(id, row.prev.id, "inside"))
      if (ok) this.focusAfter = `${id}:name`
    } else if (act === "tt-outdent") {
      const parentId = this.store.task(id)?.parentId
      ok = Boolean(parentId && this.store.moveTask(id, parentId, "after"))
      if (ok) this.focusAfter = `${id}:name`
    }
    if (ok) this.changed()
  }
}
