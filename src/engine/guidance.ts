/**
 * Everything that keeps the player oriented: the see-through window around the
 * citizen, the "you are here" marker, the route on the ground and the beacon
 * over the current contract stop.
 */
import type { Building } from '../types'
import { drawPixelText } from './pixelFont'
import { type View, clamp, polygon, project, rgba, shade } from './renderUtils'

export interface Cutaway {
  x: number
  y: number
  rx: number
  ry: number
}

/** Limit drawing to everything outside the see-through window. */
export function clipOutsideCutaway(ctx: CanvasRenderingContext2D, view: View, cut: Cutaway) {
  ctx.beginPath()
  ctx.rect(0, 0, view.width, view.height)
  ctx.ellipse(cut.x, cut.y, cut.rx, cut.ry, 0, 0, Math.PI * 2)
  ctx.clip('evenodd')
}

/**
 * Inside the window the towers are gone, so their lots are drawn as low
 * plinths: the street reads clearly and it is still obvious what blocks you.
 */
export function drawCutawayLots(ctx: CanvasRenderingContext2D, view: View, cut: Cutaway, buildings: Building[]) {
  ctx.save()
  ctx.beginPath()
  ctx.ellipse(cut.x, cut.y, cut.rx, cut.ry, 0, 0, Math.PI * 2)
  ctx.clip()
  for (const b of buildings) {
    const z = 4
    const a = project(view, b.x, b.y, z)
    const c = project(view, b.x + b.w, b.y, z)
    const d = project(view, b.x + b.w, b.y + b.d, z)
    const e = project(view, b.x, b.y + b.d, z)
    const d0 = project(view, b.x + b.w, b.y + b.d, 0)
    const c0 = project(view, b.x + b.w, b.y, 0)
    const e0 = project(view, b.x, b.y + b.d, 0)
    polygon(ctx, [e, d, d0, e0], b.body[0])
    polygon(ctx, [d, c, c0, d0], b.body[1])
    polygon(ctx, [a, c, d, e], shade(b.body[1], 0.62), rgba(b.neon, 0.6))
  }
  ctx.restore()
  ctx.save()
  ctx.strokeStyle = 'rgba(143,248,255,0.32)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 4])
  ctx.beginPath()
  ctx.ellipse(cut.x, cut.y, cut.rx, cut.ry, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

/** Bobbing chevron above the citizen, so they are findable at any zoom. */
export function drawPlayerMarker(ctx: CanvasRenderingContext2D, view: View, x: number, y: number, color: string) {
  const [px, py] = project(view, x, y, 0.5)
  if (px < -20 || py < -20 || px > view.width + 20 || py > view.height + 40) return
  const zoom = view.camera.zoom
  const lift = (zoom >= 1.35 ? 26 : zoom >= 0.7 ? 22 : 17) + Math.round(Math.sin(view.time * 3.4) * 1.5)
  const top = py - lift
  ctx.save()
  ctx.strokeStyle = rgba(color, 0.55)
  ctx.lineWidth = 1
  const pulse = (view.time * 0.7) % 1
  ctx.globalAlpha = 1 - pulse
  ctx.beginPath()
  ctx.ellipse(px, py + 1, 4 + pulse * 12, 2 + pulse * 6, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = 1
  for (let row = 0; row < 4; row++) {
    ctx.fillStyle = '#05060f'
    ctx.fillRect(px - 4 + row, top + row, 9 - row * 2, 2)
  }
  for (let row = 0; row < 3; row++) {
    ctx.fillStyle = color
    ctx.fillRect(px - 2 + row, top + row, 5 - row * 2, 1)
  }
  if (zoom < 0.9) drawPixelText(ctx, 'YOU', px, top - 9, 1, color, 'center', 'rgba(0,0,0,0.9)')
  ctx.restore()
}

/** Marching dots along the walkable route to the contract stop. */
export function drawRoute(ctx: CanvasRenderingContext2D, view: View, route: Array<{ x: number; y: number }>, color: string) {
  if (route.length < 2 || view.camera.zoom < 0.3) return
  const step = Math.floor(view.time * 5) % 3
  ctx.save()
  for (let i = 0; i < route.length; i++) {
    const [x, y] = project(view, route[i].x, route[i].y, 0.2)
    if (x < -4 || y < -4 || x > view.width + 4 || y > view.height + 4) continue
    const lead = i % 3 === step
    const big = view.camera.zoom >= 0.9 ? 1 : 0
    ctx.fillStyle = 'rgba(3,5,12,0.8)'
    ctx.fillRect(x - 3 - big, y - 1 - big, 7 + big * 2, 3 + big * 2)
    ctx.fillStyle = rgba(color, lead ? 1 : 0.55)
    ctx.fillRect(x - 2 - big, y, 5 + big * 2, 1)
    ctx.fillRect(x - 1 - big, y - 1, 3 + big * 2, 3)
  }
  ctx.restore()
}

/** Beacon over the stop, or an arrow at the screen edge when it is off-screen. */
export function drawBeacon(
  ctx: CanvasRenderingContext2D,
  view: View,
  building: Building,
  color: string,
  label: string,
  cells: number,
) {
  const cx = building.x + building.w / 2
  const cy = building.y + building.d / 2
  const [bx, by] = project(view, cx, cy, 0)
  const [tx, ty] = project(view, cx, cy, building.h + 10)
  const margin = 26
  const visible = tx > margin && tx < view.width - margin && by > margin && ty < view.height - margin
  ctx.save()
  if (visible) {
    const zoom = view.camera.zoom
    const pulse = 0.55 + Math.sin(view.time * 4) * 0.25
    const topY = Math.max(ty, view.height * 0.16 + 18)
    ctx.globalCompositeOperation = 'lighter'
    const w = Math.max(2, Math.round(5 * zoom))
    const beam = ctx.createLinearGradient(0, topY - 34, 0, by)
    beam.addColorStop(0, rgba(color, 0))
    beam.addColorStop(0.3, rgba(color, 0.35 * pulse))
    beam.addColorStop(1, rgba(color, 0.7 * pulse))
    ctx.fillStyle = beam
    ctx.fillRect(tx - w, topY - 34, w * 2, Math.max(4, by - topY + 34))
    ctx.globalCompositeOperation = 'source-over'
    polygon(
      ctx,
      [
        project(view, building.x, building.y, 1),
        project(view, building.x + building.w, building.y, 1),
        project(view, building.x + building.w, building.y + building.d, 1),
        project(view, building.x, building.y + building.d, 1),
      ],
      undefined,
      rgba(color, 0.95),
    )
    const bob = Math.round(Math.sin(view.time * 3) * 2)
    const gy = topY - 14 + bob
    polygon(ctx, [[tx, gy - 6], [tx + 6, gy], [tx, gy + 6], [tx - 6, gy]], '#05060f', color)
    ctx.fillStyle = color
    ctx.fillRect(tx - 1, gy - 1, 3, 3)
    drawPixelText(ctx, label, tx, gy - 18, 1, color, 'center', 'rgba(0,0,0,0.9)')
  } else {
    const ox = view.width / 2
    const oy = view.height / 2
    const angle = Math.atan2(by - oy, bx - ox)
    // Keep clear of the HUD at the top and bottom of the screen.
    const hw = view.width / 2 - 40
    const hh = view.height / 2 - 74
    const t = Math.min(hw / Math.max(0.001, Math.abs(Math.cos(angle))), hh / Math.max(0.001, Math.abs(Math.sin(angle))))
    const ax = clamp(ox + Math.cos(angle) * t, 40, view.width - 40)
    const ay = clamp(oy + Math.sin(angle) * t, 74, view.height - 74)
    const tip = 9
    const point = (a: number, r: number): [number, number] => [ax + Math.cos(angle + a) * r, ay + Math.sin(angle + a) * r]
    polygon(ctx, [point(0, tip), point(2.45, tip * 0.85), point(Math.PI, tip * 0.3), point(-2.45, tip * 0.85)], color, '#05060f')
    drawPixelText(ctx, `${Math.round(cells)}`, ax, ay + 12, 1, color, 'center', 'rgba(0,0,0,0.9)')
  }
  ctx.restore()
}
