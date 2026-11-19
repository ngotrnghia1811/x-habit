import type { Store } from "../data/actions"
import { snapshot, randomId } from "../data/doc"
import { highlightHtml } from "../data/task-highlight"
import { alignText, HIDDEN_MARK, ICON_EMOJI, INDENT, mapCaret, parseText, planTree, printTree, reconcileIds, type TreePlan } from "../data/task-text"
import type { Task } from "../data/types"
import { esc, ibtn } from "./icons"
import type { ViewData } from "./view-state"

// The Text view of the Tasks tab, on the Mac (Q-A 17.8). A plain textarea with a line-number gutter.
// The element lives as long as the app, so a redraw never moves the caret or drops unsaved text.

const SKELETON = `<div class="th"><h2>Tasks</h2><span class="ibg" role="group" aria-label="Tasks view" data-testid="tasks-view">${ibtn("tasks-view", "list", "List", { v: "list", pressed: false, testid: "tasks-view-list", tone: "ac" })}${ibtn("tasks-view", "para", "Text", { v: "text", pressed: true, testid: "tasks-view-text", tone: "ac" })}</span></div>
<div class="text-bar"><span class="text-state" data-testid="text-state" role="status"></span>${ibtn("text-revert", "undo", "Revert", { testid: "text-revert", tone: "warn" })}${ibtn("text-save", "tick", "Save (Cmd+S)", { testid: "text-save", tone: "ok", extra: 'aria-keyshortcuts="Meta+S"' })}</div>
<p class="text-notice" data-testid="text-notice" role="status" hidden>The task tree changed on another device. Your edits stay. Revert loads the new tree. Save applies only the lines that you changed.</p>
<div class="text-frame"><div class="text-gutter" data-testid="text-gutter" aria-hidden="true"></div><div class="text-code"><div class="text-hl" aria-hidden="true"><div class="text-hl-in" data-testid="text-hl"></div></div><textarea class="text-area" data-testid="text-area" spellcheck="false" wrap="off" autocomplete="off" autocapitalize="off" aria-label="Task tree as text"></textarea></div></div>
<ul class="text-errors" data-testid="text-errors" aria-live="polite"></ul>
<div class="text-summary" data-testid="text-summary" role="alertdialog" aria-label="Save summary" hidden></div>
<p class="hint text-help">One task per line: name <b class="hl-bar">|</b> <b class="hl-pos">+20</b> <b class="hl-bar">|</b> <b class="hl-chain">days</b> or <b class="hl-chain">done 12h</b> <b class="hl-bar">|</b> chain <b class="hl-pos">+5</b> <b class="hl-bar">|</b> break <b class="hl-neg">-20</b> <b class="hl-bar">|</b> <b class="hl-goal">goal 600</b> <b class="hl-tag">#tag</b> <b class="hl-hidden">${HIDDEN_MARK}</b>. Two spaces make a child. The first emoji is the icon. Tab indents. ${ibtn("text-icons", "spark", "Show icons", { testid: "text-icons-toggle", tone: "pu", expanded: false })}</p>
<p class="hint text-icons" data-testid="text-icons" hidden>${Object.values(ICON_EMOJI).join(" ")}</p>`

const q = <T extends Element>(root: Element, selector: string): T => root.querySelector(selector) as T

export class TextEditor {
  readonly root = document.createElement("section")
  private readonly area: HTMLTextAreaElement
  private readonly gutter: HTMLElement
  private readonly layer: HTMLElement
  private base: Task[] = []
  private baseText = ""
  private loaded = false
  private lines: string[] = [""]
  private ids: (string | null)[] = [null]
  private readonly grave = new Map<string, string>()
  private plan: TreePlan | null = null
  private changedOutside = false
  private lastLine = -1

  constructor(private readonly store: Store, private readonly saved: (message: string) => void) {
    this.root.className = "text-view"
    this.root.innerHTML = SKELETON
    this.area = q(this.root, ".text-area")
    this.gutter = q(this.root, ".text-gutter")
    this.layer = q(this.root, ".text-hl-in")
    this.area.addEventListener("input", () => this.onInput())
    this.area.addEventListener("keydown", (e) => this.onKey(e))
    this.area.addEventListener("scroll", () => this.follow())
    // Align the bars when the caret leaves a line, never while the user types in it (Q-A 26.7).
    for (const type of ["keyup", "mouseup"]) this.area.addEventListener(type, (e) => this.track(e))
    this.area.addEventListener("blur", () => this.tidy(false))
    this.root.addEventListener("click", (e) => {
      const act = (e.target as Element).closest<HTMLElement>("[data-act]")?.dataset["act"]
      if (act === "text-save") this.requestSave()
      else if (act === "text-revert") this.revert()
      else if (act === "text-back") { this.plan = null; this.update(); this.area.focus() }
      else if (act === "text-confirm") this.confirm()
      else if (act === "text-icons") {
        const list = q<HTMLElement>(this.root, ".text-icons")
        list.hidden = !list.hidden
        const button = q<HTMLElement>(this.root, '[data-act="text-icons"]')
        button.setAttribute("aria-expanded", String(!list.hidden))
        const label = list.hidden ? "Show icons" : "Hide icons"
        button.title = label
        button.setAttribute("aria-label", label)
      }
    })
  }

  get dirty(): boolean { return this.area.value !== this.baseText }
  get hasErrors(): boolean { return parseText(this.area.value).errors.length > 0 }

  // Called at each redraw of the Tasks tab in Text mode.
  sync(v: ViewData): void {
    const printed = printTree(v.s.tasks).lines.join("\n")
    if (!this.loaded || (!this.dirty && printed !== this.baseText)) this.load(v.s.tasks)
    // Unsaved edits are never replaced by a change from sync. The user chooses Revert or Save.
    else this.changedOutside = this.dirty && printed !== this.baseText
    this.update()
  }

  focus(): void { this.area.focus({ preventScroll: true }) }

  private load(tasks: Task[]): void {
    const print = printTree(tasks)
    this.base = structuredClone(tasks)
    this.baseText = print.lines.join("\n")
    this.area.value = this.baseText
    this.lines = this.baseText.split("\n")
    this.ids = print.ids.length ? print.ids : [null]
    this.grave.clear()
    this.plan = null
    this.changedOutside = false
    this.loaded = true
  }

  private revert(): void {
    this.load(snapshot(this.store.doc).tasks)
    this.update()
    this.area.focus({ preventScroll: true })
  }

  private onInput(): void {
    const next = this.area.value.split("\n")
    this.ids = reconcileIds(this.lines, this.ids, next, this.grave)
    this.lines = next
    this.plan = null
    this.update()
  }

  private lineOf(pos: number): number { return this.area.value.slice(0, pos).split("\n").length - 1 }

  private track(e: Event): void {
    if ((e as KeyboardEvent).isComposing) return
    const a = this.area
    const line = this.lineOf(a.selectionEnd)
    const left = this.lastLine >= 0 && line !== this.lastLine
    this.lastLine = line
    if (left && a.selectionStart === a.selectionEnd) this.tidy(true)
  }

  // Align the columns. Spaces change, the text stays. The caret keeps its place.
  private tidy(refocus: boolean): void {
    const a = this.area
    const before = a.value
    const after = alignText(before)
    if (after === before) return
    const [s, end] = [a.selectionStart, a.selectionEnd]
    let head = 0
    while (head < before.length && before[head] === after[head]) head++
    let tail = 0
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
    const text = after.slice(head, after.length - tail)
    const [ns, ne] = [mapCaret(before, after, s), mapCaret(before, after, end)]
    if (refocus) this.replace(head, before.length - tail, text, ns, ne)
    else {
      a.setRangeText(text, head, before.length - tail, "preserve")
      a.setSelectionRange(ns, ne)
      this.onInput()
    }
    this.lastLine = this.lineOf(a.selectionEnd)
  }

  // The gutter and the color layer move with the textarea.
  private follow(): void {
    this.gutter.scrollTop = this.area.scrollTop
    this.layer.style.transform = `translate(${-this.area.scrollLeft}px, ${-this.area.scrollTop}px)`
  }

  private compute(): TreePlan {
    const s = snapshot(this.store.doc)
    return planTree({ rows: parseText(this.area.value).rows, lines: this.lines, ids: this.ids, base: this.base, current: s.tasks, tags: s.tags, now: Date.now(), newId: randomId })
  }

  // Cmd+S and the Save button: show the summary first.
  requestSave(): void {
    this.tidy(false)
    if (this.hasErrors || !this.dirty || this.plan) return
    const plan = this.compute()
    if (plan.empty) {
      // Only spaces or blank lines changed. Nothing to write: take the text as the new base.
      this.load(snapshot(this.store.doc).tasks)
      this.update()
      return
    }
    this.plan = plan
    this.update()
    q<HTMLElement>(this.root, '[data-act="text-confirm"]').focus({ preventScroll: true })
  }

  private confirm(): void {
    if (!this.plan || this.hasErrors) return
    const plan = this.compute()
    if (this.store.applyTree(plan)) {
      this.load(snapshot(this.store.doc).tasks)
      this.saved(`Saved: ${plan.label}.`)
    }
    this.plan = null
    this.update()
  }

  private update(): void {
    const { errors } = parseText(this.area.value)
    const bad = new Set(errors.map((e) => e.line))
    this.gutter.innerHTML = this.lines.map((_, i) => `<span${bad.has(i + 1) ? ' class="err"' : ""}>${i + 1}</span>`).join("")
    this.layer.innerHTML = highlightHtml(this.area.value)
    this.follow()
    q<HTMLElement>(this.root, ".text-errors").innerHTML = errors.map((e) => `<li data-line="${e.line}"><b>Line ${e.line}</b> ${esc(e.message)}</li>`).join("")
    const state = q<HTMLElement>(this.root, ".text-state")
    state.textContent = errors.length ? `${errors.length} ${errors.length === 1 ? "problem" : "problems"}. Fix them to save.` : this.dirty ? "Unsaved changes" : "Saved"
    state.dataset["state"] = errors.length ? "error" : this.dirty ? "dirty" : "saved"
    q<HTMLButtonElement>(this.root, '[data-act="text-save"]').disabled = errors.length > 0 || !this.dirty || this.plan !== null
    q<HTMLButtonElement>(this.root, '[data-act="text-revert"]').disabled = !this.dirty
    q<HTMLElement>(this.root, ".text-notice").hidden = !this.changedOutside
    const box = q<HTMLElement>(this.root, ".text-summary")
    box.hidden = this.plan === null
    box.innerHTML = this.plan ? summaryHtml(this.plan) : ""
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return
    const a = this.area
    if (e.key === "Escape") { a.blur(); return }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const { selectionStart: s, selectionEnd: end, value } = a
    const lineStart = value.lastIndexOf("\n", s - 1) + 1
    if (e.key === "Enter" && !e.shiftKey) {
      // Enter keeps the indent of the line.
      e.preventDefault()
      const indent = /^ */.exec(value.slice(lineStart, s))?.[0] ?? ""
      this.replace(s, end, `\n${indent}`, s + 1 + indent.length, s + 1 + indent.length)
    } else if (e.key === "Tab") {
      e.preventDefault()
      const last = end > s && value[end - 1] === "\n" ? end - 1 : end
      const stop = value.indexOf("\n", last)
      const lineEnd = stop < 0 ? value.length : stop
      const block = value.slice(lineStart, lineEnd)
      const single = !block.includes("\n")
      const out = block.split("\n").map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, "") : l.trim() || single ? INDENT + l : l)).join("\n")
      if (out === block) return
      const caret = Math.max(lineStart, s + out.length - block.length)
      this.replace(lineStart, lineEnd, out, single && s === end ? caret : lineStart, single && s === end ? caret : lineStart + out.length)
    }
  }

  // execCommand keeps the native Cmd+Z history of the textarea. setRangeText is the fallback.
  private replace(from: number, to: number, text: string, selStart: number, selEnd: number): void {
    const a = this.area
    a.focus({ preventScroll: true })
    a.setSelectionRange(from, to)
    if (!document.execCommand("insertText", false, text)) a.setRangeText(text, from, to, "end")
    a.setSelectionRange(selStart, selEnd)
    this.onInput()
  }
}

function summaryHtml(plan: TreePlan): string {
  const part = (word: string, names: string[]): string => names.length ? `<li><b>${names.length} ${word}</b> <span>${esc(names.slice(0, 6).join(", "))}${names.length > 6 ? ", …" : ""}</span></li>` : ""
  return `<h3>Save these changes?</h3><ul>${part("added", plan.added)}${part("changed", plan.changed)}${part("moved", plan.moved)}${part("archived", plan.archived)}</ul><p class="mu">Points stay. An archived task goes to Archived. One Undo step.</p><div class="text-summary-buttons">${ibtn("text-back", "back", "Back", { testid: "text-back" })}${ibtn("text-confirm", "tick", "Confirm", { testid: "text-confirm", tone: "ok" })}</div>`
}
