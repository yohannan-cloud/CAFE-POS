import { useEffect, useState } from 'react'
import {
  getInstallPrompt,
  isStandalone,
  promptInstall,
  subscribeInstallPrompt
} from '../lib/install'
import { Modal } from './UI'

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const iPhoneOrPad = /iPad|iPhone|iPod/.test(ua)
  // iPadOS 13+ reports itself as a Mac; touch points give it away.
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1
  return iPhoneOrPad || touchMac
}

/**
 * "Install app" button. On Android/Chrome/desktop it opens the browser's own
 * install dialog. On iPhone/iPad, where browsers cannot show that dialog, it
 * explains the Share → "Add to Home Screen" steps. Hidden once the app is
 * already open as an installed app.
 */
export function InstallApp({
  compact = false,
  always = false
}: {
  compact?: boolean
  /** Login screen: the button stays visible even when already installed. */
  always?: boolean
}) {
  const [installed, setInstalled] = useState(() => isStandalone())
  const [help, setHelp] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setInstalled(isStandalone())
    return subscribeInstallPrompt(() => setInstalled(isStandalone()))
  }, [])

  if (installed && !always) return null

  async function install() {
    if (!getInstallPrompt()) {
      // No native dialog on this device (iPhone/Safari, Firefox, etc.).
      setHelp(true)
      return
    }
    setBusy(true)
    try {
      const accepted = await promptInstall()
      if (accepted) setInstalled(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void install()}
        disabled={busy}
        aria-label="Install the JES Cafe app on this device"
        className={
          compact
            ? 'btn-ghost btn-sm shrink-0 whitespace-nowrap'
            : 'btn-primary w-full py-3.5 text-base'
        }
      >
        {busy ? 'Opening install…' : '⤓ Install App'}
      </button>

      {!compact ? (
        <p className="mt-2 text-center text-xs font-semibold text-cafe-400">
          {installed
            ? 'Installed on this device. Open it from your home screen or app list.'
            : 'Adds JES Café to your home screen — no app store needed.'}
        </p>
      ) : null}

      {help ? (
        <Modal
          title="Install JES Cafe"
          subtitle="A one-time step on this device"
          onClose={() => setHelp(false)}
        >
          <div className="space-y-3 text-sm font-semibold text-cafe-700">
            {isIos() ? (
              <div className="space-y-2">
                <p className="font-extrabold text-cafe-900">On iPhone / iPad (Safari)</p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Tap the Share button at the bottom (the square with an arrow).</li>
                  <li>Scroll down and tap “Add to Home Screen”.</li>
                  <li>Tap “Add”. The JES Café icon appears on your home screen.</li>
                </ol>
                <p className="text-xs text-cafe-500">
                  If you opened this link inside WhatsApp or Instagram, first tap “Open in Safari”.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="font-extrabold text-cafe-900">On Android (Chrome)</p>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Tap the ⋮ menu at the top right.</li>
                  <li>Tap “Install app” or “Add to Home screen”.</li>
                  <li>Confirm — the JES Café icon appears on your home screen.</li>
                </ol>
                <p className="font-extrabold text-cafe-900">On Windows / Mac</p>
                <p>
                  Click the install icon in the address bar, or open the ⋮ menu and choose “Install
                  JES Cafe”.
                </p>
              </div>
            )}

            <button type="button" onClick={() => setHelp(false)} className="btn-primary w-full">
              Got it
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
