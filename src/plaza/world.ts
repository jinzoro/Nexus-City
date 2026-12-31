/**
 * Who is where, right now. Plain mutable state read by the canvas every frame;
 * React only hears about things that change the page (your room).
 */
import type { CitizenFacing } from '../engine/citizenSprite'
import type { PresenceEntry } from '../social/types'
import { onMove, useSocialStore } from '../social/useSocialStore'
import { type Point, ROOMS, type Room, channelOf, findRoute, roomAt, roomOfChannel, spotIn, walkable } from './rooms'

const SPEED = 7

export interface Walker {
  id: string
  handle: string
  look: { body: string; visor: string; built: number }
  x: number
  y: number
  path: Point[]
  facing: CitizenFacing
  walking: boolean
  bubble: { text: string; until: number } | null
}

export const others = new Map<string, Walker>()
export const me: Walker = {
  id: '',
  handle: '',
  look: { body: '#22e6ff', visor: '#8ff8ff', built: 0 },
  x: 24.5,
  y: 18.5,
  path: [],
  facing: 'down',
  walking: false,
  bubble: null,
}

/** Direction held on the keyboard, -1..1 on each axis. */
export const keys = { x: 0, y: 0 }

const SPOT_KEY = 'nexus.townSpot'

function face(w: Walker, dx: number, dy: number) {
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return
  w.facing = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
}

function follow(w: Walker, distance: number) {
  let left = distance
  while (left > 0 && w.path.length) {
    const to = w.path[0]
    const dx = to.x - w.x
    const dy = to.y - w.y
    const gap = Math.hypot(dx, dy)
    face(w, dx, dy)
    if (gap <= left) {
      w.x = to.x
      w.y = to.y
      w.path.shift()
      left -= gap
    } else {
      w.x += (dx / gap) * left
      w.y += (dy / gap) * left
      left = 0
    }
  }
}

let lastSent = 0
let wasKeyWalking = false
function announce(x: number, y: number) {
  lastSent = performance.now()
  useSocialStore.getState().sendMove(Math.round(x * 10) / 10, Math.round(y * 10) / 10)
}

/** Room we are walking to; its chat opens at once and stays open on the way. */
let heading: string | null = null

function join(room: Room) {
  void useSocialStore.getState().enterBuilding(channelOf(room.id), room.name)
}

export function walkTo(x: number, y: number) {
  const path = findRoute(me, { x, y })
  if (!path.length) return
  me.path = path
  const end = path[path.length - 1]
  const room = roomAt(end.x, end.y)
  heading = room.id
  join(room)
  announce(end.x, end.y)
}

export function goToRoom(room: Room) {
  if (roomAt(me.x, me.y).id === room.id && !me.path.length) {
    join(room)
    return
  }
  const spot = spotIn(room, [...others.values()])
  walkTo(spot.x, spot.y)
}

/** Walk up beside someone rather than on top of them. */
export function goToPerson(id: string) {
  const them = others.get(id)
  if (!them) return
  const end = them.path[them.path.length - 1] ?? them
  const beside = [[1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4]]
    .map(([dx, dy]) => ({ x: end.x + dx, y: end.y + dy }))
    .find((p) => walkable(p.x, p.y) && roomAt(p.x, p.y).id === roomAt(end.x, end.y).id)
  walkTo(beside?.x ?? end.x, beside?.y ?? end.y)
}

export function tick(dt: number) {
  const step = SPEED * dt
  if (keys.x || keys.y) {
    me.path = []
    heading = null
    const len = Math.hypot(keys.x, keys.y)
    const nx = me.x + (keys.x / len) * step
    const ny = me.y + (keys.y / len) * step
    face(me, keys.x, keys.y)
    const { x, y } = me
    if (walkable(nx, me.y)) me.x = nx
    if (walkable(me.x, ny)) me.y = ny
    me.walking = me.x !== x || me.y !== y
    wasKeyWalking = true
    if (performance.now() - lastSent > 250) announce(me.x, me.y)
  } else {
    me.walking = me.path.length > 0
    follow(me, step)
    if (wasKeyWalking) {
      wasKeyWalking = false
      announce(me.x, me.y)
    }
    if (!me.path.length) heading = null
  }
  if (!heading) {
    const room = roomAt(me.x, me.y)
    if (useSocialStore.getState().channelBuildingId !== channelOf(room.id)) join(room)
  }
  const now = Date.now()
  if (me.bubble && me.bubble.until < now) me.bubble = null
  for (const w of others.values()) {
    w.walking = w.path.length > 0
    // Someone far behind (a slow connection) hurries instead of trailing.
    follow(w, step * (w.path.length > 30 ? 2 : 1))
    if (w.bubble && w.bubble.until < now) w.bubble = null
  }
}

const isPoint = (p: PresenceEntry): p is PresenceEntry & Point =>
  typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)

function syncPeople(presence: PresenceEntry[], myId: string) {
  const present = new Set<string>()
  for (const p of presence) {
    // People inside the big city are online, but not standing in the town.
    const room = roomOfChannel(p.buildingId)
    if (p.userId === myId || !room) continue
    present.add(p.userId)
    const look = { body: p.body, visor: p.visor, built: p.built }
    const known = others.get(p.userId)
    if (known) {
      known.handle = p.handle
      known.look = look
      continue
    }
    const at = isPoint(p) ? findRoute(p, p)[0] : spotIn(room, [...others.values()])
    others.set(p.userId, { id: p.userId, handle: p.handle, look, x: at.x, y: at.y, path: [], facing: 'down', walking: false, bubble: null })
  }
  for (const id of others.keys()) if (!present.has(id)) others.delete(id)
}

/** Show new chat lines above people's heads. */
let shownRoom: string | null = null
let shownAt = 0
function syncBubbles() {
  const { channelBuildingId, channelMessages, muted, profile } = useSocialStore.getState()
  const newest = channelMessages.reduce((max, m) => Math.max(max, m.at), 0)
  if (shownRoom !== channelBuildingId) {
    // Entering a room: its history is not something people are saying now.
    shownRoom = channelBuildingId
    shownAt = Math.max(newest, Date.now() - 4000)
    return
  }
  for (const m of channelMessages) {
    if (m.at <= shownAt || Date.now() - m.at > 15_000) continue
    const who = m.userId === profile?.id ? me : others.get(m.userId)
    if (who && !muted[m.userId]) who.bubble = { text: m.content, until: Date.now() + 5000 + m.content.length * 40 }
  }
  shownAt = Math.max(shownAt, newest)
}

/** Connect the town to the social store; returns a cleanup. */
export function startWorld() {
  // Newcomers spread out over the plaza instead of standing on one tile.
  Object.assign(me, spotIn(ROOMS[0], [...others.values()]))
  try {
    const saved = JSON.parse(localStorage.getItem(SPOT_KEY) ?? 'null') as Point | null
    if (saved && walkable(saved.x, saved.y)) Object.assign(me, { x: saved.x, y: saved.y })
  } catch {
    /* first visit */
  }
  me.path = []
  heading = null
  const apply = () => {
    const { profile, presence } = useSocialStore.getState()
    if (!profile) return
    me.id = profile.id
    me.handle = profile.handle
    me.look = { body: profile.body, visor: profile.visor, built: profile.built }
    syncPeople(presence, profile.id)
    syncBubbles()
  }
  apply()
  join(roomAt(me.x, me.y))
  announce(me.x, me.y)
  const offStore = useSocialStore.subscribe(apply)
  const offMove = onMove((id, x, y) => {
    const w = others.get(id)
    if (w) w.path = findRoute(w, { x, y })
  })
  const save = window.setInterval(() => {
    try {
      localStorage.setItem(SPOT_KEY, JSON.stringify({ x: me.x, y: me.y }))
    } catch {
      /* storage unavailable */
    }
  }, 2000)
  return () => {
    offStore()
    offMove()
    window.clearInterval(save)
    others.clear()
  }
}
