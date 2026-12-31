import { createRoot } from 'react-dom/client'
import PlazaApp from './plaza/PlazaApp'
import { useSocialStore } from './social/useSocialStore'

createRoot(document.getElementById('root')!).render(<PlazaApp />)

// Dev console hook (stripped from production builds by the env guard below).
if (import.meta.env.DEV) {
  ;(window as unknown as { __social: typeof useSocialStore }).__social = useSocialStore
}
