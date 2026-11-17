import { clampUiScale, DEFAULT_SIZES, loadTheme, loadSizes, saveTheme, saveSizes, type ThemeChoice, type DisplaySizes, type TextSize, type RowSize } from "../data/prefs"

// The theme and the UI scale of this device (Setting).
// WHY data-theme on the root: style.css holds both color sets, so a theme
// change is one attribute. System follows the device and changes with it.

const DARK_QUERY = "(prefers-color-scheme: dark)"
const BASE_FONT_PX = 16

export class Look {
  private choice: ThemeChoice = loadTheme()
  private sizes = loadSizes()
  private readonly dark = window.matchMedia(DARK_QUERY)

  constructor() {
    this.dark.addEventListener("change", () => this.paint())
    this.paint()
  }

  get theme(): ThemeChoice {
    return this.choice
  }

  get uiScale(): number {
    return this.sizes.zoom
  }

  get displaySizes(): DisplaySizes { return { ...this.sizes } }

  setTheme(choice: ThemeChoice): void {
    this.choice = choice
    saveTheme(choice)
    this.paint()
  }

  setUiScale(scale: number): void {
    this.sizes.zoom = clampUiScale(scale)
    saveSizes(this.sizes)
    this.paint()
  }

  setTextSize(size: TextSize): void {
    this.sizes.text = size
    saveSizes(this.sizes)
    this.paint()
  }

  setRowSize(size: RowSize): void {
    this.sizes.rows = size
    saveSizes(this.sizes)
    this.paint()
  }

  resetSizes(): void {
    this.sizes = { ...DEFAULT_SIZES }
    saveSizes(this.sizes)
    this.paint()
  }

  private paint(): void {
    const name = this.choice === "system" ? (this.dark.matches ? "dark" : "light") : this.choice
    const root = document.documentElement
    root.dataset["theme"] = name
    root.style.colorScheme = name
    // Every size of style.css is in rem, so one value scales the whole app.
    root.style.fontSize = `${BASE_FONT_PX * this.sizes.zoom}px`
    root.style.setProperty("--text-scale", String(this.sizes.text === "small" ? 0.9 : this.sizes.text === "large" ? 1.15 : 1))
    root.dataset["rowSize"] = this.sizes.rows
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", name === "dark" ? "#17171b" : "#ffffff")
  }
}
