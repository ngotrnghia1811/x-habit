import { addDays, dayStart } from "./derive"
import { dateKey } from "./stats"
import type { Place, TempUnit } from "./types"

// The forecast of Calendar (Q-A 36.7 to 36.10). Pure code: URLs, answers, the 7-day window and the words.
// Weather is not habit data. It is never saved in the Yjs document and it adds no points.

export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
// WHY 1 hour: each device asks at most once an hour (Q-A 36.9).
export const FETCH_GAP_MS = 3_600_000
// A day shows 7 days: today and the next 6 (Q-A 36.10).
export const FORECAST_DAYS = 7
// The rain chance shows only from this value (Q-A 36.7).
export const RAIN_MIN = 30

export interface DayWeather { date: string; code: number; max: number; min: number; rain: number | null }
// The hourly entries wait for their own look. They come in the same request, so no second fetcher is needed.
export interface HourWeather { time: string; date: string; hour: number; code: number; temp: number | null; rain: number | null }
// The saved answer of one device. `fetched` is 0 when there is no answer yet. `tried` is the last request, also a failed one.
export interface Forecast { key: string; fetched: number; tried: number; days: DayWeather[]; hourly: HourWeather[] }

export const placeKey = (place: Place, unit: TempUnit): string => `${place.lat},${place.lon},${unit}`

export function geocodeUrl(name: string): string {
  return `${GEOCODE_URL}?name=${encodeURIComponent(name.trim())}&count=1&language=en&format=json`
}

export function forecastUrl(place: Place, unit: TempUnit): string {
  const q = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    hourly: "weather_code,temperature_2m,precipitation_probability",
    forecast_days: String(FORECAST_DAYS),
    timezone: place.tz,
    temperature_unit: unit === "f" ? "fahrenheit" : "celsius",
  })
  return `${FORECAST_URL}?${q.toString()}`
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
const column = (o: Record<string, unknown>, key: string): unknown[] => (Array.isArray(o[key]) ? (o[key] as unknown[]) : [])

// The first result of the geocoding service. No result, or a result without coordinates, is null.
export function parsePlace(json: unknown): Place | null {
  const results = (json as { results?: unknown } | null)?.results
  const first = Array.isArray(results) ? (results[0] as Record<string, unknown> | undefined) : undefined
  if (!first) return null
  const lat = num(first["latitude"]), lon = num(first["longitude"])
  const name = typeof first["name"] === "string" ? first["name"].trim() : ""
  const tz = typeof first["timezone"] === "string" && first["timezone"] ? first["timezone"] : "auto"
  if (!name || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { name, lat, lon, tz }
}

// The answer of the forecast service. A broken answer is null, so the last good answer stays.
export function parseForecast(json: unknown, key: string, now: number): Forecast | null {
  if (typeof json !== "object" || json === null) return null
  const root = json as Record<string, unknown>
  const d = root["daily"], h = root["hourly"]
  if (typeof d !== "object" || d === null) return null
  const daily = d as Record<string, unknown>
  const days: DayWeather[] = []
  const time = column(daily, "time"), code = column(daily, "weather_code"), max = column(daily, "temperature_2m_max"), min = column(daily, "temperature_2m_min"), rain = column(daily, "precipitation_probability_max")
  time.forEach((date, i) => {
    const c = num(code[i]), hi = num(max[i]), lo = num(min[i])
    if (isDate(date) && c !== null && hi !== null && lo !== null) days.push({ date, code: c, max: hi, min: lo, rain: num(rain[i]) })
  })
  if (!days.length) return null
  const hourly: HourWeather[] = []
  if (typeof h === "object" && h !== null) {
    const hr = h as Record<string, unknown>
    const ht = column(hr, "time"), hc = column(hr, "weather_code"), htemp = column(hr, "temperature_2m"), hrain = column(hr, "precipitation_probability")
    ht.forEach((stamp, i) => {
      const m = typeof stamp === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):\d{2}$/.exec(stamp) : null
      const c = num(hc[i])
      if (m && c !== null) hourly.push({ time: stamp as string, date: m[1]!, hour: Number(m[2]), code: c, temp: num(htemp[i]), rain: num(hrain[i]) })
    })
  }
  return { key, fetched: now, tried: now, days, hourly }
}

// The saved answer in localStorage. A broken record is null.
export function parseCache(value: unknown): Forecast | null {
  if (typeof value !== "object" || value === null) return null
  const r = value as Record<string, unknown>
  if (typeof r["key"] !== "string" || !Array.isArray(r["days"]) || !Array.isArray(r["hourly"])) return null
  const fetched = num(r["fetched"]), tried = num(r["tried"])
  if (fetched === null || tried === null) return null
  const days = (r["days"] as unknown[]).filter((d): d is DayWeather => {
    const o = d as Record<string, unknown> | null
    return !!o && isDate(o["date"]) && num(o["code"]) !== null && num(o["max"]) !== null && num(o["min"]) !== null
  })
  const hourly = (r["hourly"] as unknown[]).filter((x): x is HourWeather => {
    const o = x as Record<string, unknown> | null
    return !!o && typeof o["time"] === "string" && isDate(o["date"]) && num(o["hour"]) !== null && num(o["code"]) !== null
  })
  return { key: r["key"], fetched, tried, days, hourly }
}

// A device asks again for a new place or unit at once. Else it waits one hour after its last request, also a failed one.
export function canRequest(cache: Forecast | null, key: string, now: number): boolean {
  if (!cache || cache.key !== key) return true
  return now - cache.tried >= FETCH_GAP_MS || cache.tried > now
}

// The 7 days from today in local time (Q-A 36.10). Past days and later days show nothing.
export function windowDates(now: number): string[] {
  const today = dayStart(now)
  return Array.from({ length: FORECAST_DAYS }, (_, i) => dateKey(addDays(today, i)))
}

export function windowDays(forecast: Forecast | null, now: number): Map<string, DayWeather> {
  const out = new Map<string, DayWeather>()
  if (!forecast) return out
  const dates = new Set(windowDates(now))
  for (const d of forecast.days) if (dates.has(d.date)) out.set(d.date, d)
  return out
}

// The hourly entries of one local date, in time order.
export function hourlyOf(forecast: Forecast | null, date: string): HourWeather[] {
  return forecast ? forecast.hourly.filter((h) => h.date === date).sort((a, b) => a.hour - b.hour) : []
}

export type WeatherKind = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "thunder"
// WMO weather codes of Open-Meteo, in a small set of icons and words.
const WORDS: Record<number, string> = {
  0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Light showers", 81: "Showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
}

export function weatherKind(code: number): WeatherKind {
  if (code === 0 || code === 1) return "clear"
  if (code === 2) return "partly"
  if (code === 45 || code === 48) return "fog"
  if (code >= 51 && code <= 57) return "drizzle"
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain"
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow"
  if (code >= 95 && code <= 99) return "thunder"
  return "cloudy"
}

export const weatherWords = (code: number): string => WORDS[code] ?? "Cloudy"
export const rainShown = (rain: number | null): rain is number => rain !== null && rain >= RAIN_MIN
export const unitMark = (unit: TempUnit): string => (unit === "f" ? "°F" : "°C")
const deg = (t: number): string => `${Math.round(t)}°`

// What a day cell shows: the icon kind, the high and low, the rain chance from 30%, and the full words for the tip.
export interface DayView { kind: WeatherKind; hi: string; lo: string; rain: number | null; tip: string }
export function dayView(d: DayWeather): DayView {
  const rain = rainShown(d.rain) ? Math.round(d.rain) : null
  const tip = `${weatherWords(d.code)}, high ${deg(d.max)}, low ${deg(d.min)}${rain !== null ? `, rain ${rain}%` : ""}`
  return { kind: weatherKind(d.code), hi: deg(d.max), lo: deg(d.min), rain, tip }
}

// One cell of the hour strip in the selected-day panel of Calendar (Q-A 36.10, Q-A 37.2).
export interface HourCell { hour: number; label: string; kind: WeatherKind; temp: string; rain: number | null; current: boolean; tip: string }

// The hours of one date. Only the 7 days of the window have a strip. Today starts at the current hour.
// Another day shows 00:00 to 23:00. An hour that the service repeats (a clock change) shows once.
// The hour of `now` is local time, like the 7-day window.
export function hourStrip(hourly: readonly HourWeather[], date: string, now: number): HourCell[] {
  if (!windowDates(now).includes(date)) return []
  const today = date === dateKey(now)
  const first = today ? new Date(now).getHours() : 0
  const seen = new Set<number>()
  return hourly
    .filter((h) => h.date === date && h.hour >= first)
    .sort((a, b) => a.hour - b.hour)
    .filter((h) => !seen.has(h.hour) && !!seen.add(h.hour))
    .map((h): HourCell => {
      const label = `${String(h.hour).padStart(2, "0")}:00`
      const rain = rainShown(h.rain) ? Math.round(h.rain) : null
      const temp = h.temp === null ? "–" : deg(h.temp)
      const tip = [label, weatherWords(h.code).toLowerCase(), ...(h.temp === null ? [] : [temp]), ...(rain !== null ? [`rain ${rain}%`] : [])].join(", ")
      return { hour: h.hour, label, kind: weatherKind(h.code), temp, rain, current: today && h.hour === first, tip }
    })
}

// The chip of the Calendar header: "Forecast for <place>, updated 06:00", or "No forecast yet".
export function chipText(place: string, fetched: number): string {
  if (!fetched) return "No forecast yet"
  const t = new Date(fetched)
  return `Forecast for ${place}, updated ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
}
