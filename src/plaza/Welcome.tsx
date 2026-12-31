import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { passwordError, passwordRules } from '../social/password'
import { useSocialStore } from '../social/useSocialStore'
import { COLS, ROWS } from './rooms'
import { bakeTown } from './scene'
import { plain } from './text'

type Mode = 'join' | 'login' | 'signup' | 'forgot'

export function PasswordHelp({ password, email, handle }: { password: string; email?: string; handle?: string }) {
  if (!password) return null
  return (
    <ul className="pz-rules">
      {passwordRules(password, { email, handle }).map((rule) => (
        <li key={rule.id} className={rule.ok ? 'pz-rules__ok' : ''}>{rule.ok ? '✓' : '○'} {plain(rule.label).replace('code', 'password')}</li>
      ))}
    </ul>
  )
}

/** The front door: a name is all it takes, an account is optional. */
export function Welcome() {
  const enabled = useSocialStore((s) => s.enabled)
  const status = useSocialStore((s) => s.status)
  const booting = useSocialStore((s) => s.booting)
  const authError = useSocialStore((s) => s.authError)
  const signupPending = useSocialStore((s) => s.signupPending)
  const resendStatus = useSocialStore((s) => s.resendStatus)
  const resetNotice = useSocialStore((s) => s.resetNotice)
  const resetBusy = useSocialStore((s) => s.resetBusy)
  const store = useSocialStore.getState
  const [mode, setMode] = useState<Mode>('join')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [needsAccount, setNeedsAccount] = useState(false)
  const backdrop = useRef<HTMLDivElement | null>(null)
  const busy = status === 'linking'

  useEffect(() => {
    const host = backdrop.current
    if (!host) return
    const town = bakeTown(Math.max(20, Math.ceil(Math.max(window.innerWidth / COLS, window.innerHeight / ROWS))))
    host.append(town)
    return () => town.remove()
  }, [])

  const go = (next: Mode) => {
    store().clearAuthError()
    store().clearResetNotice()
    setMode(next)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (mode === 'join') {
      if (await store().quickJoin(name)) return
      setNeedsAccount(true)
      setMode('signup')
    } else if (mode === 'login') void store().signIn(email, password)
    else if (mode === 'signup') void store().signUp(email, password, name.trim().replace(/\s+/g, '_'))
    else void store().sendPasswordReset(email)
  }

  const ready =
    mode === 'join'
      ? name.trim().length >= 3
      : mode === 'forgot'
        ? email.includes('@') && !resetBusy
        : mode === 'login'
          ? email.includes('@') && password.length >= 6
          : email.includes('@') && name.trim().length >= 3 && passwordError(password, { email, handle: name }) === null

  return (
    <main className="pz-welcome">
      <div className="pz-welcome__town" ref={backdrop} aria-hidden="true" />
      <div className="pz-card">
        <h1 className="pz-logo">NEXUS</h1>
        <p className="pz-card__lead">A tiny city for chatting. Walk around, meet people, talk.</p>

        {booting ? (
          <p className="pz-muted">Loading…</p>
        ) : signupPending ? (
          <>
            <p>We sent a link to <strong>{signupPending.email}</strong>. Open it to finish, and you will land in the city.</p>
            <button className="pz-btn" disabled={resendStatus !== 'idle'} onClick={() => void store().resendConfirmation()}>
              {resendStatus === 'sent' ? 'Sent again' : 'Send it again'}
            </button>
            <button className="pz-link" onClick={() => { store().cancelSignup(); go('login') }}>I confirmed it, log in</button>
          </>
        ) : (
          <>
            <form onSubmit={(e) => void submit(e)}>
              {needsAccount && mode === 'signup' ? (
                <p className="pz-note">This server needs a free account before you can chat.</p>
              ) : null}
              {mode === 'join' || mode === 'signup' ? (
                <label>
                  Your name
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} placeholder="Pick any name" autoComplete="nickname" autoFocus />
                </label>
              ) : null}
              {mode !== 'join' ? (
                <label>
                  Email
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                </label>
              ) : null}
              {mode === 'login' || mode === 'signup' ? (
                <label>
                  Password
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                </label>
              ) : null}
              {mode === 'signup' ? <PasswordHelp password={password} email={email} handle={name} /> : null}
              {authError ? <p className="pz-error" role="alert">{plain(authError)}</p> : null}
              {mode === 'forgot' && resetNotice ? (
                <p className={resetNotice.tone === 'error' ? 'pz-error' : 'pz-note'} role="status">{plain(resetNotice.text)}</p>
              ) : null}
              <button className="pz-btn pz-btn--main" disabled={!ready || busy}>
                {busy ? 'One moment…' : { join: 'Start chatting', login: 'Log in', signup: 'Create account', forgot: 'Email me a reset link' }[mode]}
              </button>
            </form>
            {enabled ? (
              <div className="pz-card__links">
                {mode === 'join' ? <button className="pz-link" onClick={() => go('login')}>I have an account</button> : null}
                {mode === 'login' ? <button className="pz-link" onClick={() => go('forgot')}>Forgot password?</button> : null}
                {mode === 'login' || mode === 'forgot' ? <button className="pz-link" onClick={() => go('signup')}>Create account</button> : null}
                {mode !== 'join' && !needsAccount ? <button className="pz-link" onClick={() => go('join')}>Just use a name</button> : null}
                {mode === 'signup' ? <button className="pz-link" onClick={() => go('login')}>Log in instead</button> : null}
              </div>
            ) : (
              <p className="pz-muted">Practice mode: chat is not connected on this server, so you will meet bots.</p>
            )}
          </>
        )}
      </div>
    </main>
  )
}
