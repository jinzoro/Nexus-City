/**
 * Social layer store: Supabase accounts, city presence, per-building living
 * channels and operator-to-operator direct threads. Everything no-ops when
 * `socialEnabled` is false (missing env keys) so the city stays playable.
 */
import { create } from 'zustand'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { socialEnabled, supabase } from './client'
import { passwordError } from './password'
import { DEMO_PEOPLE, demoReply, demoWelcome } from './demo'
import type {
  BuildingChannelMessage,
  Conversation,
  DirectThreadMessage,
  DmPolicy,
  PresenceEntry,
  SocialProfile,
  Visibility,
} from './types'

const PENDING_HANDLE_KEY = 'nexus.pendingHandle'
const FRIENDS_KEY = 'nexus.friends'
const DM_SEEN_KEY = 'nexus.dmSeen'
const AUTO_LOCK_KEY = 'nexus.autoLock'
const HANDLES_KEY = 'nexus.handles'
const MUTED_KEY = 'nexus.muted'
const DEMO_KEY = 'nexus.demo'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as T
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}

/** readJson only accepts objects; numeric prefs need their own reader. */
function readNumber(key: string, fallback: number) {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = Number(JSON.parse(raw))
    return Number.isFinite(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

/** Tell every other tab this session was torn down. */
let sessionChannel: BroadcastChannel | null = null
function signalSignOut() {
  try {
    if ('BroadcastChannel' in window) {
      sessionChannel ??= new BroadcastChannel('nexus.session')
      sessionChannel.postMessage({ type: 'signed-out' })
    }
  } catch {
    /* BroadcastChannel unavailable */
  }
}

export const BODY_SWATCHES = [
  '#22e6ff',
  '#ff4fa3',
  '#ffb347',
  '#63ff9b',
  '#8ff8ff',
  '#76dcff',
  '#ff3dd8',
  '#aaff85',
] as const

export const VISOR_SWATCHES = [
  '#ff3dd8',
  '#22e6ff',
  '#ffd45c',
  '#63ff9b',
  '#ffffff',
] as const

type SocialStatus = 'offline' | 'anonymous' | 'linking' | 'online'

export interface AccountNotice {
  tone: 'ok' | 'error'
  text: string
}

interface SocialState {
  enabled: boolean
  status: SocialStatus
  authError: string | null
  profile: SocialProfile | null
  presence: PresenceEntry[]

  /** Set after sign-up when Supabase requires email confirmation. */
  signupPending: { email: string } | null
  /** Epoch ms before which the resend button stays disabled. */
  resendCooldownUntil: number
  resendStatus: 'idle' | 'sending' | 'sent' | 'error'
  /** Feedback for the settings/security forms. */
  accountNotice: AccountNotice | null
  accountBusy: boolean

  /** True when the visitor arrived through a password-recovery link. */
  recovery: boolean
  resetBusy: boolean
  resetSent: boolean
  resetNotice: AccountNotice | null

  channelBuildingId: string | null
  channelBuildingName: string | null
  channelMessages: BuildingChannelMessage[]

  dmWith: { userId: string; handle: string } | null
  dmThread: DirectThreadMessage[]
  /** Unread direct messages per counterpart userId. */
  dmUnread: Record<string, number>
  /** Live "…is typing" signal for the open thread. */
  dmTyping: { userId: string; handle: string; until: number } | null
  /** Every private conversation, newest first. */
  conversations: Conversation[]
  /** Rooms with a new message since you were last in them. */
  roomActivity: Record<string, boolean>
  /** True when there is no backend and the town runs on local residents. */
  demo: boolean
  /** True until the saved session (if any) has been checked. */
  booting: boolean
  /** True for a name-only account that has no email attached. */
  quickAccount: boolean
  /** userId -> handle of people whose messages are hidden on this device. */
  muted: Record<string, string>
  toggleMute: (userId: string, handle: string) => void

  /** Join with only a name. Resolves to false when this server needs an account. */
  quickJoin: (name: string) => Promise<boolean>
  /** Tell everyone where you are walking to. */
  sendMove: (x: number, y: number) => void

  /** Minutes of inactivity before the session locks; 0 disables auto-lock. */
  sessionAutoLock: number
  /** True while the resume overlay covers a signed-in session. */
  sessionLocked: boolean
  /** Epoch ms when the current session began. */
  sessionSince: number | null
  /** Epoch ms of the last pointer/key activity. */
  lastActiveAt: number
  setSessionAutoLock: (minutes: number) => void
  noteActivity: () => void
  lockSession: () => void
  unlockSession: (password: string) => Promise<void>

  /** Locally kept citizen watchlist: userId -> handle. */
  friends: Record<string, string>
  toggleFriend: (userId: string, handle: string) => void
  isFriend: (userId: string) => boolean
  refreshUnread: () => Promise<void>
  markThreadRead: (userId: string) => void
  sendTyping: () => void

  init: () => Promise<void>
  clearAuthError: () => void
  clearAccountNotice: () => void
  signUp: (email: string, password: string, handle: string) => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  signOutEverywhere: () => Promise<void>
  resendConfirmation: () => Promise<void>
  cancelSignup: () => void
  sendPasswordReset: (email: string) => Promise<void>
  completePasswordReset: (password: string) => Promise<void>
  cancelRecovery: () => void
  clearResetNotice: () => void
  saveIdentity: (
    patch: Partial<
      Pick<
        SocialProfile,
        'handle' | 'body' | 'visor' | 'built' | 'bio' | 'statusText' | 'visibility' | 'dmPolicy'
      >
    >,
  ) => Promise<void>

  updateEmail: (email: string) => Promise<void>
  updatePassword: (current: string, next: string) => Promise<void>
  deleteAccount: () => Promise<void>
  exportData: () => Promise<void>

  enterBuilding: (buildingId: string, buildingName: string) => Promise<void>
  leaveBuilding: () => Promise<void>
  /** `retry` re-sends a failed message instead of adding a new one. */
  sendToChannel: (content: string, retry?: string) => Promise<void>

  openDirect: (userId: string, handle: string) => Promise<void>
  closeDirect: () => void
  sendDirect: (content: string, retry?: string) => Promise<void>
}

/** Map a Supabase `profiles` row (snake_case) onto the domain profile. */
function rowToProfile(row: Record<string, unknown>): SocialProfile {
  const visibility = row.visibility === 'ghost' ? 'ghost' : 'online'
  const policy = row.dm_policy
  const dmPolicy: DmPolicy = policy === 'floor' || policy === 'none' ? policy : 'all'
  return {
    id: row.id as string,
    handle: row.handle as string,
    body: row.body as string,
    visor: row.visor as string,
    built: Math.min(2, Math.max(0, Number(row.built))) as 0 | 1 | 2,
    bio: (row.bio as string) ?? '',
    statusText: (row.status_text as string) ?? '',
    visibility,
    dmPolicy,
  }
}

/* ------------------------------------------------------------------ */
/* module-scoped realtime plumbing                                     */
/* ------------------------------------------------------------------ */

let booted = false
let authListenerBound = false
let presenceCh: RealtimeChannel | null = null
let dmCh: RealtimeChannel | null = null
let presenceKey = `nx-${Math.random().toString(36).slice(2, 10)}`
let cachedSessionUserId: string | null = null
let lastTypingSent = 0
let inboxCh: RealtimeChannel | null = null
let spot: { x: number; y: number } | null = null
let spotTimer = 0
let localSerial = 0
const demoLog = new Map<string, BuildingChannelMessage[]>()
const demoThreads = new Map<string, DirectThreadMessage[]>()

/** Subscribe to other people's movement; returns an unsubscribe. */
type MoveListener = (userId: string, x: number, y: number) => void
const moveListeners = new Set<MoveListener>()
export function onMove(listener: MoveListener) {
  moveListeners.add(listener)
  return () => {
    moveListeners.delete(listener)
  }
}

const cleanHandle = (name: string) => name.trim().replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)

function rememberHandle(userId: string, handle: string) {
  const known = readJson<Record<string, string>>(HANDLES_KEY, {})
  if (known[userId] === handle) return
  writeJson(HANDLES_KEY, { ...known, [userId]: handle })
}

/** Run `job` now, or once more after the current run if one is in flight. */
function coalesce(job: () => Promise<void>) {
  let running = false
  let again = false
  return async function run(): Promise<void> {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        await job()
      } while (again)
    } catch {
      /* offline: the next ping or poll tries again */
    } finally {
      running = false
    }
  }
}

/**
 * Broadcasts are only a "something new" bell. The text always comes from the
 * database, where row-level security decides who may read it: a broadcast
 * channel is open to anyone who can guess its name.
 */
const pullRoom = coalesce(async () => {
  const { channelBuildingId: room, status, demo } = useSocialStore.getState()
  if (!room || status !== 'online' || demo) return
  const client = await supabase()
  const { data } = await client
    .from('building_messages')
    .select('id, user_id, handle, body, visor, content, created_at')
    .eq('building_id', room)
    .order('id', { ascending: false })
    .limit(60)
  if (!data) return
  const rows: BuildingChannelMessage[] = data
    .map((r) => ({
      id: r.id as number,
      userId: r.user_id as string,
      handle: r.handle as string,
      body: r.body as string,
      visor: r.visor as string,
      content: r.content as string,
      at: Date.parse(r.created_at as string),
    }))
    .reverse()
  useSocialStore.setState((s) =>
    s.channelBuildingId === room
      ? { channelMessages: [...rows, ...s.channelMessages.filter((m) => m.delivery)] }
      : {},
  )
})

const pullThread = coalesce(async () => {
  const { dmWith, profile, status, demo } = useSocialStore.getState()
  if (!dmWith || !profile || status !== 'online' || demo) return
  const peer = dmWith.userId
  const client = await supabase()
  const { data } = await client
    .from('direct_messages')
    .select('id, sender_id, sender_handle, sender_body, content, created_at')
    .or(
      `and(sender_id.eq.${profile.id},recipient_id.eq.${peer}),and(sender_id.eq.${peer},recipient_id.eq.${profile.id})`,
    )
    .order('id', { ascending: false })
    .limit(80)
  if (!data) return
  const rows: DirectThreadMessage[] = data
    .map((r) => ({
      id: r.id as number,
      userId: r.sender_id as string,
      handle: r.sender_handle as string,
      body: r.sender_body as string,
      content: r.content as string,
      at: Date.parse(r.created_at as string),
    }))
    .reverse()
  const state = useSocialStore.getState()
  if (state.dmWith?.userId !== peer) return
  useSocialStore.setState({ dmThread: [...rows, ...state.dmThread.filter((m) => m.delivery)], dmTyping: null })
  state.markThreadRead(peer)
})

/** Bells can be missed while asleep or reconnecting, so also look now and then. */
function startPolling() {
  const tick = () => {
    if (document.hidden) return
    void pullRoom()
    void useSocialStore.getState().refreshUnread()
  }
  window.setInterval(tick, 20_000)
  document.addEventListener('visibilitychange', tick)
}
if (socialEnabled) startPolling()

/** Friendly wording for the errors people actually run into. */
function sendError(error: { message: string } | null) {
  return /throttled/i.test(error?.message ?? '') ? 'Slow down a little, then try again.' : 'Message not sent. Tap it to try again.'
}

function mePresenceMeta(get: () => SocialState) {
  const p = get().profile
  if (!p) return null
  return {
    userId: p.id,
    handle: p.handle,
    body: p.body,
    visor: p.visor,
    built: p.built,
    bio: p.bio,
    statusText: p.statusText,
    dmPolicy: p.dmPolicy,
    buildingId: get().channelBuildingId,
    buildingName: get().channelBuildingName,
    district: null as string | null,
    ...(spot ?? {}),
  }
}

function pushPresence(get: () => SocialState, set: (patch: Partial<SocialState>) => void) {
  if (!presenceCh) return
  // Ghost mode: stay signed in locally but disappear from the city roster.
  if (get().profile?.visibility === 'ghost') {
    void presenceCh.untrack()
    return
  }
  const meta = mePresenceMeta(get)
  if (meta) void presenceCh.track(meta)
}

/** Tear down every live channel and return the store to a signed-out shape. */
function resetSessionState(set: (patch: Partial<SocialState>) => void) {
  closeDirectChannel()
  if (presenceCh) {
    void presenceCh.unsubscribe()
    presenceCh = null
  }
  if (inboxCh) {
    void inboxCh.unsubscribe()
    inboxCh = null
  }
  booted = false
  cachedSessionUserId = null
  set({
    conversations: [],
    roomActivity: {},
    quickAccount: false,
    profile: null,
    presence: [],
    channelMessages: [],
    channelBuildingId: null,
    channelBuildingName: null,
    dmWith: null,
    dmThread: [],
    dmUnread: {},
    dmTyping: null,
    accountBusy: false,
    status: 'anonymous',
  })
}

function pullPresence(set: (patch: Partial<SocialState>) => void) {
  if (!presenceCh) return
  const raw = presenceCh.presenceState<Record<string, unknown>>()
  // presenceState() is keyed by presence key; carry that key into each entry
  // so React lists get stable unique keys.
  const rows: PresenceEntry[] = []
  for (const [key, metas] of Object.entries(raw)) {
    for (const meta of metas) {
      const entry = { ...(meta as unknown as PresenceEntry), key }
      if (entry && typeof entry.userId === 'string' && entry.handle) rows.push(entry)
    }
  }
  // one row per userId: track key per tab, but pick the row seen first
  const seen = new Set<string>()
  const list = rows.filter((m) => (seen.has(m.userId) ? false : (seen.add(m.userId), true)))
  set({ presence: list })
}

function closeDirectChannel() {
  if (dmCh) {
    void dmCh.unsubscribe()
    dmCh = null
  }
}

export const useSocialStore = create<SocialState>()((set, get) => ({
  enabled: socialEnabled,
  status: socialEnabled ? 'anonymous' : 'offline',
  authError: null,
  profile: null,
  presence: [],

  signupPending: null,
  resendCooldownUntil: 0,
  resendStatus: 'idle',
  accountNotice: null,
  accountBusy: false,

  recovery: false,
  resetBusy: false,
  resetSent: false,
  resetNotice: null,

  channelBuildingId: null,
  channelBuildingName: null,
  channelMessages: [],

  dmWith: null,
  dmThread: [],
  dmUnread: {},
  dmTyping: null,
  conversations: [],
  roomActivity: {},
  demo: false,
  booting: socialEnabled,
  quickAccount: false,
  muted: readJson<Record<string, string>>(MUTED_KEY, {}),
  toggleMute: (userId, handle) => {
    const muted = { ...get().muted }
    if (muted[userId]) delete muted[userId]
    else muted[userId] = handle
    set({ muted })
    writeJson(MUTED_KEY, muted)
  },

  quickJoin: async (name) => {
    const handle = cleanHandle(name)
    if (handle.length < 3) {
      set({ authError: 'Your name needs at least 3 letters or numbers.' })
      return true
    }
    if (!socialEnabled) {
      const profile: SocialProfile = {
        id: 'me', handle, body: '#22e6ff', visor: '#ff3dd8', built: 0,
        bio: '', statusText: '', visibility: 'online', dmPolicy: 'all',
        ...readJson<Partial<SocialProfile>>(DEMO_KEY, {}),
      }
      profile.handle = handle
      writeJson(DEMO_KEY, profile)
      set({ profile, status: 'online', demo: true, authError: null, presence: DEMO_PEOPLE })
      return true
    }
    set({ authError: null, status: 'linking' })
    try {
      const client = await supabase()
      try {
        localStorage.setItem(PENDING_HANDLE_KEY, handle)
      } catch {
        /* storage unavailable */
      }
      const { error } = await client.auth.signInAnonymously({ options: { data: { handle } } })
      if (error) {
        const off = error.code === 'anonymous_provider_disabled' || /anonymous/i.test(error.message)
        set({ status: 'anonymous', authError: off ? null : error.message })
        return !off
      }
      // The auth listener may already be loading this session.
      booted = false
      await get().init()
    } catch {
      set({ status: 'anonymous', authError: 'Could not reach the server. Check your connection and try again.' })
    }
    return true
  },

  sendMove: (x, y) => {
    spot = { x, y }
    const { profile, demo } = get()
    if (demo || !profile || !presenceCh || profile.visibility === 'ghost') return
    void presenceCh.send({ type: 'broadcast', event: 'move', payload: { userId: profile.id, x, y } })
    // Presence carries the resting place for people who join later.
    window.clearTimeout(spotTimer)
    spotTimer = window.setTimeout(() => pushPresence(get, set), 1200)
  },

  // A chat window should not lock itself unless someone asks it to.
  sessionAutoLock: readNumber(AUTO_LOCK_KEY, 0),
  sessionLocked: false,
  sessionSince: null,
  lastActiveAt: Date.now(),
  setSessionAutoLock: (minutes) => {
    const value = Number.isFinite(minutes) ? Math.min(240, Math.max(0, Math.round(minutes))) : 30
    set({ sessionAutoLock: value })
    writeJson(AUTO_LOCK_KEY, value)
  },
  noteActivity: () => set({ lastActiveAt: Date.now() }),
  lockSession: () => set({ sessionLocked: true }),
  unlockSession: async (password) => {
    if (!socialEnabled) return
    const client = await supabase()
    const { data } = await client.auth.getUser()
    const email = data.user?.email
    if (!email) {
      // No recoverable identity (guest/offline) — just drop the veil.
      set({ sessionLocked: false, lastActiveAt: Date.now() })
      return
    }
    const { error } = await client.auth.signInWithPassword({ email, password })
    if (error) {
      set({ authError: error.message.toUpperCase() })
      return
    }
    set({ sessionLocked: false, lastActiveAt: Date.now(), authError: null, sessionSince: Date.now() })
  },

  friends: readJson<Record<string, string>>(FRIENDS_KEY, {}),
  toggleFriend: (userId, handle) => {
    const friends = { ...get().friends }
    if (friends[userId]) delete friends[userId]
    else friends[userId] = handle
    set({ friends })
    writeJson(FRIENDS_KEY, friends)
  },
  isFriend: (userId) => Boolean(get().friends[userId]),

  refreshUnread: async () => {
    const { profile, status, demo } = get()
    if (!socialEnabled || demo || status !== 'online' || !profile) return
    const client = await supabase()
    const { data } = await client
      .from('direct_messages')
      .select('sender_id, sender_handle, recipient_id, content, created_at')
      .or(`sender_id.eq.${profile.id},recipient_id.eq.${profile.id}`)
      .order('id', { ascending: false })
      .limit(200)
    if (!data || get().profile?.id !== profile.id) return
    const seen = readJson<Record<string, number>>(DM_SEEN_KEY, {})
    const names = readJson<Record<string, string>>(HANDLES_KEY, {})
    const threads = new Map<string, Conversation>()
    const open = get().dmWith?.userId
    for (const row of data) {
      const mine = row.sender_id === profile.id
      const peer = (mine ? row.recipient_id : row.sender_id) as string
      const at = Date.parse(row.created_at as string)
      const thread = threads.get(peer) ?? {
        userId: peer,
        handle: names[peer] ?? 'Someone',
        preview: `${mine ? 'You: ' : ''}${row.content as string}`,
        at,
        unread: 0,
      }
      if (!mine) {
        if (thread.handle === 'Someone') thread.handle = row.sender_handle as string
        if (at > (seen[peer] ?? 0) && peer !== open && !get().muted[peer]) thread.unread += 1
      }
      threads.set(peer, thread)
    }
    const conversations = [...threads.values()]
    set({ conversations, dmUnread: Object.fromEntries(conversations.map((c) => [c.userId, c.unread])) })
  },

  markThreadRead: (userId) => {
    const seen = readJson<Record<string, number>>(DM_SEEN_KEY, {})
    seen[userId] = Date.now()
    writeJson(DM_SEEN_KEY, seen)
    set((s) => ({
      dmUnread: { ...s.dmUnread, [userId]: 0 },
      conversations: s.conversations.map((c) => (c.userId === userId ? { ...c, unread: 0 } : c)),
    }))
  },

  sendTyping: () => {
    const { profile, dmWith, status } = get()
    if (!dmCh || !profile || !dmWith || status !== 'online') return
    if (Date.now() - lastTypingSent < 1600) return
    lastTypingSent = Date.now()
    void dmCh.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: profile.id, handle: profile.handle, at: Date.now() },
    })
  },

  /* ---------------------------------------------------------------- */

  init: async () => {
    if (!socialEnabled) return
    if (booted) return
    booted = true
    try {

    // Expired / invalid email-confirmation links land back here with the error
    // in the URL hash. Read it before supabase-js consumes the hash.
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    // A recovery link carries `type=recovery` in the fragment; supabase-js then
    // exchanges it for a session. Flag it so the app can ask for a new code.
    if (hash.get('type') === 'recovery') set({ recovery: true })
    const hashError = hash.get('error_description') ?? hash.get('error')
    if (hashError) {
      const code = hash.get('error_code') ?? ''
      const expired = code === 'otp_expired' || /expired|invalid/i.test(hashError)
      set({
        authError: expired
          ? 'CONFIRMATION LINK EXPIRED // SIGN IN OR CREATE A NEW ACCOUNT'
          : decodeURIComponent(hashError).replace(/\+/g, ' ').toUpperCase(),
      })
      try {
        history.replaceState(null, '', window.location.pathname + window.location.search)
      } catch {
        /* history unavailable */
      }
    }

    const client = await supabase()
    if (!authListenerBound) {
      authListenerBound = true
      client.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') resetSessionState(set)
        if (event === 'PASSWORD_RECOVERY') set({ recovery: true })
        if (event === 'SIGNED_IN' && session?.user) {
          cachedSessionUserId = session.user.id
          void get().init()
        }
      })
    }

    const { data } = await client.auth.getSession()
    const user = data.session?.user
    if (!user) {
      booted = false
      return
    }
    set({ quickAccount: Boolean(user.is_anonymous) })

    // load or provision the profile row
    let profile: SocialProfile | null = null
    const { data: row } = await client
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()
    if (row) {
      profile = rowToProfile(row as Record<string, unknown>)
    } else {
      // Confirmation-required signups have no session yet, so the chosen
      // handle is stashed locally and claimed on the first authenticated boot.
      const pending = (() => {
        try {
          return (localStorage.getItem(PENDING_HANDLE_KEY) ?? '')
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
        } catch {
          return ''
        }
      })()
      const fallback = (user.email?.split('@')[0] ?? 'guest').replace(/[^a-z0-9_-]/gi, '').slice(0, 10)
        || `op-${user.id.slice(0, 4)}`
      // The chosen handle also travels in user_metadata so it survives email
      // confirmation on another device/origin (localStorage does not).
      const meta = String((user.user_metadata as Record<string, unknown> | undefined)?.handle ?? '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
      const candidates: string[] = []
      if (pending.length >= 3 && pending.length <= 16) candidates.push(pending)
      if (meta.length >= 3 && meta.length <= 16 && meta !== pending) candidates.push(meta)
      // A taken name becomes name_42 rather than something unrecognisable.
      const wanted = candidates[0]
      if (wanted) candidates.push(`${wanted.slice(0, 13)}_${Math.floor(10 + Math.random() * 90)}`)
      candidates.push(fallback.length >= 3 ? fallback : `op-${user.id.slice(0, 6)}`, `guest-${user.id.slice(0, 8)}`)

      // Pick a look so a room of new people is not a room of clones.
      const look = {
        body: BODY_SWATCHES[parseInt(user.id.slice(0, 2), 16) % BODY_SWATCHES.length],
        visor: VISOR_SWATCHES[parseInt(user.id.slice(2, 4), 16) % VISOR_SWATCHES.length],
      }
      for (const handle of candidates) {
        const { data: created, error: ierr } = await client
          .from('profiles')
          .insert({ id: user.id, handle, ...look })
          .select()
          .single()
        if (created) {
          profile = rowToProfile(created as Record<string, unknown>)
          break
        }
        // 23505 = handle taken; try the fallback. Anything else is fatal.
        if (ierr && ierr.code !== '23505') break
      }
      try {
        localStorage.removeItem(PENDING_HANDLE_KEY)
      } catch {
        /* storage unavailable */
      }
    }

    set({
      profile,
      status: profile ? 'online' : 'anonymous',
      sessionSince: profile ? get().sessionSince ?? Date.now() : null,
      lastActiveAt: Date.now(),
      sessionLocked: false,
    })
    if (!profile) return

    // city presence: one global channel; facilities filter it locally
    if (presenceCh) void presenceCh.unsubscribe()
    presenceCh = client.channel('nexus-city', {
      config: { presence: { key: presenceKey } },
    })
    presenceCh.on('presence', { event: 'sync' }, () => pullPresence(set))
    presenceCh.on('broadcast', { event: 'move' }, ({ payload }) => {
      const { userId, x, y } = (payload ?? {}) as { userId?: string; x?: number; y?: number }
      if (typeof userId !== 'string' || !Number.isFinite(x) || !Number.isFinite(y)) return
      if (userId !== get().profile?.id) for (const listener of moveListeners) listener(userId, x as number, y as number)
    })
    presenceCh.on('broadcast', { event: 'chat' }, ({ payload }) => {
      const room = (payload as { room?: unknown } | undefined)?.room
      if (typeof room !== 'string') return
      if (room === get().channelBuildingId) void pullRoom()
      else set((s) => ({ roomActivity: { ...s.roomActivity, [room]: true } }))
    })
    presenceCh.subscribe(async (s) => {
      if (s !== 'SUBSCRIBED') return
      pushPresence(get, set)
      void pullRoom()
    })
    if (inboxCh) void inboxCh.unsubscribe()
    inboxCh = client.channel(`inbox:${profile.id}`)
    inboxCh.on('broadcast', { event: 'new' }, () => {
      void pullThread()
      void get().refreshUnread()
    })
    inboxCh.subscribe()
    set({ status: 'online' })
    void get().refreshUnread()
    } catch {
      booted = false
      set({ status: get().profile ? 'online' : 'anonymous', authError: 'Could not reach the server. Check your connection and try again.' })
    } finally {
      set({ booting: false })
    }
  },

  clearAuthError: () => set({ authError: null }),

  clearAccountNotice: () => set({ accountNotice: null }),

  resendConfirmation: async () => {
    const { signupPending, resendStatus, resendCooldownUntil } = get()
    if (!socialEnabled || !signupPending || resendStatus !== 'idle') return
    if (Date.now() < resendCooldownUntil) return
    set({ resendStatus: 'sending' })
    try {
      const client = await supabase()
      await client.auth.resend({ type: 'signup', email: signupPending.email })
      const now = Date.now()
      set({ resendStatus: 'sent', resendCooldownUntil: now + 60_000 })
    } catch (err: unknown) {
      set({
        resendStatus: 'error',
        authError: (err as Error)?.message?.toUpperCase() ?? 'RESEND FAILED',
      })
    }
  },

  cancelSignup: () => {
    set({ signupPending: null })
  },

  sendPasswordReset: async (email) => {
    if (!socialEnabled) return
    const clean = email.trim()
    if (!clean.includes('@')) {
      set({ resetNotice: { tone: 'error', text: 'ENTER THE EMAIL ON YOUR CITIZEN RECORD' } })
      return
    }
    set({ resetBusy: true, resetNotice: null, authError: null })
    try {
      const client = await supabase()
      const { error } = await client.auth.resetPasswordForEmail(clean, {
        redirectTo: `${window.location.origin}/`,
      })
      if (error) {
        set({ resetBusy: false, resetNotice: { tone: 'error', text: error.message.toUpperCase() } })
        return
      }
      set({
        resetBusy: false,
        resetSent: true,
        resetNotice: { tone: 'ok', text: 'RESET LINK SENT // CHECK YOUR INBOX (AND SPAM)' },
      })
    } catch (e: unknown) {
      set({ resetBusy: false, resetNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  completePasswordReset: async (password) => {
    if (!socialEnabled) return
    const weak = passwordError(password)
    if (weak) {
      set({ resetNotice: { tone: 'error', text: weak } })
      return
    }
    set({ resetBusy: true, resetNotice: null })
    try {
      const client = await supabase()
      const { error } = await client.auth.updateUser({ password })
      if (error) {
        set({ resetBusy: false, resetNotice: { tone: 'error', text: error.message.toUpperCase() } })
        return
      }
      set({
        resetBusy: false,
        recovery: false,
        resetSent: false,
        resetNotice: { tone: 'ok', text: 'ACCESS CODE UPDATED // SESSION RESTORED' },
      })
      booted = false
      await get().init()
    } catch (e: unknown) {
      set({ resetBusy: false, resetNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  cancelRecovery: () => set({ recovery: false, resetNotice: null, resetBusy: false }),

  clearResetNotice: () => set({ resetNotice: null }),

  signUp: async (email, password, handle) => {
    if (!socialEnabled) return
    set({ authError: null })
    const clean = handle.trim().replace(/[^a-zA-Z0-9_-]/g, '')
    if (clean.length < 3 || clean.length > 16) {
      set({ authError: 'HANDLE NEEDS 3–16 LETTERS / DIGITS / _ / -' })
      return
    }
    const weak = passwordError(password, { email: email.trim(), handle: clean })
    if (weak) {
      set({ authError: weak })
      return
    }
    const client = await supabase()
    set({ status: 'linking' })
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      // Return the confirmation link to whichever origin the app runs on
      // (localhost during dev, the Vercel domain in production). The handle
      // rides along in user_metadata so it is available after confirmation
      // even when the pending localStorage entry is on another device.
      options: { data: { handle: clean }, emailRedirectTo: `${window.location.origin}/` },
    })
    if (error) {
      set({ authError: error.message.toUpperCase(), status: 'anonymous' })
      return
    }
    // Email confirmation enabled in Supabase: user exists but there is no
    // session yet, so profile insert would fail RLS. Remember the handle so
    // it can be claimed after the confirmation link is followed.
    if (!data.session || !data.user) {
      try {
        localStorage.setItem(PENDING_HANDLE_KEY, clean)
      } catch {
        /* storage unavailable */
      }
      set({
        status: 'anonymous',
        authError: null,
        signupPending: { email: email.trim() },
        resendStatus: 'idle',
        resendCooldownUntil: Date.now() + 60_000,
      })
      return
    }
    const { error: perr } = await client
      .from('profiles')
      .insert({ id: data.user.id, handle: clean })
    if (perr) {
      if (perr.code === '23505') {
        // Handle was claimed while this account was being created. The session
        // is already live, so provision a fallback identity instead of trapping
        // the user at the gate.
        set({ authError: 'HANDLE CLAIMED // USING YOUR EMAIL PREFIX INSTEAD' })
        booted = false
        await get().init()
      } else {
        set({ authError: perr.message.toUpperCase(), status: 'anonymous' })
      }
      return
    }
    booted = false
    await get().init()
  },

  signIn: async (email, password) => {
    if (!socialEnabled) return
    set({ authError: null, status: 'linking', signupPending: null })
    const client = await supabase()
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })
    if (error) {
      set({ authError: error.message.toUpperCase(), status: 'anonymous' })
      return
    }
    booted = false
    await get().init()
  },

  signOut: async () => {
    if (get().demo) {
      set({ demo: false, profile: null, status: 'offline', presence: [], channelMessages: [], channelBuildingId: null, dmWith: null, conversations: [], dmUnread: {} })
      return
    }
    if (!socialEnabled) return
    const client = await supabase()
    await client.auth.signOut()
    signalSignOut()
    resetSessionState(set)
    set({ authError: null, accountNotice: null, sessionLocked: false, sessionSince: null })
  },

  signOutEverywhere: async () => {
    if (!socialEnabled) return
    set({ accountBusy: true })
    const client = await supabase()
    await client.auth.signOut({ scope: 'global' })
    signalSignOut()
    resetSessionState(set)
    set({ authError: null, accountNotice: null, sessionLocked: false, sessionSince: null })
  },

  saveIdentity: async (patch) => {
    const { profile, status } = get()
    if (get().demo && profile) {
      const next = { ...profile, ...patch, handle: cleanHandle(patch.handle ?? profile.handle) || profile.handle }
      set({ profile: next, accountNotice: { tone: 'ok', text: 'Saved' } })
      writeJson(DEMO_KEY, next)
      return
    }
    if (!socialEnabled || status !== 'online' || !profile) return
    set({ accountBusy: true, accountNotice: null })
    const client = await supabase()
    const clean: Record<string, unknown> = {}
    if (patch.handle) {
      const h = patch.handle.trim().replace(/[^a-zA-Z0-9_-]/g, '')
      if (h.length < 3 || h.length > 16) {
        set({ accountBusy: false, authError: 'HANDLE NEEDS 3–16 LETTERS / DIGITS / _ / -' })
        return
      }
      clean.handle = h
    }
    if (patch.body) clean.body = patch.body
    if (patch.visor) clean.visor = patch.visor
    if (patch.built !== undefined) clean.built = patch.built
    if (patch.bio !== undefined) clean.bio = patch.bio.slice(0, 160)
    if (patch.statusText !== undefined) clean.status_text = patch.statusText.slice(0, 40)
    if (patch.visibility !== undefined) clean.visibility = patch.visibility
    if (patch.dmPolicy !== undefined) clean.dm_policy = patch.dmPolicy
    const { error } = await client.from('profiles').update(clean).eq('id', profile.id)
    if (error) {
      const msg = error.code === '23505' ? 'HANDLE CLAIMED // PICK ANOTHER' : error.message.toUpperCase()
      set({ accountBusy: false, accountNotice: { tone: 'error', text: msg } })
      return
    }
    const { data } = await client.from('profiles').select('*').eq('id', profile.id).single()
    const updated = data ? rowToProfile(data as Record<string, unknown>) : { ...profile, ...clean } as SocialProfile
    set({ profile: updated, accountBusy: false, accountNotice: { tone: 'ok', text: 'PROFILE SAVED' } })
    pushPresence(get, set)
  },

  updateEmail: async (email) => {
    const { profile, status } = get()
    if (!socialEnabled || status !== 'online' || !profile) return
    set({ accountBusy: true })
    const client = await supabase()
    try {
      const { error } = await client.auth.updateUser({ email: email.trim() })
      if (error) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: error.message.toUpperCase() } })
        return
      }
      set({ accountBusy: false, accountNotice: { tone: 'ok', text: 'EMAIL CHANGE PENDING // CONFIRM THE NEW ADDRESS' } })
    } catch (e: unknown) {
      set({ accountBusy: false, accountNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  updatePassword: async (current, next) => {
    const { profile, status } = get()
    if (!socialEnabled || status !== 'online' || !profile) return
    const weak = passwordError(next, { handle: profile.handle })
    if (weak) {
      set({ accountNotice: { tone: 'error', text: weak } })
      return
    }
    set({ accountBusy: true })
    const client = await supabase()
    try {
      const { data: user } = await client.auth.getUser()
      const email = user.user?.email ?? ''
      if (!email) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: 'NO USER EMAIL ON FILE' } })
        return
      }
      const weakWithEmail = passwordError(next, { email, handle: profile.handle })
      if (weakWithEmail) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: weakWithEmail } })
        return
      }
      const { error: re } = await client.auth.signInWithPassword({ email, password: current })
      if (re) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: 'CURRENT PASSWORD WRONG' } })
        return
      }
      const { error } = await client.auth.updateUser({ password: next })
      if (error) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: error.message.toUpperCase() } })
        return
      }
      set({ accountBusy: false, accountNotice: { tone: 'ok', text: 'PASSWORD UPDATED' } })
    } catch (e: unknown) {
      set({ accountBusy: false, accountNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  deleteAccount: async () => {
    const { profile, status } = get()
    if (!socialEnabled || status !== 'online' || !profile) return
    set({ accountBusy: true })
    const client = await supabase()
    try {
      const { error } = await client.rpc('delete_my_user')
      if (error) {
        set({ accountBusy: false, accountNotice: { tone: 'error', text: 'Your account could not be deleted. Nothing was changed.' } })
        return
      }
      await client.auth.signOut({ scope: 'local' })
      signalSignOut()
      resetSessionState(set)
      set({ accountNotice: { tone: 'ok', text: 'ACCOUNT DELETED' } })
    } catch (e: unknown) {
      set({ accountBusy: false, accountNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  exportData: async () => {
    const { profile, status } = get()
    if (!socialEnabled || status !== 'online' || !profile) return
    set({ accountBusy: true })
    const client = await supabase()
    try {
      const { data: p } = await client.from('profiles').select('*').eq('id', profile.id).single()
      const { data: msgs } = await client.from('building_messages').select('*').eq('user_id', profile.id)
      const payload = { profile: p, buildingMessages: msgs }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `nexus-export-${profile.handle}.json`
      a.click()
      URL.revokeObjectURL(url)
      set({ accountBusy: false, accountNotice: { tone: 'ok', text: 'DATA EXPORTED' } })
    } catch (e: unknown) {
      set({ accountBusy: false, accountNotice: { tone: 'error', text: (e as Error).message.toUpperCase() } })
    }
  },

  /* ---------------------------------------------------------------- */

  enterBuilding: async (buildingId, buildingName) => {
    if (get().channelBuildingId === buildingId) return
    set((s) => ({
      channelBuildingId: buildingId,
      channelBuildingName: buildingName,
      channelMessages: [],
      roomActivity: { ...s.roomActivity, [buildingId]: false },
    }))
    if (get().demo) {
      const log = demoLog.get(buildingId) ?? demoWelcome(buildingId)
      demoLog.set(buildingId, log)
      set({ channelMessages: log })
      return
    }
    pushPresence(get, set)
    await pullRoom()
  },

  leaveBuilding: async () => {
    if (get().channelBuildingId === null) return
    set({ channelBuildingId: null, channelBuildingName: null, channelMessages: [] })
    pushPresence(get, set)
  },

  sendToChannel: async (content, retry) => {
    const { profile, channelBuildingId: room, status } = get()
    const clean = content.trim().slice(0, 240)
    if (!clean || !profile || status !== 'online' || !room) return
    const localId = retry ?? `local-${++localSerial}`
    const message: BuildingChannelMessage = {
      localId,
      delivery: 'sending',
      userId: profile.id,
      handle: profile.handle,
      body: profile.body,
      visor: profile.visor,
      content: clean,
      at: Date.now(),
    }
    const patch = (change: (list: BuildingChannelMessage[]) => BuildingChannelMessage[]) =>
      set((s) => (s.channelBuildingId === room ? { channelMessages: change(s.channelMessages) } : {}))
    patch((list) => [...list.filter((m) => m.localId !== localId), message])

    if (get().demo) {
      const add = (m: BuildingChannelMessage) => {
        demoLog.set(room, [...(demoLog.get(room) ?? []), m])
        patch(() => demoLog.get(room) ?? [])
      }
      add({ ...message, delivery: undefined })
      window.setTimeout(() => add(demoReply(room, clean)), 900 + Math.random() * 1200)
      return
    }

    const fail = (error: { message: string } | null) => {
      patch((list) => list.map((m) => (m.localId === localId ? { ...m, delivery: 'failed' } : m)))
      set({ accountNotice: { tone: 'error', text: sendError(error) } })
    }
    try {
      const client = await supabase()
      const { data, error } = await client
        .from('building_messages')
        .insert({
          building_id: room,
          user_id: profile.id,
          handle: profile.handle,
          body: profile.body,
          visor: profile.visor,
          content: clean,
        })
        .select('id, created_at')
        .single()
      if (error) {
        fail(error)
        return
      }
      patch((list) => [
        ...list.filter((m) => m.localId !== localId && m.id !== data.id),
        { ...message, delivery: undefined, id: data.id as number, at: Date.parse(data.created_at as string) },
      ])
      void presenceCh?.send({ type: 'broadcast', event: 'chat', payload: { room } })
    } catch {
      fail(null)
    }
  },

  /* ---------------------------------------------------------------- */

  openDirect: async (userId, handle) => {
    const { profile, status } = get()
    if (status !== 'online' || !profile || userId === profile.id) return
    closeDirectChannel()
    rememberHandle(userId, handle)
    set({ dmWith: { userId, handle }, dmThread: get().demo ? demoThreads.get(userId) ?? [] : [], dmTyping: null })
    get().markThreadRead(userId)
    if (get().demo) return

    // sorted pair key so both sides land on the same channel
    const pair = [profile.id, userId].sort().join(':')
    const client = await supabase()
    if (get().dmWith?.userId !== userId) return
    dmCh = client.channel(`dm:${pair}`)
    dmCh.on('broadcast', { event: 'typing' }, ({ payload }) => {
      const m = payload as { userId?: string; handle?: string }
      if (!m.userId || m.userId === profile.id) return
      set({ dmTyping: { userId: m.userId, handle: m.handle ?? handle, until: Date.now() + 2600 } })
    })
    dmCh.subscribe()
    await pullThread()
  },

  closeDirect: () => {
    const userId = get().dmWith?.userId
    closeDirectChannel()
    set({ dmWith: null, dmThread: [], dmTyping: null })
    if (userId) get().markThreadRead(userId)
  },

  sendDirect: async (content, retry) => {
    const { profile, dmWith, status } = get()
    const clean = content.trim().slice(0, 240)
    if (!clean || !profile || !dmWith || status !== 'online') return
    const peer = dmWith.userId
    const localId = retry ?? `local-${++localSerial}`
    const message: DirectThreadMessage = {
      localId,
      delivery: 'sending',
      userId: profile.id,
      handle: profile.handle,
      body: profile.body,
      content: clean,
      at: Date.now(),
    }
    const patch = (change: (list: DirectThreadMessage[]) => DirectThreadMessage[]) =>
      set((s) => (s.dmWith?.userId === peer ? { dmThread: change(s.dmThread) } : {}))
    patch((list) => [...list.filter((m) => m.localId !== localId), message])

    if (get().demo) {
      const add = (m: DirectThreadMessage, unread: number) => {
        demoThreads.set(peer, [...(demoThreads.get(peer) ?? []), m])
        patch(() => demoThreads.get(peer) ?? [])
        set((s) => ({
          conversations: [
            { userId: peer, handle: dmWith.handle, preview: m.content, at: m.at, unread: s.dmWith?.userId === peer ? 0 : unread },
            ...s.conversations.filter((c) => c.userId !== peer),
          ],
        }))
      }
      add({ ...message, delivery: undefined }, 0)
      window.setTimeout(() => {
        const reply = demoReply('dm', clean)
        add({ ...reply, userId: peer, handle: dmWith.handle }, 1)
      }, 1200)
      return
    }

    const fail = (error: { message: string } | null) => {
      patch((list) => list.map((m) => (m.localId === localId ? { ...m, delivery: 'failed' } : m)))
      set({ accountNotice: { tone: 'error', text: sendError(error) } })
    }
    try {
      const client = await supabase()
      const { data, error } = await client
        .from('direct_messages')
        .insert({
          sender_id: profile.id,
          recipient_id: peer,
          sender_handle: profile.handle,
          sender_body: profile.body,
          content: clean,
        })
        .select('id, created_at')
        .single()
      if (error) {
        fail(error)
        return
      }
      patch((list) => [
        ...list.filter((m) => m.localId !== localId && m.id !== data.id),
        { ...message, delivery: undefined, id: data.id as number, at: Date.parse(data.created_at as string) },
      ])
      // An empty bell: the recipient reads the message through the database.
      const bell = client.channel(`inbox:${peer}`)
      void bell
        .httpSend('new', {})
        .catch(() => {
          /* they will still see it on their next poll */
        })
        .finally(() => void client.removeChannel(bell))
      void get().refreshUnread()
    } catch {
      fail(null)
    }
  },
}))
