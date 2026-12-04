import { test } from 'node:test'
import http from 'node:http'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { HomeStore } from './store.mjs'
import { sourceKey } from '../shared/home-protocol.mjs'
import { startServer, localAddresses } from './server.mjs'
import { mediaPath, mediaTarget, mediaRequest, rewriteHls, rewriteDash, safeTargetAddress } from './relay.mjs'

const source = { type: 'xtream', title: 'Fixture library', serverUrl: 'https://provider.example', username: 'fixture', password: 'fixture-password' }
const sourceId = sourceKey(source), sourceRow = `source/${sourceId}`, movieRow = `progress/${sourceId}/vod/42`
const progress = position => ({ position, duration: 1800, completed: false, name: 'Fixture movie' })
const op = (key, value, base, id) => ({ key, value, base, op: id.padEnd(12, '_') })
test('TV codes expire, are replaced per issuing device and require an enrolled issuer', t => {
  const store = new HomeStore(':memory:')
  t.after(() => store.close())
  const initial = store.code, invite = store.invite
  const phone = store.pair(initial, 'phone', 'p')
  const other = store.pair(initial, 'tablet', 'q')
  const first = store.issueTVCode(phone.id), next = store.issueTVCode(phone.id)
  const independent = store.issueTVCode(other.id)
  assert.throws(() => store.pair(first.code, 'TV', 'a'))
  assert.ok(store.pair(next.code, 'TV', 'a').token)
  assert.throws(() => store.pair(next.code, 'TV', 'a'))
  store.revoke(other.id)
  assert.throws(() => store.pair(independent.code, 'TV', 'b'))
  const expiring = store.issueTVCode(phone.id)
  t.mock.method(Date, 'now', () => expiring.expires)
  assert.throws(() => store.pair(expiring.code, 'TV', 'c'))
  assert.equal(store.code, initial)
  assert.equal(store.invite, invite)
})
test('two devices merge different titles, stale offline updates lose, replay is idempotent, and deletion survives reconnect', () => {
  const store = new HomeStore(':memory:')
  try {
    const first = store.sync([op(sourceRow, source, 0, 'source')])
    assert.equal(first.rows.length, 1)
    const a = store.sync([op(movieRow, progress(90), 0, 'movie-a')], first.version)
    const b = store.sync([op(`progress/${sourceId}/episode/99`, progress(110), 0, 'episode-b')], first.version)
    assert.equal(b.rows.length, 2)
    const newer = store.sync([op(movieRow, progress(200), a.version, 'movie-new')])
    const stale = store.sync([op(movieRow, progress(100), a.version, 'movie-old')])
    assert.equal(stale.conflicts.length, 1)
    assert.equal(stale.rows.find(r => r.key === movieRow).value.position, 200)
    const replay = store.sync([op(movieRow, progress(200), a.version, 'movie-new')])
    assert.equal(replay.version, newer.version)
    store.sync([op(movieRow, null, newer.version, 'movie-clear')])
    assert.equal(store.sync([op(movieRow, progress(100), 0, 'offline')]).conflicts.length, 1)
    assert.equal(store.snapshot().rows.find(r => r.key === movieRow).value, null)
    assert.throws(() => store.sync([op(movieRow, progress(-1), 0, 'invalid')]))
  } finally { store.close() }
})
test('database and paired device survive restart; revoked token stops working', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'lf-home-store-'))
  try {
    let store = new HomeStore(resolve(directory, 'home.sqlite'))
    const session = store.pair(store.code, 'Test phone', '192.168.1.2')
    store.sync([op(sourceRow, source, 0, 'source')]); store.close()
    store = new HomeStore(resolve(directory, 'home.sqlite'))
    assert.equal(store.authorize(session.token).name, 'Test phone')
    assert.equal(store.snapshot().rows[0].value.password, source.password)
    store.revoke(session.id); assert.equal(store.authorize(session.token), undefined)
    store.close()
  } finally { await rm(directory, { recursive: true }) }
})
test('profiles preserve legacy watch progress and share providers across independent updates, deletion and restart', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'lf-viewers-'))
  let store = new HomeStore(resolve(dir,'library.sqlite'))
  try {
    store.sync([op(sourceRow, source, 0, 'provider'), op(movieRow, progress(120), 0, 'first-view')])
    const alex = store.createViewer(' Alex ').id
    assert.throws(() => store.createViewer('alex'), /exists/)
    assert.throws(() => store.sync([],0,'unknown'), /viewer/i)
    assert.deepEqual(store.snapshot(0,alex).rows.map(r => r.key), [sourceRow])
    const alexWrite = store.sync([op(movieRow, progress(22), 0, 'first-view')],0,alex)
    assert.equal(alexWrite.rows.find(r => r.key === movieRow).value.position,22)
    store.close()
    store = new HomeStore(resolve(dir,'library.sqlite'))
    assert.equal(store.viewers().find(v => v.id === alex).name,'Alex')
    const stale = store.sync([op(movieRow, progress(5), 0, 'stale')],0,alex)
    assert.equal(stale.conflicts.length,1)
    store.sync([op(movieRow, null, alexWrite.version, 'removed')],0,alex)
    assert.equal(store.snapshot(0,alex).rows.find(r => r.key === movieRow).value,null)
    assert.equal(store.snapshot().rows.find(r => r.key === movieRow).value.position,120)
    assert.equal(store.snapshot().rows.some(r => r.key.startsWith('viewer/')),false)
  } finally { store.close(); await rm(dir,{recursive:true}) }
})
test('public tunnel returns empty 404s until a complete current invite enrolls this browser', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'lf-access-origin-'))
  await writeFile(resolve(directory,'index.html'), '<html><head></head><body>Portal</body></html>')
  const app = await startServer({ dataDir: directory, webRoot:directory, port: 0, runtime: false, mdns: false, accessOrigin:'https://watch.example' })
  const base = 'http://127.0.0.1:' + app.server.address().port
  const request = (path, method, headers, data) => new Promise((done,reject) => {
    const req = http.request(base + path,{method,headers:{ Host:'watch.example', Origin:'https://watch.example','X-Lanternfin-Home':'1', ...headers }}, res => {
      const parts = []
      res.on('data', part => parts.push(part))
      res.on('end', () => done({status:res.statusCode, cookie:res.headers['set-cookie']?.[0], body:Buffer.concat(parts).toString()}))
    })
    req.on('error',reject); req.end(data && JSON.stringify(data))
  })
  try {
    const hidden = response => { assert.equal(response.status,404); assert.equal(response.body,''); assert.equal(response.cookie,undefined) }
    for (const path of ['/','/settings/','/robots.txt','/_home/state','/_home/join','/_home/login.js','/_home/audio-check.m4a','/_home/play/abc','/_home/screen/abc','/_home/compat/output/abc']) hidden(await request(path,'GET'))
    hidden(await request('/_home/control','POST',{'X-Home-Control':app.runtime().control},{action:'code'}))
    hidden(await request('/_home/pair','POST',{}, {code:app.store.code}))
    hidden(await request('/_home/join','POST',{}, {invite:app.store.invite}))
    hidden(await request('/','GET',{Host:new URL(base).host,'CF-Ray':'fixture'}))
    const local = app.store.pair(app.store.code,'Local device','lan')
    hidden(await request('/','GET',{Authorization:'Bearer ' + local.token, Cookie:'__Host-lf_home=' + local.token}))
    const path = app.store.publicInvitePath, invite = app.store.publicInvite
    assert.equal((await request(path,'GET')).status,200)
    assert.equal(app.store.devices().length,1)
    hidden(await request(path,'POST',{}, {invite:app.store.invite}))
    hidden(await request(path,'POST',{Origin:'https://another.example'}, {invite}))
    const session = await request(path,'POST',{}, {invite})
    assert.equal(session.status,204)
    assert.match(session.cookie,/^__Host-lf_home=.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=34560000$/)
    const signed = {Cookie:session.cookie.split(';')[0]}
    hidden(await request('/_home/tv-code','POST',{},{}))
    const tvCode = await request('/_home/tv-code','POST',signed,{})
    assert.equal(tvCode.status, 200)
    const { code } = JSON.parse(tvCode.body)
    assert.match(code, /^\d{9}$/)
    hidden(await request('/_home/pair','POST',signed,{code,native:true}))
    const paired = await fetch(base + '/_home/pair', { method:'POST', headers:{'X-Lanternfin-Home':'1'}, body:JSON.stringify({code,native:true}) })
    assert.equal(paired.status,200)
    app.store.revoke((await paired.json()).id)
    const original = JSON.parse((await request('/_home/media-ticket','POST',signed,{path:mediaPath('https://example.test/video.m3u8')})).body)
    hidden(await request(original.url.replace('/play/', '/screen/'), 'OPTIONS'))
    const screen = JSON.parse((await request('/_home/screen-ticket','POST',signed,{id:original.id})).body)
    const screenPath = new URL(screen.url).pathname
    assert.equal(new URL(screen.url).origin,'https://watch.example')
    const receiver = { Origin:'https://receiver.example' }
    assert.equal((await request(screenPath,'OPTIONS',receiver)).status,204)
    hidden(await request(screenPath,'POST',receiver,{}))
    hidden(await request('/_home/state','GET',receiver))
    hidden(await request(screenPath.replace('/screen/','/play/'),'GET',receiver))
    await request('/_home/media-ticket','POST',signed,{release:screen.id})
    hidden(await request(screenPath,'OPTIONS',receiver))
    assert.equal((await request('/','GET',signed)).cookie,session.cookie)
    const second = await request(path,'POST',signed,{invite})
    assert.equal(second.status,204)
    assert.equal(app.store.devices().length,2)
    app.store.renewCode()
    hidden(await request(path,'GET'))
    hidden(await request(path,'POST',{}, {invite}))
    app.store.codeExpires = Date.now() - 1
    hidden(await request(app.store.publicInvitePath,'POST',{}, {invite:app.store.publicInvite}))
    assert.equal((await request('/_home/viewers','GET',signed)).status,200)
    hidden(await request('/_home/compat/input/test','GET',signed))
    hidden(await request('/_home/control','POST',{...signed,'X-Home-Control':app.runtime().control},{action:'code'}))
    assert.match((await request('/_home/logout','POST',signed,{})).cookie,/Max-Age=0$/)
    hidden(await request('/','GET',signed))
  } finally { await app.close(); await rm(directory,{recursive:true}) }
})
test('pairing limits guesses and expires codes', () => {
  const store = new HomeStore(':memory:')
  try {
    for (let i = 0; i < 5; i++) assert.throws(() => store.pair('wrong', 'phone', 'a'), /incorrect/)
    assert.throws(() => store.pair(store.code, 'phone', 'a'), /Too many/)
    store.codeExpires = Date.now() - 1
    assert.throws(() => store.pair(store.code, 'phone', 'b'), /expired/)
  } finally { store.close() }
})
test('shared sign-in links issue separate persistent browser sessions until replaced or expired', () => {
  const store = new HomeStore(':memory:')
  try {
    const invite = store.invite
    const a = store.joinWithLink(invite, 'Desktop'), b = store.joinWithLink(invite, 'Phone')
    assert.notEqual(a.token, b.token)
    store.renewCode()
    assert.throws(() => store.joinWithLink(invite, 'Tablet'), /invalid or expired/)
    assert.throws(() => store.joinWithLink(store.code, 'Tablet'), /invalid or expired/)
    store.codeExpires = Date.now() - 1
    assert.throws(() => store.joinWithLink(store.invite, 'Tablet'), /invalid or expired/)
    store.revoke(a.id)
    assert.equal(store.authorize(b.token).name, 'Phone')
    assert.equal(store.authorize(a.token), undefined)
  } finally { store.close() }
})
test('HTTP gate protects accounts, prevents rebinding/cross-site writes and rejects local metadata targets', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'lf-home-http-'))
  await writeFile(resolve(directory, 'index.html'), '<html><head></head><body>Fixture UI</body></html>')
  const app = await startServer({ dataDir: directory, webRoot: directory, port: 0, mdns: false, runtime: false })
  const base = `http://127.0.0.1:${app.server.address().port}`
  const post = (path, data, extra = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lanternfin-Home': '1', ...extra }, body: JSON.stringify(data) })
  try {
    assert.equal((await fetch(base + '/_home/state')).status, 401)
    assert.match(await (await fetch(base)).text(), /Household pairing code/)
    assert.equal((await post('/_home/pair', { code: app.store.code }, { Origin: 'http://evil.example' })).status, 403)
    assert.equal((await post('/_home/join', { invite: app.store.invite }, { Origin: 'null' })).status, 403)
    const linkSession = await post('/_home/join', { invite: app.store.invite, native: true })
    assert.equal(linkSession.status, 200)
    assert.match(linkSession.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\/; Max-Age=/)
    assert.equal((await linkSession.json()).token, undefined)
    assert.equal(await new Promise((done, reject) => { const req = http.get(base, { headers: { Host: `evil.example:${app.server.address().port}` } }, res => { res.resume(); done(res.statusCode) }); req.on('error', reject) }), 403)
    const paired = await post('/_home/pair', { code: app.store.code, name: 'Browser' })
    assert.equal(paired.status, 200)
    const cookie = paired.headers.get('set-cookie').split(';')[0]
    assert.equal((await paired.json()).token, undefined)
    assert.match(await (await fetch(base, { headers: { Cookie: cookie } })).text(), /__LANTERNFIN_HOME__/)
    assert.equal((await post('/_home/sync', { changes: [op(sourceRow, source, 0, 'http-source')], since: 0 }, { Cookie: cookie })).status, 200)
    assert.equal((await post('/_home/fetch', { url: 'http://169.254.169.254/latest/meta-data/' }, { Cookie: cookie })).status, 400)
    const native = await post('/_home/pair', { code: app.store.code, native: true }, { Origin: 'null' })
    const session = await native.json()
    assert.equal((await fetch(base + '/_home/state', { headers: { Authorization: `Bearer ${session.token}`, Origin: 'null' } })).status, 200)
    const c1 = await fetch(base + '/_home/state', { headers: { Authorization: `Bearer ${session.token}`, Origin: 'file://io.github.jpauldev.lanternfin-webos' } })
    assert.equal(c1.status, 200)
    assert.equal(c1.headers.get('access-control-allow-origin'), 'file://io.github.jpauldev.lanternfin-webos')
    await post('/_home/revoke', { id: session.id }, { Cookie: cookie })
    assert.equal((await fetch(base + '/_home/state', { headers: { Authorization: `Bearer ${session.token}` } })).status, 401)
  } finally { await app.close(); await rm(directory, { recursive: true }) }
})
test('manifest relay preserves nested HLS and DASH segment addressing', () => {
  const base = 'https://provider.example/video/master.m3u8?token=secret'
  assert.equal(mediaTarget(mediaPath(base)), base)
  const hls = rewriteHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../key"\nlow/playlist.m3u8\nhttps://cdn.example/part.ts', base)
  assert.match(hls, /URI="\/_home\/media\/https\/provider.example\/key"/)
  assert.match(hls, /\/_home\/media\/https\/cdn.example\/part.ts/)
  const dash = rewriteDash('<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period><AdaptationSet><SegmentTemplate media="segment-$Number$.m4s" initialization="https://cdn.example/init.mp4"/></AdaptationSet></Period></MPD>', 'https://provider.example/video/main.mpd')
  assert.match(dash, /<BaseURL>\/_home\/media\/https\/provider.example\/video\/main.mpd<\/BaseURL>/)
  assert.match(dash, /media="segment-\$Number\$.m4s"/)
  assert.match(dash, /initialization="\/_home\/media\/https\/cdn.example\/init.mp4"/)
  assert.throws(() => rewriteDash('<!DOCTYPE MPD><MPD/>', base))
  assert.equal(safeTargetAddress('127.0.0.1'), false)
  assert.equal(safeTargetAddress('169.254.169.254'), false)
  assert.equal(safeTargetAddress('192.168.1.50'), true)
  const context = { origin: 'https://provider.example', headers: { authorization: 'Basic fixture', 'user-agent': 'Fixture player' } }
  assert.equal(mediaRequest(mediaPath('https://provider.example/video/part.ts', context)).headers.authorization, 'Basic fixture')
  assert.equal(mediaRequest(mediaPath('https://cdn.example/part.ts', context)).headers.authorization, undefined)
  assert.equal(mediaRequest(mediaPath('https://cdn.example/part.ts', context)).headers['user-agent'], 'Fixture player')
})
test('native playback can fetch only issued HLS children and loses access on revoke or release', async context => {
  const address = localAddresses()[0]
  if (!address) return context.skip('Needs a LAN fixture provider')
  let playlistRequest
  const provider = http.createServer((req,res) => {
    if (req.url.startsWith('/main.m3u8')) {
      playlistRequest = req.url
      assert.equal(req.headers.range,undefined)
      res.setHeader('Content-Type','application/vnd.apple.mpegurl')
      res.end('#EXTM3U\n#EXTINF:2,\nclip.ts\n')
    } else { res.setHeader('Content-Type','video/mp2t'); res.end('segment') }
  })
  await new Promise(done => provider.listen(0,address,done))
  const dir = await mkdtemp(resolve(tmpdir(),'lf-ticket-'))
  const home = await startServer({ dataDir:dir,port:0,runtime:false,mdns:false })
  const base = 'http://127.0.0.1:' + home.server.address().port
  const owner = home.store.pair(home.store.code,'TV','a')
  const other = home.store.pair(home.store.code,'Phone','b')
  const post = (data,token) => fetch(base+'/_home/media-ticket',{method:'POST',headers:{'X-Lanternfin-Home':'1','Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)})
  const data = {path:mediaPath(`http://${address}:${provider.address().port}/main.m3u8?token=a%20b~`)}
  try {
    assert.equal((await post(data)).status,401)
    const grant = await (await post(data,owner.token)).json()
    for (const endpoint of ['media-info', 'media-audio', 'media-convert', 'screen-ticket']) {
      const check = token => fetch(base + '/_home/' + endpoint, { method:'POST',
        headers:{ 'Content-Type':'application/json', 'X-Lanternfin-Home':'1', ...(token && { Authorization:'Bearer ' + token }) },
        body:JSON.stringify({ id:grant.id, track:3 }) })
      assert.equal((await check()).status, 401)
      assert.equal((await check(other.token)).status, 400)
    }
    assert.equal((await fetch(base + grant.url.replace('.m3u8','.a3.mp4'))).status, 403)
    const manifest = await (await fetch(base+grant.url,{headers:{Range:'bytes=0-'}})).text()
    assert.equal(playlistRequest,'/main.m3u8?token=a%20b~')
    await fetch(base + grant.url + '?_HLS_msn=302&_HLS_part=2&_HLS_skip=v2&token=other')
    assert.equal(playlistRequest,'/main.m3u8?token=a%20b~&_HLS_msn=302&_HLS_part=2&_HLS_skip=v2')
    assert.match(manifest, /#EXTM3U/)
    const child = manifest.trim().split('\n').at(-1)
    assert.match(child,/^\/_home\/play\//)
    assert.equal(await (await fetch(base+child)).text(),'segment')
    const handoff = await (await fetch(base+'/_home/screen-ticket', {method:'POST',headers:{
      Authorization:'Bearer '+owner.token, 'X-Lanternfin-Home':'1','Content-Type':'application/json'},body:JSON.stringify({id:grant.id})})).json()
    const receiver = { Origin:'https://receiver.example' }
    const playback = await fetch(handoff.url,{headers:receiver})
    assert.equal(playback.status,200)
    assert.equal(playback.headers.get('access-control-allow-origin'),'*')
    const screenChild = (await playback.text()).trim().split('\n').at(-1)
    assert.match(screenChild,/^\/_home\/screen\/[a-f0-9]{48}\/[a-f0-9]{32}\.ts$/)
    const segment = new URL(screenChild, handoff.url)
    assert.equal(await (await fetch(segment,{headers:receiver})).text(),'segment')
    assert.equal((await fetch(new URL(screenChild.replace('/screen/','/play/'),handoff.url))).status,403)
    await post({release:grant.id},other.token)
    assert.equal((await fetch(base+child)).status,200)
    assert.equal((await fetch(base+child.replace(/\/[a-f0-9]{32}\./,'/'+ '0'.repeat(32)+'.'))).status,403)
    await post({release:grant.id},owner.token)
    assert.equal((await fetch(base+child)).status,403)
    const next = await (await post(data,owner.token)).json()
    home.store.revoke(owner.id)
    assert.equal((await fetch(base+next.url)).status,403)
    assert.equal((await fetch(segment,{headers:receiver})).status,404)
  } finally { await home.close(); provider.closeAllConnections(); await new Promise(done=>provider.close(done)); await rm(dir,{recursive:true}) }
})
