export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

let deferred: InstallPromptEvent | null = null
const subscribers = new Set<() => void>()

/** Remembered on this device once the app has been installed. */
const INSTALLED_KEY = 'jes-cafe:installed'

function rememberInstalled(): void {
  try {
    localStorage.setItem(INSTALLED_KEY, '1')
  } catch {
    // private mode or storage disabled: fall back to display-mode checks
  }
}

function readRemembered(): boolean {
  try {
    return localStorage.getItem(INSTALLED_KEY) === '1'
  } catch {
    return false
  }
}

function emit(): void {
  subscribers.forEach(fn => fn())
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => {
    // keep the browser's own banner away and show our button instead
    event.preventDefault()
    deferred = event as InstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    rememberInstalled()
    emit()
  })

  // The app can also become standalone without "appinstalled" (e.g. opened
  // from the installed window), so watch the display mode too.
  const standaloneQuery = window.matchMedia?.('(display-mode: standalone)')
  standaloneQuery?.addEventListener?.('change', () => {
    if (standaloneQuery.matches) rememberInstalled()
    emit()
  })
  if (standaloneQuery?.matches) rememberInstalled()
}

export function getInstallPrompt(): InstallPromptEvent | null {
  return deferred
}

export function subscribeInstallPrompt(fn: () => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

/** Shows the browser's install dialog. Returns true when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false
  const event = deferred
  try {
    await event.prompt()
  } catch {
    // Some browsers refuse a prompt that was already used: fall back to help.
    deferred = null
    emit()
    return false
  }
  // If the dialog is dismissed without an answer (or a browser never resolves
  // userChoice), stop waiting so the button cannot stay stuck on "Opening…".
  const choice = await Promise.race([
    event.userChoice ?? Promise.resolve(undefined),
    new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 15000))
  ])
  deferred = null
  if (choice?.outcome === 'accepted') rememberInstalled()
  emit()
  return choice?.outcome === 'accepted'
}

/** True when the app is installed on this device (standalone window or remembered install). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    iosStandalone ||
    readRemembered()
  )
}
