import { Suspense, lazy, useEffect, useState } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { PixelCitizen } from '../social/PixelCitizen'
import { attachSessionManager } from '../social/session'
import { useSocialStore } from '../social/useSocialStore'
import { ChatPanel, type ChatTab } from './ChatPanel'
import { LockDialog, MeDialog, PersonDialog, RecoveryDialog } from './Dialogs'
import { Town } from './Town'
import { Welcome } from './Welcome'
import './plaza.css'

/** The original isometric megacity, loaded only when someone asks for it. */
const BigCity = lazy(() => import('../App'))

/** Links shared from the big city still open there. */
const isCityLink = () => /^#(node|cell|view)=/.test(window.location.hash)

export default function PlazaApp() {
  const [bigCity, setBigCity] = useState(isCityLink)
  const profile = useSocialStore((s) => s.profile)
  const recovery = useSocialStore((s) => s.recovery)
  const locked = useSocialStore((s) => s.sessionLocked)

  useEffect(() => {
    void useSocialStore.getState().init()
    return attachSessionManager()
  }, [])

  return (
    <>
      {bigCity ? (
        <Suspense fallback={<p className="pz-loading">Loading the big city…</p>}>
          <BigCity
            onExit={() => {
              window.history.replaceState(null, '', window.location.pathname + window.location.search)
              setBigCity(false)
            }}
          />
        </Suspense>
      ) : profile ? (
        <Plaza onBigCity={() => setBigCity(true)} />
      ) : (
        <Welcome />
      )}
      {recovery ? <RecoveryDialog /> : locked && profile ? <LockDialog /> : null}
    </>
  )
}

function Plaza({ onBigCity }: { onBigCity: () => void }) {
  const profile = useSocialStore((s) => s.profile)
  const demo = useSocialStore((s) => s.demo)
  const online = useSocialStore((s) => s.presence.filter((p) => p.userId !== s.profile?.id).length)
  const unread = useSocialStore((s) => s.conversations.reduce((sum, c) => sum + c.unread, 0))
  const [tab, setTab] = useState<ChatTab>('room')
  const [person, setPerson] = useState<{ id: string; handle?: string } | null>(null)
  const [meOpen, setMeOpen] = useState(false)

  useEffect(() => {
    document.title = unread ? `(${unread}) NEXUS` : 'NEXUS — walk around and chat'
  }, [unread])

  if (!profile) return null
  return (
    <div className="pz-app">
      <header className="pz-bar">
        <span className="pz-logo">NEXUS</span>
        <span className="pz-bar__online">
          {demo ? 'Practice mode' : `${online + 1} online`}
        </span>
        <button className="pz-me" onClick={() => setMeOpen(true)} aria-label="Your profile and settings">
          <PixelCitizen profile={profile} size={28} />
          <span>{profile.handle}</span>
        </button>
      </header>
      <Town onPerson={(id) => setPerson({ id })} />
      <ChatPanel tab={tab} setTab={setTab} onPerson={(id, handle) => setPerson({ id, handle })} />
      <ErrorBoundary onClose={() => { setPerson(null); setMeOpen(false) }}>
        {person ? (
          <PersonDialog
            key={person.id}
            {...person}
            onClose={() => setPerson(null)}
            onMessage={(id, handle) => {
              setPerson(null)
              setTab('inbox')
              void useSocialStore.getState().openDirect(id, handle)
            }}
          />
        ) : null}
        {meOpen ? <MeDialog onClose={() => setMeOpen(false)} onBigCity={onBigCity} /> : null}
      </ErrorBoundary>
    </div>
  )
}
