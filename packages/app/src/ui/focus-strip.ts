import { clockText, phaseName, timeLeft } from "../data/focus"
import type { Settings, Task, Timer } from "../data/types"
import { esc, ic } from "./icons"

// The focus strip under the Main header while a timer runs (Q-A 15.1).
// The 1-second tick calls updateStrip, which changes only the digits and the ring.

export function taskPath(byId: ReadonlyMap<string, Task>, id: string): string {
  const names: string[] = []
  let t = byId.get(id)
  for (let i = 0; t && i < 2; i++) {
    names.unshift(t.name)
    t = t.parentId ? byId.get(t.parentId) : undefined
  }
  return names.join(" \u203a ") || "Deleted task"
}

const done = (t: Timer, now: number): number => (t.length > 0 ? Math.min(100, Math.max(0, ((t.length - timeLeft(t, now)) / t.length) * 100)) : 0)

export function focusStrip(t: Timer | null, byId: ReadonlyMap<string, Task>, s: Settings, now: number): string {
  if (!t) return ""
  const focus = t.phase === "focus"
  const phase = phaseName(t, s.longEvery)
  const task = esc(taskPath(byId, t.taskId))
  const state = t.status === "paused" ? '<em class="focus-state">Paused</em>' : t.status === "waiting" ? '<em class="focus-state">Ready</em>' : ""
  const go = t.status === "waiting"
    ? `<button class="ib t-ok focus-btn focus-go" data-act="focus-resume" data-testid="focus-go" aria-label="Start ${focus ? "focus" : "break"}" title="Start ${focus ? "focus" : "break"}">${ic("play", 18)}</button>`
    : t.status === "paused"
      ? `<button class="ib t-ok focus-btn" data-act="focus-resume" data-testid="focus-resume" aria-label="Resume" title="Resume">${ic("play", 18)}</button>`
      : `<button class="ib t-warn focus-btn" data-act="focus-pause" data-testid="focus-pause" aria-label="Pause" title="Pause">${ic("pause", 18)}</button>`
  const skip = t.status === "waiting" ? "" : `<button class="ib t-info focus-btn focus-skip" data-act="focus-skip" data-testid="focus-skip" aria-label="Skip" title="Skip">${ic("skip", 18)}</button>`
  return `<section class="focus-strip ${focus ? "is-focus" : "is-break"}" data-testid="focus-strip" data-status="${t.status}" data-phase="${t.phase}" aria-label="Pomodoro timer">
<svg class="focus-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.5"></circle><circle class="focus-ring-done" cx="18" cy="18" r="15.5" pathLength="100" style="stroke-dashoffset:${(100 - done(t, now)).toFixed(2)}"></circle></svg>
<b class="focus-time" data-testid="focus-time" role="timer">${clockText(timeLeft(t, now))}</b>
<span class="focus-what"><span class="focus-phase">${phase}${state}</span><span class="focus-sep" aria-hidden="true"> \u00b7 </span><span class="focus-task" data-testid="focus-task" title="${task}">${task}</span></span>
<span class="focus-buttons">${go}${skip}<button class="ib t-bad focus-btn" data-act="focus-stop" data-testid="focus-stop" aria-label="Stop" title="Stop">${ic("stop", 18)}</button></span>
</section>`
}

// Changes only text and one style, so scroll, focus and open forms stay.
export function updateStrip(root: ParentNode, t: Timer | null, now: number): void {
  if (!t) return
  const time = root.querySelector<HTMLElement>('[data-testid="focus-time"]')
  const text = clockText(timeLeft(t, now))
  if (time && time.textContent !== text) time.textContent = text
  const ring = root.querySelector<SVGElement>(".focus-ring-done")
  if (ring) ring.style.strokeDashoffset = (100 - done(t, now)).toFixed(2)
}

// A short beep with Web Audio. No audio file. A browser allows sound only
// after a gesture, so the app calls wakeAudio on each click.
let audio: AudioContext | null = null
let beepCount = 0

export function wakeAudio(): void {
  try {
    audio ??= new AudioContext()
    if (audio.state === "suspended") void audio.resume()
  } catch {
    audio = null
  }
}

export function beep(): void {
  beepCount++
  try {
    audio ??= new AudioContext()
    const at = audio.currentTime
    for (const [start, freq] of [[0, 880], [0.25, 1175]] as const) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, at + start)
      gain.gain.exponentialRampToValueAtTime(0.25, at + start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + start + 0.2)
      osc.connect(gain).connect(audio.destination)
      osc.start(at + start)
      osc.stop(at + start + 0.22)
    }
  } catch {
    // No sound device: the bottom message still shows.
  }
}

export const focusBeeps = (): number => beepCount
