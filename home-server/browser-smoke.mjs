// Run after home:build. Optional local test movie: LANTERNFIN_TEST_MEDIA.
import { chromium, webkit } from 'playwright'
import { createServer } from 'node:http'
import { mkdtemp, rm, mkdir, stat, readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startServer, localAddresses, projectRoot } from './server.mjs'
import { sourceKey } from '../shared/home-protocol.mjs'
import { openWikidata } from './wikidata.mjs'

const dataDir = await mkdtemp(resolve(tmpdir(), 'lanternfin-browser-test-'))
const wiki = openWikidata(resolve(dataDir,'wikidata.sqlite'))
wiki.exec(`INSERT INTO wd_names VALUES('vod','northern lights','2005','Q1');
  INSERT INTO wd_facts(kind,item,director) VALUES('vod','Q1','["A. Shore"]');
  UPDATE wd_state SET snapshot=1,state='ready'`)
wiki.close()
const media = process.env.LANTERNFIN_TEST_MEDIA
const matroska = /\.mkv$/i.test(media || '')
const extension = matroska && !process.env.LANTERNFIN_TEST_DISGUISED_MP4 ? 'mkv' : 'mp4'
let mediaRequests = 0
const liveTest = process.env.LANTERNFIN_TEST_LIVE_FFMPEG
const longReplay = process.env.LANTERNFIN_TEST_REPLAY === '1'
const fixtureSeconds = longReplay ? 380 : 120
const liveStarts = new Map()
let irregularUpdates = 0
if (liveTest) {
  await promisify(execFile)(liveTest, ['-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=24',
    '-f','lavfi','-i','sine=f=440:r=48000','-t',String(fixtureSeconds),'-c:v','libx264','-preset','ultrafast',
    '-g','48','-sc_threshold','0','-c:a','aac','-f','hls','-hls_time','2','-hls_list_size','0',
    '-hls_segment_filename',resolve(dataDir,'segment%d.ts'),resolve(dataDir,'test.m3u8')])
}
const provider = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture')
  if (liveTest && url.pathname.endsWith('.m3u8')) {
    const start = liveStarts.get(url.pathname)
    if (!start) liveStarts.set(url.pathname, Date.now())
    res.setHeader('Content-Type','application/vnd.apple.mpegurl')
    // The second channel returns a bad first manifest, then a healthy feed.
    if (!start && url.pathname.endsWith('/44.m3u8')) return res.end('incomplete')
    const seq = Math.min(fixtureSeconds / 2 - 9, Math.floor((Date.now() - (start || Date.now())) / 2000))
    // The segments remain valid when a provider repeats the same target
    // duration in a refresh. A strict parser reports levelParsingError.
    const durationTag = '#EXT-X-TARGETDURATION:2'
    const repeatedTag = seq >= 3 && url.pathname.endsWith('/43.m3u8')
    if (repeatedTag) irregularUpdates++
    const missingDuration = !start && url.pathname.endsWith('/45.m3u8')
    const durations = missingDuration ? [] : repeatedTag ? [durationTag, durationTag] : [durationTag]
    return res.end(['#EXTM3U','#EXT-X-VERSION:3',...durations,'#EXT-X-MEDIA-SEQUENCE:' + seq,
      ...Array.from({length:8},(_,i) => '#EXTINF:2.0,\n' + url.pathname + '/segment' + (seq+i) + '.ts'),''].join('\n'))
  }
  const part = liveTest && /^(.*\.m3u8)\/(segment(\d+)\.ts)$/.exec(url.pathname)
  if (part) {
    const first = Math.min(fixtureSeconds / 2 - 9, Math.floor((Date.now() - liveStarts.get(part[1])) / 2000))
    if (Number(part[3]) < first - 1) { res.writeHead(410); return res.end() }
    const segment = await readFile(resolve(dataDir,part[2]))
    res.writeHead(200,{'Content-Type':'video/mp2t','Content-Length':segment.length})
    return res.end(segment)
  }
  if (url.pathname.endsWith('.' + extension) && media) {
    mediaRequests++
    const size = (await stat(media)).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
    const start = Number(range?.[1] || 0), end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    res.writeHead(range ? 206 : 200, { 'Content-Type': matroska ? 'video/x-matroska' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) })
    createReadStream(media, { start, end }).pipe(res); return
  }
  res.setHeader('Content-Type', 'application/json')
  const movie = { stream_id: 42, name: 'Home sync test movie', stream_icon: '', category_id: '1', container_extension: extension, rating: '8', added: '1760000000' }
  const action = url.searchParams.get('action')
  const data = !action ? { user_info: { auth: 1, status: 'Active', username: 'fixture', exp_date: '2100000000', max_connections: '5' }, server_info: { url: 'fixture', timezone: 'UTC' } }
    : action === 'get_vod_categories' ? [{ category_id: '1', category_name: 'Test movies' }]
    : liveTest && action === 'get_live_categories' ? [{category_id:'1',category_name:'Live tests'}]
    : liveTest && action === 'get_live_streams' ? [43,44,45].map(id=>({stream_id:id,name:'Test channel '+id,category_id:'1',stream_type:'live'}))
    : action === 'get_vod_streams' ? [movie,
      {stream_id:49,name:'Lantern at Sea',director:'A. Shore',category_id:'1'},
      {stream_id:50,name:'Northern Lights',year:'2005',category_id:'1'}]
    : action === 'get_vod_info' ? { info: { name: movie.name, plot: 'A local fixture for testing household playback.', duration_secs: 120 }, movie_data: movie }
    : []
  res.end(JSON.stringify(data))
})
await new Promise(done => provider.listen(0, '0.0.0.0', done))
const ip = localAddresses()[0]
if (!ip) throw new Error('Connect to a home network before running the browser integration test.')
const app = await startServer({ dataDir, port: 0, mdns: false, runtime: false, webRoot: process.env.LANTERNFIN_TEST_WEB_ROOT })
const source = { type: 'xtream', title: 'Home test library', serverUrl: `http://${ip}:${provider.address().port}`, username: 'fixture', password: 'test-only', liveContainer: 'm3u8' }
const key = sourceKey(source), sourceRow = `source/${key}`, progressRow = `progress/${key}/vod/42`
app.store.sync([{ key: sourceRow, value: source, base: 0, op: 'fixture-source' }, { key: progressRow, value: { position: 15, duration: 120, completed: false, name: 'Home sync test movie' }, base: 0, op: 'fixture-progress' }])
app.store.sync([{key:`progress/${key}/vod/49`,value:{position:600,duration:600,completed:true,name:'Lantern at Sea'},base:0,op:'fixture-recommendation-seed'}])
app.store.createViewer('Fresh profile')
const base = `http://127.0.0.1:${app.server.address().port}`
const browser = process.env.LANTERNFIN_TEST_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: process.env.LANTERNFIN_TEST_BROWSER || 'msedge', headless: true })
const errors = []
async function checkHousehold() {
  const first = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 960 } }), second = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 412, height: 915 } })
  const a = await first.newPage(), b = await second.newPage()
  for (const page of [a, b]) {
    page.on('pageerror', error => errors.push(error.stack || error.message))
    if (page === a) {
      await page.goto(base + '/_home/join#expired')
      await page.getByRole('status').filter({ hasText: 'invalid or expired' }).waitFor()
      assert.equal(new URL(page.url()).hash, '')
      await page.locator('#code').fill(app.store.code)
      await page.getByRole('button', { name: 'Join this home' }).click()
    } else {
      await page.goto(base + '/_home/join#' + app.store.invite)
    }
    await page.getByRole('button', { name: 'Household', exact: true }).click()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('xt_playlists') || '{}').entries?.length === 1)
    await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('xt_prefs') || '{}')).some(p => p.progVod?.['42']?.position === 15))
  }
  const tab = await second.newPage()
  await tab.goto(base + '/viewers/')
  await tab.getByRole('button', {name:'Household',exact:true}).waitFor()
  await tab.goto(base + '/_home/join#' + app.store.invite)
  await tab.waitForURL(base + '/')
  assert.equal(app.store.devices().length, 2)
  await tab.getByRole('heading',{name:'Because you watched Lantern at Sea'}).waitFor()
  await tab.getByRole('link',{name:/Northern Lights.*Also directed by A. Shore/}).waitFor()
  await tab.goto(base+'/viewers/')
  await tab.getByRole('button',{name:'Fresh profile',exact:true}).click()
  await tab.getByText('Watch a movie or an episode in this profile to get suggestions.').waitFor()
  assert.equal(await tab.getByRole('heading',{name:'Because you watched Lantern at Sea'}).count(),0)
  await tab.getByRole('link',{name:'Catalog coverage',exact:true}).click()
  await tab.getByRole('region',{name:'Movies coverage'}).waitFor()
  assert.match(await tab.getByRole('region',{name:'Movies coverage'}).innerText(),/Director\s+2 · 67%/)
  await tab.getByText('Wikidata matched 1 of 3 and supplied missing genres or credits for 1.').waitFor()
  await tab.close()
  // Updating one title reaches a second live browser without replacing its account ID.
  const row = app.store.snapshot().rows.find(r => r.key === progressRow)
  app.store.sync([{ key: progressRow, value: { position: 35, duration: 120, completed: false, name: 'Home sync test movie' }, base: row.version, op: 'fixture-progress-35' }])
  await b.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('xt_prefs') || '{}')).some(p => p.progVod?.['42']?.position === 35), { timeout: 12000 })
  await a.goto(base + '/settings/')
  await a.getByRole('button', { name: 'Manage home connection' }).click()
  await a.getByRole('dialog').waitFor()
  assert.match(await a.getByRole('dialog').innerText(), /Connected|Synced/)
  await a.getByRole('button', { name: 'Get TV pairing code' }).click()
  const result = a.locator('[data-tv-result]')
  await result.getByText(/Valid for one device/).waitFor()
  const code = (await result.innerText()).match(/\b\d{3} \d{3} \d{3}\b/)[0]
  const redeem = () => fetch(base + '/_home/pair', { method: 'POST',
    headers: { 'X-Lanternfin-Home': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, native: true, name: 'Fixture TV' }) })
  const tv = await redeem()
  assert.equal(tv.status, 200)
  const tvState = await fetch(base + '/_home/state', { headers: { Authorization: 'Bearer ' + (await tv.json()).token } })
  assert.ok((await tvState.json()).rows.some(row => row.key === progressRow))
  assert.equal((await redeem()).status, 401)
  await a.getByRole('button', { name: 'Done', exact: true }).click()
  await b.goto(base + '/movies/')
  await b.getByText('Home sync test movie', { exact: true }).first().waitFor()
  await mkdir(resolve(projectRoot, 'artifacts/home-smoke'), { recursive: true })
  await a.screenshot({ path: resolve(projectRoot, 'artifacts/home-smoke/desktop.png') })
  await b.screenshot({ path: resolve(projectRoot, 'artifacts/home-smoke/phone.png') })
  // Same-origin authenticated relay supports byte ranges without provider CORS.
  if (media) {
    const address = source.serverUrl + '/movie/fixture/test-only/42.' + extension
    const u = new URL(address)
    const relayUrl = `/_home/media/http/${u.host}${u.pathname}`
    const result = await a.evaluate(async url => { const r = await fetch(url, { headers: { Range: 'bytes=0-1023' } }); return { status: r.status, bytes: (await r.arrayBuffer()).byteLength } }, relayUrl)
    assert.deepEqual(result, { status: 206, bytes: 1024 })
    assert.ok(mediaRequests > 0)
    await b.getByText('Home sync test movie', { exact: true }).first().click()
    await b.getByText('A local fixture for testing household playback.', { exact: true }).waitFor()
    await b.locator('#movie-detail-play').click()
    const canConvert = !matroska || !(await b.evaluate(() => !document.createElement('video').canPlayType('application/vnd.apple.mpegurl') && typeof MediaSource === 'undefined' && typeof ManagedMediaSource === 'undefined'))
    if (!canConvert) {
      await b.locator('.lf-cinema').hover({position:{x:12,y:12}})
      await b.getByRole('button',{name:/Playback tools/}).click()
      await b.locator('[data-status]').filter({hasText:'This browser cannot play Home’s HLS audio conversion'}).waitFor()
      assert.equal(app.compatibility.jobs.size,0)
      assert.ok(await b.getByRole('button',{name:'Use original file'}).isVisible())
      console.log('PASS: browser without HLS shows the compatibility limitation and original-file fallback.')
      assert.deepEqual(errors, [])
      return
    }
    try { await b.waitForFunction(() => Array.from(document.querySelectorAll('video')).some(v => !v.paused && v.currentTime > 0 && v.readyState >= 2), null, { timeout: matroska ? 75000 : 12000 }) } catch (error) { await b.screenshot({ path: resolve(projectRoot, 'artifacts/home-smoke/playback-failed.png') }); console.error(await b.evaluate(() => ({ text: document.body.innerText.slice(-2000), video: Array.from(document.querySelectorAll('video')).map(v => ({ type: v.currentSrc.split(/[?#]/)[0].split('.').pop(), paused: v.paused, ready: v.readyState, error: v.error?.message })) })), errors); throw error }
    const cinema = b.locator('.lf-cinema')
    const bar = cinema.getByRole('group', {name:'Player options'})
    const quickPanel = bar.locator('.lf-quick-panel')
    const cast = bar.getByRole('button', {name:/^(Cast|AirPlay)$/})
    if (!matroska && await cast.count()) {
      await cinema.hover({position:{x:12,y:12}})
      await cast.click()
      const dialog = cinema.getByRole('dialog',{name:/^(Cast|AirPlay)$/})
      await dialog.getByText('Choose a TV on the same Wi-Fi.').waitFor()
      const address = await dialog.locator('video').evaluate(el => el.src)
      const result = await fetch(address, {headers:{Range:'bytes=0-1023'}})
      assert.equal(result.status,206)
      assert.equal((await result.arrayBuffer()).byteLength,1024)
      await Promise.all([b.waitForResponse(r=>r.url().endsWith('/_home/media-ticket') && !!r.request().postDataJSON()?.release),
        dialog.getByRole('button',{name:'Close',exact:true}).click()])
      assert.equal((await fetch(address)).status,404)
      assert.ok(await cinema.locator('.art-video').evaluate(v=>!v.paused && !v.error))
      console.log('PASS: prepared receiver media, cancelled casting, and kept local playback.')
      await cast.click()
      await dialog.getByText('Choose a TV on the same Wi-Fi.').waitFor()
      // Headless browsers have no physical TV. Deliver the platform connection
      // event and let the receiving media element play the real granted MP4.
      await dialog.locator('video').evaluate(v=>{
        if (v.remote) v.remote.dispatchEvent(new Event('connect'))
        else {
          Object.defineProperty(v,'webkitCurrentPlaybackTargetIsWireless',{value:true,configurable:true})
          v.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))
        }
      })
      await b.waitForFunction(()=>{
        const output=document.querySelector('.lf-screen-dialog video')
        return document.querySelector('.lf-cinema .art-video').paused && output && !output.paused && output.currentTime>0
      },null,{timeout:10000})
      await dialog.getByRole('button',{name:'Play here'}).click()
      await b.waitForFunction(()=>!document.querySelector('.lf-cinema .art-video').paused)
      console.log('PASS: receiver connection paused local video and Play here resumed it.')
    }
    async function checkControls(mode) {
      await cinema.hover({position:{x:12,y:12}})
      await b.waitForTimeout(350)
      const failures = await cinema.evaluate(root => {
        const box = root.getBoundingClientRect()
        const errors = []
        const controls = root.querySelectorAll('.art-controls .art-control,.lf-actions button,.lf-topbar>.lf-options>button,.lf-time-row')
        for (const button of controls) {
          const r = button.getBoundingClientRect()
          if (!r.width || !r.height) continue
          if (r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1)
            errors.push(button.className || button.title)
        }
        const left = root.querySelector('.art-controls-left').getBoundingClientRect()
        const right = root.querySelector('.art-controls-right').getBoundingClientRect()
        if (left.right > right.left + 1) errors.push('controls overlap')
        if (root.querySelectorAll('.lf-time-row').length !== 1) errors.push('missing time bar')
        for (const duplicate of root.querySelectorAll('.art-progress,.art-control-time,.art-control-playAndPause'))
          if (duplicate.getBoundingClientRect().height > 0) errors.push('duplicate ' + duplicate.className)
        return errors
      })
      await cinema.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/transport-' + mode + '.png')})
      assert.deepEqual(failures,[],mode + ' ' + failures.join(', '))
    }
    await b.setViewportSize({width:1366,height:768})
    await cinema.hover()
    const expand = cinema.locator('.art-control-fullscreenWeb')
    if (await expand.isVisible()) {
      await expand.click()
      await cinema.locator('xpath=self::*[contains(@class,"art-fullscreen-web")]').waitFor({timeout:3000})
      await checkControls('web-fullscreen')
      await expand.click()
    }
    const fullscreen = cinema.locator('.art-control-fullscreen')
    if (await fullscreen.isVisible() && await b.evaluate(()=>document.fullscreenEnabled)) {
      await fullscreen.click()
      await b.waitForFunction(()=>!!document.fullscreenElement,null,{timeout:4000})
      await checkControls('native-fullscreen')
      await b.evaluate(()=>document.exitFullscreen())
    }
    for (const width of [320,390,680,1440,412]) {
      await b.setViewportSize({width, height:width === 412 ? 915 : 960})
      await cinema.hover({position:{x:12,y:12}})
      await checkControls(width)
      if (![1440,412].includes(width)) continue
      await bar.getByText('Home sync test movie', {exact:true}).waitFor()
      const top = await bar.boundingBox(), transport = await cinema.locator('.lf-time-row').boundingBox()
      if (!top || !transport || top.y + top.height > transport.y) {
        await cinema.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/layout-failed.png')})
        const styles = await cinema.locator('.lf-time-row').evaluate(e => { const result = []; for (; e; e = e.parentElement) result.push([e.className, getComputedStyle(e).display, getComputedStyle(e).visibility, e.offsetHeight]); return result })
        throw new Error('Player bars overlap or are hidden: ' + JSON.stringify({width, top, transport, styles}))
      }
      await bar.getByRole('button',{name:'Subtitles',exact:true}).click()
      await quickPanel.getByRole('heading',{name:'Subtitles'}).waitFor()
      const panel = await quickPanel.boundingBox(), surface = await cinema.boundingBox()
      assert.ok(panel && surface && panel.x >= surface.x - 1 && panel.x + panel.width <= surface.x + surface.width + 1 && panel.y + panel.height <= surface.y + surface.height + 1)
      await cinema.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/controls-' + width + '.png')})
      if (width === 412 && !matroska && process.env.LANTERNFIN_TEST_TRACKS) {
        const subtitle = quickPanel.locator('[data-choices] button[aria-pressed=false]').filter({hasNotText:/^Off$/}).first()
        const language = await subtitle.innerText()
        await subtitle.click()
        await bar.getByRole('button',{name:'Subtitles',exact:true}).click()
        assert.equal(await quickPanel.getByRole('button',{name:language,exact:true}).getAttribute('aria-pressed'), 'true')
      }
      await b.keyboard.press('Escape')
      await quickPanel.waitFor({state:'hidden'})
    }
    await bar.getByRole('button',{name:'Audio tracks',exact:true}).click()
    await quickPanel.getByRole('heading',{name:'Audio tracks'}).waitFor()
    await b.keyboard.press('Escape')
    if (!matroska) {
      await bar.getByRole('button',{name:'Playback speed',exact:true}).click()
      await quickPanel.getByRole('button',{name:'1.25×',exact:true}).click()
      assert.equal(await cinema.locator('video').evaluate(v => v.playbackRate), 1.25)
    }
    await b.getByRole('button', { name: /Playback tools/ }).click()
    const tools = b.getByRole('dialog', { name: 'Playback tools' })
    assert.match(await tools.getByLabel('Video quality').innerText(), /\d+ \u00d7 \d+/)
    if (!matroska) {
      await tools.getByLabel('Playback speed').selectOption('1.25')
      assert.equal(await b.locator('.lf-cinema video').evaluate(v => v.playbackRate), 1.25)
    }
    if (matroska) {
      const tracks = tools.getByLabel('Audio track')
      const captions = tools.getByRole('combobox', {name:'Subtitles'})
      const original = [...app.compatibility.jobs.values()][0]
      assert.equal(original.status, 'ready')
      assert.equal(original.info.audio.find(t => t.index === original.selection.audio).codec,'dts')
      await tools.getByRole('button',{name:'Audio diagnostics'}).click()
      await tools.getByRole('button',{name:'Sample stream audio'}).click()
      await tools.getByText(/Playback advanced/).waitFor()
      if (process.env.LANTERNFIN_TEST_SIGNAL) assert.match(await tools.locator('dl').innerText(), /Signal peak -?[\d.]+ dBFS/)
      await tools.getByRole('button',{name:'Tracks & quality'}).click()
      const position = await b.locator('[data-elapsed]').textContent()
      assert.match(position, /0:3\d|0:4\d/)
      const pick = original.info.audio.find(t => t.codec === 'ac3')
      await tracks.selectOption(String(pick.index))
      await b.waitForFunction(() => document.querySelector('[data-status]')?.textContent === 'Home AAC' && document.querySelector('.lf-cinema video')?.readyState >= 2, null,{timeout:55000})
      assert.equal(original.selection.audio,pick.index)
      if (original.info.subtitles.length) {
        await captions.selectOption(String(original.info.subtitles[0].index))
        await b.waitForFunction(() => document.querySelector('[data-status]')?.textContent === 'Home AAC · PGS captions' && document.querySelector('.lf-cinema video')?.readyState >= 2,null,{timeout:55000})
        assert.equal(original.selection.subtitle,original.info.subtitles[0].index)
      }
    }
    if (process.env.LANTERNFIN_TEST_TRACKS) {
      await tools.getByRole('button', { name: 'Inspect file tracks' }).click()
      await tools.getByRole('button', { name: 'Inspect file tracks' }).waitFor({ state:'hidden', timeout:18000 })
      const audio = tools.getByLabel('Audio track')
      const choices = await audio.locator('option').evaluateAll(opts => opts.map(o => ({ value:o.value, label:o.textContent })))
      const spanish = choices.find(o => /spanish|spa|espa\u00f1ol/i.test(o.label))
      assert.ok(spanish, JSON.stringify(choices))
      const before = await b.locator('.lf-cinema video').evaluate(v => v.currentTime)
      await audio.selectOption(spanish.value)
      await b.waitForFunction(value => {
        const v = document.querySelector('.lf-cinema video'), select = document.querySelector('[data-audio]')
        return !select.disabled && select.value === value && !v.paused && v.readyState >= 2
      }, spanish.value)
      const after = await b.locator('.lf-cinema video').evaluate(v => ({ time:v.currentTime, rate:v.playbackRate, seeking:v.seeking, variant:/\.a\d+\.mp4$/.test(v.currentSrc) }))
      assert.ok(after.time >= before - 1 && after.rate === 1.25, JSON.stringify({before,after}))
      const selectedUrl = await b.locator('.lf-cinema video').evaluate(v => v.currentSrc)
      if (/\.a\d+\.mp4$/.test(selectedUrl)) {
        const { stdout } = await promisify(execFile)(process.env.LANTERNFIN_HOME_FFPROBE || 'ffprobe', ['-v', 'error',
          '-show_entries', 'stream=codec_type:stream_tags=language', '-of', 'json', selectedUrl], { windowsHide:true, timeout:15000 })
        const { streams } = JSON.parse(stdout)
        assert.deepEqual(streams.filter(s => s.codec_type === 'audio').map(s => s.tags.language), ['spa'])
        assert.equal(streams.filter(s => s.codec_type === 'video').length, 1)
        assert.equal(streams.filter(s => s.codec_type === 'subtitle').length, 2)
      } else {
        assert.ok(await b.locator('.lf-cinema video').evaluate(v => [...v.audioTracks].some(t => t.enabled && /^(spa|es)$/i.test(t.language))))
      }
      const captions = tools.getByRole('combobox', { name:'Subtitles' })
      await captions.selectOption({ index: 1 })
      await b.waitForFunction(() => [...document.querySelector('.lf-cinema video').textTracks].some(t => t.kind === 'subtitles' && t.mode === 'showing'))
      await captions.selectOption('off')
      await b.waitForFunction(() => ![...document.querySelector('.lf-cinema video').textTracks].some(t => t.kind === 'subtitles' && t.mode === 'showing'))
    }
    await tools.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/playback-tools-' + (process.env.LANTERNFIN_TEST_BROWSER || 'edge') + '.png')})
    await tools.getByRole('button', { name:'Audio diagnostics' }).click()
    assert.ok(await tools.getByText('Player output', {exact:true}).isVisible())
    if (process.env.LANTERNFIN_TEST_TRACKS) assert.ok(await tools.getByText('File track 2', {exact:true}).isVisible())
    await tools.getByRole('button', { name:'Sample stream audio' }).click()
    await tools.getByText(/Playback advanced/).waitFor()
    if (process.env.LANTERNFIN_TEST_SIGNAL && process.env.LANTERNFIN_TEST_BROWSER !== 'webkit') {
      assert.match(await tools.locator('dl').innerText(), /Signal peak -?[\d.]+ dBFS/)
    }
    await tools.getByRole('button', { name:'Play test tone' }).click()
    await tools.locator('dd').filter({hasText:/Test tone sent|browser could not play the test tone/}).waitFor({timeout:8000})
    assert.match(await tools.locator('dl').innerText(), /Test tone sent/, 'Output test: ' + await tools.locator('dd').last().innerText())
    await tools.getByRole('button', { name:'Mute player', exact:true }).click()
    assert.equal(await b.locator('.lf-cinema video').evaluate(v => v.muted), true)
    await tools.getByRole('button', { name:'Unmute player', exact:true }).click()
    const diagnosticText = await tools.locator('dl').innerText()
    assert.doesNotMatch(diagnosticText, /test-only|fixture|_home\/play|https?:\/\//i)
    await tools.getByRole('button', { name:'Copy report' }).click()
    await tools.locator('[data-copy-status]').filter({hasText:/copied|highlighted/i}).waitFor()
    await tools.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/audio-diagnostics-' + (process.env.LANTERNFIN_TEST_BROWSER || 'edge') + '.png')})
    await tools.getByRole('button', {name:'Close playback tools'}).click()
    await b.locator('.lf-cinema').hover({position:{x:12,y:12}})
    await b.getByRole('button', { name: 'Go to time' }).click({ timeout: 5000 })
    await b.getByRole('textbox', { name: 'Go to time' }).fill('0:50')
    await b.getByRole('button', { name: 'Seek', exact: true }).click()
    if (matroska) {
      await b.waitForFunction(() => {
        const v = document.querySelector('.lf-cinema video'), elapsed = document.querySelector('[data-elapsed]')
        return v && !v.paused && v.readyState >= 2 && v.currentTime > .2 && /^0:5[0-9]$/.test(elapsed?.textContent || '')
      },null,{timeout:55000})
      assert.equal([...app.compatibility.jobs.values()][0].selection.position,50)
    }
    await b.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('xt_prefs') || '{}')).some(p => p.progVod?.['42']?.position > 40))
    await a.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('xt_prefs') || '{}')).some(p => p.progVod?.['42']?.position > 40), null, { timeout: 15000 })
    await b.evaluate(() => document.querySelectorAll('video').forEach(v => v.pause()))
  }
  await b.goto(base + '/')
  await b.getByRole('link', { name: 'Switch profile' }).click()
  await b.getByRole('button', { name: 'Household', exact: true }).waitFor()
  await b.screenshot({ path: resolve(projectRoot, 'artifacts/home-smoke/viewers.png') })
  await b.getByText('Add profile',{exact:true}).click()
  await b.getByLabel('New profile').fill('Alex')
  await b.getByRole('button', { name: 'Create profile' }).click()
  await b.waitForURL(base + '/')
  const viewer = app.store.viewers().find(v => v.name === 'Alex')
  assert.ok(viewer)
  await b.goto(base + '/movies/')
  await b.getByText('Home sync test movie', { exact: true }).first().waitFor()
  assert.deepEqual(app.store.snapshot(0,viewer.id).rows.map(r => r.key), [sourceRow])
  if (media) {
    const householdPosition = app.store.snapshot().rows.find(r => r.key === progressRow).value.position
    await b.getByText('Home sync test movie', { exact:true }).first().click()
    await b.getByText('A local fixture for testing household playback.', { exact: true }).waitFor()
    await b.locator('#movie-detail-play').click()
    await b.waitForFunction(() => Array.from(document.querySelectorAll('video')).some(v => v.currentTime > 0 && !v.paused))
    await b.locator('.lf-cinema').hover({position:{x:12,y:12}})
    await b.getByRole('button', { name:'Go to time' }).click()
    await b.getByRole('textbox', { name:'Go to time' }).fill('1:16')
    await b.getByRole('button', { name:'Seek',exact:true }).click()
    await b.locator('.lf-cinema').screenshot({ path: resolve(projectRoot, 'artifacts/home-smoke/player.png') })
    await b.waitForFunction(id => Object.values(JSON.parse(localStorage.getItem('xt_prefs.' + window.__LANTERNFIN_HOME_ID__ + '.' + id) || '{}')).some(p => p.progVod?.['42']?.position >= 75),viewer.id)
    for (let i = 0; i < 30 && !app.store.snapshot(0,viewer.id).rows.some(r => r.key === progressRow && r.value.position >= 75); i++) await new Promise(done => setTimeout(done,250))
    assert.ok(app.store.snapshot(0,viewer.id).rows.find(r => r.key === progressRow)?.value.position >= 75)
    assert.equal(app.store.snapshot().rows.find(r => r.key === progressRow).value.position,householdPosition)
  }
  await b.goto(base + '/viewers/')
  assert.equal(await b.getByRole('button', { name: 'Alex', exact: true }).getAttribute('aria-current'),'true')
  await b.getByRole('button', { name: 'Household', exact: true }).click()
  await b.waitForURL(base + '/')
  await b.goto(base + '/viewers/')
  await b.getByRole('button', {name:'Manage profiles'}).click()
  await b.getByRole('button', {name:'Alex',exact:true}).click()
  const editor = b.getByRole('dialog')
  const longName = 'W'.repeat(40)
  await editor.getByLabel('Profile name').fill(longName)
  await editor.getByLabel(/New PIN/).fill('1482')
  await editor.getByRole('button',{name:'Save changes'}).click()
  await editor.waitFor({state:'hidden'})
  await b.getByRole('button',{name:'Done',exact:true}).click()
  for (const width of [320,557,1440]) {
    await b.setViewportSize({width,height:720})
    await b.waitForFunction(width => {
      const names = [...document.querySelectorAll('.viewer-name')]
      const household = names.find(n=>n.textContent==='Household')
      return innerWidth === width && names.length === 3 && names.every(n=>n.scrollWidth <= n.clientWidth + 1)
        && document.documentElement.scrollWidth <= width && household
        && household.clientHeight < parseFloat(getComputedStyle(household).lineHeight) * 1.5
    }, width, {timeout:5000})
  }
  await b.getByRole('button',{name:longName,exact:true}).click()
  await editor.getByLabel('Current PIN').fill('9999')
  await editor.getByRole('button',{name:'Unlock'}).click()
  await editor.getByRole('status').filter({hasText:'Incorrect profile PIN'}).waitFor()
  await editor.getByLabel('Current PIN').fill('1482')
  await editor.getByRole('button',{name:'Unlock'}).click()
  await b.waitForURL(base + '/')
  const freshTab = await second.newPage()
  await freshTab.goto(base + '/movies/')
  await freshTab.waitForURL(base + '/viewers/')
  await freshTab.close()
  assert.equal(app.store.viewers().find(v => v.id === viewer.id).name,longName)
  assert.deepEqual(errors, [])
  if (liveTest) {
    await a.goto(base + '/livetv/')
    let grants = 0
    a.on('request', req => { if (req.url().endsWith('/_home/media-ticket') && req.postDataJSON()?.path) grants++ })
    async function expectEngine(name, lastFailure) {
      await a.locator('.lf-cinema').hover({position:{x:12,y:12}})
      await a.getByRole('button',{name:'Playback tools',exact:true}).click()
      const tools = a.getByRole('dialog',{name:'Playback tools'})
      await tools.getByRole('button',{name:'Audio diagnostics'}).click()
      await tools.locator('dt').filter({hasText:'Playback engine'}).locator('+ dd').filter({hasText:name}).waitFor()
      if (lastFailure) await tools.locator('dt').filter({hasText:'Last engine failure'}).locator('+ dd').filter({hasText:lastFailure}).waitFor()
      await tools.getByRole('button',{name:'Close playback tools'}).click()
    }
    // Start in a fresh browser with its real default. Then exercise a viewer
    // who explicitly picked ArtPlayer, including its independent fallback.
    for (const {id, engine, failure, watchSeconds} of [
      {id:43, engine:'shaka', watchSeconds:longReplay ? 317 : 65},
      {id:43, engine:'hls.js', watchSeconds:65},
      {id:44, engine:'shaka', failure:'manifestParsingError', watchSeconds:42},
      {id:45, engine:'shaka', failure:'levelParsingError', watchSeconds:10},
    ]) {
      if (engine === 'hls.js') {
        await a.evaluate(()=>localStorage.setItem('xt_player_backend','artplayer'))
        await a.reload()
        liveStarts.clear()
        irregularUpdates = 0
      }
      const before = grants
      await a.locator('button[data-role=play][title="Test channel ' + id + '"]').click()
      await a.waitForFunction(() => { const v = document.querySelector('.lf-cinema video'); return v?.videoWidth && !v.paused && v.currentTime > 0 },null,{timeout:45000})
      const video = a.locator('.lf-cinema video')
      await expectEngine(engine, failure)
      if (id === 44) await video.evaluate(v=>v.dispatchEvent(new Event('stalled')))
      const at = await video.evaluate(v=>v.currentTime)
      await video.evaluate(v => {
        v.dataset.bufferResets = '0'
        v.addEventListener('emptied', () => { v.dataset.bufferResets = String(Number(v.dataset.bufferResets) + 1) })
      })
      // Check actual decoded frames and elapsed media time, past the reported
      // 5–10 second cycle and the stream page's 30 second stall watchdog.
      await a.waitForTimeout(watchSeconds * 1000)
      const end = await video.evaluate(v=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,playing:!v.paused && !v.error,resets:v.dataset.bufferResets}))
      assert.ok(end.playing && end.frames > 100 && end.time - at > watchSeconds - 4, JSON.stringify(end))
      if (id === 43) {
        assert.ok(irregularUpdates >= 3,'the player reloaded several playlists with a duplicate tag')
        assert.equal(end.resets,'0','playlist updates must not detach the playing video')
        await expectEngine(engine)
        if (engine === 'shaka') {
          const cinema = a.locator('.lf-cinema')
          await cinema.hover({position:{x:12,y:12}})
          const replay = cinema.getByRole('slider',{name:'Live replay position'})
          const range = await replay.evaluate(el=>({min:Number(el.min),max:Number(el.max)}))
          assert.ok(range.max-range.min >= (longReplay ? 285 : 50) && range.max-range.min <= 300, JSON.stringify(range))
          await cinema.getByRole('button',{name:'Replay 10 seconds'}).click()
          await a.waitForFunction(before => document.querySelector('.lf-cinema video').currentTime < before-6, end.time)
          const target = range.min
          await replay.press('Home')
          await a.waitForFunction(target => {
            const v=document.querySelector('.lf-cinema video')
            return v.currentTime > target+1 && v.currentTime < target+8 && !v.seeking && !v.paused && v.readyState>=3
          }, target, {timeout:10000})
          await cinema.hover({position:{x:12,y:12}})
          await cinema.getByRole('button',{name:'Back to live'}).click()
          await a.waitForFunction(edge => {
            const v=document.querySelector('.lf-cinema video')
            return v.currentTime >= edge-2 && !v.seeking && !v.paused && v.readyState>=3
          }, range.max, {timeout:12000})
          assert.equal(await video.evaluate(v=>v.dataset.bufferResets),'0')
          console.log('PASS: replayed ' + (range.max-target) + ' seconds behind live from local video and returned on one session.')
          await cinema.hover({position:{x:12,y:12}})
          await cinema.getByRole('button',{name:'Audio tracks',exact:true}).click()
          await cinema.getByRole('heading',{name:'Audio tracks'}).waitFor()
          await cinema.screenshot({path:resolve(projectRoot,'artifacts/home-smoke/shaka-live.png')})
        }
      }
      if (id === 43 && engine === 'hls.js') {
        await video.evaluate(v=>v.dispatchEvent(new Event('error')))
        await expectEngine('shaka')
        await a.waitForFunction(() => { const v=document.querySelector('.lf-cinema video'); return v?.videoWidth && !v.paused && v.readyState >= 3 })
        await a.waitForTimeout(2200)
        assert.ok(await video.evaluate(v=>!v.paused && v.readyState >= 2 && !v.error))
      }
      assert.equal(grants-before,1,'channel must keep its playback session')
      console.log('PASS: live channel ' + id + ' advanced ' + (end.time-at).toFixed(1) + ' seconds on one session.')
    }
  }
  console.log('PASS: paired household browser integration checks completed.')
}
try { await checkHousehold() } finally {
  await browser.close(); await app.close(); provider.closeAllConnections(); await new Promise(done => provider.close(done)); await rm(dataDir, { recursive: true })
}
