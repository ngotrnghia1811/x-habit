// Numbers with thousands separators (en-US). The minus is the real minus sign.

export function fmt(n: number): string {
  return (n < 0 ? "\u2212" : "") + Math.abs(Math.round(n)).toLocaleString("en-US")
}

// A value with its sign, for example "+20" or "−30".
export function signed(n: number): string {
  return (n < 0 ? "\u2212" : "+") + Math.abs(Math.round(n)).toLocaleString("en-US")
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// "Nov 15"
export function shortDate(time: number): string {
  const d = new Date(time)
  return `${MONTHS[d.getMonth()] ?? ""} ${d.getDate()}`
}
