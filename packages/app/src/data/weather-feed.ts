import { readJson, writeJson } from "./prefs"
import { canRequest, forecastUrl, geocodeUrl, parseCache, parseForecast, parsePlace, placeKey, windowDays, type DayWeather, type Forecast, type HourWeather } from "./weather"
import type { Place, Settings, TempUnit } from "./types"

// The forecast of this device (Q-A 36.9). It asks Open-Meteo itself, at most once an hour, and keeps the last answer
// in localStorage with its time. Weather is not habit data: nothing here goes into the Yjs document.
export const WEATHER_KEY = "x-habit.weather"
const TIMEOUT_MS = 15_000

export type Fetcher = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>

// What Calendar draws: the days of the 7-day window, the time of the answer and the place name.
// `hourly` holds the saved hours of the same answer. The hour strip reads them (Q-A 37.2). No second request.
export interface WeatherView { days: Map<string, DayWeather>; place: string; fetched: number; unit: TempUnit; hourly?: readonly HourWeather[] }

export const defaultFetcher: Fetcher = (url) => fetch(url, typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? { signal: AbortSignal.timeout(TIMEOUT_MS) } : undefined)

export class WeatherFeed {
  private cache: Forecast | null
  private wanted = ""
  private busy = new Set<string>()
  // Rebuilt from the saved settings on each sync.
  private place: Place | null = null
  private unit: TempUnit = "c"
  private on = false

  constructor(private readonly fetcher: Fetcher, private readonly changed: () => void, private readonly clock: () => number = Date.now) {
    this.cache = parseCache(readJson(WEATHER_KEY))
  }

  // Called from each render. It starts a request only when this device must ask: a new place or unit, or one hour after its last request.
  // With the weather off, or with no place, nothing is asked and nothing shows.
  sync(s: Pick<Settings, "weatherOn" | "place" | "tempUnit">): void {
    this.on = s.weatherOn && s.place !== null
    this.place = s.place
    this.unit = s.tempUnit
    if (!this.on || !this.place) return
    const key = placeKey(this.place, this.unit)
    this.wanted = key
    if (this.busy.has(key) || !canRequest(this.cache, key, this.clock())) return
    void this.request(this.place, this.unit, key)
  }

  // Back online after a failed request: ask again now instead of waiting an hour.
  retry(): void {
    if (!this.on || !this.place) return
    const key = placeKey(this.place, this.unit)
    if (this.cache && this.cache.key === key) {
      // The last request worked: wait for the hour.
      if (this.cache.tried <= this.cache.fetched) return
      this.cache = { ...this.cache, tried: 0 }
    }
    this.sync({ weatherOn: true, place: this.place, tempUnit: this.unit })
  }

  private async request(place: Place, unit: TempUnit, key: string): Promise<void> {
    this.busy.add(key)
    const now = this.clock()
    let next: Forecast | null = null
    try {
      const response = await this.fetcher(forecastUrl(place, unit))
      if (response.ok) next = parseForecast(await response.json(), key, this.clock())
    } catch {
      // Offline or an error: the last answer stays.
    }
    this.busy.delete(key)
    // The user changed the place or the unit while the request ran. The answer is for another key, so drop it.
    if (key !== this.wanted) return
    if (next) this.cache = next
    else if (this.cache && this.cache.key === key) this.cache = { ...this.cache, tried: now }
    else this.cache = { key, fetched: 0, tried: now, days: [], hourly: [] }
    writeJson(WEATHER_KEY, this.cache)
    this.changed()
  }

  // The view for the Calendar. Null when the weather is off. An answer for another place or unit never shows.
  view(): WeatherView | null {
    if (!this.on || !this.place) return null
    const key = placeKey(this.place, this.unit)
    const hit = this.cache && this.cache.key === key ? this.cache : null
    return { days: windowDays(hit, this.clock()), place: this.place.name, fetched: hit?.fetched ?? 0, unit: this.unit, hourly: hit?.hourly ?? [] }
  }

  // The saved answer for the current place, for the hourly look that comes later.
  forecast(): Forecast | null {
    if (!this.place) return null
    const key = placeKey(this.place, this.unit)
    return this.cache && this.cache.key === key ? this.cache : null
  }
}

// The Settings field Place (Q-A 36.8). The first result of the geocoding service, or null for "Place not found".
// A network error throws, so Settings can say that the lookup failed.
export async function lookupPlace(name: string, fetcher: Fetcher = defaultFetcher): Promise<Place | null> {
  const response = await fetcher(geocodeUrl(name))
  if (!response.ok) throw new Error("The place lookup failed")
  return parsePlace(await response.json())
}
