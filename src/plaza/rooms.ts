/**
 * The town: one small map you can see all at once. Every place is a chat room,
 * and rooms have no roofs or towers, so nothing is ever hidden.
 */
export const COLS = 48
export const ROWS = 30

export interface Point {
  x: number
  y: number
}

export interface Room {
  id: string
  name: string
  topic: string
  color: string
  floor: [string, string]
  /** Outer rectangle including walls; the plaza is everything else. */
  rect: { x: number; y: number; w: number; h: number } | null
  /** Which wall the doorway is in. */
  door: 'top' | 'bottom' | null
}

const top = (x: number) => ({ x, y: 2, w: 12, h: 9 })
const bottom = (x: number) => ({ x, y: 20, w: 12, h: 9 })

export const ROOMS: Room[] = [
  { id: 'plaza', name: 'Plaza', topic: 'Say hi, meet everyone', color: '#5fd8ff', floor: ['#2b3560', '#303b69'], rect: null, door: null },
  { id: 'noodles', name: 'Noodle Bar', topic: 'Small talk', color: '#ffb347', floor: ['#5a3a34', '#63413a'], rect: top(2), door: 'bottom' },
  { id: 'club', name: 'Club', topic: 'Music', color: '#ff6fd0', floor: ['#4a2a5c', '#533068'], rect: top(18), door: 'bottom' },
  { id: 'arcade', name: 'Arcade', topic: 'Games', color: '#7aa2ff', floor: ['#2b3c78', '#314487'], rect: top(34), door: 'bottom' },
  { id: 'garden', name: 'Garden', topic: 'Quiet chat', color: '#7ee787', floor: ['#2c5a44', '#31644b'], rect: bottom(2), door: 'top' },
  { id: 'lab', name: 'Lab', topic: 'Tech and projects', color: '#4fe3c1', floor: ['#26505c', '#2a5966'], rect: bottom(18), door: 'top' },
  { id: 'market', name: 'Market', topic: 'Share cool finds', color: '#ffe066', floor: ['#5a4a2e', '#645333'], rect: bottom(34), door: 'top' },
]

/** Room ids share the `building_id` column with the big city's towers. */
export const channelOf = (roomId: string) => `room:${roomId}`
export const roomOfChannel = (channel: string | null) => ROOMS.find((r) => channelOf(r.id) === channel) ?? null

export type FurnitureKind = 'fountain' | 'tree' | 'bench' | 'counter' | 'stool' | 'speaker' | 'dance' | 'cabinet' | 'pond' | 'desk' | 'stall' | 'lamp'
export interface Furniture {
  kind: FurnitureKind
  x: number
  y: number
  w: number
  h: number
}

const f = (kind: FurnitureKind, x: number, y: number, w = 1, h = 1): Furniture => ({ kind, x, y, w, h })

export const FURNITURE: Furniture[] = [
  f('fountain', 22, 13, 4, 4),
  f('tree', 16, 12), f('tree', 31, 12), f('tree', 16, 17), f('tree', 31, 17),
  f('bench', 18, 13, 2), f('bench', 28, 16, 2), f('lamp', 1, 15), f('lamp', 46, 15),
  f('tree', 4, 14), f('tree', 43, 14), f('bench', 7, 15, 2), f('bench', 39, 15, 2),
  f('counter', 4, 4, 8), f('stool', 5, 6), f('stool', 7, 6), f('stool', 9, 6), f('stool', 11, 6),
  f('speaker', 19, 3), f('speaker', 28, 3), f('dance', 21, 4, 6, 4),
  f('cabinet', 35, 3), f('cabinet', 37, 3), f('cabinet', 39, 3), f('cabinet', 41, 3), f('cabinet', 43, 3),
  f('tree', 3, 27), f('tree', 12, 27), f('tree', 12, 22), f('pond', 5, 24, 4, 3),
  f('desk', 20, 23, 2), f('desk', 26, 23, 2), f('desk', 20, 26, 2), f('desk', 26, 26, 2),
  f('stall', 36, 23, 2), f('stall', 42, 23, 2), f('stall', 39, 26, 2),
]

const inRect = (r: NonNullable<Room['rect']>, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h

export function roomAt(x: number, y: number): Room {
  return ROOMS.find((r) => r.rect && inRect(r.rect, Math.floor(x), Math.floor(y))) ?? ROOMS[0]
}

/** Is this wall cell part of the doorway? */
export function isDoor(room: Room, x: number, y: number) {
  if (!room.rect || !room.door) return false
  const { x: rx, y: ry, w, h } = room.rect
  const row = room.door === 'top' ? ry : ry + h - 1
  const mid = rx + w / 2
  return y === row && x >= mid - 2 && x < mid + 2
}

export function isWall(x: number, y: number) {
  const room = roomAt(x, y)
  if (!room.rect) return false
  const { x: rx, y: ry, w, h } = room.rect
  const edge = x === rx || x === rx + w - 1 || y === ry || y === ry + h - 1
  return edge && !isDoor(room, x, y)
}

const BLOCKED = new Uint8Array(COLS * ROWS)
for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (isWall(x, y)) BLOCKED[y * COLS + x] = 1
for (const item of FURNITURE) {
  if (item.kind === 'dance' || item.kind === 'stool') continue
  for (let y = item.y; y < item.y + item.h; y++) for (let x = item.x; x < item.x + item.w; x++) BLOCKED[y * COLS + x] = 1
}

export function walkable(x: number, y: number) {
  const cx = Math.floor(x)
  const cy = Math.floor(y)
  return cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS && BLOCKED[cy * COLS + cx] === 0
}

/** Closest open cell centre to any point, so every click leads somewhere. */
export function nearestOpen(x: number, y: number): Point {
  let best: Point = { x: 24.5, y: 18.5 }
  let bestDist = Infinity
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (BLOCKED[cy * COLS + cx]) continue
      const dist = Math.hypot(cx + 0.5 - x, cy + 0.5 - y)
      if (dist < bestDist) {
        bestDist = dist
        best = { x: cx + 0.5, y: cy + 0.5 }
      }
    }
  }
  return best
}

/** A free standing spot in a room, spread out so people do not stack up. */
export function spotIn(room: Room, taken: Point[] = []): Point {
  const area = room.rect
    ? { x: room.rect.x + 1, y: room.rect.y + 1, w: room.rect.w - 2, h: room.rect.h - 2 }
    : { x: 17, y: 12, w: 14, h: 7 }
  const open: Point[] = []
  for (let y = area.y; y < area.y + area.h; y++) {
    for (let x = area.x; x < area.x + area.w; x++) if (walkable(x, y)) open.push({ x: x + 0.5, y: y + 0.5 })
  }
  const roomy = open.filter((p) => taken.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= 1.6))
  const pool = roomy.length ? roomy : open
  return pool[Math.floor(Math.random() * pool.length)]
}

/** Breadth-first walk over the open cells, 8 ways, without cutting corners. */
export function findRoute(from: Point, to: Point): Point[] {
  const goal = nearestOpen(to.x, to.y)
  const origin = walkable(from.x, from.y) ? from : nearestOpen(from.x, from.y)
  const start = Math.floor(origin.y) * COLS + Math.floor(origin.x)
  const end = Math.floor(goal.y) * COLS + Math.floor(goal.x)
  const end2 = walkable(to.x, to.y) ? { x: to.x, y: to.y } : goal
  if (start === end) return [end2]
  const came = new Int32Array(COLS * ROWS).fill(-1)
  came[start] = start
  const queue = [start]
  for (let i = 0; i < queue.length && came[end] === -1; i++) {
    const cx = queue[i] % COLS
    const cy = Math.floor(queue[i] / COLS)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = cx + dx
      const ny = cy + dy
      if (!walkable(nx, ny) || (dx && dy && (!walkable(nx, cy) || !walkable(cx, ny)))) continue
      const next = ny * COLS + nx
      if (came[next] !== -1) continue
      came[next] = queue[i]
      queue.push(next)
    }
  }
  if (came[end] === -1) return []
  const path: Point[] = []
  for (let c = end; c !== start; c = came[c]) path.push({ x: (c % COLS) + 0.5, y: Math.floor(c / COLS) + 0.5 })
  path.reverse()
  path[path.length - 1] = end2
  return path
}
