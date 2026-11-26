import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { registerSW } from 'virtual:pwa-register'
import { installSoundUnlock } from './lib/utils'

// Zoom lock: pinch and double-tap scaling are off, scrolling and taps are not.
document.addEventListener('gesturestart', e => e.preventDefault())
document.addEventListener('gesturechange', e => e.preventDefault())
document.addEventListener('gestureend', e => e.preventDefault())
document.addEventListener(
  'touchmove',
  e => {
    if (e.touches.length > 1) e.preventDefault()
  },
  { passive: false }
)

// Phones keep the old app cached until the service worker is replaced. Check for
// a new version when the app is opened or brought back to the front, and reload
// once the fresh worker takes over, so a published change shows up right away.
let hadController = Boolean(navigator.serviceWorker?.controller)
let reloading = false
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (!hadController) {
    hadController = true
    return
  }
  if (reloading) return
  reloading = true
  window.location.reload()
})

registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return
    const check = () => {
      void registration.update().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check()
    })
    window.setInterval(check, 60 * 60 * 1000)
  }
})
// Phones only allow alert sounds after a real tap: wake the sound on the first one.
installSoundUnlock()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
