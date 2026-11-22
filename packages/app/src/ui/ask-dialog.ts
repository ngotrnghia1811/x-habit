// A small yes or no dialog in the page, copied from x-pdf list/ask-dialog.ts.
// WHY not confirm(): the Mac app (Electron, unit P6) has no confirm(), and
// one look on every device is simpler.

import { ic } from "./icons"

// Two small icon buttons: x to cancel and a tick to accept (Q-A 26.2). The old words are the hover tip and the name.
// danger: the tick is red when the action costs something, for example stopping a running timer.
export function askOk(text: string, okLabel: string, danger = false): Promise<boolean> {
  const dialog = document.createElement("dialog")
  dialog.className = "ask-dialog"
  const form = document.createElement("form")
  form.method = "dialog"
  const label = document.createElement("p")
  label.className = "ask-text"
  label.textContent = text
  const buttons = document.createElement("div")
  buttons.className = "ask-buttons"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.className = "ib"
  cancel.dataset["testid"] = "ask-cancel"
  cancel.title = "Cancel"
  cancel.setAttribute("aria-label", "Cancel")
  cancel.innerHTML = ic("x", 16)
  cancel.addEventListener("click", () => dialog.close(""))
  const ok = document.createElement("button")
  ok.type = "submit"
  ok.className = `ib ${danger ? "t-bad" : "t-ok"}`
  ok.dataset["testid"] = "ask-ok"
  ok.value = "ok"
  ok.title = okLabel
  ok.setAttribute("aria-label", okLabel)
  ok.innerHTML = ic("tick", 16)
  buttons.append(cancel, ok)
  form.append(label, buttons)
  dialog.append(form)
  document.body.append(dialog)
  dialog.showModal()
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove()
      resolve(dialog.returnValue === "ok")
    })
  })
}

// The confirm window of Erase forever (Q-A 43.2). It names the task, lists what the erase removes, and has two icon buttons:
// cancel at the left (it has the focus) and a red erase at the right. Esc and a click outside the window cancel.
export function askErase(name: string, lines: { key: string; text: string }[], warning: string): Promise<boolean> {
  const dialog = document.createElement("dialog")
  dialog.className = "ask-dialog erase-dialog"
  dialog.dataset["testid"] = "erase-dialog"
  const form = document.createElement("form")
  form.method = "dialog"
  const title = document.createElement("h2")
  title.className = "erase-title"
  title.dataset["testid"] = "erase-title"
  title.textContent = `Erase "${name}" and all its data?`
  const list = document.createElement("ul")
  list.className = "erase-list"
  list.dataset["testid"] = "erase-counts"
  for (const line of lines) {
    const li = document.createElement("li")
    li.dataset["count"] = line.key
    li.textContent = line.text
    list.append(li)
  }
  const warn = document.createElement("p")
  warn.className = "erase-warn"
  warn.dataset["testid"] = "erase-warning"
  warn.textContent = warning
  const buttons = document.createElement("div")
  buttons.className = "ask-buttons"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.className = "ib"
  cancel.dataset["testid"] = "erase-cancel"
  cancel.title = "Cancel"
  cancel.setAttribute("aria-label", "Cancel")
  cancel.innerHTML = ic("x", 16)
  cancel.addEventListener("click", () => dialog.close(""))
  const ok = document.createElement("button")
  ok.type = "submit"
  ok.className = "ib t-bad solid"
  ok.dataset["testid"] = "erase-ok"
  ok.value = "ok"
  ok.title = "Erase forever"
  ok.setAttribute("aria-label", "Erase forever")
  ok.innerHTML = ic("erase", 16)
  buttons.append(cancel, ok)
  form.append(title, list, warn, buttons)
  dialog.append(form)
  // WHY the box test: the backdrop and the padding of the window both report the window as the target.
  dialog.addEventListener("click", (e) => {
    const box = dialog.getBoundingClientRect()
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close("")
  })
  document.body.append(dialog)
  dialog.showModal()
  cancel.focus()
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove()
      resolve(dialog.returnValue === "ok")
    })
  })
}
