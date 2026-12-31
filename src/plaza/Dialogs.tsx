import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { PixelCitizen } from '../social/PixelCitizen'
import { isStrongPassword, passwordError } from '../social/password'
import { BODY_SWATCHES, VISOR_SWATCHES, useSocialStore } from '../social/useSocialStore'
import type { DmPolicy, Visibility } from '../social/types'
import { roomOfChannel } from './rooms'
import { plain } from './text'
import { PasswordHelp } from './Welcome'
import { goToPerson } from './world'

/** Native dialog: focus trap, Escape and backdrop come with the browser. */
function Dialog({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement | null>(null)
  useEffect(() => {
    const el = ref.current
    el?.showModal()
    return () => el?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="pz-dialog"
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose?.() }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div className="pz-dialog__body">
        <header>
          <h2>{title}</h2>
          {onClose ? <button className="pz-btn" onClick={onClose}>Close</button> : null}
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function PersonDialog({ id, handle, onClose, onMessage }: {
  id: string
  handle?: string
  onClose: () => void
  onMessage: (id: string, handle: string) => void
}) {
  const person = useSocialStore((s) => s.presence.find((p) => p.userId === id))
  const here = useSocialStore((s) => s.channelBuildingId)
  const friend = useSocialStore((s) => id in s.friends)
  const muted = useSocialStore((s) => id in s.muted)
  const { toggleFriend, toggleMute } = useSocialStore.getState()
  const name = person?.handle ?? handle ?? 'Someone'
  const room = roomOfChannel(person?.buildingId ?? null)
  const policy = person?.dmPolicy ?? 'all'
  const canMessage = policy === 'all' || (policy === 'floor' && person?.buildingId === here)
  return (
    <Dialog title={name} onClose={onClose}>
      <div className="pz-person">
        {person ? <PixelCitizen profile={person} size={72} /> : null}
        <div>
          <p>{person ? person.statusText || 'Online now' : 'Offline'}</p>
          {person?.bio ? <p className="pz-muted">{person.bio}</p> : null}
          {room ? <p className="pz-muted">In the {room.name}</p> : null}
        </div>
      </div>
      <div className="pz-actions">
        <button className="pz-btn pz-btn--main" disabled={!canMessage} onClick={() => onMessage(id, name)}>Private message</button>
        {room ? <button className="pz-btn" onClick={() => { goToPerson(id); onClose() }}>Walk to them</button> : null}
        <button className="pz-btn" onClick={() => toggleFriend(id, name)}>{friend ? 'Remove friend' : 'Add friend'}</button>
        <button className="pz-btn" onClick={() => toggleMute(id, name)}>{muted ? 'Unmute' : 'Mute'}</button>
      </div>
      {!canMessage ? <p className="pz-muted">{policy === 'none' ? `${name} is not taking private messages.` : `${name} only takes private messages from people in the same place.`}</p> : null}
      {muted ? <p className="pz-muted">You will not see messages from {name} on this device.</p> : null}
    </Dialog>
  )
}

export function MeDialog({ onClose, onBigCity }: { onClose: () => void; onBigCity: () => void }) {
  const profile = useSocialStore((s) => s.profile)
  const demo = useSocialStore((s) => s.demo)
  const quick = useSocialStore((s) => s.quickAccount)
  const notice = useSocialStore((s) => s.accountNotice)
  const authError = useSocialStore((s) => s.authError)
  const busy = useSocialStore((s) => s.accountBusy)
  const autoLock = useSocialStore((s) => s.sessionAutoLock)
  const store = useSocialStore.getState
  const [name, setName] = useState(profile?.handle ?? '')
  const [statusText, setStatusText] = useState(profile?.statusText ?? '')
  const [email, setEmail] = useState('')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const clean = name.trim().replace(/\s+/g, '_')

  useEffect(() => () => { store().clearAuthError(); store().clearAccountNotice() }, [store])

  if (!profile) return null
  const save = store().saveIdentity

  return (
    <Dialog title="You" onClose={onClose}>
      <div className="pz-look">
        <PixelCitizen profile={profile} size={96} />
        <div>
          <span className="pz-label">Suit</span>
          <div className="pz-swatches">
            {BODY_SWATCHES.map((c) => <button key={c} aria-label={`Suit ${c}`} aria-pressed={profile.body === c} style={{ background: c }} onClick={() => void save({ body: c })} />)}
          </div>
          <span className="pz-label">Visor</span>
          <div className="pz-swatches">
            {VISOR_SWATCHES.map((c) => <button key={c} aria-label={`Visor ${c}`} aria-pressed={profile.visor === c} style={{ background: c }} onClick={() => void save({ visor: c })} />)}
          </div>
          <span className="pz-label">Shape</span>
          <div className="pz-swatches pz-swatches--shape">
            {([0, 1, 2] as const).map((built) => (
              <button key={built} aria-label={['Slim', 'Broad', 'Tall'][built]} aria-pressed={profile.built === built} onClick={() => void save({ built })}>
                <PixelCitizen profile={{ ...profile, built }} size={26} />
              </button>
            ))}
          </div>
        </div>
      </div>

      <form className="pz-inline" onSubmit={(e) => { e.preventDefault(); void save({ handle: clean, statusText }) }}>
        <label>Name<input value={name} maxLength={16} onChange={(e) => setName(e.target.value)} /></label>
        <label>Status<input value={statusText} maxLength={40} placeholder="What are you up to?" onChange={(e) => setStatusText(e.target.value)} /></label>
        <button className="pz-btn pz-btn--main" disabled={busy || clean.length < 3 || (clean === profile.handle && statusText === profile.statusText)}>Save</button>
      </form>
      {authError || notice ? (
        <p className={authError || notice?.tone === 'error' ? 'pz-error' : 'pz-note'} role="status">{plain(authError ?? notice?.text)}</p>
      ) : null}

      {!demo ? (
        <details>
          <summary>Privacy</summary>
          <label>Who can see me
            <select value={profile.visibility} onChange={(e) => void save({ visibility: e.target.value as Visibility })}>
              <option value="online">Everyone</option>
              <option value="ghost">Nobody (hidden from the map and lists)</option>
            </select>
          </label>
          <label>Who can message me privately
            <select value={profile.dmPolicy} onChange={(e) => void save({ dmPolicy: e.target.value as DmPolicy })}>
              <option value="all">Everyone</option>
              <option value="floor">People in the same place</option>
              <option value="none">Nobody</option>
            </select>
          </label>
        </details>
      ) : null}

      {!demo ? (
        <details open={quick}>
          <summary>{quick ? 'Keep this account' : 'Account'}</summary>
          {quick ? <p className="pz-note">Your account only lives in this browser. Add an email so you can come back from any device.</p> : null}
          <form className="pz-inline" onSubmit={(e) => { e.preventDefault(); void store().updateEmail(email) }}>
            <label>{quick ? 'Email' : 'New email'}<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button className="pz-btn" disabled={busy || !email.includes('@')}>{quick ? 'Add email' : 'Change'}</button>
          </form>
          {quick ? (
            <p className="pz-muted">After you confirm it, use “Forgot password?” on the login page to choose a password.</p>
          ) : (
            <>
              <form className="pz-inline" onSubmit={(e) => { e.preventDefault(); void store().updatePassword(current, next) }}>
                <label>Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
                <label>New password<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
                <button className="pz-btn" disabled={busy || !current || passwordError(next, { handle: profile.handle }) !== null}>Change</button>
              </form>
              <PasswordHelp password={next} handle={profile.handle} />
              <label>Lock when I am away
                <select value={autoLock} onChange={(e) => store().setSessionAutoLock(Number(e.target.value))}>
                  <option value={0}>Never</option>
                  <option value={5}>After 5 minutes</option>
                  <option value={15}>After 15 minutes</option>
                  <option value={30}>After 30 minutes</option>
                  <option value={60}>After 1 hour</option>
                </select>
              </label>
              <button className="pz-btn" onClick={() => void store().signOutEverywhere()}>Log out on all devices</button>
            </>
          )}
          <div className="pz-actions">
            <button className="pz-btn" onClick={() => void store().exportData()}>Download my data</button>
            <button className="pz-btn pz-btn--danger" onClick={() => { if (window.confirm('Delete your account and all your messages? This cannot be undone.')) void store().deleteAccount() }}>Delete account</button>
          </div>
        </details>
      ) : null}

      <div className="pz-actions pz-actions--end">
        <button className="pz-btn" onClick={onBigCity}>Explore the big city</button>
        <button
          className="pz-btn"
          onClick={() => {
            if (quick && !window.confirm('You have no email on this account, so logging out means losing it. Log out anyway?')) return
            void store().signOut()
          }}
        >
          Log out
        </button>
      </div>
    </Dialog>
  )
}

export function RecoveryDialog() {
  const busy = useSocialStore((s) => s.resetBusy)
  const notice = useSocialStore((s) => s.resetNotice)
  const store = useSocialStore.getState
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  return (
    <Dialog title="Choose a new password">
      <form onSubmit={(e) => { e.preventDefault(); void store().completePasswordReset(password) }}>
        <label>New password<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label>Type it again<input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
        <PasswordHelp password={password} />
        {again && again !== password ? <p className="pz-error">The two passwords are different.</p> : null}
        {notice ? <p className={notice.tone === 'error' ? 'pz-error' : 'pz-note'}>{plain(notice.text)}</p> : null}
        <div className="pz-actions">
          <button className="pz-btn pz-btn--main" disabled={busy || !isStrongPassword(password) || password !== again}>Save password</button>
          <button type="button" className="pz-btn" onClick={() => { store().cancelRecovery(); void store().signOut() }}>Cancel</button>
        </div>
      </form>
    </Dialog>
  )
}

export function LockDialog() {
  const error = useSocialStore((s) => s.authError)
  const store = useSocialStore.getState
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title="Welcome back">
      <form onSubmit={(e) => { e.preventDefault(); setBusy(true); void store().unlockSession(password).finally(() => setBusy(false)) }}>
        <p>NEXUS locked while you were away.</p>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error ? <p className="pz-error">{plain(error)}</p> : null}
        <div className="pz-actions">
          <button className="pz-btn pz-btn--main" disabled={busy || password.length < 6}>Unlock</button>
          <button type="button" className="pz-btn" onClick={() => void store().signOut()}>Log out</button>
        </div>
      </form>
    </Dialog>
  )
}
