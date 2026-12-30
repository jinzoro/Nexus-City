/**
 * Street-level pathfinding over the building occupancy mask.
 * `mask[y * size + x] === 1` means the cell is covered by a building.
 */
import { WORLD_SIZE } from '../data/city'

export interface Cell {
  x: number
  y: number
}

const SIZE = WORLD_SIZE
const CELLS = SIZE * SIZE

export function isWalkable(x: number, y: number, mask: Uint8Array): boolean {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return false
  return mask[Math.floor(y) * SIZE + Math.floor(x)] !== 1
}

/** Octile distance: exact cost of an unobstructed 8-way walk. */
function heuristic(ax: number, ay: number, bx: number, by: number) {
  const dx = Math.abs(ax - bx)
  const dy = Math.abs(ay - by)
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
}

/** Binary min-heap of cell indices ordered by `score`. */
class CellHeap {
  private items: number[] = []
  constructor(private score: Float64Array) {}

  get size() {
    return this.items.length
  }

  push(cell: number) {
    const { items, score } = this
    let i = items.length
    items.push(cell)
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (score[items[parent]] <= score[cell]) break
      items[i] = items[parent]
      i = parent
    }
    items[i] = cell
  }

  pop(): number {
    const { items, score } = this
    const top = items[0]
    const last = items.pop() as number
    if (items.length) {
      let i = 0
      for (;;) {
        let child = i * 2 + 1
        if (child >= items.length) break
        if (child + 1 < items.length && score[items[child + 1]] < score[items[child]]) child += 1
        if (score[items[child]] >= score[last]) break
        items[i] = items[child]
        i = child
      }
      items[i] = last
    }
    return top
  }
}

/**
 * A* between two cells, both ends included. Returns `[]` when unreachable.
 * Diagonal steps are only taken when both neighbouring cells are open, so a
 * route never clips the corner of a building.
 */
export function findPath(sx: number, sy: number, tx: number, ty: number, mask: Uint8Array): Cell[] {
  const startX = Math.floor(sx)
  const startY = Math.floor(sy)
  const goalX = Math.floor(tx)
  const goalY = Math.floor(ty)
  if (startX < 0 || startY < 0 || startX >= SIZE || startY >= SIZE) return []
  if (!isWalkable(goalX, goalY, mask)) return []

  const g = new Float64Array(CELLS).fill(Infinity)
  const f = new Float64Array(CELLS).fill(Infinity)
  const parent = new Int32Array(CELLS).fill(-1)
  const closed = new Uint8Array(CELLS)
  const open = new CellHeap(f)
  const start = startY * SIZE + startX
  const goal = goalY * SIZE + goalX
  g[start] = 0
  f[start] = heuristic(startX, startY, goalX, goalY)
  open.push(start)

  while (open.size) {
    const current = open.pop()
    if (closed[current]) continue
    if (current === goal) {
      const path: Cell[] = []
      for (let c = current; c !== -1; c = parent[c]) path.push({ x: c % SIZE, y: Math.floor(c / SIZE) })
      return path.reverse()
    }
    closed[current] = 1
    const cx = current % SIZE
    const cy = Math.floor(current / SIZE)
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = cx + dx
        const ny = cy + dy
        if (!isWalkable(nx, ny, mask)) continue
        const diagonal = dx !== 0 && dy !== 0
        if (diagonal && (!isWalkable(nx, cy, mask) || !isWalkable(cx, ny, mask))) continue
        const next = ny * SIZE + nx
        if (closed[next]) continue
        const cost = g[current] + (diagonal ? Math.SQRT2 : 1)
        if (cost >= g[next]) continue
        g[next] = cost
        f[next] = cost + heuristic(nx, ny, goalX, goalY)
        parent[next] = current
        // Stale heap entries are skipped through `closed` when popped.
        open.push(next)
      }
    }
  }
  return []
}

/** Closest open cell to a point, searched ring by ring. */
export function nearestWalkable(cx: number, cy: number, mask: Uint8Array, radius = 18): Cell | null {
  const ox = Math.floor(cx)
  const oy = Math.floor(cy)
  for (let r = 0; r <= radius; r++) {
    let best: Cell | null = null
    let bestDist = Infinity
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        if (!isWalkable(ox + dx, oy + dy, mask)) continue
        const dist = Math.hypot(ox + dx + 0.5 - cx, oy + dy + 0.5 - cy)
        if (dist < bestDist) {
          bestDist = dist
          best = { x: ox + dx, y: oy + dy }
        }
      }
    }
    if (best) return best
  }
  return null
}

/** Open cells touching a rectangular lot (the pavement around a building). */
export function lotEdgeCells(lot: { x: number; y: number; w: number; d: number }, mask: Uint8Array): Cell[] {
  const x0 = Math.floor(lot.x) - 1
  const y0 = Math.floor(lot.y) - 1
  const x1 = Math.ceil(lot.x + lot.w)
  const y1 = Math.ceil(lot.y + lot.d)
  const cells: Cell[] = []
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && y !== y0 && y !== y1) continue
      if (isWalkable(x, y, mask)) cells.push({ x, y })
    }
  }
  return cells
}
