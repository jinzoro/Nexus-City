import { drawCitizen } from '../engine/citizenSprite'
import { COLS, FURNITURE, type Furniture, ROWS, isDoor, isWall, roomAt } from './rooms'
import { type Walker, me, others } from './world'

export interface Camera {
  /** Size of one cell, and the map origin, in canvas pixels. */
  cell: number
  x: number
  y: number
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

function box(ctx: CanvasRenderingContext2D, c: number, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(Math.round(x * c), Math.round(y * c), Math.round((x + w) * c) - Math.round(x * c), Math.round((y + h) * c) - Math.round(y * c))
}

function drawFurniture(ctx: CanvasRenderingContext2D, c: number, item: Furniture) {
  const { x, y, w, h } = item
  const b = (dx: number, dy: number, bw: number, bh: number, color: string) => box(ctx, c, x + dx, y + dy, bw, bh, color)
  switch (item.kind) {
    case 'tree':
      b(0.1, 0.8, 0.8, 0.2, 'rgba(0,0,0,0.3)')
      b(0.4, 0.4, 0.2, 0.55, '#6b4a35')
      b(0, -0.5, 1, 0.9, '#3fa564')
      b(0.15, -0.75, 0.7, 0.5, '#5cc97f')
      break
    case 'fountain':
      b(0, 0.2, w, h - 0.2, '#6f7fb5')
      b(0.3, 0.4, w - 0.6, h - 0.9, '#3f8fd9')
      b(0.6, 0.7, w - 1.2, h - 1.6, '#5fb8f5')
      b(w / 2 - 0.4, h / 2 - 0.9, 0.8, 1.2, '#93a2d6')
      break
    case 'bench':
      b(0, 0.35, w, 0.4, '#a9744f')
      b(0.1, 0.75, 0.2, 0.2, '#6b4a35')
      b(w - 0.3, 0.75, 0.2, 0.2, '#6b4a35')
      break
    case 'lamp':
      b(0.4, -0.6, 0.2, 1.5, '#8391c4')
      b(0.2, -0.9, 0.6, 0.4, '#ffe9a8')
      break
    case 'counter':
      b(0, 0, w, 1, '#8a5a3c')
      b(0, 0, w, 0.45, '#c98a55')
      for (let i = 0.5; i < w; i += 1.5) b(i, 0.05, 0.5, 0.3, '#ffe0b0')
      break
    case 'stool':
      b(0.25, 0.3, 0.5, 0.5, '#c94f4f')
      break
    case 'speaker':
      b(0, -0.6, 1, 1.6, '#1d1330')
      b(0.2, -0.4, 0.6, 0.5, '#ff6fd0')
      b(0.2, 0.3, 0.6, 0.5, '#8d6bff')
      break
    case 'cabinet':
      b(0, -0.6, 1, 1.6, '#172048')
      b(0.15, -0.4, 0.7, 0.6, x % 4 === 3 ? '#66f0ff' : '#ff7ab8')
      b(0.15, 0.4, 0.7, 0.2, '#ffe066')
      break
    case 'pond':
      b(0, 0, w, h, '#3b86c4')
      b(0.3, 0.3, w - 0.6, h - 0.6, '#4fa3e3')
      b(1, 0.9, 0.7, 0.5, '#7ee787')
      break
    case 'desk':
      b(0, 0.2, w, 0.8, '#7f93a8')
      b(0.3, -0.3, 0.9, 0.6, '#0f2a33')
      b(0.4, -0.2, 0.7, 0.4, '#7dffe0')
      break
    case 'stall':
      b(0, 0.2, w, 0.8, '#8a6a3c')
      for (let i = 0; i < w * 2; i++) b(i * 0.5, -0.5, 0.5, 0.6, i % 2 ? '#fff3d6' : '#ff8f5a')
      break
    case 'dance':
      break
  }
}

/** Paint everything that never moves, one time per size. */
export function bakeTown(cell: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(COLS * cell)
  canvas.height = Math.ceil(ROWS * cell)
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const room = roomAt(x, y)
      box(ctx, cell, x, y, 1, 1, room.floor[(x + y) % 2])
      if (isDoor(room, x, y)) box(ctx, cell, x, y, 1, 1, `${room.color}66`)
    }
  }
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!isWall(x, y)) continue
      const { color } = roomAt(x, y)
      // Coloured on top, with a dark face where the wall ends.
      box(ctx, cell, x, y, 1, 1, color)
      if (!isWall(x, y + 1)) box(ctx, cell, x, y + 0.4, 1, 0.6, '#141a36')
    }
  }
  for (const item of FURNITURE) drawFurniture(ctx, cell, item)
  return canvas
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = []
  let current = ''
  for (const word of text.split(/\s+/)) {
    let piece = word
    const joined = current ? `${current} ${piece}` : piece
    if (ctx.measureText(joined).width <= width) {
      current = joined
      continue
    }
    if (current) lines.push(current)
    // Break words that could never fit (links, keyboard mashing).
    while (ctx.measureText(piece).width > width) {
      let cut = piece.length - 1
      while (cut > 1 && ctx.measureText(piece.slice(0, cut)).width > width) cut -= 1
      lines.push(piece.slice(0, cut))
      piece = piece.slice(cut)
    }
    current = piece
  }
  if (current) lines.push(current)
  if (lines.length <= 3) return lines
  return [...lines.slice(0, 2), `${lines[2].slice(0, -1)}…`]
}

/** Height of a person on screen, in canvas pixels. */
export const personSize = (cell: number) => cell * 2

export function drawTown(
  ctx: CanvasRenderingContext2D,
  town: HTMLCanvasElement,
  cam: Camera,
  time: number,
  dpr: number,
  hoverId: string | null,
) {
  const { width, height } = ctx.canvas
  ctx.fillStyle = '#2d3765'
  ctx.fillRect(0, 0, width, height)
  ctx.save()
  ctx.translate(Math.round(cam.x), Math.round(cam.y))
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(town, 0, 0)
  const c = cam.cell

  // The two moving set pieces: the dance floor and the fountain.
  const beat = Math.floor(time * 2)
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 6; x++) {
      const n = (x * 3 + y * 5 + beat) % 4
      box(ctx, c, 21 + x, 4 + y, 1, 1, ['#ff6fd055', '#8d6bff55', '#5fd8ff55', '#ffe06640'][n])
    }
  }
  for (let i = 0; i < 6; i++) {
    const t = (time * 0.8 + i / 6) % 1
    const dx = Math.sin(i * 2.4) * t * 1.3
    box(ctx, c, 23.9 + dx, 14 - Math.sin(t * Math.PI) * 1.3 + t * 0.8, 0.22, 0.22, '#d9f3ff')
  }

  const target = me.path[me.path.length - 1]
  if (target) {
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 2 * dpr
    ctx.beginPath()
    ctx.ellipse(target.x * c, target.y * c, c * (0.5 + Math.sin(time * 6) * 0.1), c * 0.3, 0, 0, Math.PI * 2)
    ctx.stroke()
  }

  const people = [...others.values(), me].sort((a, b) => a.y - b.y)
  const scale = personSize(c) / 16
  const font = Math.max(11, Math.min(15, (c / dpr) * 0.62)) * dpr
  for (const w of people) {
    const x = w.x * c
    const y = (w.y + 0.4) * c
    if (w === me || w.id === hoverId) {
      ctx.fillStyle = w === me ? 'rgba(255,255,255,0.28)' : 'rgba(95,216,255,0.35)'
      ctx.beginPath()
      ctx.ellipse(x, y, c * 0.95, c * 0.45, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    drawCitizen(ctx, w.look, x, y, scale, { facing: w.facing, walking: w.walking, time, shadow: true })
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `600 ${font}px ${FONT}`
  for (const w of people) {
    const label = w === me ? 'You' : w.handle
    const y = (w.y + 0.4) * c + font * 0.95
    const width = ctx.measureText(label).width + 10 * dpr
    ctx.fillStyle = 'rgba(12,16,36,0.72)'
    ctx.beginPath()
    ctx.roundRect(w.x * c - width / 2, y - font * 0.7, width, font * 1.4, 4 * dpr)
    ctx.fill()
    ctx.fillStyle = w === me ? '#ffffff' : '#cfe3ff'
    ctx.fillText(label, w.x * c, y + dpr * 0.5)
  }

  ctx.font = `500 ${font * 1.05}px ${FONT}`
  for (const w of people) if (w.bubble) drawBubble(ctx, w, w.bubble.text, cam, dpr, font * 1.05)
  ctx.restore()
}

function drawBubble(ctx: CanvasRenderingContext2D, w: Walker, text: string, cam: Camera, dpr: number, font: number) {
  const lines = wrap(ctx, text, 170 * dpr)
  const pad = 8 * dpr
  const lineH = font * 1.3
  const width = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2
  const height = lines.length * lineH + pad * 1.4
  const tipY = (w.y + 0.4) * cam.cell - personSize(cam.cell) - 4 * dpr
  // Stay inside the screen even when the speaker is at the edge.
  const minX = -cam.x + 6 * dpr
  const maxX = ctx.canvas.width - cam.x - width - 6 * dpr
  const x = Math.max(minX, Math.min(maxX, w.x * cam.cell - width / 2))
  const y = Math.max(-cam.y + 6 * dpr, tipY - height - 6 * dpr)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, 9 * dpr)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(w.x * cam.cell - 5 * dpr, y + height - dpr)
  ctx.lineTo(w.x * cam.cell + 5 * dpr, y + height - dpr)
  ctx.lineTo(w.x * cam.cell, y + height + 6 * dpr)
  ctx.fill()
  ctx.fillStyle = '#141a36'
  lines.forEach((l, i) => ctx.fillText(l, x + width / 2, y + pad * 0.7 + lineH * (i + 0.5)))
}

