import type {
  Building,
  CameraInfo,
  CityData,
  CityEvent,
  DistrictId,
  EntityKind,
  OverlayMode,
  QualityLevel,
  SelectedEntity,
  TrainStation,
  ViewWeather,
} from '../types'
import { TILE_H, TILE_W, districtForCell, getDistrict } from '../data/city'
import { contractColor, distanceToLot, speedMultiplier } from '../data/contracts'
import { trainEntity, vehicleEntity, pedestrianEntity } from '../data/world'
import {
  drawCeilingDynamic,
  drawAircraft,
  drawBillboards,
  drawDrones,
  drawEmitters,
  drawEntitySelection,
  drawEventAtmosphere,
  drawHolograms,
  drawOverlay,
  drawPedestrians,
  drawScanOverlay,
  drawSelection,
  drawTrains,
  drawVehicles,
  drawStationCrowds,
} from './dynamicRenderer'
import { renderStaticLayers } from './staticRender'
import { renderForeground } from './groundRenderer'
import {
  type Cutaway,
  clipOutsideCutaway,
  drawBeacon,
  drawCutawayLots,
  drawPlayerMarker,
  drawRoute,
} from './guidance'
import { DEFAULT_CITIZEN, drawCitizen } from './citizenSprite'
import { type Cell, findPath, lotEdgeCells, nearestWalkable } from './walkGrid'
import { type Camera, type View, clamp, project } from './renderUtils'
import { useCityStore } from '../state/useCityStore'
import { useSocialStore } from '../social/useSocialStore'

interface EngineCallbacks {
  onHover?: (building: Building | null, clientX: number, clientY: number) => void
  onSelect?: (building: Building | null) => void
  onSelectEntity?: (entity: SelectedEntity | null) => void
  onFollowChange?: (following: boolean) => void
  onPlayerFollowChange?: (following: boolean) => void
  onCamera?: (info: CameraInfo) => void
  onAutoQuality?: (pixelScale: number) => void
  onNoRoute?: () => void
}

type FollowTarget = { kind: EntityKind; id: string } | null

interface EntityVisual {
  kind: EntityKind
  id: string
  x: number
  y: number
  z: number
  color: string
  label: string
  profile: SelectedEntity
}

interface PointerInfo {
  x: number
  y: number
  startX: number
  startY: number
  clientX: number
  clientY: number
  startTime: number
  moved: boolean
}

/** A baked ground + city image, valid for one camera position and zoom. */
interface StaticLayer {
  ground: HTMLCanvasElement | ImageBitmap
  city: HTMLCanvasElement | ImageBitmap
  camera: Camera
  width: number
  height: number
  /** Content revision it was baked against (events, resize). */
  rev: number
}

/**
 * Extra pixels baked around the screen. Panning slides this image instead of
 * redrawing thousands of buildings every frame.
 */
const LAYER_MARGIN = 96
/** Tallest thing a sight line can hit, in cells of height. */
const MAX_SIGHT = 30

const MIN_ZOOM = 0.135
const MAX_ZOOM = 2.65

export class CityEngine {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private groundCanvas: HTMLCanvasElement
  private groundCtx: CanvasRenderingContext2D
  private cityCanvas: HTMLCanvasElement
  private cityCtx: CanvasRenderingContext2D
  private fgCanvas: HTMLCanvasElement
  private fgCtx: CanvasRenderingContext2D
  private city: CityData
  private callbacks: EngineCallbacks
  private camera: Camera
  private view: View
  private width = 800
  private height = 500
  private target: Camera | null = null
  private contentRev = 1
  private layer: StaticLayer | null = null
  private lastBake = 0
  private fgKey = ''
  private raf = 0
  private last = 0
  private time = 0
  private selected: Building | null = null
  private hovered: Building | null = null
  private overlay: OverlayMode = 'none'
  private events: CityEvent[] = []
  private photoMode = false
  private scanMode = false
  private quality: QualityLevel = 'auto'
  private pixelScale = 1.7
  /** Multiplier applied on top of the AUTO profile when the FPS watchdog fires (up to ~2.6). */
  private autoScale = 1
  private fpsWatch = { frames: 0, windowStart: 0, lowSeconds: 0, lastShot: 0 }
  /** FPS dips before this timestamp are boot cost, not a slow machine. */
  private fpsWarmupUntil = 0
  private daylight = 1
  private weather: ViewWeather = 'clear'
  private selectedEntity: { kind: EntityKind; id: string } | null = null
  private followTarget: FollowTarget = null
  private playerFollow = false
  /** Zoom held while following; the wheel and +/- change it without unlocking. */
  private followZoom = 1.5
  private cutaway: Cutaway = { x: 0, y: 0, rx: 0, ry: 0 }
  private route: { key: string; cells: Cell[]; at: number } = { key: '', cells: [], at: 0 }
  private moveVel = { x: 0, y: 0 }
  private pedMap: Map<string, import('../types').Pedestrian>
  private vehicleMap: Map<string, import('../types').Vehicle>
  private trainMap: Map<string, import('../types').Train>
  /** 1 = covered by a building, or a pocket no street leads to. */
  private walkMask: Uint8Array
  /** Index into `city.buildings` per cell, -1 when the cell is open. */
  private lotGrid: Int32Array
  private dwellMap = new Map<string, number>()
  /** Train id -> station it just served, so it can pull away from it. */
  private servedStation = new Map<string, number>()
  private stationMap = new Map<string, number[]>()
  private layerWorker: Worker | null = null
  private workerBusy = false
  private workerEnabled = false
  private lastCameraChange = 0
  private lastCameraKey = ''
  private pointers = new Map<number, PointerInfo>()
  private pinch: { dist: number; midX: number; midY: number; camX: number; camY: number; zoom: number } | null = null
  private drag: { startX: number; startY: number; camX: number; camY: number; moved: boolean } | null = null
  private lastInfo = 0
  private lastInfoKey = ''
  private lastInfoX = 0
  private lastInfoY = 0
  private destroyed = false
  private onWheel = (e: WheelEvent) => this.handleWheel(e)
  private onPointerDown = (e: PointerEvent) => this.handlePointerDown(e)
  private onPointerMove = (e: PointerEvent) => this.handlePointerMove(e)
  private onPointerUp = (e: PointerEvent) => this.handlePointerUp(e)
  private onPointerCancel = (e: PointerEvent) => this.releasePointer(e.pointerId)
  private onPointerLeave = () => this.clearHover()
  private onDoubleClick = (e: MouseEvent) => this.handleDoubleClick(e)
  private onContextMenu = (e: MouseEvent) => e.preventDefault()

  constructor(canvas: HTMLCanvasElement, city: CityData, callbacks: EngineCallbacks = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D
    this.city = city
    this.callbacks = callbacks
    this.pedMap = new Map(city.pedestrians.map((n) => [n.id, n]))
    this.vehicleMap = new Map(city.vehicles.map((v) => [v.id, v]))
    this.trainMap = new Map(city.trains.map((t) => [t.id, t]))
    for (const st of city.stations) {
      const list = this.stationMap.get(st.lineId) ?? []
      list.push(st.pos)
      this.stationMap.set(st.lineId, list)
    }
    this.groundCanvas = document.createElement('canvas')
    this.groundCtx = this.groundCanvas.getContext('2d') as CanvasRenderingContext2D
    this.cityCanvas = document.createElement('canvas')
    this.cityCtx = this.cityCanvas.getContext('2d') as CanvasRenderingContext2D
    this.fgCanvas = document.createElement('canvas')
    this.fgCtx = this.fgCanvas.getContext('2d') as CanvasRenderingContext2D
    this.camera = { x: 0, y: (this.city.size / 2) * 2 * (TILE_H / 2), zoom: 0.5 }
    this.view = {
      width: this.width,
      height: this.height,
      camera: { ...this.camera },
      time: 0,
      events: [],
      overlay: 'none',
      city: this.city,
      photoMode: false,
      scanMode: false,
      daylight: this.daylight,
      weather: this.weather,
      district: 'central',
    }
    this.ctx.imageSmoothingEnabled = false
    this.groundCtx.imageSmoothingEnabled = false
    this.cityCtx.imageSmoothingEnabled = false
    this.fgCtx.imageSmoothingEnabled = false
    const grid = this.buildLots()
    this.walkMask = grid.mask
    this.lotGrid = grid.lots
    this.resize()
    this.bind()
    this.last = performance.now()
    this.fpsWatch = { frames: 0, windowStart: this.last, lowSeconds: 0, lastShot: 0 }
    this.fpsWarmupUntil = this.last + 12_000
    document.addEventListener('visibilitychange', this.onVisibility)
    this.raf = requestAnimationFrame(this.tick)
  }

  private bind() {
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false })
    this.canvas.addEventListener('pointerdown', this.onPointerDown)
    this.canvas.addEventListener('pointermove', this.onPointerMove)
    this.canvas.addEventListener('pointerup', this.onPointerUp)
    this.canvas.addEventListener('pointercancel', this.onPointerCancel)
    this.canvas.addEventListener('pointerleave', this.onPointerLeave)
    this.canvas.addEventListener('dblclick', this.onDoubleClick)
    this.canvas.addEventListener('contextmenu', this.onContextMenu)
  }

  destroy() {
    this.destroyed = true
    this.disposeWorker()
    cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave)
    this.canvas.removeEventListener('dblclick', this.onDoubleClick)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
  }

  private resolvePixelScale(cssW: number) {
    if (this.quality === 'high') return cssW < 720 ? 1.2 : 1.35
    if (this.quality === 'performance') return cssW < 720 ? 1.7 : 2.4
    if (this.quality === 'balanced') return cssW < 720 ? 1.35 : 1.85
    return (cssW < 720 ? 1.2 : 1.7) * this.autoScale
  }

  private onVisibility = () => {
    if (this.destroyed) return
    if (document.hidden) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    } else if (!this.raf) {
      // Re-anchor the clock so the first resumed frame doesn't produce a huge dt.
      this.last = performance.now()
      this.fpsWatch.windowStart = this.last
      this.raf = requestAnimationFrame(this.tick)
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect()
    const cssW = rect.width || window.innerWidth
    const cssH = rect.height || window.innerHeight
    this.pixelScale = this.resolvePixelScale(cssW)
    this.width = Math.max(300, Math.round(cssW / this.pixelScale))
    this.height = Math.max(240, Math.round(cssH / this.pixelScale))
    this.canvas.width = this.width
    this.canvas.height = this.height
    // Anything baked for the old buffer size is useless now.
    this.setLayer(null)
    for (const c of [this.groundCanvas, this.cityCanvas]) {
      c.width = this.width + LAYER_MARGIN * 2
      c.height = this.height + LAYER_MARGIN * 2
    }
    this.fgCanvas.width = this.width
    this.fgCanvas.height = this.height
    this.fgKey = ''
    // Resizing a canvas resets its context state, so restore nearest-neighbour
    // sampling for every layer to keep the pixel art crisp.
    this.ctx.imageSmoothingEnabled = false
    this.groundCtx.imageSmoothingEnabled = false
    this.cityCtx.imageSmoothingEnabled = false
    this.fgCtx.imageSmoothingEnabled = false
    this.view.width = this.width
    this.view.height = this.height
    this.contentRev += 1
    this.clampCamera()
  }

  private tick = (now: number) => {
    if (this.destroyed) return
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000))
    this.last = now
    this.time = now / 1000
    this.view.time = this.time
    const cameraKey = `${this.camera.x}|${this.camera.y}|${this.camera.zoom}`
    if (cameraKey !== this.lastCameraKey) {
      this.lastCameraKey = cameraKey
      this.lastCameraChange = now
    }
    this.runFpsWatch(now)
    this.updatePlayer(dt)
    this.update(dt)
    // Sync the atmosphere section of the view before any layer rendering.
    this.view.daylight = this.daylight
    this.view.weather = this.weather
    this.view.district = districtForCell(
      clamp(this.camera.x / TILE_W + this.camera.y / TILE_H, 0, this.city.size),
      clamp(this.camera.y / TILE_H - this.camera.x / TILE_W, 0, this.city.size),
    )
    this.syncLayers(now)
    const ctx = this.ctx
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, this.width, this.height)
    const cut = this.updateCutaway(dt)
    this.drawLayer(ctx, 'ground')
    if (cut) drawCutawayLots(ctx, this.view, cut, this.lotsNear(cut))
    drawVehicles(ctx, this.view)
    drawPedestrians(ctx, this.view)
    ctx.save()
    if (cut) clipOutsideCutaway(ctx, this.view, cut)
    this.drawLayer(ctx, 'city')
    ctx.restore()
    if (!this.photoMode) this.drawContractRoute(ctx, now)
    this.drawPlayer(ctx)
    drawStationCrowds(ctx, this.view)
    drawTrains(ctx, this.view)
    drawAircraft(ctx, this.view)
    drawDrones(ctx, this.view)
    drawEmitters(ctx, this.view)
    ctx.save()
    if (cut) clipOutsideCutaway(ctx, this.view, cut)
    drawBillboards(ctx, this.view)
    drawHolograms(ctx, this.view)
    ctx.restore()
    drawEventAtmosphere(ctx, this.view)
    drawOverlay(ctx, this.view)
    const entity = this.selectedEntity ? this.resolveEntity(this.selectedEntity.kind, this.selectedEntity.id) : null
    if (entity && !this.photoMode) {
      drawEntitySelection(ctx, this.view, entity, entity.label)
    }
    if (!this.photoMode) {
      if (this.selected) drawSelection(ctx, this.view, this.selected, true)
      if (this.hovered && this.hovered !== this.selected) drawSelection(ctx, this.view, this.hovered, false)
    }
    if (!this.photoMode) this.drawGuidance(ctx)
    ctx.drawImage(this.fgCanvas, 0, 0)
    drawCeilingDynamic(ctx, this.view)
    // Day/night, district and weather tints stay off by design: raw pixel output.
    if (this.scanMode) drawScanOverlay(ctx, this.view)
    this.emitCameraInfo()
    this.raf = requestAnimationFrame(this.tick)
  }

  /** Auto-quality watchdog: if FPS sits under 30 for ~4s, degrade the buffer. */
  private runFpsWatch(now: number) {
    const watch = this.fpsWatch
    watch.frames += 1
    if (now - watch.windowStart < 1000) return
    const fps = (watch.frames * 1000) / (now - watch.windowStart)
    watch.frames = 0
    watch.windowStart = now
    if (document.hidden) return
    // Boot is noisy: building the static layers tanks FPS for a few seconds.
    // Never degrade (or toast) on that, or the first thing a player sees is a
    // quality warning on top of onboarding.
    if (now < this.fpsWarmupUntil) {
      watch.lowSeconds = 0
      return
    }
    if (fps < 30) {
      watch.lowSeconds += 1
      if (watch.lowSeconds >= 4 && now - watch.lastShot > 6000) {
        watch.lastShot = now
        watch.lowSeconds = 0
        const next = Math.min(2.6 / 1.7, this.autoScale * 1.3)
        if (next > this.autoScale + 0.01) {
          this.autoScale = next
          this.resize()
          this.callbacks.onAutoQuality?.(this.pixelScale)
        }
      }
    } else {
      watch.lowSeconds = 0
    }
  }

  private blockedAt(x: number, y: number) {
    const size = this.city.size
    if (x < 0 || y < 0 || x >= size || y >= size) return true
    return this.walkMask[Math.floor(y) * size + Math.floor(x)] === 1
  }

  private updatePlayer(dt: number) {
    const s = useCityStore.getState()
    const p = s.player
    if (p.mode !== 'citizen') return
    if (!s.introDone || !s.onboardingDone) return
    if (s.facilityOpen || s.searchOpen || s.helpOpen || s.activePanel) return
    const k = s.moveKeys
    const sx = (k.right ? 1 : 0) - (k.left ? 1 : 0)
    const sy = (k.down ? 1 : 0) - (k.up ? 1 : 0)
    const usingKeys = sx !== 0 || sy !== 0
    const speed = (k.sprint ? 7.2 : 3.6) * speedMultiplier(s.upgrades) * dt

    if (!usingKeys && p.moving && p.path.length) {
      this.moveVel = { x: 0, y: 0 }
      this.stepAlongPath(p, speed)
      return
    }

    let desiredX = 0
    let desiredY = 0
    if (usingKeys) {
      // screen-relative direction mapped through the inverse iso projection
      const wx = sx / TILE_W + sy / TILE_H
      const wy = sy / TILE_H - sx / TILE_W
      const len = Math.hypot(wx, wy) || 1
      desiredX = (wx / len) * speed
      desiredY = (wy / len) * speed
    }

    // Momentum: ease into and out of movement so walking never snaps.
    const accel = 1 - Math.exp(-16 * dt)
    this.moveVel.x += (desiredX - this.moveVel.x) * accel
    this.moveVel.y += (desiredY - this.moveVel.y) * accel
    if (Math.abs(this.moveVel.x) < 0.002) this.moveVel.x = 0
    if (Math.abs(this.moveVel.y) < 0.002) this.moveVel.y = 0
    const vx = this.moveVel.x
    const vy = this.moveVel.y
    if (vx === 0 && vy === 0) {
      if (p.moving) useCityStore.setState({ player: { ...p, moving: false, target: null, path: [] } })
      return
    }

    // axis-separated slide against building lots
    let nx = p.x
    let ny = p.y
    if (!this.blockedAt(p.x + vx, p.y)) nx = p.x + vx
    else this.moveVel.x = 0
    if (!this.blockedAt(nx, p.y + vy)) ny = p.y + vy
    else this.moveVel.y = 0
    if (nx === p.x && ny === p.y) {
      this.moveVel = { x: 0, y: 0 }
      if (p.moving) useCityStore.setState({ player: { ...p, moving: false, target: null, path: [] } })
      return
    }
    useCityStore.setState({
      player: { ...p, x: nx, y: ny, facing: this.facingFor(nx - p.x, ny - p.y, p.facing), moving: true, target: null, path: [] },
    })
  }

  /** Sprite facing for a world-space step, judged by how it looks on screen. */
  private facingFor(dx: number, dy: number, current: 'left' | 'right' | 'up' | 'down') {
    const screenX = (dx - dy) * (TILE_W / 2)
    const screenY = (dx + dy) * (TILE_H / 2)
    if (Math.abs(screenX) < 1e-6 && Math.abs(screenY) < 1e-6) return current
    if (Math.abs(screenX) >= Math.abs(screenY)) return screenX > 0 ? 'right' : 'left'
    return screenY > 0 ? 'down' : 'up'
  }

  /** Consume a planned route by distance, so low frame rates never overshoot. */
  private stepAlongPath(p: ReturnType<typeof useCityStore.getState>['player'], distance: number) {
    let { x, y } = p
    let left = distance
    let index = 0
    let facing = p.facing
    while (left > 0 && index < p.path.length) {
      const wp = p.path[index]
      const dx = wp.x - x
      const dy = wp.y - y
      const gap = Math.hypot(dx, dy)
      if (gap > 0.001) facing = this.facingFor(dx, dy, facing)
      if (gap <= left) {
        x = wp.x
        y = wp.y
        left -= gap
        index += 1
      } else {
        x += (dx / gap) * left
        y += (dy / gap) * left
        left = 0
      }
    }
    const path = p.path.slice(index)
    const arrived = path.length === 0
    useCityStore.setState({
      player: { ...p, x, y, facing, path, moving: !arrived, target: arrived ? null : p.target },
    })
  }

  /** Route from the citizen to an open cell; empty when nothing connects them. */
  private routeTo(cell: Cell): Cell[] {
    const { x, y } = useCityStore.getState().player
    // A saved spot can end up inside a lot; start from the nearest pavement.
    const start = this.blockedAt(x, y) ? nearestWalkable(x, y, this.walkMask, 24) : { x, y }
    return start ? findPath(start.x, start.y, cell.x, cell.y, this.walkMask) : []
  }

  /** Walk to a cell along the streets. Returns false when it is unreachable. */
  walkPlayerTo(cellX: number, cellY: number) {
    const goal = nearestWalkable(cellX, cellY, this.walkMask, 8)
    if (!goal) return false
    return this.startWalk(this.routeTo(goal))
  }

  /** Walk to the pavement outside a building, or as near as streets allow. */
  walkPlayerToBuilding(b: Building) {
    // Towers in the middle of a block have no frontage of their own.
    const cell = this.doorCell(b) ?? nearestWalkable(b.x + b.w / 2, b.y + b.d / 2, this.walkMask, 24)
    return cell ? this.startWalk(this.routeTo(cell)) : false
  }

  private startWalk(route: Cell[]) {
    if (!route.length) return false
    // The first cell is the one the citizen already stands in.
    const cells = route.length > 1 ? route.slice(1) : route
    const path = cells.map((c) => ({ x: c.x + 0.5, y: c.y + 0.5 }))
    const player = useCityStore.getState().player
    useCityStore.setState({
      player: { ...player, mode: 'citizen', path, target: path[path.length - 1], moving: true },
    })
    return true
  }

  /** The open cell beside a building that is closest to the citizen. */
  private doorCell(b: Building): Cell | null {
    const { x, y } = useCityStore.getState().player
    let best: Cell | null = null
    let bestDist = Infinity
    for (const c of lotEdgeCells(b, this.walkMask)) {
      const dist = Math.hypot(c.x + 0.5 - x, c.y + 0.5 - y)
      if (dist < bestDist) {
        bestDist = dist
        best = c
      }
    }
    return best
  }

  /** The street spot below a train halt. */
  stationStreet(station: TrainStation) {
    const x = station.axis === 'x' ? station.pos : station.coord
    const y = station.axis === 'x' ? station.coord : station.pos
    const cell = nearestWalkable(x, y, this.walkMask, 24)
    return cell && { x: cell.x + 0.5, y: cell.y + 0.5 }
  }

  /** The walk mask, for systems that need to know which lots are reachable. */
  getWalkMask() {
    return this.walkMask
  }

  setPlayerFollow(on: boolean) {
    if (this.playerFollow === on) return
    this.playerFollow = on
    this.moveVel = { x: 0, y: 0 }
    if (on) {
      this.followZoom = Math.max(1.5, this.camera.zoom)
      this.callbacks.onFollowChange?.(false)
      this.followTarget = null
    } else if (!this.followTarget) {
      this.target = null
    }
    this.callbacks.onPlayerFollowChange?.(on)
  }

  private stopPlayerFollow() {
    if (!this.playerFollow) return
    this.playerFollow = false
    this.callbacks.onPlayerFollowChange?.(false)
  }

  private drawPlayer(ctx: CanvasRenderingContext2D) {
    // Guests have no social profile; they still walk a default citizen rather
    // than an invisible one.
    const prof = useSocialStore.getState().profile
    const look = prof
      ? { body: prof.body, visor: prof.visor, built: prof.built }
      : DEFAULT_CITIZEN
    const p = useCityStore.getState().player
    const pt = project(this.view, p.x, p.y, 0.5)
    const zoom = this.camera.zoom
    // Keep the protagonist readable but subordinate to the street: 16 px at
    // street zoom, slightly larger when the camera is close.
    const scale = zoom >= 1.35 ? 1.25 : zoom >= 0.7 ? 1 : 0.75
    const x = Math.round(pt[0])
    const y = Math.round(pt[1]) + 1
    const half = 8 * scale
    if (x < -half - 8 || y < -half * 2 - 8 || x > this.width + half + 8 || y > this.height + 24) return
    drawCitizen(
      ctx,
      look,
      x,
      y,
      scale,
      { facing: p.facing, walking: p.moving, time: this.time, shadow: true },
    )
  }

  private update(dt: number) {
    if (this.playerFollow) {
      const p = useCityStore.getState().player
      this.target = {
        x: (p.x - p.y) * (TILE_W / 2),
        y: (p.x + p.y) * (TILE_H / 2),
        zoom: this.followZoom,
      }
    }
    if (this.followTarget) {
      const entity = this.resolveEntity(this.followTarget.kind, this.followTarget.id)
      if (entity) {
        const sx = (entity.x - entity.y) * (TILE_W / 2)
        const sy = (entity.x + entity.y) * (TILE_H / 2) - entity.z * 0.55
        this.target = { x: sx, y: sy, zoom: this.followZoom }
      }
    }
    if (this.target) {
      const t = this.target
      const k = Math.min(1, dt * 7.5)
      this.camera.x += (t.x - this.camera.x) * k
      this.camera.y += (t.y - this.camera.y) * k
      this.camera.zoom += (t.zoom - this.camera.zoom) * k
      if (Math.abs(t.x - this.camera.x) < 0.5 && Math.abs(t.y - this.camera.y) < 0.5 && Math.abs(t.zoom - this.camera.zoom) < 0.001) {
        this.camera.x = t.x
        this.camera.y = t.y
        this.camera.zoom = t.zoom
        this.target = null
      }
      this.clampCamera()
    }
    const transitStopped = this.events.some((e) => e.type === 'transit')
    for (const v of this.city.vehicles) {
      v.pos += v.speed * v.dir * dt
      if (v.pos < -3) v.pos = this.city.size + 3
      if (v.pos > this.city.size + 3) v.pos = -3
    }
    for (const a of this.city.aircraft) {
      a.x += a.vx * dt
      a.y += a.vy * dt
      a.z += a.vz * dt
      if (a.x < -20) a.x = this.city.size + 20
      if (a.x > this.city.size + 20) a.x = -20
      if (a.y < -20) a.y = this.city.size + 20
      if (a.y > this.city.size + 20) a.y = -20
      if (a.z < 32 || a.z > 290) a.vz *= -1
    }
    for (const d of this.city.drones) {
      d.phase += dt * d.speed
      d.x += Math.cos(d.phase) * dt * 1.7
      d.y += Math.sin(d.phase * 1.3) * dt * 1.2
      if (d.x < 0) d.x = this.city.size
      if (d.x > this.city.size) d.x = 0
      if (d.y < 0) d.y = this.city.size
      if (d.y > this.city.size) d.y = 0
    }
    for (const n of this.city.pedestrians) {
      if (n.axis === 'x') {
        n.x += n.speed * n.dir * dt
        if (n.x < 0) n.x = this.city.size
        if (n.x > this.city.size) n.x = 0
      } else {
        n.y += n.speed * n.dir * dt
        if (n.y < 0) n.y = this.city.size
        if (n.y > this.city.size) n.y = 0
      }
    }
    for (const train of this.city.trains) {
      if (transitStopped && train.id.endsWith('0')) continue
      const rail = this.city.rails.find((r) => r.id === train.lineId)
      if (!rail) continue
      if (this.isBoarding(train)) continue
      train.pos += train.speed * train.dir * dt
      if (train.pos < rail.from - 10) train.pos = rail.to + 10
      if (train.pos > rail.to + 10) train.pos = rail.from - 10
    }
  }

  /** Trains stop once at each station on their line for a few seconds. */
  private isBoarding(train: import('../types').Train) {
    const until = this.dwellMap.get(train.id)
    if (until !== undefined) {
      if (this.time < until) return true
      this.dwellMap.delete(train.id)
      train.stopped = false
    }
    const reach = Math.max(0.9, train.speed * 0.12)
    const at = this.stationMap.get(train.lineId)?.find((pos) => Math.abs(train.pos - pos) < reach)
    if (at === undefined) {
      // Clear of the platform: the next arrival counts as a new stop.
      this.servedStation.delete(train.id)
      return false
    }
    if (this.servedStation.get(train.id) === at) return false
    this.servedStation.set(train.id, at)
    this.dwellMap.set(train.id, this.time + 5.2)
    train.stopped = true
    return true
  }

  /* ---------------------------------------------------------------- */
  /* Static layers                                                     */
  /* ---------------------------------------------------------------- */

  /** Where a baked layer lands on screen for the current camera. */
  private placeLayer(layer: StaticLayer) {
    const scale = this.camera.zoom / layer.camera.zoom
    const x = (layer.camera.x - this.camera.x) * this.camera.zoom + this.width / 2 - (layer.width / 2) * scale
    const y = (layer.camera.y - this.camera.y) * this.camera.zoom + this.height / 2 - (layer.height / 2) * scale
    return { x, y, scale, w: layer.width * scale, h: layer.height * scale }
  }

  /**
   * Keep a usable baked layer. Small camera moves slide (or briefly scale) the
   * one we have while a replacement is prepared, in the worker when possible.
   */
  private syncLayers(now: number) {
    const layer = this.layer
    if (!layer) {
      this.bakeLayer(now)
    } else {
      const at = this.placeLayer(layer)
      // How far the image has slid past a screen edge, in pixels.
      const gap = Math.max(at.x, at.y, this.width - (at.x + at.w), this.height - (at.y + at.h))
      const rescaled = Math.abs(at.scale - 1) > 1e-4
      const stale = layer.rev !== this.contentRev || rescaled || gap > -LAYER_MARGIN * 0.45
      if (gap > this.width * 0.2 || at.scale > 2.2) {
        this.bakeLayer(now)
      } else if (stale) {
        if (this.workerEnabled && this.layerWorker) this.requestLayer()
        else if (gap > 0 || now - this.lastBake > 140 || now - this.lastCameraChange > 60) this.bakeLayer(now)
      }
    }

    // Snap the drawing camera to whole pixels of the baked layer, so people and
    // cars never shimmer against the street they stand on.
    const base = this.layer as StaticLayer
    const { zoom } = this.camera
    const snap = (value: number, origin: number) =>
      base.camera.zoom === zoom ? origin + Math.round((value - origin) * zoom) / zoom : value
    this.view.camera.x = snap(this.camera.x, base.camera.x)
    this.view.camera.y = snap(this.camera.y, base.camera.y)
    this.view.camera.zoom = zoom

    const fgKey = `${Math.round(this.camera.x * 0.33)}|${Math.round(this.camera.y * 0.1)}`
    if (fgKey !== this.fgKey) {
      this.fgKey = fgKey
      renderForeground(this.fgCtx, this.view)
    }
  }

  private drawLayer(ctx: CanvasRenderingContext2D, which: 'ground' | 'city') {
    const layer = this.layer
    if (!layer) return
    const at = this.placeLayer(layer)
    if (at.scale === 1) ctx.drawImage(layer[which], Math.round(at.x), Math.round(at.y))
    else ctx.drawImage(layer[which], at.x, at.y, at.w, at.h)
  }

  private layerView() {
    return {
      ...this.view,
      camera: { ...this.camera },
      width: this.width + LAYER_MARGIN * 2,
      height: this.height + LAYER_MARGIN * 2,
    }
  }

  /** Bake on the main thread. */
  private bakeLayer(now: number) {
    const view = this.layerView()
    renderStaticLayers(view, this.city, this.groundCtx, this.cityCtx, view.width, view.height)
    this.lastBake = now
    this.setLayer({
      ground: this.groundCanvas,
      city: this.cityCanvas,
      camera: view.camera,
      width: view.width,
      height: view.height,
      rev: this.contentRev,
    })
  }

  private requestLayer() {
    if (!this.layerWorker || this.workerBusy) return
    this.workerBusy = true
    // The worker already holds its own copy of the city; cloning 2.5k buildings
    // on every bake would defeat the purpose.
    const { city: _city, ...view } = this.layerView()
    void _city
    this.layerWorker.postMessage({ type: 'render', rev: this.contentRev, view })
  }

  private onWorkerLayer = (event: MessageEvent) => {
    this.workerBusy = false
    const msg = event.data as {
      type?: string
      rev: number
      camera: Camera
      width: number
      height: number
      ground: ImageBitmap
      city: ImageBitmap
    }
    if (msg?.type !== 'layer') return
    const outdated =
      this.destroyed ||
      msg.width !== this.width + LAYER_MARGIN * 2 ||
      msg.height !== this.height + LAYER_MARGIN * 2 ||
      msg.rev < (this.layer?.rev ?? 0)
    if (outdated) {
      msg.ground.close()
      msg.city.close()
      return
    }
    this.setLayer({
      ground: msg.ground,
      city: msg.city,
      camera: msg.camera,
      width: msg.width,
      height: msg.height,
      rev: msg.rev,
    })
  }

  private setLayer(layer: StaticLayer | null) {
    for (const image of [this.layer?.ground, this.layer?.city]) {
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close()
    }
    this.layer = layer
  }

  private disposeWorker() {
    this.layerWorker?.terminate()
    this.layerWorker = null
    this.workerBusy = false
  }

  /** Enable/disable the OffscreenCanvas static-layer worker. */
  setWorkerLayers(on: boolean) {
    const supported =
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof ImageBitmap !== 'undefined'
    const next = on && supported
    if (next === this.workerEnabled && (this.layerWorker || !next)) return
    this.workerEnabled = next
    if (!next) {
      this.disposeWorker()
      return
    }
    try {
      const worker = new Worker(new URL('./staticWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = this.onWorkerLayer
      worker.onerror = () => {
        this.workerEnabled = false
        this.disposeWorker()
      }
      // Only the geometry needed by the static layers travels to the worker.
      worker.postMessage({
        type: 'init',
        city: {
          ...this.city,
          pedestrians: [],
          vehicles: [],
          aircraft: [],
          drones: [],
          trains: [],
          emitters: [],
        },
      })
      this.layerWorker = worker
    } catch {
      this.workerEnabled = false
    }
  }

  /* ---------------------------------------------------------------- */
  /* Street visibility and contract guidance                           */
  /* ---------------------------------------------------------------- */

  /**
   * The building hiding a ground point from the camera, if any. The view is a
   * fixed diagonal, so moving one cell towards the viewer on both axes looks
   * exactly like rising TILE_H units: walk that line and see what it enters.
   */
  private occluderAt(x: number, y: number, from = 0.25): Building | null {
    const size = this.city.size
    let hit: Building | null = null
    for (let t = from; t < MAX_SIGHT; t += 0.25) {
      const cx = Math.floor(x + t)
      const cy = Math.floor(y + t)
      if (cx < 0 || cy < 0) continue
      if (cx >= size || cy >= size) break
      const index = this.lotGrid[cy * size + cx]
      if (index >= 0 && this.city.buildings[index].h > t * TILE_H) hit = this.city.buildings[index]
    }
    return hit
  }

  private inCutaway(x: number, y: number) {
    const { rx, ry } = this.cutaway
    if (rx < 4) return false
    return ((x - this.cutaway.x) / rx) ** 2 + ((y - this.cutaway.y) / ry) ** 2 <= 1
  }

  /** Open a see-through window while towers stand between you and your citizen. */
  private updateCutaway(dt: number): Cutaway | null {
    const p = useCityStore.getState().player
    const zoom = this.view.camera.zoom
    const wanted =
      p.mode === 'citizen' && !this.photoMode && zoom >= 0.7 && this.occluderAt(p.x, p.y) !== null
    const full = clamp(72 * zoom, 64, 150)
    const cut = this.cutaway
    cut.rx += ((wanted ? full : 0) - cut.rx) * Math.min(1, dt * 9)
    cut.ry = cut.rx * 0.66
    const [x, y] = project(this.view, p.x, p.y, 0)
    cut.x = x
    cut.y = y - 4
    if (cut.rx < 4) return null
    return cut
  }

  /** Buildings whose lots can show up inside the see-through window. */
  private lotsNear(cut: Cutaway) {
    const { x, y } = useCityStore.getState().player
    const cells = cut.rx / ((TILE_W / 2) * this.view.camera.zoom) + 2
    return this.city.buildings.filter(
      (b) => b.x + b.w > x - cells && b.x < x + cells && b.y + b.d > y - cells && b.y < y + cells,
    )
  }

  private contractStop() {
    const { contract, getBuilding } = useCityStore.getState()
    const step = contract?.steps[contract.step]
    const building = step ? getBuilding(step.buildingId) : null
    return contract && step && building ? { contract, step, building } : null
  }

  private drawContractRoute(ctx: CanvasRenderingContext2D, now: number) {
    const stop = this.contractStop()
    if (!stop) {
      this.route.key = ''
      return
    }
    const { x, y } = useCityStore.getState().player
    const key = `${stop.contract.id}:${stop.contract.step}`
    const route = this.route
    // Trim the stretch already walked; only re-plan after leaving the route.
    const near = route.key === key ? route.cells.findIndex((c, i) => i < 14 && Math.hypot(c.x + 0.5 - x, c.y + 0.5 - y) < 1.6) : -1
    if (near >= 0) {
      if (near > 0) route.cells = route.cells.slice(near)
    } else if (route.key !== key || now - route.at > 600) {
      const door = this.doorCell(stop.building)
      this.route = { key, cells: door ? this.routeTo(door) : [], at: now }
    }
    drawRoute(
      ctx,
      this.view,
      this.route.cells.map((c) => ({ x: c.x + 0.5, y: c.y + 0.5 })),
      contractColor(stop.contract),
    )
  }

  private drawGuidance(ctx: CanvasRenderingContext2D) {
    const { player } = useCityStore.getState()
    const stop = this.contractStop()
    if (stop) {
      const cells = distanceToLot(player.x, player.y, stop.building)
      drawBeacon(ctx, this.view, stop.building, contractColor(stop.contract), stop.step.action, cells)
    }
    if (player.mode === 'citizen') drawPlayerMarker(ctx, this.view, player.x, player.y, '#8ff8ff')
  }

  private getPos(e: PointerEvent | MouseEvent | WheelEvent) {
    const rect = this.canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * this.width,
      y: ((e.clientY - rect.top) / rect.height) * this.height,
      clientX: e.clientX,
      clientY: e.clientY,
    }
  }

  private handleWheel(e: WheelEvent) {
    e.preventDefault()
    const { x, y } = this.getPos(e)
    // Mice that report lines or pages instead of pixels would barely zoom.
    const delta = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1)
    const factor = Math.exp(-clamp(delta, -400, 400) * 0.0016)
    if (this.playerFollow || this.followTarget) {
      this.followZoom = clamp(this.followZoom * factor, MIN_ZOOM, MAX_ZOOM)
      return
    }
    const newZoom = clamp(this.camera.zoom * factor, MIN_ZOOM, MAX_ZOOM)
    const worldX = this.camera.x + (x - this.width / 2) / this.camera.zoom
    const worldY = this.camera.y + (y - this.height / 2) / this.camera.zoom
    this.target = null
    this.camera.zoom = newZoom
    this.camera.x = worldX - (x - this.width / 2) / newZoom
    this.camera.y = worldY - (y - this.height / 2) / newZoom
    this.clampCamera()
    this.clearHover()
  }

  private handlePointerDown(e: PointerEvent) {
    const pos = this.getPos(e)
    this.canvas.setPointerCapture?.(e.pointerId)
    this.pointers.set(e.pointerId, {
      x: pos.x,
      y: pos.y,
      startX: pos.x,
      startY: pos.y,
      clientX: pos.clientX,
      clientY: pos.clientY,
      startTime: performance.now(),
      moved: false,
    })
    if (this.pointers.size === 1) {
      this.drag = { startX: pos.x, startY: pos.y, camX: this.camera.x, camY: this.camera.y, moved: false }
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.pinch = {
        dist: Math.hypot(b.x - a.x, b.y - a.y),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        camX: this.camera.x,
        camY: this.camera.y,
        zoom: this.camera.zoom,
      }
      this.drag = null
    }
  }

  private handlePointerMove(e: PointerEvent) {
    const pos = this.getPos(e)
    const pointer = this.pointers.get(e.pointerId)
    if (pointer) {
      pointer.x = pos.x
      pointer.y = pos.y
      pointer.clientX = pos.clientX
      pointer.clientY = pos.clientY
      if (Math.hypot(pos.x - pointer.startX, pos.y - pointer.startY) > 4) pointer.moved = true
    }
    if (this.pointers.size === 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()]
      const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y))
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      const newZoom = clamp(this.pinch.zoom * (dist / this.pinch.dist), MIN_ZOOM, MAX_ZOOM)
      const worldX = this.pinch.camX + (this.pinch.midX - this.width / 2) / this.pinch.zoom
      const worldY = this.pinch.camY + (this.pinch.midY - this.height / 2) / this.pinch.zoom
      this.breakFollow()
      this.stopPlayerFollow()
      this.target = null
      this.camera.zoom = newZoom
      this.camera.x = worldX - (midX - this.width / 2) / newZoom
      this.camera.y = worldY - (midY - this.height / 2) / newZoom
      this.clampCamera()
      this.clearHover()
      return
    }
    if (this.pointers.size === 1 && this.drag) {
      const dx = pos.x - this.drag.startX
      const dy = pos.y - this.drag.startY
      if (Math.hypot(dx, dy) > 3) this.drag.moved = true
      if (this.drag.moved) {
        this.breakFollow()
        this.stopPlayerFollow()
        this.target = null
        this.camera.x = this.drag.camX - dx / this.camera.zoom
        this.camera.y = this.drag.camY - dy / this.camera.zoom
        this.clampCamera()
        this.clearHover()
      }
      return
    }
    if (e.pointerType !== 'touch') this.updateHover(pos.x, pos.y, pos.clientX, pos.clientY)
  }

  private handlePointerUp(e: PointerEvent) {
    const pointer = this.pointers.get(e.pointerId)
    if (pointer) {
      const elapsed = performance.now() - pointer.startTime
      if (this.pointers.size === 1 && !pointer.moved && elapsed < 600) {
        const hit = this.hitTestEntity(pointer.x, pointer.y)
        if (hit) {
          this.selected = null
          this.hovered = null
          this.callbacks.onSelect?.(null)
          this.callbacks.onSelectEntity?.(hit.profile)
          this.selectedEntity = { kind: hit.kind, id: hit.id }
        } else {
          const b = this.pickBuilding(pointer.x, pointer.y)
          this.callbacks.onSelectEntity?.(null)
          this.callbacks.onSelect?.(b)
          this.selected = b
        }
        if (e.pointerType !== 'touch') this.updateHover(pointer.x, pointer.y, pointer.clientX, pointer.clientY)
      }
    }
    this.releasePointer(e.pointerId)
  }

  private releasePointer(id: number) {
    this.pointers.delete(id)
    this.pinch = null
    this.drag = null
    // One finger left after a pinch: keep panning from where it is now, and
    // never let it count as a tap.
    const [rest] = this.pointers.values()
    if (this.pointers.size === 1 && rest) {
      rest.moved = true
      this.drag = { startX: rest.x, startY: rest.y, camX: this.camera.x, camY: this.camera.y, moved: true }
    }
  }

  private handleDoubleClick(e: MouseEvent) {
    const { x, y } = this.getPos(e)
    const hit = this.hitTestEntity(x, y)
    if (hit) {
      this.selectedEntity = { kind: hit.kind, id: hit.id }
      this.selected = null
      this.callbacks.onSelect?.(null)
      this.callbacks.onSelectEntity?.(hit.profile)
      this.focusEntity(hit.kind, hit.id, true)
      return
    }
    // What you see is what you click: a visible tower wins over the hidden
    // street behind it, and only open ground starts a walk.
    const b = this.pickBuilding(x, y)
    if (b) {
      this.focusBuilding(b, Math.max(1.25, this.camera.zoom * 1.4))
      return
    }
    const { cellX, cellY } = this.groundCell(x, y)
    if (useCityStore.getState().player.mode !== 'citizen') {
      this.focusCell(cellX, cellY, clamp(this.camera.zoom * 1.8, MIN_ZOOM, MAX_ZOOM))
    } else if (!this.walkPlayerTo(cellX, cellY)) {
      this.callbacks.onNoRoute?.()
    }
  }

  private updateHover(x: number, y: number, clientX: number, clientY: number) {
    const entity = this.hitTestEntity(x, y)
    const b = entity ? null : this.pickBuilding(x, y)
    if (b || this.hovered) this.callbacks.onHover?.(b, clientX, clientY)
    this.hovered = b
    this.canvas.style.cursor = b || entity ? 'pointer' : 'grab'
  }

  private clearHover() {
    if (this.hovered) {
      this.hovered = null
      this.callbacks.onHover?.(null, 0, 0)
    }
    this.canvas.style.cursor = 'grab'
  }

  private resolveEntity(kind: EntityKind, id: string): EntityVisual | null {
    if (kind === 'pedestrian') {
      const n = this.pedMap.get(id)
      if (!n) return null
      return { kind, id, x: n.x, y: n.y, z: 0.5, color: n.color, label: 'CITIZEN', profile: pedestrianEntity(n) }
    }
    if (kind === 'vehicle') {
      const v = this.vehicleMap.get(id)
      if (!v) return null
      const x = v.axis === 'x' ? v.pos : v.lane
      const y = v.axis === 'x' ? v.lane : v.pos
      return { kind, id, x, y, z: 1, color: v.color, label: 'VEHICLE', profile: vehicleEntity(v) }
    }
    const train = this.trainMap.get(id)
    if (!train) return null
    const rail = this.city.rails.find((r) => r.id === train.lineId)
    if (!rail) return null
    const x = rail.axis === 'x' ? train.pos : rail.coord
    const y = rail.axis === 'x' ? rail.coord : train.pos
    return { kind, id, x, y, z: rail.z + 3, color: rail.color, label: 'TRANSIT', profile: trainEntity(train, rail) }
  }

  /** Current readout for a moving signal. */
  describeEntity(kind: EntityKind, id: string) {
    return this.resolveEntity(kind, id)?.profile ?? null
  }

  private hitTestEntity(x: number, y: number): EntityVisual | null {
    const zoom = this.camera.zoom
    let best: EntityVisual | null = null
    let bestScore = Infinity
    // Only things the player can actually see are clickable: people are not
    // drawn below 0.4 zoom, and towers hide whatever is behind them.
    const hidden = (gx: number, gy: number, px: number, py: number) =>
      !this.inCutaway(px, py) && this.occluderAt(gx, gy) !== null

    for (const n of zoom >= 0.4 ? this.city.pedestrians : []) {
      const p = project(this.view, n.x, n.y, 0.5)
      const dx = p[0] - x
      const dy = p[1] - y
      const radius = clamp(5.5 * zoom + 2, 5, 12)
      const dist = dx * dx + dy * dy
      if (dist < radius * radius && dist < bestScore && !hidden(n.x, n.y, p[0], p[1])) {
        bestScore = dist
        best = { kind: 'pedestrian', id: n.id, x: n.x, y: n.y, z: 0.5, color: n.color, label: 'CITIZEN', profile: pedestrianEntity(n) }
      }
    }

    for (const v of zoom >= 0.3 ? this.city.vehicles : []) {
      const vx = v.axis === 'x' ? v.pos : v.lane
      const vy = v.axis === 'x' ? v.lane : v.pos
      const p = project(this.view, vx, vy, 1)
      const dx = p[0] - x
      const dy = p[1] - y
      const radius = clamp(8 * zoom + 3, 7, 18)
      const dist = dx * dx + dy * dy
      if (dist < radius * radius && dist < bestScore && !hidden(vx, vy, p[0], p[1])) {
        bestScore = dist
        best = { kind: 'vehicle', id: v.id, x: vx, y: vy, z: 1, color: v.color, label: 'VEHICLE', profile: vehicleEntity(v) }
      }
    }

    for (const train of this.city.trains) {
      const rail = this.city.rails.find((r) => r.id === train.lineId)
      if (!rail) continue
      const carLen = rail.kind === 'highway' ? 5 : 6.2
      const gap = rail.kind === 'highway' ? 3.2 : 2.2
      for (let c = 0; c < train.cars; c++) {
        const pos = train.pos - c * (carLen + gap) * train.dir
        if (pos < rail.from - 20 || pos > rail.to + 20) continue
        const tx = rail.axis === 'x' ? pos : rail.coord
        const ty = rail.axis === 'x' ? rail.coord : pos
        const p = project(this.view, tx, ty, rail.z + 3)
        const dx = p[0] - x
        const dy = p[1] - y
        const radius = clamp(11 * zoom + 4, 9, 22)
        const dist = dx * dx + dy * dy
        if (dist < radius * radius && dist < bestScore) {
          bestScore = dist
          best = { kind: 'train', id: train.id, x: tx, y: ty, z: rail.z + 3, color: rail.color, label: 'TRANSIT', profile: trainEntity(train, rail) }
        }
      }
    }

    return best
  }

  private breakFollow() {
    if (!this.followTarget) return
    this.followTarget = null
    this.callbacks.onFollowChange?.(false)
  }

  focusEntity(kind: EntityKind, id: string, follow = false) {
    this.stopPlayerFollow()
    const entity = this.resolveEntity(kind, id)
    if (!entity) return
    this.selectedEntity = { kind, id }
    this.selected = null
    const sx = (entity.x - entity.y) * (TILE_W / 2)
    const sy = (entity.x + entity.y) * (TILE_H / 2) - entity.z * 0.55
    this.followZoom = Math.max(1.15, this.camera.zoom)
    this.target = { x: sx, y: sy, zoom: this.followZoom }
    if (follow) {
      this.followTarget = { kind, id }
      this.callbacks.onFollowChange?.(true)
    }
  }

  /** Index every lot, then seal the pockets that no street leads to. */
  private buildLots() {
    const size = this.city.size
    const lots = new Int32Array(size * size).fill(-1)
    this.city.buildings.forEach((b, index) => {
      const x1 = Math.min(size, Math.ceil(b.x + b.w))
      const y1 = Math.min(size, Math.ceil(b.y + b.d))
      for (let y = Math.max(0, Math.floor(b.y)); y < y1; y++) {
        for (let x = Math.max(0, Math.floor(b.x)); x < x1; x++) lots[y * size + x] = index
      }
    })
    const mask = new Uint8Array(size * size).fill(1)
    // The corner cell is always road; flood outwards from it.
    const stack = [0]
    mask[0] = 0
    while (stack.length) {
      const cell = stack.pop() as number
      const x = cell % size
      const y = Math.floor(cell / size)
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue
        const next = ny * size + nx
        if (mask[next] === 0 || lots[next] >= 0) continue
        mask[next] = 0
        stack.push(next)
      }
    }
    return { lots, mask }
  }

  setFollowingEntity(target: FollowTarget) {
    if (target) this.stopPlayerFollow()
    // Letting go of a signal stops the camera where it is, but must not cancel
    // a move that something else already started.
    if (this.followTarget && !target) this.target = null
    this.followTarget = target
    if (target) this.followZoom = Math.max(1.15, this.camera.zoom)
    this.callbacks.onFollowChange?.(!!target)
  }

  setPhotoMode(on: boolean) {
    this.photoMode = on
    this.view.photoMode = on
  }

  setScanMode(on: boolean) {
    this.scanMode = on
    this.view.scanMode = on
  }

  setQuality(quality: QualityLevel) {
    this.quality = quality
    this.autoScale = 1
    this.resize()
  }

  /** Hand the engine the current day-phase and weather presentation. */
  setEnvironment(env: { daylight?: number; weather?: ViewWeather }) {
    let changed = false
    if (env.daylight !== undefined && Math.abs(env.daylight - this.daylight) > 0.02) {
      this.daylight = env.daylight
      changed = true
    }
    if (env.weather !== undefined && env.weather !== this.weather) {
      this.weather = env.weather
      changed = true
    }
    if (changed) this.contentRev += 1
  }

  captureFrame() {
    return this.canvas.toDataURL('image/png')
  }

  private groundCell(x: number, y: number) {
    const worldX = this.camera.x + (x - this.width / 2) / this.camera.zoom
    const worldY = this.camera.y + (y - this.height / 2) / this.camera.zoom
    return { cellX: worldX / TILE_W + worldY / TILE_H, cellY: worldY / TILE_H - worldX / TILE_W }
  }

  /** The building under a screen point, exactly as it is drawn. */
  private pickBuilding(x: number, y: number): Building | null {
    const { cellX, cellY } = this.groundCell(x, y)
    if (!this.inCutaway(x, y)) return this.occluderAt(cellX, cellY, 0)
    const size = this.city.size
    const cx = Math.floor(cellX)
    const cy = Math.floor(cellY)
    if (cx < 0 || cy < 0 || cx >= size || cy >= size) return null
    return this.city.buildings[this.lotGrid[cy * size + cx]] ?? null
  }

  private clampCamera() {
    const size = this.city.size
    const spanX = size * TILE_W
    const spanY = size * TILE_H
    this.camera.x = clamp(this.camera.x, -spanX / 2 - 500, spanX / 2 + 500)
    this.camera.y = clamp(this.camera.y, -500, spanY + 500)
  }

  private emitCameraInfo() {
    if (this.time - this.lastInfo < 0.18) return
    this.lastInfo = this.time
    const sx = this.camera.x
    const sy = this.camera.y
    const cellX = clamp(sx / TILE_W + sy / TILE_H, 0, this.city.size)
    const cellY = clamp(sy / TILE_H - sx / TILE_W, 0, this.city.size)
    const district = districtForCell(cellX, cellY)
    const level: CameraInfo['level'] =
      this.camera.zoom < 0.25 ? 'OVERVIEW' : this.camera.zoom < 0.78 ? 'DISTRICT' : this.camera.zoom < 1.65 ? 'STREET' : 'INTERIOR'
    const key = `${district}-${level}-${Math.round(cellX / 4)}-${Math.round(cellY / 4)}-${Math.round(this.camera.zoom * 20)}`
    // Also re-emit while the camera is still travelling (smooth follow would
    // otherwise freeze the coord rail until it crossed a cell boundary).
    const moved = Math.hypot(sx - this.lastInfoX, sy - this.lastInfoY) > 40
    if (key === this.lastInfoKey && !moved) return
    this.lastInfoKey = key
    this.lastInfoX = sx
    this.lastInfoY = sy
    this.lastInfoKey = key
    this.callbacks.onCamera?.({
      x: sx,
      y: sy,
      zoom: this.camera.zoom,
      cellX,
      cellY,
      district,
      level,
    })
  }

  focusCell(cellX: number, cellY: number, zoom = this.camera.zoom, animate = true) {
    this.breakFollow()
    this.stopPlayerFollow()
    const sx = (cellX - cellY) * (TILE_W / 2)
    const sy = (cellX + cellY) * (TILE_H / 2)
    const next = { x: sx, y: sy, zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) }
    if (animate) {
      this.target = next
    } else {
      this.target = null
      this.camera.x = next.x
      this.camera.y = next.y
      this.camera.zoom = next.zoom
      this.clampCamera()
    }
  }

  focusDistrict(id: DistrictId, zoom = 0.9) {
    const d = getDistrict(id)
    this.focusCell(d.center.x, d.center.y, zoom)
    this.clearHover()
  }

  focusBuilding(b: Building, zoom = 1.45) {
    this.focusCell(b.x + b.w / 2, b.y + b.d / 2, zoom)
    this.selectedEntity = null
    this.selected = b
    this.callbacks.onSelect?.(b)
    this.clearHover()
  }

  selectBuilding(b: Building | null) {
    this.selected = b
    if (b) this.selectedEntity = null
  }

  /** Drop the moving-signal reticle and stop tracking it. */
  clearEntity() {
    this.selectedEntity = null
    this.setFollowingEntity(null)
  }

  overview() {
    this.focusCell(this.city.size / 2, this.city.size / 2, 0.16)
  }

  resetView() {
    this.focusCell(this.city.size / 2, this.city.size / 2, 0.5)
  }

  zoomBy(factor: number) {
    if (this.playerFollow || this.followTarget) {
      this.followZoom = clamp(this.followZoom * factor, MIN_ZOOM, MAX_ZOOM)
      return
    }
    // Build on the pending target so quick repeated presses add up.
    const from = this.target ?? this.camera
    this.target = { x: from.x, y: from.y, zoom: clamp(from.zoom * factor, MIN_ZOOM, MAX_ZOOM) }
  }

  setOverlay(mode: OverlayMode) {
    this.overlay = mode
    this.view.overlay = mode
  }

  setEvents(events: CityEvent[]) {
    this.events = events
    this.view.events = events
    this.contentRev += 1
  }

  getCamera() {
    return { ...this.camera }
  }

  getViewport() {
    return { width: this.width, height: this.height, camera: { ...this.camera } }
  }

  /** The four screen corners in cell space: a diamond on the city grid. */
  getViewCorners(): Array<{ x: number; y: number }> {
    return [
      [0, 0],
      [this.width, 0],
      [this.width, this.height],
      [0, this.height],
    ].map(([sx, sy]) => {
      const { cellX, cellY } = this.groundCell(sx, sy)
      return { x: cellX, y: cellY }
    })
  }

  getTime() {
    return this.time
  }
}
