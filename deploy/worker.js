// Serves the built single-page app from static assets, with SPA fallback so
// deep links such as /owner/orders load index.html instead of a 404.
//
// It also sends the phone pop-up notifications (Web Push): the app posts the
// devices to ring plus the message, and this route encrypts and delivers it
// with the VAPID key kept in a server secret.

const VAPID_SUBJECT = 'https://cafe-pos-u2nvjj.freebuff.site'
const encoder = new TextEncoder()

function b64uToBytes(value) {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function bytesToB64u(bytes) {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

async function hmac(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes))
}

const hkdfExtract = (salt, ikm) => hmac(salt, ikm)

async function hkdfExpand(prk, info, length) {
  let output = new Uint8Array(0)
  let block = new Uint8Array(0)
  for (let counter = 1; output.length < length; counter++) {
    block = await hmac(prk, concat(block, info, new Uint8Array([counter])))
    output = concat(output, block)
  }
  return output.slice(0, length)
}

async function vapidHeader(endpoint, env) {
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK)
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )

  const publicKey = new Uint8Array(65)
  publicKey[0] = 4
  publicKey.set(b64uToBytes(jwk.x), 1)
  publicKey.set(b64uToBytes(jwk.y), 33)

  const header = bytesToB64u(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = bytesToB64u(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: VAPID_SUBJECT
      })
    )
  )
  const unsigned = `${header}.${claims}`
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned))
  )

  return `vapid t=${unsigned}.${bytesToB64u(signature)}, k=${bytesToB64u(publicKey)}`
}

async function encrypt(payloadText, p256dh, authSecretValue) {
  const uaPublic = b64uToBytes(p256dh)
  const authSecret = b64uToBytes(authSecretValue)

  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey))
  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, ephemeral.privateKey, 256)
  )

  const salt = crypto.getRandomValues(new Uint8Array(16))
  const prk = await hkdfExtract(authSecret, shared)
  const info = concat(encoder.encode('WebPush: info\u0000'), uaPublic, asPublic)
  const ikm = await hkdfExpand(prk, info, 32)
  const prk2 = await hkdfExtract(salt, ikm)
  const contentKey = await hkdfExpand(prk2, encoder.encode('Content-Encoding: aes128gcm\u0000'), 16)
  const nonce = await hkdfExpand(prk2, encoder.encode('Content-Encoding: nonce\u0000'), 12)

  const aesKey = await crypto.subtle.importKey('raw', contentKey, { name: 'AES-GCM' }, false, [
    'encrypt'
  ])
  const plaintext = concat(encoder.encode(payloadText), new Uint8Array([2]))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext)
  )

  const recordSize = new Uint8Array(4)
  new DataView(recordSize.buffer).setUint32(0, 4096)
  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, ciphertext)
}

// Only real push services may be called, so this route cannot be used to post
// to arbitrary websites.
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'updates.push.services.mozilla.com',
  'push.apple.com',
  'web.push.apple.com',
  'notify.windows.com',
  'wns.windows.com'
]

function isPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:') return false
    return PUSH_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
  } catch {
    return false
  }
}

async function postOnce(subscription, body, env) {
  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(subscription.endpoint, env),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      // High urgency: the phone shows a heads-up banner with sound instead of
      // waiting for a good moment to wake the device.
      Urgency: 'high'
    },
    body
  })
  return response.status
}

async function sendOne(subscription, payloadText, env) {
  // Fresh encryption for every attempt (the content key is single-use).
  let status = await postOnce(
    subscription,
    await encrypt(payloadText, subscription.p256dh, subscription.auth),
    env
  )

  // A busy push service (429/5xx) is worth one more try; a rejected or gone
  // subscription is not.
  if (status === 429 || status >= 500) {
    try {
      status = await postOnce(
        subscription,
        await encrypt(payloadText, subscription.p256dh, subscription.auth),
        env
      )
    } catch {
      // keep the first status
    }
  }
  return status
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/push/send') {
      if (request.method !== 'POST') return json({ error: 'Use POST' }, 405)
      if (!env.VAPID_PRIVATE_JWK) return json({ error: 'Notifications are not configured yet' }, 503)

      let body
      try {
        body = await request.json()
      } catch {
        return json({ error: 'Invalid JSON' }, 400)
      }

      const subscriptions = Array.isArray(body?.subscriptions) ? body.subscriptions.slice(0, 200) : []
      if (subscriptions.length === 0) return json({ sent: 0, failed: 0 })

      const payloadText = JSON.stringify(body.payload ?? { title: 'JES Cafe' })
      let sent = 0
      let failed = 0
      const gone = []

      await Promise.all(
        subscriptions.map(async subscription => {
          if (
            !subscription?.endpoint ||
            !subscription?.p256dh ||
            !subscription?.auth ||
            !isPushEndpoint(subscription.endpoint)
          ) {
            failed++
            return
          }
          try {
            const status = await sendOne(subscription, payloadText, env)
            if (status >= 200 && status < 300) {
              sent++
            } else {
              failed++
              // 404/410 means the phone uninstalled the app or cleared its
              // data: the app deletes that subscription so it stops wasting
              // an alert on a dead device.
              if (status === 404 || status === 410) gone.push(subscription.endpoint)
            }
          } catch {
            failed++
          }
        })
      )

      return json({ sent, failed, gone })
    }

    const response = await env.ASSETS.fetch(request)

    if (response.status !== 404 || request.method !== 'GET') return response

    const looksLikeFile = /\.[a-z0-9]+$/i.test(url.pathname)
    if (looksLikeFile) return response

    return env.ASSETS.fetch(new Request(new URL('/index.html', url), request))
  }
}
