// The one Yjs room of the hub. Its name is DOC_NAME of
// packages/app/src/data/doc.ts.
//
// WHY one fixed name: the room name becomes a file name in the hub data
// folder. One exact name keeps every other name, and every path trick, out.

export const ROOM_NAME = "x-habit"

export function isRoomName(name: string): boolean {
  return name === ROOM_NAME
}
