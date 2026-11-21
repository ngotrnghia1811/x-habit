// The alert that the page sends to the main process (Q-A 5.3).
export interface AlertPayload { title: string; body: string; tag: string }

const LIMIT = 300

// The page is not trusted. Accept two short strings and a tag, nothing else.
export function cleanAlert(value: unknown): AlertPayload | null {
  if (typeof value !== "object" || value === null) return null
  const { title, body, tag } = value as Record<string, unknown>
  if (typeof title !== "string" || !title.trim() || typeof body !== "string" || typeof tag !== "string") return null
  return { title: title.slice(0, LIMIT), body: body.slice(0, LIMIT), tag: tag.slice(0, LIMIT) }
}
