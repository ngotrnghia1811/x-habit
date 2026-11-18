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
