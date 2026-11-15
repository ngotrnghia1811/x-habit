// A small yes or no dialog in the page, copied from x-pdf list/ask-dialog.ts.
// WHY not confirm(): the Mac app (Electron, unit P6) has no confirm(), and
// one look on every device is simpler.

export function askOk(text: string, okLabel: string): Promise<boolean> {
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
  cancel.className = "btn ghost"
  cancel.dataset["testid"] = "ask-cancel"
  cancel.textContent = "Cancel"
  cancel.addEventListener("click", () => dialog.close(""))
  const ok = document.createElement("button")
  ok.type = "submit"
  ok.className = "btn"
  ok.dataset["testid"] = "ask-ok"
  ok.value = "ok"
  ok.textContent = okLabel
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
