import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PixelCitizen } from '../social/PixelCitizen'
import { useSocialStore } from '../social/useSocialStore'
import type { Delivery, PresenceEntry } from '../social/types'
import { ROOMS, channelOf, roomOfChannel } from './rooms'
import { clockTime, plain } from './text'
import { goToRoom } from './world'

export type ChatTab = 'room' | 'inbox' | 'people'

interface Line {
  key: string
  userId: string
  handle: string
  color: string
  content: string
  at: number
  delivery?: Delivery
  localId?: string
}

function MessageList({ lines, empty, onPerson, onRetry }: {
  lines: Line[]
  empty: string
  onPerson?: (id: string, handle: string) => void
  onRetry: (line: Line) => void
}) {
  const myId = useSocialStore((s) => s.profile?.id)
  const ref = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const [missed, setMissed] = useState(false)
  const last = lines[lines.length - 1]
  const lastKey = last?.key
  const lastMine = last?.userId === myId

  // Follow new messages, unless the reader has scrolled up to read old ones.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (pinned.current || lastMine) {
      el.scrollTop = el.scrollHeight
      setMissed(false)
    } else setMissed(true)
  }, [lastKey, lastMine])

  return (
    <div className="pz-list-wrap">
      <div
        className="pz-list"
        ref={ref}
        role="log"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
          if (pinned.current) setMissed(false)
        }}
      >
        {lines.length === 0 ? <p className="pz-empty">{empty}</p> : null}
        {lines.map((line, i) => {
          const prev = lines[i - 1]
          const mine = line.userId === myId
          const grouped = prev && prev.userId === line.userId && line.at - prev.at < 180_000
          return (
            <div key={line.key} className={`pz-msg ${mine ? 'pz-msg--mine' : ''} ${grouped ? 'pz-msg--grouped' : ''}`}>
              {!grouped ? (
                <div className="pz-msg__who">
                  {mine || !onPerson ? (
                    <strong style={{ color: line.color }}>{mine ? 'You' : line.handle}</strong>
                  ) : (
                    <button style={{ color: line.color }} onClick={() => onPerson(line.userId, line.handle)}>{line.handle}</button>
                  )}
                  <time>{clockTime(line.at)}</time>
                </div>
              ) : null}
              <p className={line.delivery ? `pz-msg__text pz-msg__text--${line.delivery}` : 'pz-msg__text'}>{line.content}</p>
              {line.delivery === 'failed' ? (
                <button className="pz-link pz-msg__retry" onClick={() => onRetry(line)}>Not sent. Try again</button>
              ) : null}
            </div>
          )
        })}
      </div>
      {missed ? (
        <button className="pz-jump" onClick={() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight }}>New messages ↓</button>
      ) : null}
    </div>
  )
}

function Composer({ placeholder, onSend, onTyping, quick, draftKey }: {
  placeholder: string
  onSend: (text: string) => void
  onTyping?: () => void
  quick?: boolean
  draftKey: string
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const text = drafts[draftKey] ?? ''
  const setText = (value: string) => setDrafts((d) => ({ ...d, [draftKey]: value }))
  const input = useRef<HTMLInputElement | null>(null)

  // Enter anywhere starts typing, so walking and chatting need no mouse.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || (event.target as HTMLElement | null)?.closest('input, textarea, select, button, dialog')) return
      event.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <form
      className="pz-compose"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        onSend(text)
        setText('')
      }}
    >
      {quick ? (
        <div className="pz-quick">
          {['👋', '😂', '❤️', '👍', '🎉'].map((emoji) => (
            <button key={emoji} type="button" aria-label={`Send ${emoji}`} onClick={() => onSend(emoji)}>{emoji}</button>
          ))}
        </div>
      ) : null}
      <div className="pz-compose__row">
        <input
          ref={input}
          value={text}
          maxLength={240}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          autoComplete="off"
          onChange={(e) => { setText(e.target.value); onTyping?.() }}
          onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur() }}
        />
        <button className="pz-btn pz-btn--main" disabled={!text.trim()}>Send</button>
      </div>
    </form>
  )
}

function PersonRow({ person, note, onOpen }: { person: PresenceEntry; note: string; onOpen: () => void }) {
  return (
    <button className="pz-row" onClick={onOpen}>
      <PixelCitizen profile={person} size={32} />
      <span><strong>{person.handle}</strong><small>{note}</small></span>
    </button>
  )
}

export function ChatPanel({ tab, setTab, onPerson }: {
  tab: ChatTab
  setTab: (tab: ChatTab) => void
  onPerson: (id: string, handle?: string) => void
}) {
  const profile = useSocialStore((s) => s.profile)
  const channel = useSocialStore((s) => s.channelBuildingId)
  const messages = useSocialStore((s) => s.channelMessages)
  const presence = useSocialStore((s) => s.presence)
  const muted = useSocialStore((s) => s.muted)
  const friends = useSocialStore((s) => s.friends)
  const conversations = useSocialStore((s) => s.conversations)
  const dmWith = useSocialStore((s) => s.dmWith)
  const dmThread = useSocialStore((s) => s.dmThread)
  const dmTyping = useSocialStore((s) => s.dmTyping)
  const notice = useSocialStore((s) => s.accountNotice)
  const store = useSocialStore.getState
  const [, setNow] = useState(0)
  const activity = useSocialStore((s) => s.roomActivity)
  const room = roomOfChannel(channel) ?? ROOMS[0]
  const roomsRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    roomsRef.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [room, tab])
  const unread = conversations.reduce((sum, c) => sum + c.unread, 0)

  const roomLines = useMemo<Line[]>(
    () => messages.filter((m) => !muted[m.userId]).map((m) => ({ ...m, key: m.localId ?? String(m.id), color: m.body })),
    [messages, muted],
  )
  const dmLines = useMemo<Line[]>(() => dmThread.map((m) => ({ ...m, key: m.localId ?? String(m.id), color: m.body })), [dmThread])

  // An expired "is typing" line has to disappear by itself.
  useEffect(() => {
    if (!dmTyping) return
    const timer = window.setTimeout(() => setNow((n) => n + 1), Math.max(0, dmTyping.until - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [dmTyping])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => store().clearAccountNotice(), 5000)
    return () => window.clearTimeout(timer)
  }, [notice, store])

  const online = presence.filter((p) => p.userId !== profile?.id)
  const place = (p: PresenceEntry) => {
    const at = roomOfChannel(p.buildingId)
    return p.statusText || (at ? `In the ${at.name}` : 'In the big city')
  }
  const people = [...online].sort((a, b) => Number(b.userId in friends) - Number(a.userId in friends) || a.handle.localeCompare(b.handle))
  const away = Object.entries(friends).filter(([id]) => !online.some((p) => p.userId === id))
  const open = (next: ChatTab) => {
    store().closeDirect()
    setTab(next)
  }

  return (
    <section className="pz-chat" aria-label="Chat">
      <div className="pz-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'room'} onClick={() => open('room')}>{room.name}</button>
        <button role="tab" aria-selected={tab === 'inbox'} onClick={() => open('inbox')}>
          Private {unread ? <span className="pz-badge">{unread}</span> : null}
        </button>
        <button role="tab" aria-selected={tab === 'people'} onClick={() => open('people')}>People <span className="pz-tabs__count">{online.length}</span></button>
      </div>

      {tab === 'room' ? (
        <>
          <nav ref={roomsRef} className="pz-rooms" aria-label="Places">
            {ROOMS.map((r) => (
              <button key={r.id} aria-current={r.id === room.id} style={{ borderColor: r.color }} onClick={() => goToRoom(r)}>
                {r.name}{activity[channelOf(r.id)] && r.id !== room.id ? <span className="pz-dot" aria-label="new messages" /> : null}
              </button>
            ))}
          </nav>
          <MessageList
            key={channel}
            lines={roomLines}
            empty={`${room.topic}. Nobody has said anything here yet, so go first!`}
            onPerson={onPerson}
            onRetry={(line) => void store().sendToChannel(line.content, line.localId)}
          />
          <Composer draftKey={channel ?? ''} quick placeholder={`Talk to the ${room.name}`} onSend={(text) => void store().sendToChannel(text)} />
        </>
      ) : null}

      {tab === 'inbox' && dmWith ? (
        <>
          <div className="pz-thread-head">
            <button className="pz-btn" onClick={() => store().closeDirect()}>← Back</button>
            <button className="pz-link" onClick={() => onPerson(dmWith.userId, dmWith.handle)}>{dmWith.handle}</button>
          </div>
          <MessageList
            key={dmWith.userId}
            lines={dmLines}
            empty={`Only you and ${dmWith.handle} can see this.`}
            onRetry={(line) => void store().sendDirect(line.content, line.localId)}
          />
          <p className="pz-typing" aria-live="polite">
            {dmTyping && dmTyping.userId === dmWith.userId && dmTyping.until > Date.now() ? `${dmWith.handle} is typing…` : ''}
          </p>
          <Composer draftKey={dmWith.userId} placeholder={`Message ${dmWith.handle}`} onSend={(text) => void store().sendDirect(text)} onTyping={() => store().sendTyping()} />
        </>
      ) : null}

      {tab === 'inbox' && !dmWith ? (
        <div className="pz-list">
          {conversations.length === 0 ? <p className="pz-empty">No private chats yet. Click a person on the map or in People to start one.</p> : null}
          {conversations.filter((c) => !muted[c.userId]).map((c) => (
            <button key={c.userId} className="pz-row" onClick={() => void store().openDirect(c.userId, c.handle)}>
              <span><strong>{c.handle}</strong><small>{c.preview}</small></span>
              {c.unread ? <span className="pz-badge">{c.unread}</span> : <time>{clockTime(c.at)}</time>}
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'people' ? (
        <div className="pz-list">
          {people.length === 0 ? <p className="pz-empty">You are the first one here. Share the link and bring a friend!</p> : null}
          {people.map((p) => (
            <PersonRow key={p.userId} person={p} note={`${p.userId in friends ? 'Friend · ' : ''}${place(p)}`} onOpen={() => onPerson(p.userId, p.handle)} />
          ))}
          {away.length ? <h2 className="pz-list__head">Friends who are offline</h2> : null}
          {away.map(([id, handle]) => (
            <button key={id} className="pz-row pz-row--away" onClick={() => onPerson(id, handle)}>
              <span><strong>{handle}</strong><small>Offline. You can still leave a message.</small></span>
            </button>
          ))}
        </div>
      ) : null}
      {notice?.tone === 'error' ? <p className="pz-error pz-chat__error" role="alert">{plain(notice.text)}</p> : null}
    </section>
  )
}

