import { clampUiScale, loadTheme, loadUiScale, saveTheme, saveUiScale, type ThemeChoice } from "../data/prefs"

// The theme and the UI scale of this device (Setting).
// WHY data-theme on the root: style.css holds both color sets, so a theme
// change is one attribute. System follows the device and changes with it.

const DARK_QUERY = "(prefers-color-scheme: dark)"
const BASE_FONT_PX = 16

export class Look {
  private choice: ThemeChoice = loadTheme()
  private scale = loadUiScale()
  private readonly dark = window.matchMedia(DARK_QUERY)

  constructor() {
    this.dark.addEventListener("change", () => this.paint())
    this.paint()
  }

  get theme(): ThemeChoice {
    return this.choice
  }

  get uiScale(): number {
    return this.scale
  }

  setTheme(choice: ThemeChoice): void {
    this.choice = choice
    saveTheme(choice)
    this.paint()
  }

  setUiScale(scale: number): void {
    this.scale = clampUiScale(scale)
    saveUiScale(this.scale)
    this.paint()
  }

  private paint(): void {
    const name = this.choice === "system" ? (this.dark.matches ? "dark" : "light") : this.choice
    const root = document.documentElement
    root.dataset["theme"] = name
    root.style.colorScheme = name
    // Every size of style.css is in rem, so one value scales the whole app.
    root.style.fontSize = `${BASE_FONT_PX * this.scale}px`
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", name === "dark" ? "#17171b" : "#ffffff")
  }
}
