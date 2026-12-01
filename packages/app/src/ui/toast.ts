import { ic } from "./icons"

// The message at the bottom: a short text and, after an action, an Undo
// button. It stays for 5 seconds (docs/manual.md, One tap).

const SHOW_MS = 5000

export class Toast {
  readonly el = document.createElement("div")
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly onUndo: () => void) {
    this.el.className = "toast"
    this.el.setAttribute("role", "status")
    this.el.dataset["testid"] = "toast"
    document.body.append(this.el)
  }

  show(text: string, withUndo: boolean): void {
    this.el.replaceChildren()
    const span = document.createElement("span")
    span.textContent = text
    this.el.append(span)
    if (withUndo) {
      const b = document.createElement("button")
      b.type = "button"
      b.className = "ib t-ac"
      b.title = "Undo"
      b.setAttribute("aria-label", "Undo")
      b.innerHTML = ic("undo", 16)
      b.dataset["testid"] = "toast-undo"
      b.addEventListener("click", () => {
        this.hide()
        this.onUndo()
      })
      this.el.append(b)
    }
    this.el.classList.add("on")
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.hide(), SHOW_MS)
  }

  hide(): void {
    this.el.classList.remove("on")
  }
}

// The "+20" that floats up from a value button.
export function fly(from: Element, text: string, bad: boolean): void {
  const r = from.getBoundingClientRect()
  const f = document.createElement("span")
  f.className = `fly${bad ? " neg" : " pos"}`
  f.textContent = text
  f.style.left = `${r.left + r.width / 2}px`
  f.style.top = `${r.top - 6}px`
  document.body.append(f)
  setTimeout(() => f.remove(), 900)
}
