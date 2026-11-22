// The inline SVG icon set of docs/mockup.html. One path per icon, drawn with
// the stroke in the current text color.

const circle = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

const PATHS: Record<string, string> = {
  cog: circle(12, 12, 3) + "M10 3h4l.6 2.5 2 .9L19 5l2 3.5-1.8 1.8.2 2.4L22 14l-2 3.5-2.5-.7-2 1.4L15 21h-4l-.7-2.5-2.2-.9L6 19l-2-3.5 1.8-1.8-.2-2.4L3 10l2-3.5 2.5.7 2-1.4z",
  home: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  tasks: "M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5 2.5-2.5M3.5 18l1.5 1.5 2.5-2.5",
  stats: "M4 20V11M10 20V5M16 20v-6M21 20H3",
  calendar: "M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2zM7 3v5M17 3v5M3 10h18M7 14h2M13 14h2M7 17h2",
  set: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" + circle(15, 6, 2) + circle(9, 12, 2) + circle(17, 18, 2),
  undo: "M9 15L4 10l5-5M4 10h11a5 5 0 0 1 0 10h-3",
  redo: "M15 15l5-5-5-5M20 10H9a5 5 0 0 0 0 10h3",
  flame: "M12 3c.5 3 4.5 5 4.5 10a4.5 4.5 0 0 1-9 0c0-2.2 1-3.6 2.2-4.6.1 1.8.9 2.9 2.1 3.3C11 9 11 6 12 3z",
  dumbbell: "M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11",
  run: "M3 12h4l3-7 4 14 3-7h4",
  lotus: "M12 19c-4.5 0-8-2.8-8-6.5 3 0 6 1.8 8 4.5 2-2.7 5-4.5 8-4.5 0 3.7-3.5 6.5-8 6.5zM12 16.5c-1.8-3-1.8-7.5 0-11 1.8 3.5 1.8 8 0 11z",
  sun: circle(12, 12, 4) + "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  book: "M4 19.5V5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2 2 2 0 0 0 2 2h14",
  pen: "M4 20l4.5-1L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5",
  spark: "M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z",
  drop: "M12 3c3.3 4.2 6 7.2 6 11a6 6 0 0 1-12 0c0-3.8 2.7-6.8 6-11z",
  warn: "M12 3.5l9.5 16.5h-19zM12 10v4.5M12 17.2v.3",
  burger: "M4 10.5C4 7 7.6 5 12 5s8 2 8 5.5zM3 14h18M4.5 17h15a2 2 0 0 1-2 2.5h-11a2 2 0 0 1-2-2.5z",
  phone: "M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM11 18h2",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  tag: "M3 12.5V4a1 1 0 0 1 1-1h8.5l8.5 8.5-9 9z" + circle(7.5, 7.5, 1.3),
  bell: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21a2 2 0 0 0 4 0",
  target: circle(12, 12, 9) + circle(12, 12, 5) + circle(12, 12, 1),
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  chev: "M9 6l6 6-6 6",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  more: circle(5, 12, 1) + circle(12, 12, 1) + circle(19, 12, 1),
  hide: "M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a16.8 16.8 0 0 1-3 3.6M6.6 7.6C4.3 9.2 3 12 3 12s4 6 9 6a9 9 0 0 0 4.2-1",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  // A no-entry sign: Erase forever (Q-A 43.2).
  erase: circle(12, 12, 9) + "M7 12h10",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5a3.5 3.5 0 0 0 3.8 4M16 6h3.5a3.5 3.5 0 0 1-3.8 4M12 13v4M8.5 21h7M10 17h4l.5 4h-5z",
  clock: circle(12, 12, 9) + "M12 7v5l3 2",
  x: "M6 6l12 12M18 6L6 18",
  close: "M6 6l12 12M18 6L6 18",
  edit: "M4 20l4.5-1L19 8.5 15.5 5 5 15.5z",
  sync: "M20 8a8 8 0 0 0-14-3L4 7M4 3v4h4M4 16a8 8 0 0 0 14 3l2-2M20 21v-4h-4",
  // One round arrow: reload the app for a new version (Q-A 40.8).
  reload: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5",
  // A shield with a check: "days clean" of a bad task.
  shield: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  restore: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  // Pomodoro (Q-A 15.1): a stopwatch, and the strip buttons.
  timer: circle(12, 13.5, 7.5) + "M12 9.5v4l2.5 1.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.5-1.5",
  pause: "M8.5 5v14M15.5 5v14",
  play: "M7.5 4.5l11.5 7.5-11.5 7.5z",
  skip: "M5 5l9 7-9 7zM18.5 5v14",
  stop: "M6.5 6.5h11v11h-11z",
  // Unit E (Q-A 26.2): the icons of the small buttons.
  tick: "M4.5 12.5l5 5 10-11",
  fit: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  list: "M4 6h16M4 12h16M4 18h16",
  // Calendar Month (a grid of days) and Week (three rows), the two small view icons of the top bar (Q-A 43.3).
  "cal-month": "M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16",
  "cal-week": "M4 4h16v16H4zM4 9.3h16M4 14.7h16",
  table: "M4 5h16v14H4zM4 10h16M4 15h16M10 5v14",
  indent: "M4 5h16M12 10h8M12 14h8M4 19h16M4 9l4 3-4 3",
  outdent: "M4 5h16M12 10h8M12 14h8M4 19h16M8 9l-4 3 4 3",
  para: "M13 4v16M17 4v16M17 4H9.5a4 4 0 0 0 0 8H13",
  back: "M10 6l-6 6 6 6M4 12h16",
  today: circle(12, 12, 8) + circle(12, 12, 2.5),
  open: "M7 17L17 7M9 7h8v8",
  down: "M6 9l6 6 6-6",
  round: "M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  // The weather of Calendar (Q-A 36.7): one icon for each kind of WMO weather code.
  "wx-clear": circle(12, 12, 4.5) + "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  "wx-partly": circle(8, 8, 3) + "M8 2.5v1M2.5 8h1M4 4l.7.7M12 4l-.7.7M9.5 20.5h8a3.6 3.6 0 0 0 .5-7.1 4.8 4.8 0 0 0-9.2 1.2 3.1 3.1 0 0 0 .7 5.9z",
  "wx-cloudy": "M7 19h10a4 4 0 0 0 .7-7.9A5.6 5.6 0 0 0 6.9 9.8 4.6 4.6 0 0 0 7 19z",
  "wx-fog": "M5 7h14M3 11h18M5 15h14M8 19h8",
  "wx-drizzle": "M7.5 14h9a3.5 3.5 0 0 0 .6-6.9A5 5 0 0 0 7.8 6.4 3.4 3.4 0 0 0 7.5 14zM8 17.5V19M12 17.5V19M16 17.5V19",
  "wx-rain": "M7.5 14h9a3.5 3.5 0 0 0 .6-6.9A5 5 0 0 0 7.8 6.4 3.4 3.4 0 0 0 7.5 14zM8.5 17l-1 3.5M12.5 17l-1 3.5M16.5 17l-1 3.5",
  "wx-snow": "M7.5 14h9a3.5 3.5 0 0 0 .6-6.9A5 5 0 0 0 7.8 6.4 3.4 3.4 0 0 0 7.5 14zM8 17.5h.01M12 17.5h.01M16 17.5h.01M10 20.5h.01M14 20.5h.01",
  "wx-thunder": "M7.5 14h9a3.5 3.5 0 0 0 .6-6.9A5 5 0 0 0 7.8 6.4 3.4 3.4 0 0 0 7.5 14zM12.5 14.5l-2.2 3.2h3.4l-2.2 3.3",
  // Pending panel: float over the window, and dock at the right edge (Q-A 17.6).
  float: "M9 3h12v12h-4M3 9h12v12H3z",
  dock: "M4 12h11M11 8l4 4-4 4M20 4v16",
}

// The small icon button of unit E (Q-A 26.2, Q-A 26.3). The label is the hover tip and the accessible name.
// tone: ok (green), bad (red), ac (accent), warn (amber), info (teal), pu (purple). No tone: plain.
export interface IbOpts {
  tone?: string
  id?: string
  v?: string
  testid?: string
  disabled?: boolean
  pressed?: boolean
  expanded?: boolean
  cls?: string
  type?: "button" | "submit"
  extra?: string
}
export function ibtn(act: string, icon: string, label: string, o: IbOpts = {}): string {
  const attrs = [
    `type="${o.type ?? "button"}"`,
    `class="ib${o.tone ? ` t-${o.tone}` : ""}${o.cls ? ` ${o.cls}` : ""}"`,
    act ? `data-act="${act}"` : "",
    o.id !== undefined ? `data-id="${esc(o.id)}"` : "",
    o.v !== undefined ? `data-v="${esc(o.v)}"` : "",
    o.testid ? `data-testid="${o.testid}"` : "",
    `title="${esc(label)}"`,
    `aria-label="${esc(label)}"`,
    o.pressed !== undefined ? `aria-pressed="${o.pressed}"` : "",
    o.expanded !== undefined ? `aria-expanded="${o.expanded}"` : "",
    o.disabled ? "disabled" : "",
    o.extra ?? "",
  ].filter(Boolean).join(" ")
  return `<button ${attrs}>${ic(icon, 16)}</button>`
}

export function ic(name: string, size = 20): string {
  const d = PATHS[name] ?? PATHS["spark"] ?? ""
  // WHY rem: the icons follow the UI scale of Setting like the text.
  const rem = `${size / 16}rem`
  return `<svg class="ic" viewBox="0 0 24 24" style="width:${rem};height:${rem}" aria-hidden="true"><path d="${d}"/></svg>`
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c)
}
