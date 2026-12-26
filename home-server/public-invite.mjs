import { randomBytes, timingSafeEqual } from 'node:crypto'

export function notFound(res) {
  res.writeHead(404, { 'Content-Length': '0' })
  res.end()
}

export function publicCookie(token) {
  return `__Host-lf_home=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${token ? 400 * 86400 : 0}`
}

// Only the random path reaches the proxy. The browser exchanges the fragment
// in a same-origin POST, then keeps the ordinary portal URL in its history.
export async function publicInvite(req, res, pathname, store, origin, device) {
  const current = () => pathname === store.publicInvitePath && Date.now() < store.codeExpires
  if (!current()) return notFound(res)
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (device) { res.writeHead(303, { Location: '/' }); res.end(); return }
    const nonce = randomBytes(16).toString('base64')
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : `<!doctype html><meta charset="utf-8"><title></title><script nonce="${nonce}">
      (async () => {
        const path = location.pathname, invite = location.hash.slice(1)
        history.replaceState(null, '', '/')
        let destination = '/'
        try {
          if (/^[A-Za-z0-9_-]{43}$/.test(invite)) {
            const response = await fetch(path, { method: 'POST', headers: { 'X-Lanternfin-Home':'1', 'Content-Type':'application/json' }, body: JSON.stringify({invite}) })
            if (response.ok) destination = '/viewers/'
          }
        } finally { location.replace(destination) }
      })()
    </script>`)
    return
  }
  if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-lanternfin-home'] !== '1') return notFound(res)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 256) return notFound(res)
    chunks.push(chunk)
  }
  let secret
  try { secret = JSON.parse(Buffer.concat(chunks).toString()).invite } catch { return notFound(res) }
  if (!current() || typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
      !timingSafeEqual(Buffer.from(secret), Buffer.from(store.publicInvite))) return notFound(res)
  if (!device) {
    const {token} = store.addDevice(/Android|iPhone|iPad/i.test(req.headers['user-agent'] || '') ? 'Phone / tablet browser' : 'Web browser', origin)
    res.setHeader('Set-Cookie', publicCookie(token))
  }
  res.writeHead(204)
  res.end()
}
