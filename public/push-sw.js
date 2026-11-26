/* Phone / desktop pop-up notifications for JES Cafe.
   This file is pulled into the generated service worker (see vite.config.ts),
   so alerts arrive even when the app or browser tab is closed.

   Every alert is sent as a HIGH priority alert: it should come up as a banner
   over whatever is on the screen (heads-up), stay until it is read, make a
   sound and vibrate. `silent` is never true. */

var JES_VAPID_KEY =
  'BBjfDtqw5yXpVcmgOMZDQETdwefJdBV0Nbu2NtGUQYATBKC3B8_yMFAGKGhj7NLpZhqsh7btZjTu0hRE1fpsle8'

// A long, obvious pattern: ring-ring, ring-ring. Phones that only support one
// buzz still get a clear alert.
var JES_VIBRATE = [500, 200, 500, 200, 500, 200, 500]

function jesKeyBytes(base64) {
  var padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  var raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  var out = new Uint8Array(raw.length)
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function jesTag(data) {
  // A unique tag per event/order keeps two different orders apart, while a new
  // alert for the same order replaces its old pop-up instead of piling up.
  return data.tag || 'jes-cafe-' + Date.now()
}

/* When the app is open on screen, the alert is handed to the page (beep +
   banner at the top). It answers back if it showed it, so the phone pop-up is
   NOT shown a second time. If it does not answer, the phone pop-up is shown,
   so the alert still arrives. */
function jesHandToOpenApp(data) {
  if (!self.clients || !self.clients.matchAll) return Promise.resolve(false)

  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (list) {
      var target = null
      for (var i = 0; i < list.length; i++) {
        if (list[i].visibilityState === 'visible' && list[i].postMessage) {
          target = list[i]
          break
        }
      }
      if (!target) return false

      return new Promise(function (resolve) {
        var settled = false
        var channel = new MessageChannel()
        function finish(shown) {
          if (settled) return
          settled = true
          resolve(shown)
        }
        channel.port1.onmessage = function (event) {
          if (event.data && event.data.type === 'jes-push-shown') finish(true)
        }
        setTimeout(function () {
          finish(false)
        }, 1500)
        try {
          target.postMessage(
            {
              type: 'jes-push',
              title: data.title || 'JES Cafe',
              body: data.body || '',
              items: data.items || [],
              url: data.url || '/',
              tag: jesTag(data)
            },
            [channel.port2]
          )
        } catch (err) {
          finish(false)
        }
      })
    })
    .catch(function () {
      return false
    })
}

self.addEventListener('push', function (event) {
  var data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (err) {
    data = { body: event.data ? event.data.text() : '' }
  }

  var title = data.title || 'JES Cafe'
  var body = data.body || ''
  var tag = jesTag(data)

  var options = {
    body: body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: tag,
    // Sound, banner and sticking around - never silent.
    silent: false,
    renotify: true,
    requireInteraction: true,
    vibrate: JES_VIBRATE,
    urgency: 'high',
    priority: 'high',
    timestamp: Date.now(),
    dir: 'ltr',
    lang: 'en-IN',
    actions: [{ action: 'open', title: 'Open' }],
    data: { url: data.url || '/', items: data.items || [], tag: tag }
  }

  event.waitUntil(
    jesHandToOpenApp({
      title: title,
      body: body,
      items: data.items,
      url: data.url,
      tag: tag
    }).then(function (shownInApp) {
      // The open app already showed the banner and played the sound: no second
      // pop-up for the same event.
      if (shownInApp) return undefined

      // App closed, in the background, or it did not answer: show the phone
      // pop-up. If a browser rejects the richer options, fall back to a plain
      // pop-up (still with sound and the same tag) instead of showing nothing.
      return self.registration.showNotification(title, options).catch(function () {
        return self.registration.showNotification(title, {
          body: body,
          icon: '/icons/icon-192.png',
          tag: tag,
          silent: false,
          renotify: true,
          vibrate: JES_VIBRATE,
          urgency: 'high',
          data: { url: data.url || '/', tag: tag }
        })
      })
    })
  )
})

/* A new version of the app takes over at once when it is closed, and right
   away for the open page, so the newest alert handling is always the one
   running. `clients.claim` covers a first install where the page was opened
   before the worker finished registering. */
self.addEventListener('install', function () {
  self.skipWaiting()
})

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('notificationclick', function (event) {
  event.notification.close()
  var target = (event.notification.data && event.notification.data.url) || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i]
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(function () {})
          return client.focus()
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target)
      return undefined
    })
  )
})

/* The push service can replace a subscription (app reinstalled, keys rotated).
   Re-subscribe right away; the app re-saves it to the database next time it is
   opened, so alerts keep arriving on this phone. */
self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    self.registration.pushManager
      .subscribe({
        userVisibleOnly: true,
        applicationServerKey: jesKeyBytes(JES_VAPID_KEY)
      })
      .then(function () {
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      })
      .then(function (list) {
        list.forEach(function (client) {
          if (client.postMessage) client.postMessage({ type: 'jes-push-resubscribed' })
        })
      })
      .catch(function () {})
  )
})
