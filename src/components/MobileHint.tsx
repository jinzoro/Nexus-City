import { useEffect, useState } from 'react'
import { useCityStore } from '../state/useCityStore'

/**
 * Touch-only hint: shows once after the intro on coarse-pointer devices
 * ("pinch to zoom / drag to pan"), auto-dismisses, tap to dismiss.
 */
export function MobileHint() {
  const introDone = useCityStore((s) => s.introDone && s.onboardingDone)
  const covered = useCityStore((s) => s.activePanel !== null || s.facilityOpen || s.searchOpen)
  const [dismissed, setDismissed] = useState(false)
  const [coarse, setCoarse] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)')
    setCoarse(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setCoarse(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!introDone || !coarse) return
    const timer = window.setTimeout(() => setDismissed(true), 7600)
    return () => window.clearTimeout(timer)
  }, [introDone, coarse])

  if (!introDone || !coarse || dismissed || covered) return null
  return (
    <button type="button" className="mobile-hint" onClick={() => setDismissed(true)}>
      <span className="mobile-hint__glyph" aria-hidden="true">
        <span />
        <span />
      </span>
      <span className="mobile-hint__body">
        <strong>WALK · PINCH · DRAG</strong>
        <span>Drag the stick to walk. Pinch to zoom, drag to pan, tap to inspect.</span>
      </span>
      <span className="mobile-hint__close" aria-hidden="true">×</span>
    </button>
  )
}
