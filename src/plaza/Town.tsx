import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useSocialStore } from '../social/useSocialStore'
import { COLS, ROOMS, ROWS, channelOf } from './rooms'
import { type Camera, bakeTown, drawTown, personSize } from './scene'
import { goToRoom, keys, me, others, startWorld, tick, walkTo } from './world'

const KEY_DIRS: Record<string, [number, number]> = {
  arrowup: [0, -1], w: [0, -1],
  arrowdown: [0, 1], s: [0, 1],
  arrowleft: [-1, 0], a: [-1, 0],
  arrowright: [1, 0], d: [1, 0],
}

/** The map. It fits the space it has; on small screens it follows you. */
export function Town({ onPerson }: { onPerson: (id: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const labelRefs = useRef(new Map<string, HTMLButtonElement>())
  const camera = useRef<Camera>({ cell: 20, x: 0, y: 0 })
  const hover = useRef<string | null>(null)
  const presence = useSocialStore((s) => s.presence)
  const here = useSocialStore((s) => s.channelBuildingId)
  const activity = useSocialStore((s) => s.roomActivity)
  const [hinted, setHinted] = useState(() => localStorage.getItem('nexus.townHint') === '1')

  useEffect(() => startWorld(), [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    const cam = camera.current
    let town = document.createElement('canvas')
    let dpr = 1
    let raf = 0
    let last = performance.now()
    let settled = false

    const resize = () => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(clientWidth * dpr)
      canvas.height = Math.round(clientHeight * dpr)
      // Show the whole town, unless that would make people too small to tap.
      const fit = Math.min(clientWidth / COLS, clientHeight / ROWS)
      cam.cell = Math.max(15, Math.min(40, fit)) * dpr
      town = bakeTown(cam.cell)
      settled = false
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    const axis = (size: number, content: number, focus: number) =>
      content <= size ? (size - content) / 2 : Math.min(0, Math.max(size - content, size / 2 - focus))

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      tick(dt)
      const goalX = axis(canvas.width, COLS * cam.cell, me.x * cam.cell)
      const goalY = axis(canvas.height, ROWS * cam.cell, me.y * cam.cell)
      const ease = settled ? Math.min(1, dt * 8) : 1
      cam.x += (goalX - cam.x) * ease
      cam.y += (goalY - cam.y) * ease
      settled = true
      drawTown(ctx, town, cam, now / 1000, dpr, hover.current)
      for (const room of ROOMS) {
        const label = labelRefs.current.get(room.id)
        if (!label) continue
        const x = room.rect ? room.rect.x + room.rect.w / 2 : COLS / 2
        const y = room.rect ? (room.door === 'top' ? room.rect.y + room.rect.h + 0.1 : room.rect.y - 0.4) : 11.6
        label.style.transform = `translate(${(cam.x + x * cam.cell) / dpr}px, ${(cam.y + y * cam.cell) / dpr}px) translate(-50%, -50%)`
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    const held = new Set<string>()
    const apply = () => {
      keys.x = keys.y = 0
      for (const key of held) {
        keys.x += KEY_DIRS[key][0]
        keys.y += KEY_DIRS[key][1]
      }
      keys.x = Math.sign(keys.x)
      keys.y = Math.sign(keys.y)
    }
    const onDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, dialog') || event.ctrlKey || event.metaKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (!(key in KEY_DIRS)) return
      event.preventDefault()
      held.add(key)
      apply()
    }
    const onUp = (event: KeyboardEvent) => {
      if (held.delete(event.key.toLowerCase())) apply()
    }
    // Moving to a text box (or another window) must never leave you walking.
    const stop = () => {
      held.clear()
      apply()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', stop)
    window.addEventListener('focusin', stop)
    return () => {
      stop()
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', stop)
      window.removeEventListener('focusin', stop)
    }
  }, [])

  const locate = (event: ReactPointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const cam = camera.current
    const dpr = (canvasRef.current?.width ?? rect.width) / rect.width
    const px = (event.clientX - rect.left) * dpr - cam.x
    const py = (event.clientY - rect.top) * dpr - cam.y
    const tall = personSize(cam.cell)
    let person: string | null = null
    let best = Infinity
    for (const w of others.values()) {
      const dx = Math.abs(px - w.x * cam.cell)
      const dy = Math.abs(py - ((w.y + 0.4) * cam.cell - tall / 2))
      if (dx < tall * 0.55 && dy < tall * 0.75 && dx + dy < best) {
        best = dx + dy
        person = w.id
      }
    }
    return { x: px / cam.cell, y: py / cam.cell, person }
  }

  // Any way of changing rooms shows that the hint has been understood.
  const firstRoom = useRef<string | null>(null)
  useEffect(() => {
    if (!here) return
    if (firstRoom.current && firstRoom.current !== here) dismissHint()
    firstRoom.current ??= here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here])

  const dismissHint = () => {
    if (hinted) return
    setHinted(true)
    try {
      localStorage.setItem('nexus.townHint', '1')
    } catch {
      /* storage unavailable */
    }
  }

  return (
    <div className="pz-town">
      <canvas
        ref={canvasRef}
        aria-label="Town map. Use the place buttons to move between chat rooms."
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') return
          hover.current = locate(e).person
          e.currentTarget.style.cursor = 'pointer'
        }}
        onPointerLeave={() => { hover.current = null }}
        onClick={(e) => {
          const at = locate(e as unknown as ReactPointerEvent)
          dismissHint()
          ;(document.activeElement as HTMLElement | null)?.blur?.()
          if (at.person) onPerson(at.person)
          else walkTo(at.x, at.y)
        }}
      />
      {ROOMS.map((room) => {
        const channel = channelOf(room.id)
        const count = presence.filter((p) => p.buildingId === channel).length
        return (
          <button
            key={room.id}
            ref={(el) => { if (el) labelRefs.current.set(room.id, el) }}
            className={`pz-place ${here === channel ? 'pz-place--here' : ''}`}
            style={{ '--room': room.color } as CSSProperties}
            onClick={() => { dismissHint(); goToRoom(room) }}
            title={room.topic}
          >
            {room.name}
            {count ? <span className="pz-place__count">{count}</span> : null}
            {activity[channel] && here !== channel ? <span className="pz-dot" aria-label="new messages" /> : null}
          </button>
        )
      })}
      {!hinted ? <p className="pz-hint">Tap a place to join its chat. Tap a person to talk to them.</p> : null}
    </div>
  )
}
