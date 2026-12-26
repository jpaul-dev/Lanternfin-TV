import { createServer } from 'node:http'
import { readFile, stat, mkdir, writeFile, unlink, open } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { resolve, sep, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { networkInterfaces, homedir } from 'node:os'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { HomeStore } from './store.mjs'
import { skipLookup } from './skipdb.mjs'
import { HomeCatalog } from './catalog.mjs'
import { TVSignIns } from './tv-signin.mjs'
import { guardViewer, ViewerAccess } from './viewer-access.mjs'
import { mediaRequest, relay, serveMediaFile } from './relay.mjs'
import { Compatibility } from './compatibility.mjs'
import { MediaTickets } from './media-tickets.mjs'
import { notFound, publicCookie, publicInvite } from './public-invite.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const projectRoot = resolve(here, '..')
export const defaultData = () => resolve(process.env.LANTERNFIN_HOME_DATA || resolve(homedir(), '.lanternfin', 'home'))
export const localAddresses = () => Object.entries(networkInterfaces()).filter(([name]) => !/Default Switch|WSL|docker|^veth[0-9a-f]+(?:$|@)|^virbr|^br-|vmnet|VirtualBox|Tailscale|^tun|^utun/i.test(name)).flatMap(([, entries]) => entries || []).filter(a => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map(a => a.address)
async function advertisedAddresses() {
  const addresses = localAddresses()
  if (process.env.LANTERNFIN_HOME_ADDRESS) {
    if (!addresses.includes(process.env.LANTERNFIN_HOME_ADDRESS)) throw new Error('LANTERNFIN_HOME_ADDRESS must be a local home-network IPv4 address.')
    return [process.env.LANTERNFIN_HOME_ADDRESS]
  }
  // UDP connect selects a route without sending a packet. Prefer the actual LAN
  // interface so virtual switches do not advertise an unreachable .local address.
  const selected = await new Promise(done => {
    const socket = createSocket('udp4'), timeout = setTimeout(() => { socket.close(); done('') }, 1000)
    socket.once('error', () => { clearTimeout(timeout); socket.close(); done('') })
    socket.connect(9, '192.0.2.1', () => { clearTimeout(timeout); const address = socket.address().address; socket.close(); done(address) })
  })
  return addresses.includes(selected) ? [selected] : addresses
}
const localClient = address => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test((address || '').replace(/^::ffff:/, '')) || address === '::1'
const sameSecret = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
async function body(req) {
  let size = 0; const chunks = []
  for await (const chunk of req) { size += chunk.length; if (size > 2 * 1024 * 1024) throw Object.assign(new Error('Request too large.'), { status: 413 }); chunks.push(chunk) }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new Error('Invalid JSON request.') }
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain' }
export async function startServer(options = {}) {
  const dataDir = options.dataDir || defaultData(), webRoot = options.webRoot || resolve(projectRoot, 'dist/home')
  const configuredOrigin = options.accessOrigin ?? process.env.LANTERNFIN_HOME_ACCESS_ORIGIN ??
    await readFile(resolve(dataDir, 'public-origin.txt'), 'utf8').then(value => value.trim()).catch(error => { if (error.code !== 'ENOENT') throw error })
  let accessOrigin
  if (configuredOrigin) {
    accessOrigin = new URL(configuredOrigin)
    if (accessOrigin.protocol !== 'https:' || accessOrigin.origin !== configuredOrigin) throw new Error('Use the exact HTTPS origin for LANTERNFIN_HOME_ACCESS_ORIGIN, with no path or trailing slash.')
  }
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  const lockFile = resolve(dataDir, 'server.lock')
  let lock
  if (options.runtime !== false) {
    try { lock = await open(lockFile, 'wx', 0o600) } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const previous = JSON.parse(await readFile(lockFile, 'utf8'))
      let alive = true
      try { process.kill(previous.pid, 0) } catch (e) { if (e.code === 'ESRCH') alive = false }
      if (alive) throw new Error('Lanternfin Home is already running or starting.', { cause: error })
      await unlink(lockFile)
      lock = await open(lockFile, 'wx', 0o600)
    }
    await lock.writeFile(JSON.stringify({ pid: process.pid }))
  }
  const store = new HomeStore(resolve(dataDir, 'home.sqlite'))
  const profiles = new ViewerAccess(store)
  const signIns = new TVSignIns(store)
  const mediaTickets = new MediaTickets(token => store.authorize(token))
  const addresses = await advertisedAddresses()
  const control = randomBytes(32).toString('hex'), instance = randomBytes(12).toString('hex')
  let hostname = 'lanternfin.local', discovery = 'Starting', responder, closing = false
  const runtimeFile = resolve(dataDir, 'running.json')
  let server
  const compatibility = new Compatibility({ dataDir, origin: () => `http://127.0.0.1:${server.address().port}`, blocked: () => ['127.0.0.1', ...localAddresses()].map(ip => `${ip}:${server.address().port}`), authorize: token => store.authorize(token), ...options.mediaTools })
  const intros = skipLookup(dataDir)
  const catalog = new HomeCatalog(store, dataDir, () => ['127.0.0.1', ...localAddresses()].map(ip => ip + ':' + server.address().port))
  const runtime = () => ({ id: store.id, instance, pid: process.pid, port: server.address().port, hostname, discovery, addresses, control })
  async function saveRuntime() { if (!closing && options.runtime !== false) await writeFile(runtimeFile, JSON.stringify(runtime()), { mode: 0o600 }) }
  async function close() {
    if (closing) return
    closing = true
    await compatibility.close()
    if (responder) await responder.shutdown().catch(() => {})
    server.closeAllConnections()
    await new Promise(done => server.close(done))
    intros.close()
    await catalog.close()
    store.close()
    if (lock) { await lock.close(); await unlink(lockFile).catch(() => {}) }
    if (options.runtime !== false) {
      try { if (JSON.parse(await readFile(runtimeFile, 'utf8')).instance === instance) await unlink(runtimeFile) } catch { /* Runtime metadata may already have been removed. */ }
    }
  }
  server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    try {
      if (!localClient(req.socket.remoteAddress)) return json(res, { error: 'Home network access only.' }, 403)
      const port = server.address().port
      const host = new URL(`http://${req.headers.host || ''}`)
      const localHost = ['localhost', '127.0.0.1', hostname, ...localAddresses()].includes(host.hostname) && Number(host.port || 80) === port
      const loopback = /^127\./.test(req.socket.remoteAddress.replace(/^::ffff:/, ''))
      const tunnel = accessOrigin && loopback && host.host === accessOrigin.host
      // A connector configured to rewrite Host to localhost must never expose LAN pairing.
      if (!tunnel && ['cf-ray','cf-connecting-ip','cf-visitor','x-forwarded-for','x-forwarded-proto','x-forwarded-host','forwarded'].some(h => h in req.headers)) return notFound(res)
      if (!localHost && !tunnel) return json(res, { error: 'Unknown home address.' }, 403)
      const origin = req.headers.origin
      const sameOrigin = !origin || origin === (tunnel ? accessOrigin.origin : host.origin)
      const url = new URL(req.url, host)
      const cookieName = tunnel ? '__Host-lf_home' : 'lf_home'
      const cookie = sameOrigin ? new RegExp('(?:^|;\\s*)' + cookieName + '=([A-Za-z0-9_-]+)(?:;|$)').exec(req.headers.cookie || '')?.[1] : undefined
      const token = tunnel ? cookie : /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '')?.[1] || cookie
      const device = store.authorize(token)
      const blocked = ['127.0.0.1', ...localAddresses()].map(ip => `${ip}:${port}`)
      if (tunnel) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000')
        res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store')
        res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
      }
      // A TV has no browser cookie. Only a separately issued, per-title screen
      // grant can be read here. Ordinary playback and portal routes stay gated.
      if (url.pathname.startsWith('/_home/screen/')) {
        return await mediaTickets.serve(req, res, url.pathname, blocked, tunnel ? accessOrigin.origin : host.origin)
      }
      if (tunnel) {
        if (!sameOrigin || (req.method === 'POST' && origin !== accessOrigin.origin)) return notFound(res)
        if (/^\/_home\/tv-signin\/(start|poll|cancel|finish)$/.test(url.pathname)) return notFound(res)
        const authorized = device?.publicOrigin === accessOrigin.origin
        if (url.pathname.startsWith('/_home/join/')) return await publicInvite(req, res, url.pathname, store, accessOrigin.origin, authorized)
        const scan = /^\/_home\/tv\/([A-Za-z0-9_-]{43})$/.exec(url.pathname)
        const landing = req.method === 'GET' && scan && signIns.find(scan[1])
        if ((!authorized && !landing) || ['/_home/join','/_home/login.js','/_home/pair','/_home/control'].includes(url.pathname) ||
            url.pathname.startsWith('/_home/compat/input/')) return notFound(res)
      }
      const appOrigin = ['null', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'file://io.github.jpauldev.lanternfin-webos', 'file://io.github.jpauldev.lanternfin'].includes(origin)
      if (!sameOrigin && !appOrigin) return json(res, { error: 'Origin not allowed.' }, 403)
      if (appOrigin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Lanternfin-Home'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS') }
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
      // The native audio process may omit cookies. This fixed test tone contains no household data.
      if (url.pathname === '/_home/audio-check.m4a' && ['GET','HEAD'].includes(req.method)) {
        const file = resolve(here, 'audio-check.m4a')
        return serveMediaFile(req, res, file, (await stat(file)).size, 'audio/mp4')
      }
      if (url.pathname.startsWith('/_home/play/')) return await mediaTickets.serve(req, res, url.pathname, blocked)
      if (await compatibility.route(req, res, url.pathname)) return
      if (url.pathname === '/_home/control' && req.method === 'POST') {
        if (!loopback || tunnel || !sameSecret(req.headers['x-home-control'], control)) return json(res, { error: 'Not authorized.' }, 401)
        const data = await body(req)
        if (data.action === 'admin-code') return json(res, { code:profiles.issueAdminCode() })
        if (data.action === 'stop') { json(res, { stopped: true }); setTimeout(() => void close(), 50); return }
        if (data.action === 'code') {
          store.renewCode()
          return json(res, { ...runtime(), control: undefined, code: store.code, invite: store.invite, codeExpires: store.codeExpires, accessOrigin: accessOrigin?.origin,
            publicLink: accessOrigin && accessOrigin.origin + store.publicInvitePath + '#' + store.publicInvite })
        }
        return json(res, { ...runtime(), control: undefined, accessOrigin: accessOrigin?.origin })
      }
      if (req.method === 'POST' && req.headers['x-lanternfin-home'] !== '1') return json(res, { error: 'Missing application header.' }, 403)
      const scan = /^\/_home\/tv\/([A-Za-z0-9_-]{43})$/.exec(url.pathname)
      if (scan && req.method === 'GET') {
        if (!signIns.find(scan[1])) return notFound(res)
        res.setHeader('Content-Type','text/html; charset=utf-8')
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        // An unpaired browser can hand this request to its already-paired phone app.
        const html = await readFile(resolve(here,'tv-signin.html'),'utf8')
        return res.end(html.replaceAll('REQUEST_ID',scan[1]))
      }
      if (req.method === 'GET' && url.pathname === '/_home/tv-signin.js' && device) {
        res.setHeader('Content-Type','application/javascript')
        return res.end(await readFile(resolve(here,'tv-signin.js')))
      }
      const tvAction = /^\/_home\/tv-signin\/(start|poll|cancel|finish|inspect|decide)$/.exec(url.pathname)?.[1]
      if (tvAction && req.method === 'POST') {
        const data = await body(req)
        if (tvAction === 'start') {
          const session = signIns.start(data.platform,req.socket.remoteAddress)
          const local = host.origin + '/_home/tv/' + session.id
          return json(res,{...session,local,url:accessOrigin ? accessOrigin.origin + '/_home/tv/' + session.id : local})
        }
        if (tvAction === 'inspect' || tvAction === 'decide') {
          if (!device) return json(res,{error:'Open this request on a phone signed in to Home.'},401)
          return json(res,tvAction === 'inspect' ? signIns.describe(data.id) : signIns.decide(data.id,data.allow,device))
        }
        return json(res,signIns.tv(tvAction,data.id,data.key))
      }
      if ((url.pathname === '/_home/pair' || url.pathname === '/_home/join') && req.method === 'POST') {
        const link = url.pathname === '/_home/join'
        if (link && !sameOrigin) return json(res, { error: 'Open the sign-in link in your browser.' }, 403)
        const data = await body(req)
        if (link && device && cookie === token) return json(res, { alreadyPaired: true })
        const session = link ? store.joinWithLink(data.invite, data.name) : store.pair(data.code, data.name, req.socket.remoteAddress)
        if (sameOrigin && (link || !data.native)) { res.setHeader('Set-Cookie', `lf_home=${session.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${tunnel ? '; Secure' : ''}`); delete session.token }
        return json(res, session)
      }
      if (url.pathname === '/_home/login.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(await readFile(resolve(here, 'login.js'))) }
      const joinPage = url.pathname === '/_home/join' && ['GET', 'HEAD'].includes(req.method)
      if (!device || joinPage) {
        if (!joinPage && (url.pathname.startsWith('/_home/') && url.pathname !== '/_home/' || !['GET', 'HEAD'].includes(req.method))) return json(res, { error: 'Pair this device with Lanternfin Home.' }, 401)
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        return res.end(await readFile(resolve(here, 'login.html')))
      }
      const viewer = req.headers['x-lanternfin-viewer'] ?? 'household'
      const checkViewer = () => profiles.check(viewer, device.id, req.headers['x-viewer-proof'])
      if (url.pathname === '/_home/viewers' || url.pathname.startsWith('/_home/viewers/')) {
        try {
          if (req.method === 'GET' && url.pathname === '/_home/viewers') return json(res, { viewers:profiles.list(device.id) })
          if (req.method === 'GET' && url.pathname === '/_home/viewers/check') { checkViewer(); return json(res, { ok:true }) }
          if (req.method !== 'POST') return json(res, { error:'Method not allowed.' },405)
          const data = await body(req)
          if (url.pathname === '/_home/viewers') return json(res, await profiles.create(data.name, data.pin, device.id),201)
          if (url.pathname === '/_home/viewers/filter') return json(res, profiles.setFilter(viewer,device.id,req.headers['x-viewer-proof'],data.hideAdult))
          if (url.pathname === '/_home/viewers/unlock') return json(res, await profiles.unlock(data.id,data.pin,device.id))
          if (url.pathname === '/_home/viewers/admin') return json(res, profiles.claimAdmin(data.code,device.id))
          if (url.pathname === '/_home/viewers/edit') return json(res, await profiles.edit(data,device.id,profiles.isAdmin(device.id,data.adminToken)))
          return json(res, {error:'Not found.'},404)
        } catch (error) { return json(res, {error:error.message},error.status || 400) }
      }
      if (url.pathname === '/_home/state' && req.method === 'GET') {
        checkViewer()
        const since = Number(url.searchParams.get('since') || 0)
        if (!Number.isSafeInteger(since) || since < 0) throw new Error('Invalid sync cursor.')
        return json(res, {...store.snapshot(since, viewer), policy: profiles.policy(viewer)})
      }
      if (url.pathname === '/_home/sync' && req.method === 'POST') {
        const data = await body(req)
        checkViewer()
        const result = store.sync(data.changes, data.since, viewer)
        result.policy = profiles.policy(viewer)
        for (const change of data.changes) {
          if (change.key.startsWith('source/') && change.value === null && result.accepted.includes(change.op) &&
              store.db.prepare('SELECT value FROM records WHERE key=?').get(change.key)?.value === 'null') {
            await catalog.drop(change.key.slice(7))
          }
        }
        return json(res, result)
      }
      if (url.pathname === '/_home/intro' && req.method === 'POST') {
        checkViewer()
        const request = await body(req)
        return json(res, await intros.query(request))
      }
      const catalogRoute = /^\/_home\/catalog\/([a-f0-9]{16})\/(coverage|row|detail)$/.exec(url.pathname)
      if (catalogRoute) {
        checkViewer()
        const action = catalogRoute[2]
        if (req.method !== 'POST' && !(req.method === 'GET' && action === 'coverage')) return json(res, { error:'Method not allowed.' },405)
        const data = req.method === 'POST' ? await body(req) : {}
        const result = await catalog.result(catalogRoute[1],action,data,viewer)
        checkViewer()
        return json(res,result)
      }
      if (url.pathname === '/_home/devices' && req.method === 'GET') return json(res, { devices: store.devices(), current: device.id })
      if (url.pathname === '/_home/tv-code' && req.method === 'POST') {
        return json(res, { ...store.issueTVCode(device.id), address: `http://${addresses[0] || hostname}:${port}` })
      }
      if (url.pathname === '/_home/revoke' && req.method === 'POST') { store.revoke((await body(req)).id); return json(res, { ok: true }) }
      if (url.pathname === '/_home/logout' && req.method === 'POST') { store.revoke(device.id); res.setHeader('Set-Cookie', tunnel ? publicCookie('') : 'lf_home=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return json(res, { ok: true }) }
      const compat = /^\/_home\/compat\/(capabilities|inspect|status|start|pause|stop)(?:\/([a-f0-9]{48}))?$/.exec(url.pathname)
      if (compat) {
        const get = ['capabilities', 'status'].includes(compat[1])
        if (req.method !== (get ? 'GET' : 'POST')) return json(res, { error: 'Method not allowed.' }, 405)
        try { return json(res, await compatibility.command(compat[1], compat[2], get ? undefined : await body(req), device, token)) }
        catch (error) { return json(res, { error: error.public ? error.message : 'Home compatibility request could not be completed.' }, 400) }
      }
      if (['/_home/media-info', '/_home/media-audio', '/_home/media-convert'].includes(url.pathname) && req.method === 'POST') {
        const { id, track } = await body(req)
        try {
          const grant = mediaTickets.owned(id, token)
          if (url.pathname.endsWith('/media-audio')) return json(res, { url: await mediaTickets.audioAddress(grant, track, blocked) })
          if (!grant.info) {
            grant.inspectTask ??= compatibility.inspectFile(grant.root).finally(() => { delete grant.inspectTask })
            grant.info = await grant.inspectTask
          }
          if (url.pathname.endsWith('/media-convert')) {
            const session = await compatibility.browserSession(grant, device, token)
            try { mediaTickets.owned(id, token) } catch (error) { await compatibility.destroy(compatibility.jobs.get(session.id)); throw error }
            return json(res, session)
          }
          return json(res, grant.info)
        } catch (error) { return json(res, { error: error.public ? error.message : 'This playback session or audio track is unavailable.' }, 400) }
      }
      if (url.pathname === '/_home/screen-ticket' && req.method === 'POST') {
        const data = await body(req)
        const origin = tunnel ? accessOrigin.origin : `http://${addresses[0] || hostname}:${port}`
        try { return json(res, mediaTickets.forScreen(data.id, token, origin, data.track)) }
        catch { return json(res, {error: 'This stream is unavailable for casting.'}, 400) }
      }
      if (url.pathname === '/_home/media-ticket' && req.method === 'POST') {
        const data = await body(req)
        if (typeof data.release === 'string') {
          const grant = mediaTickets.release(data.release, token)
          const job = grant && compatibility.jobs.get(grant.job)
          if (job) await compatibility.destroy(job)
          return json(res, { ok: true })
        }
        return json(res, mediaTickets.issue(data.path, token))
      }
      if (url.pathname === '/_home/fetch' && req.method === 'POST') {
        const data = await body(req)
        if (!['GET', 'HEAD', 'POST'].includes(data.method || 'GET') || data.body && (typeof data.body !== 'string' || data.body.length > 1024 * 1024)) throw new Error('Unsupported provider request.')
        return await relay(req, res, data.url, data, false, blocked)
      }
      if (url.pathname.startsWith('/_home/media/') && ['GET', 'HEAD'].includes(req.method)) {
        const media = mediaRequest(req.url)
        return await relay(req, res, media.url, { method: req.method, headers: { ...media.headers, ...(req.headers.range ? { range: req.headers.range } : {}) } }, true, blocked, media.context)
      }
      if (!['GET', 'HEAD'].includes(req.method)) return json(res, { error: 'Method not allowed.' }, 405)
      const pathname = decodeURIComponent(url.pathname)
      let file = resolve(webRoot, `.${pathname}`)
      if (!file.startsWith(resolve(webRoot) + sep) && file !== resolve(webRoot)) return json(res, { error: 'Not found.' }, 404)
      try { if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html') } catch {
        if (!extname(file)) file = resolve(file, 'index.html')
      }
      const info = await stat(file).catch(() => null)
      if (!info?.isFile()) return json(res, { error: 'Page not found. Run start with --rebuild if the web app is missing.' }, 404)
      // Only fingerprinted build files are reusable between page loads. Never
      // cache HTML, invitations, profile responses or household media.
      if (/^\/_astro\/[\w.-]+\.[\w-]{8,}\.(?:js|css|woff2|svg|webp|png)$/.test(pathname)) {
        res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
      }
      res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
      if (req.method === 'HEAD') return res.end()
      if (file.endsWith('.html')) {
        const html = await readFile(file, 'utf8')
        if (tunnel) res.setHeader('Set-Cookie', publicCookie(token))
        const locked = store.db.prepare('SELECT id FROM viewers WHERE pin IS NOT NULL').all().map(row => row.id)
        return res.end(html.replace('<head>', () => `<head><script>window.__LANTERNFIN_HOME__=true;window.__LANTERNFIN_HOME_ID__=${JSON.stringify(store.id)};(${guardViewer})(window.__LANTERNFIN_HOME_ID__,${JSON.stringify(locked)});</script>`))
      }
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    } catch (e) {
      // Provider URLs, account passwords and tokens must never reach logs or error pages.
      if (res.headersSent) res.destroy()
      else json(res, { error: [401, 409, 423, 429].includes(e.status) ? e.message : 'The request could not be completed. Check the connection and supplied values.' }, e.status || 400)
    }
  })
  server.requestTimeout = 60000
  server.headersTimeout = 15000
  async function listen(port) { await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', () => { server.removeListener('error', reject); done() }) }) }
  try { await listen(options.port ?? Number(process.env.LANTERNFIN_HOME_PORT || 47820)) } catch (e) {
    intros.close()
    await catalog.close()
    store.close()
    if (lock) { await lock.close(); await unlink(lockFile) }
    throw e
  }
  await saveRuntime()
  if (options.runtime !== false && process.env.LANTERNFIN_HOME_WIKIDATA !== '0') catalog.startWikidata()
  if (options.mdns !== false && addresses.length) {
    try {
      const { default: ciao } = await import('@homebridge/ciao')
      responder = ciao.getResponder()
      const service = responder.createService({ name: 'Lanternfin Home', hostname: 'lanternfin', type: 'http', port: server.address().port, restrictedAddresses: addresses, disabledIpv6: true, txt: { path: '/', app: 'lanternfin', version: '1' } })
      service.on('hostname-change', name => { hostname = name.replace(/\.$/, ''); void saveRuntime() })
      service.on('name-change', () => {})
      void service.advertise().then(() => { hostname = service.getHostname().replace(/\.$/, ''); discovery = 'Ready'; return saveRuntime() }).catch(() => { discovery = 'Unavailable; use the IP address'; void saveRuntime() })
    } catch { discovery = 'Unavailable; use the IP address'; await saveRuntime() }
  } else { discovery = 'Disabled'; await saveRuntime() }
  return { server, store, close, runtime, compatibility }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startServer({ mdns: process.env.LANTERNFIN_HOME_MDNS !== '0' })
  process.on('SIGINT', () => void app.close())
  process.on('SIGTERM', () => void app.close())
}
