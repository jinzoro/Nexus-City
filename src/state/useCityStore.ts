import { create } from 'zustand'
import type {
  Bookmark,
  Building,
  CameraInfo,
  CityData,
  CityEvent,
  DistrictId,
  FactionId,
  GoalContext,
  NewsItem,
  OverlayMode,
  QualityLevel,
  SelectedEntity,
  ViewWeather,
} from '../types'
import type { CityEngine } from '../engine/CityEngine'
import { ambient } from '../audio/ambient'
import { buildingCodexId, defaultBookmarks, getFaction, GOALS, createNewsItem } from '../data/world'
import { CIVIC_COOLDOWN, CIVIC_REACTIONS, createEventForType } from '../data/events'
import { getDistrict } from '../data/city'
import {
  type Contract,
  type UpgradeId,
  GOAL_REWARD,
  REACH,
  RIDE_FARE,
  STARTING_CREDITS,
  UPGRADES,
  createOffers,
  distanceToLot,
  payoutFor,
  rankFor,
} from '../data/contracts'
import { useSocialStore } from '../social/useSocialStore'
import {
  CASCADE_RULES,
  MAX_CASCADE_CHAIN,
  createCascadeEvent,
  createEconomy,
  daylightForHour,
  stepEconomy,
  type EconomyState,
} from '../sim/economy'

export type PanelId = 'jobs' | 'map' | 'sectors' | 'transit' | 'systems' | 'messages' | 'profile' | 'settings' | null

const STORAGE_KEY = 'nexus-city-progress-v1'

/** `eventId:targetType` keys that already produced a cascade follow-up. */
const firedCascades = new Set<string>()

interface PersistedProgress {
  discovered: string[]
  visitedDistricts: DistrictId[]
  tracked: string[]
  bookmarks: Bookmark[]
  quality: QualityLevel
  onboardingDone: boolean
  factionRep: Record<FactionId, number>
  codexFound: string[]
  goalsDone: string[]
  workerLayers: boolean
  credits: number
  creditsEarned: number
  jobsDone: number
  ridesTaken: number
  festivalsThrown: number
  upgrades: UpgradeId[]
  contract: Contract | null
}

function readProgress(): Partial<PersistedProgress> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Partial<PersistedProgress>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

const savedProgress = typeof window === 'undefined' ? {} : readProgress()

let persistTimer = 0
function persistSoon() {
  if (typeof window === 'undefined') return
  window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    try {
      const state = useCityStore.getState()
      const payload: PersistedProgress = {
        discovered: state.discovered,
        visitedDistricts: state.visitedDistricts,
        tracked: state.tracked,
        bookmarks: state.bookmarks,
        quality: state.quality,
        onboardingDone: state.onboardingDone,
        factionRep: state.factionRep,
        codexFound: state.codexFound,
        goalsDone: state.goalsDone,
        workerLayers: state.workerLayers,
        credits: state.credits,
        creditsEarned: state.creditsEarned,
        jobsDone: state.jobsDone,
        ridesTaken: state.ridesTaken,
        festivalsThrown: state.festivalsThrown,
        upgrades: state.upgrades,
        contract: state.contract,
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    } catch {
      /* storage unavailable — progress stays in-session */
    }
  }, 260)
}

export interface Toast {
  id: string
  title: string
  message: string
  severity: CityEvent['severity']
}

export interface LogEntry {
  id: string
  time: string
  title: string
  message: string
  severity: CityEvent['severity']
  district?: DistrictId
}

export interface CityStats {
  population: number
  power: number
  network: number
  stability: number
  traffic: number
  transit: number
  air: number
  temperature: number
}

export interface WeatherState {
  label: string
  detail: string
  humidity: number
  wind: number
}

export interface CameraState extends CameraInfo {}

const initialCamera: CameraState = {
  x: 0,
  y: 1188,
  zoom: 0.5,
  cellX: 99,
  cellY: 99,
  district: 'central',
  level: 'DISTRICT',
}

const initialStats: CityStats = {
  population: 12_437_000,
  power: 94.2,
  network: 98.7,
  stability: 91.4,
  traffic: 76,
  transit: 82,
  air: 64,
  temperature: 19,
}

export type PlayerMode = 'citizen' | 'survey'

export interface MoveKeys {
  up: boolean
  down: boolean
  left: boolean
  right: boolean
  sprint: boolean
}

interface PlayerState {
  x: number
  y: number
  facing: 'left' | 'right' | 'up' | 'down'
  moving: boolean
  mode: PlayerMode
  target: { x: number; y: number } | null
  path: { x: number; y: number }[]
}

interface CityStore {
  engine: CityEngine | null
  setEngine: (engine: CityEngine | null) => void

  city: CityData | null
  buildingsById: Map<string, Building>
  setCity: (city: CityData) => void
  getBuilding: (id: string | null) => Building | null

  camera: CameraState
  setCamera: (camera: CameraInfo) => void

  player: PlayerState
  setPlayer: (p: Partial<PlayerState>) => void
  playerStop: () => void
  playerFollow: boolean
  setPlayerFollow: (on: boolean) => void
  togglePlayerFollow: () => void
  locatePlayer: () => void
  togglePlayerMode: () => void
  moveKeys: MoveKeys
  setMoveKey: (key: keyof MoveKeys, on: boolean) => void
  clearMoveKeys: () => void

  hoveredId: string | null
  hoverX: number
  hoverY: number
  setHover: (building: Building | null, x: number, y: number) => void

  selectedId: string | null
  setSelected: (building: Building | null) => void
  clearSelection: () => void

  selectedEntity: SelectedEntity | null
  selectEntity: (entity: SelectedEntity) => void
  clearEntity: () => void
  followingEntity: boolean
  setFollowingEntity: (following: boolean) => void

  photoMode: boolean
  setPhotoMode: (on: boolean) => void
  togglePhotoMode: () => void

  scanMode: boolean
  toggleScanMode: () => void

  quality: QualityLevel
  setQuality: (quality: QualityLevel) => void
  workerLayers: boolean
  setWorkerLayers: (on: boolean) => void

  bookmarks: Bookmark[]
  addBookmark: (bookmark: Omit<Bookmark, 'id'>) => void
  removeBookmark: (id: string) => void

  factionRep: Record<FactionId, number>
  adjustRep: (faction: FactionId, delta: number) => void

  codexFound: string[]
  discoverCodex: (id: string) => void

  news: NewsItem[]
  pushNews: (item: NewsItem) => void

  onboardingDone: boolean
  finishOnboarding: () => void
  helpOpen: boolean
  setHelpOpen: (open: boolean) => void

  activePanel: PanelId
  setPanel: (panel: PanelId) => void
  togglePanel: (panel: Exclude<PanelId, null>) => void

  overlay: OverlayMode
  setOverlay: (overlay: OverlayMode) => void

  facilityOpen: boolean
  /** True when the facility was entered on foot (avatar adjacent to the lot). */
  facilityWalkIn: boolean
  openFacility: (onFoot?: boolean) => void
  closeFacility: () => void

  searchOpen: boolean
  setSearchOpen: (open: boolean) => void

  audioEnabled: boolean
  toggleAudio: () => Promise<void>

  introDone: boolean
  finishIntro: () => void

  events: CityEvent[]
  eventLog: LogEntry[]
  addEvent: (event: CityEvent) => void
  removeEvent: (id: string) => void
  addLog: (entry: Omit<LogEntry, 'id' | 'time'> & { time?: string }) => void
  transmit: (text: string) => void

  toasts: Toast[]
  pushToast: (toast: Omit<Toast, 'id'>) => void
  dismissToast: (id: string) => void

  discovered: string[]
  discover: (id: string) => void
  visitedDistricts: DistrictId[]
  visitDistrict: (id: DistrictId) => void
  tracked: string[]
  toggleTracked: (id: string) => void

  stats: CityStats
  setStats: (stats: Partial<CityStats>) => void
  weather: WeatherState
  setWeather: (weather: WeatherState) => void
  clock: string
  setClock: (clock: string) => void
  fps: number
  setFps: (fps: number) => void

  goalsDone: string[]
  checkGoals: () => void
  festivalsThrown: number

  economy: EconomyState
  /** Advance the district economy and fire any due cascade chains. */
  tickEconomy: (dt?: number) => void
  runCascades: () => void

  /** The citizen's own wallet; `economy.credits` is the city's ledger. */
  credits: number
  creditsEarned: number
  jobsDone: number
  ridesTaken: number
  upgrades: UpgradeId[]
  offers: Contract[]
  contract: Contract | null
  refreshOffers: () => void
  acceptContract: (id: string) => void
  abandonContract: () => void
  /** Do the current stop's action, if the citizen is standing next to it. */
  interact: () => void
  /** Walk the citizen to the current stop. */
  walkToContract: () => void
  walkToBuilding: (building: Building) => void
  buyUpgrade: (id: UpgradeId) => void
  rideTo: (stationId: string) => void

  /** Epoch ms each civic action / faction channel becomes usable again. */
  cooldowns: Record<string, number>
  startCooldown: (key: string, seconds: number) => void

  dispatchEvent: (event: CityEvent) => void
  /** Player-triggered civic action; false while it is cooling down or running. */
  triggerEvent: (type: CityEvent['type'], district?: DistrictId) => boolean
  /** Close the open panel and move the camera, so you see where you went. */
  jump: (move: (engine: CityEngine) => void) => void
}

const CLEAR_AIR: WeatherState = { label: 'CLEAR AIR', detail: 'CEILING VENTS IDLE', humidity: 71, wind: 3.2 }

const EVENT_WEATHER: Partial<Record<CityEvent['type'], WeatherState & { kind: ViewWeather }>> = {
  rain: { kind: 'rain', label: 'ACID DRIZZLE', detail: 'CEILING VENTS / LOW VISIBILITY', humidity: 94, wind: 6.4 },
  weather: { kind: 'haze', label: 'PARTICULATE HAZE', detail: 'VISIBILITY REDUCED / OUTER RING', humidity: 79, wind: 4.1 },
  festival: { kind: 'festival', label: 'NEON FESTIVAL', detail: 'HOLO PARADE / HIGH AUDIO', humidity: 66, wind: 2.4 },
}

/** Weather comes from the newest live event that has any, else the air is clear. */
function weatherFor(events: CityEvent[]) {
  const source = [...events].reverse().find((e) => EVENT_WEATHER[e.type])
  if (!source) return { weather: CLEAR_AIR, kind: 'clear' as const }
  const { kind, ...weather } = EVENT_WEATHER[source.type]!
  return { weather, kind }
}

const nowTime = (minutesAgo = 0) => {
  const d = new Date(Date.now() - minutesAgo * 60_000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

const INITIAL_REP: Record<FactionId, number> = {
  civic: 50,
  kuro: 44,
  aureus: 36,
  guild: 52,
  cortex: 41,
  verdant: 58,
}

const SEED_NEWS: NewsItem[] = [
  {
    id: 'news-seed-1',
    headline: 'CEILING CONDENSERS START A NEW CYCLE',
    body: 'The vents are on schedule. Expect low haze over the outer ring for the next hour.',
    time: nowTime(16).slice(0, 5),
    tone: 'calm',
  },
  {
    id: 'news-seed-2',
    headline: 'MARKET STALLS STAY OPEN LATE',
    body: 'The Neon Market reports a strong trading cycle. Noodle queues already forming.',
    time: nowTime(9).slice(0, 5),
    tone: 'trade',
  },
  {
    id: 'news-seed-3',
    headline: 'MAGLEV CYAN LINE RUNNING NOMINAL',
    body: 'All five cars reporting. Transit authority says the load is within tolerance.',
    time: nowTime(4).slice(0, 5),
    tone: 'calm',
  },
]

const seedLog: LogEntry[] = [
  {
    id: 'seed-1',
    time: nowTime(2),
    title: 'CIVIC MESH ONLINE',
    message: 'All nine districts synchronized to the Central Nexus clock.',
    severity: 'info',
  },
  {
    id: 'seed-2',
    time: nowTime(7),
    title: 'WEATHER CONTROL',
    message: 'Ceiling condensers cycling. No drizzle on the schedule.',
    severity: 'info',
  },
  {
    id: 'seed-3',
    time: nowTime(12),
    title: 'PATROL NETWORK',
    message: '42 drone units active above the transit spine. No anomalies.',
    severity: 'info',
  },
]

/** Old shared key, kept as the guest slot and as a one-time migration source. */
const LEGACY_PLAYER_KEY = 'nexus.player'

function readSavedPlayer(key: string): { x: number; y: number } | null {
  try {
    const raw = window.localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed.x === 'number' && typeof parsed.y === 'number' ? parsed : null
  } catch {
    return null
  }
}

const savedPlayer = readSavedPlayer(LEGACY_PLAYER_KEY)

const defaultPlayer: PlayerState = {
  x: savedPlayer?.x ?? 99,
  y: savedPlayer?.y ?? 107,
  facing: 'down',
  moving: false,
  mode: 'citizen',
  target: null,
  path: [],
}

export const useCityStore = create<CityStore>()((set, get) => ({
  engine: null,
  setEngine: (engine) => {
    set({ engine })
    // A fresh engine (e.g. after signing back in) starts with no live state.
    engine?.setEvents(get().events)
    engine?.setOverlay(get().overlay)
  },

  city: null,
  buildingsById: new Map(),
  setCity: (city) =>
    set((state) => ({
      city,
      buildingsById: new Map(city.buildings.map((b) => [b.id, b])),
      // A new seed renames every building; a saved job there can't be finished.
      contract: state.contract?.steps.every((step) => city.buildings.some((b) => b.id === step.buildingId))
        ? state.contract
        : null,
      bookmarks: state.bookmarks.length ? state.bookmarks : defaultBookmarks(city),
    })),
  getBuilding: (id) => (id ? get().buildingsById.get(id) ?? null : null),

  camera: initialCamera,
  setCamera: (camera) => set({ camera }),

  player: defaultPlayer,
  setPlayer: (p) => set((s) => ({ player: { ...s.player, ...p } })),
  playerStop: () => set((s) => ({ player: { ...s.player, moving: false, target: null, path: [] } })),
  playerFollow: false,
  setPlayerFollow: (on) => {
    set({ playerFollow: on })
    get().engine?.setPlayerFollow(on)
  },
  togglePlayerFollow: () => get().setPlayerFollow(!get().playerFollow),
  locatePlayer: () => {
    const state = get()
    if (state.facilityOpen) state.closeFacility()
    if (state.player.mode !== 'citizen') set({ player: { ...state.player, mode: 'citizen' } })
    get().setPlayerFollow(true)
  },
  moveKeys: { up: false, down: false, left: false, right: false, sprint: false },
  setMoveKey: (key, on) => set((s) => (s.moveKeys[key] === on ? s : { moveKeys: { ...s.moveKeys, [key]: on } })),
  clearMoveKeys: () => set({ moveKeys: { up: false, down: false, left: false, right: false, sprint: false } }),
  togglePlayerMode: () => {
    const mode = get().player.mode === 'citizen' ? 'survey' : 'citizen'
    set((s) => ({ player: { ...s.player, mode, moving: false, target: null, path: [] } }))
    get().pushToast({
      title: mode === 'citizen' ? 'CITIZEN MODE' : 'SURVEY MODE',
      message: mode === 'citizen' ? 'WASD to walk, or double-click open ground to walk there.' : 'Double-click focuses the camera instead of walking.',
      severity: 'info',
    })
  },

  hoveredId: null,
  hoverX: 0,
  hoverY: 0,
  setHover: (building, x, y) => {
    if (!building) {
      if (get().hoveredId !== null) set({ hoveredId: null })
      return
    }
    set({ hoveredId: building.id, hoverX: x, hoverY: y })
  },

  selectedId: null,
  setSelected: (building) => {
    set({ selectedId: building?.id ?? null, selectedEntity: null, followingEntity: false })
    if (building) {
      get().discover(building.id)
      // Only landmarks have a codex entry of their own.
      if (building.landmark) get().discoverCodex(buildingCodexId(building))
      get().engine?.clearEntity()
    }
  },
  clearSelection: () => {
    get().engine?.selectBuilding(null)
    set({ selectedId: null })
  },

  selectedEntity: null,
  selectEntity: (entity) => {
    get().engine?.selectBuilding(null)
    set({ selectedEntity: entity, selectedId: null, facilityOpen: false, activePanel: null })
  },
  clearEntity: () => {
    get().engine?.clearEntity()
    set({ selectedEntity: null, followingEntity: false })
  },
  followingEntity: false,
  setFollowingEntity: (following) => set({ followingEntity: following }),

  photoMode: false,
  setPhotoMode: (on) => set({ photoMode: on }),
  togglePhotoMode: () => set({ photoMode: !get().photoMode }),

  scanMode: false,
  toggleScanMode: () => {
    const scanMode = !get().scanMode
    set({ scanMode })
    get().pushToast({
      title: scanMode ? 'SCAN MODE ENGAGED' : 'SCAN MODE DISENGAGED',
      message: scanMode ? 'Structural silhouettes and concentrations highlighted.' : 'Returning to clean city view.',
      severity: 'info',
    })
  },

  workerLayers: savedProgress.workerLayers ?? true,
  setWorkerLayers: (on) => {
    set({ workerLayers: on })
    get().engine?.setWorkerLayers(on)
    persistSoon()
    get().pushToast({
      title: 'LAYER RENDERER',
      message: on ? 'Static layers now build on the OffscreenCanvas worker.' : 'Static layers render on the main thread.',
      severity: 'info',
    })
  },

  quality: (savedProgress.quality as QualityLevel) || 'auto',
  setQuality: (quality) => {
    set({ quality })
    get().engine?.setQuality(quality)
    persistSoon()
    get().pushToast({ title: 'RENDER QUALITY', message: `Quality profile set to ${quality.toUpperCase()}.`, severity: 'info' })
  },

  bookmarks: savedProgress.bookmarks && savedProgress.bookmarks.length ? savedProgress.bookmarks : [],
  addBookmark: (bookmark) => {
    const id = `bm-${Date.now().toString(36)}`
    set({ bookmarks: [...get().bookmarks, { ...bookmark, id }].slice(-12) })
    persistSoon()
    get().pushToast({ title: 'VANTAGE SAVED', message: `${bookmark.name} pinned to the camera rail.`, severity: 'info' })
    get().checkGoals()
  },
  removeBookmark: (id) => {
    set({ bookmarks: get().bookmarks.filter((b) => b.id !== id) })
    persistSoon()
  },

  factionRep: { ...INITIAL_REP, ...(savedProgress.factionRep ?? {}) },
  adjustRep: (faction, delta) => {
    const current = get().factionRep[faction] ?? 50
    const next = Math.max(0, Math.min(100, current + delta))
    set({ factionRep: { ...get().factionRep, [faction]: next } })
    persistSoon()
    // A faction that likes you opens its file.
    if (next >= 60) get().discoverCodex(`fac-${faction}`)
  },

  // Older saves filed an entry for every ordinary building, which do not exist.
  codexFound: [
    ...new Set([
      ...(savedProgress.codexFound ?? []).filter((id) => !id.startsWith('lm-b-')),
      ...(savedProgress.visitedDistricts ?? ['central']).map((id) => `dist-${id}`),
    ]),
  ],
  discoverCodex: (id) => {
    if (get().codexFound.includes(id)) return
    set({ codexFound: [...get().codexFound, id] })
    persistSoon()
    get().checkGoals()
  },

  news: SEED_NEWS,
  pushNews: (item) => set({ news: [item, ...get().news].slice(0, 14) }),

  onboardingDone: savedProgress.onboardingDone ?? false,
  finishOnboarding: () => {
    set({ onboardingDone: true, helpOpen: false })
    persistSoon()
  },
  helpOpen: false,
  setHelpOpen: (helpOpen) => set({ helpOpen }),

  activePanel: null,
  setPanel: (panel) => set({ activePanel: panel, facilityOpen: false, searchOpen: false }),
  togglePanel: (panel) => set({ activePanel: get().activePanel === panel ? null : panel, facilityOpen: false }),

  overlay: 'none',
  setOverlay: (overlay) => {
    get().engine?.setOverlay(overlay)
    set({ overlay })
  },

  facilityOpen: false,
  facilityWalkIn: false,
  openFacility: (onFoot = false) =>
    set({ facilityOpen: true, facilityWalkIn: onFoot, activePanel: null, searchOpen: false }),
  closeFacility: () => set({ facilityOpen: false }),

  searchOpen: false,
  setSearchOpen: (open) => set({ searchOpen: open }),

  audioEnabled: false,
  toggleAudio: async () => {
    if (get().audioEnabled) {
      ambient.stop()
      set({ audioEnabled: false })
      return
    }
    try {
      await ambient.start(get().camera.district)
      set({ audioEnabled: true })
      get().pushToast({ title: 'AUDIO LINK OPEN', message: 'Ambient city feed routed to local output.', severity: 'info' })
    } catch {
      set({ audioEnabled: false })
      get().pushToast({ title: 'AUDIO LINK FAILED', message: 'Output device refused the connection.', severity: 'warning' })
    }
  },

  introDone: false,
  finishIntro: () => set({ introDone: true }),

  events: [],
  eventLog: seedLog,
  addEvent: (event) => {
    set({ events: [...get().events, event] })
    get().addLog({
      title: event.title,
      message: event.message,
      severity: event.severity,
      district: event.district,
      time: nowTime(),
    })
    get().pushToast({
      title: event.title,
      message: event.message,
      severity: event.severity,
    })
  },
  removeEvent: (id) => {
    const removed = get().events.find((e) => e.id === id)
    if (!removed) return
    const events = get().events.filter((e) => e.id !== id)
    const { weather, kind } = weatherFor(events)
    set({ events, weather })
    get().engine?.setEvents(events)
    get().engine?.setEnvironment({ weather: kind })
    get().addLog({
      title: 'EVENT CLEARED',
      message: `${removed.title} resolved. Civic systems returning to nominal.`,
      severity: 'info',
      district: removed.district,
    })
  },
  addLog: (entry) =>
    set({
      eventLog: [
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time: entry.time ?? nowTime(),
          title: entry.title,
          message: entry.message,
          severity: entry.severity,
          district: entry.district,
        },
        ...get().eventLog,
      ].slice(0, 120),
    }),
  transmit: (text) => {
    const message = text.trim()
    if (!message) return
    get().addLog({
      title: 'CITIZEN TRANSMISSION',
      message,
      severity: 'info',
    })
    get().pushToast({ title: 'MESSAGE SENT', message: 'Encrypted packet accepted by the civic relay.', severity: 'info' })
  },

  toasts: [],
  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    set({ toasts: [...get().toasts, { ...toast, id }].slice(-3) })
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  discovered: savedProgress.discovered ?? [],
  discover: (id) => {
    if (get().discovered.includes(id)) return
    set({ discovered: [...get().discovered, id] })
    persistSoon()
    get().checkGoals()
  },
  visitedDistricts: savedProgress.visitedDistricts ?? ['central'],
  visitDistrict: (id) => {
    if (get().visitedDistricts.includes(id)) return
    set({ visitedDistricts: [...get().visitedDistricts, id] })
    get().discoverCodex(`dist-${id}`)
    persistSoon()
    get().checkGoals()
  },
  tracked: savedProgress.tracked ?? [],
  toggleTracked: (id) => {
    const tracked = get().tracked
    if (tracked.includes(id)) {
      set({ tracked: tracked.filter((t) => t !== id) })
      get().pushToast({ title: 'TRACK RELEASED', message: 'Node removed from the watch list.', severity: 'info' })
    } else {
      set({ tracked: [...tracked, id] })
      get().pushToast({ title: 'NODE TRACKED', message: 'Telemetry will remain pinned to this structure.', severity: 'info' })
    }
    persistSoon()
    get().checkGoals()
  },

  stats: initialStats,
  setStats: (stats) => set({ stats: { ...get().stats, ...stats } }),
  weather: CLEAR_AIR,
  setWeather: (weather) => set({ weather }),
  clock: nowTime(),
  setClock: (clock) => set({ clock }),
  fps: 60,
  setFps: (fps) => set({ fps }),

  economy: createEconomy(),
  tickEconomy: (dt = 3) => {
    const s = get()
    const hour = Number(s.clock.slice(0, 2))
    const next = stepEconomy(s.economy, {
      dt,
      hour: Number.isFinite(hour) ? hour : 12,
      events: s.events,
      daylight: daylightForHour(Number.isFinite(hour) ? hour : 12),
    })
    set({ economy: next })
    s.runCascades()
  },
  runCascades: () => {
    const s = get()
    const now = Date.now()
    for (const rule of CASCADE_RULES) {
      for (const source of s.events) {
        if (source.type !== rule.from) continue
        if ((source.chain ?? 0) >= MAX_CASCADE_CHAIN) continue
        if (now - source.startedAt < rule.delay * 1000) continue
        const key = `${source.id}:${rule.to}`
        if (firedCascades.has(key)) continue
        // Never stack two events of the same type — the chain waits instead.
        // Read fresh state: earlier rules in this pass may have dispatched one.
        if (get().events.some((e) => e.type === rule.to)) continue
        if (firedCascades.size > 400) firedCascades.clear()
        firedCascades.add(key)
        const event = createCascadeEvent(rule, source)
        s.dispatchEvent(event)
        window.setTimeout(() => get().removeEvent(event.id), event.duration)
      }
    }
  },

  goalsDone: savedProgress.goalsDone ?? [],
  festivalsThrown: savedProgress.festivalsThrown ?? 0,
  checkGoals: () => {
    const s = get()
    const ctx: GoalContext = {
      visitedDistricts: s.visitedDistricts,
      tracked: s.tracked,
      discovered: s.discovered,
      codexFound: s.codexFound,
      bookmarks: s.bookmarks,
      festivalsThrown: s.festivalsThrown,
      jobsDone: s.jobsDone,
      ridesTaken: s.ridesTaken,
      creditsEarned: s.creditsEarned,
    }
    const newly = GOALS.filter((g) => !s.goalsDone.includes(g.id) && g.progress(ctx) >= g.target)
    if (!newly.length) return
    set({
      goalsDone: [...s.goalsDone, ...newly.map((g) => g.id)],
      credits: get().credits + newly.length * GOAL_REWARD,
    })
    persistSoon()
    for (const goal of newly) {
      s.pushToast({ title: `GOAL COMPLETE +${GOAL_REWARD} CR`, message: goal.title, severity: 'info' })
    }
  },

  dispatchEvent: (event) => {
    const state = get()
    state.addEvent(event)
    const { events } = get()
    const { weather, kind } = weatherFor(events)
    set({ weather })
    state.engine?.setEvents(events)
    state.engine?.setEnvironment({ weather: kind })
    state.pushNews(createNewsItem(state.city, event.district))
  },

  triggerEvent: (type, district) => {
    const state = get()
    const key = `civic:${type}`
    if ((state.cooldowns[key] ?? 0) > Date.now()) {
      state.pushToast({ title: 'ACTION COOLING DOWN', message: 'The city needs a moment before you push that again.', severity: 'warning' })
      return false
    }
    state.startCooldown(key, CIVIC_COOLDOWN)
    const event = createEventForType(type, district ?? state.camera.district)
    state.dispatchEvent(event)
    window.setTimeout(() => get().removeEvent(event.id), event.duration)
    for (const [faction, delta] of Object.entries(CIVIC_REACTIONS[type] ?? {})) {
      state.adjustRep(faction as FactionId, delta)
    }
    if (type === 'festival') set({ festivalsThrown: get().festivalsThrown + 1 })
    persistSoon()
    get().checkGoals()
    return true
  },

  jump: (move) => {
    const { engine } = get()
    set({ activePanel: null })
    if (engine) move(engine)
  },

  cooldowns: {},
  startCooldown: (key, seconds) => set({ cooldowns: { ...get().cooldowns, [key]: Date.now() + seconds * 1000 } }),

  credits: savedProgress.credits ?? STARTING_CREDITS,
  creditsEarned: savedProgress.creditsEarned ?? 0,
  jobsDone: savedProgress.jobsDone ?? 0,
  ridesTaken: savedProgress.ridesTaken ?? 0,
  upgrades: savedProgress.upgrades ?? [],
  offers: [],
  contract: savedProgress.contract ?? null,
  refreshOffers: () => {
    const { city, engine, player, events } = get()
    if (!city || !engine) return
    set({ offers: createOffers({ city, mask: engine.getWalkMask(), player, events }) })
  },
  acceptContract: (id) => {
    const offer = get().offers.find((o) => o.id === id)
    if (!offer || get().contract) return
    set({
      contract: { ...offer, step: 0, startedAt: Date.now() },
      offers: get().offers.filter((o) => o.id !== id),
      activePanel: null,
    })
    persistSoon()
    get().locatePlayer()
    get().pushToast({ title: 'CONTRACT ACCEPTED', message: `${offer.title}. Follow the dots to the first stop.`, severity: 'info' })
  },
  abandonContract: () => {
    const { contract } = get()
    if (!contract) return
    get().playerStop()
    set({ contract: null })
    get().adjustRep(contract.faction, -1)
    persistSoon()
    get().pushToast({ title: 'CONTRACT DROPPED', message: `${getFaction(contract.faction).name} will remember that. Standing −1.`, severity: 'warning' })
  },
  interact: () => {
    const state = get()
    const { contract, player } = state
    const step = contract?.steps[contract.step]
    const building = step ? state.getBuilding(step.buildingId) : null
    if (!contract || !step || !building || distanceToLot(player.x, player.y, building) > REACH) return
    state.playerStop()
    if (contract.step + 1 < contract.steps.length) {
      set({ contract: { ...contract, step: contract.step + 1 } })
      persistSoon()
      state.pushToast({
        title: `${step.action} — DONE`,
        message: `Stop ${contract.step + 1} of ${contract.steps.length}. Next: ${state.getBuilding(contract.steps[contract.step + 1].buildingId)?.name ?? 'the next stop'}.`,
        severity: 'info',
      })
      return
    }
    const elapsed = (Date.now() - contract.startedAt) / 1000
    const payout = payoutFor(contract, state.factionRep[contract.faction] ?? 50, state.upgrades, elapsed)
    const before = rankFor(state.jobsDone)
    set({
      contract: null,
      credits: state.credits + payout.total,
      creditsEarned: state.creditsEarned + payout.total,
      jobsDone: state.jobsDone + 1,
    })
    state.adjustRep(contract.faction, contract.rep)
    state.refreshOffers()
    persistSoon()
    const extras = [payout.rush && 'rush bonus', payout.trusted && 'trusted rate', payout.rig && 'courier rig'].filter(Boolean)
    state.pushToast({
      title: `CONTRACT PAID +${payout.total} CR`,
      message: `${contract.title}.${extras.length ? ` Includes ${extras.join(', ')}.` : ''} Standing +${contract.rep}.`,
      severity: 'info',
    })
    state.addLog({ title: 'CONTRACT COMPLETE', message: `${contract.title} paid ${payout.total} CR.`, severity: 'info', district: building.district })
    const after = rankFor(state.jobsDone + 1)
    if (after.name !== before.name) {
      state.pushToast({ title: 'NEW RANK', message: `The city knows you as ${after.name} now.`, severity: 'info' })
    }
    get().checkGoals()
  },
  walkToContract: () => {
    const { contract, getBuilding, walkToBuilding } = get()
    const step = contract?.steps[contract.step]
    const building = step ? getBuilding(step.buildingId) : null
    if (building) walkToBuilding(building)
  },
  walkToBuilding: (building) => {
    const { engine } = get()
    if (!engine) return
    if (engine.walkPlayerToBuilding(building)) {
      set({ activePanel: null })
      get().setPlayerFollow(true)
    } else {
      get().pushToast({ title: 'NO ROUTE', message: `No street leads to ${building.name}.`, severity: 'warning' })
    }
  },
  buyUpgrade: (id) => {
    const { credits, upgrades } = get()
    const upgrade = UPGRADES.find((u) => u.id === id)
    if (!upgrade || upgrades.includes(id) || credits < upgrade.cost) return
    if (upgrade.requires && !upgrades.includes(upgrade.requires)) return
    set({ credits: credits - upgrade.cost, upgrades: [...upgrades, id] })
    persistSoon()
    get().pushToast({ title: `${upgrade.name} INSTALLED`, message: upgrade.detail, severity: 'info' })
  },
  rideTo: (stationId) => {
    const state = get()
    const station = state.city?.stations.find((s) => s.id === stationId)
    if (!station || !state.engine) return
    if (state.events.some((e) => e.type === 'transit')) {
      state.pushToast({ title: 'LINE ON HOLD', message: 'Trains are not running until the delay clears.', severity: 'warning' })
      return
    }
    const fare = state.upgrades.includes('pass') ? 0 : RIDE_FARE
    if (state.credits < fare) {
      state.pushToast({ title: 'NOT ENOUGH CREDITS', message: `A ride costs ${fare} CR. Finish a contract first.`, severity: 'warning' })
      return
    }
    const street = state.engine.stationStreet(station)
    if (!street) return
    set({ credits: state.credits - fare, ridesTaken: state.ridesTaken + 1, activePanel: null })
    state.setPlayer({ x: street.x, y: street.y, moving: false, target: null, path: [], mode: 'citizen' })
    state.setPlayerFollow(true)
    persistSoon()
    state.pushToast({
      title: `ARRIVED — ${station.name.split(' // ')[0]}`,
      message: `${getDistrict(station.district).name}.${fare ? ` Fare ${fare} CR.` : ' Pass accepted.'}`,
      severity: 'info',
    })
    state.checkGoals()
  },
}))

/** Walk positions are per citizen so a guest never shifts an account's spot. */
const playerStorageKey = (userId: string | null) => `${LEGACY_PLAYER_KEY}:${userId ?? 'guest'}`

let playerOwnerId: string | null = null
let playerOwnerKnown = false
let playerPersistTimer = 0

/** Move the citizen to the position saved for whoever is now signed in. */
function adoptPlayerPosition() {
  const userId = useSocialStore.getState().profile?.id ?? null
  if (playerOwnerKnown && userId === playerOwnerId) return
  const previous = playerOwnerId
  playerOwnerKnown = true
  playerOwnerId = userId
  // Accounts fall back to the old shared key once, so existing players keep
  // the spot they left off at.
  const saved = readSavedPlayer(playerStorageKey(userId)) ?? (userId ? savedPlayer : null)
  if (!saved) {
    if (previous !== null || userId !== null) {
      useCityStore.getState().setPlayer({
        x: defaultPlayer.x,
        y: defaultPlayer.y,
        moving: false,
        target: null,
        path: [],
      })
    }
    return
  }
  useCityStore.getState().setPlayer({ x: saved.x, y: saved.y, moving: false, target: null, path: [] })
}

useSocialStore.subscribe((state, prev) => {
  if ((state.profile?.id ?? null) !== (prev.profile?.id ?? null)) adoptPlayerPosition()
})
adoptPlayerPosition()

useCityStore.subscribe((state, prev) => {
  if (state.player === prev.player) return
  window.clearTimeout(playerPersistTimer)
  playerPersistTimer = window.setTimeout(() => {
    try {
      const p = useCityStore.getState().player
      window.localStorage.setItem(playerStorageKey(playerOwnerId), JSON.stringify({ x: p.x, y: p.y }))
    } catch { /* storage unavailable */ }
  }, 800)
})

