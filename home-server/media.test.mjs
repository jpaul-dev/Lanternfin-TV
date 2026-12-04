import { audioFilter } from './mp4-audio.mjs'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { mediaInfo, streamSelection, conversionArgs } from './media-plan.mjs'
import { startServer } from './server.mjs'
import { Compatibility } from './compatibility.mjs'

const probe = { format: { duration: '3600' }, streams: [
  { index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p' },
  { index: 1, codec_type: 'audio', codec_name: 'dts', tags: { language: 'eng' }, disposition: { default: 1 } },
  { index: 2, codec_type: 'audio', codec_name: 'ac3', tags: { language: 'fra' } },
  { index: 3, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng', title: 'English' } },
] }
test('codec inspection and safe arguments preserve audio-only video and accurately render selected PGS after seeks', () => {
  const info = mediaInfo(probe)
  assert.equal(info.needed, true); assert.equal(info.duration, 3600)
  assert.equal(info.subtitles[0].index, 3)
  const copy = streamSelection(info, { position: 0, subtitle: null })
  assert.equal(copy.audio, 1); assert.equal(copy.encode, false)
  const args = conversionArgs('http://127.0.0.1/scoped-input', 'cache/session', info, streamSelection(info, { position: 600, audio: 2, subtitle: 3 }), 'nvidia')
  assert.equal(args[args.indexOf('-ss') + 1], '600')
  assert.match(args[args.indexOf('-filter_complex') + 1], /\[0:0\]\[0:3\]overlay/)
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_nvenc')
  assert.equal(args.includes('0:2'), true)
  assert.equal(args.includes('http,tcp'), true)
  assert.equal(args.includes('independent_segments+temp_file+delete_segments'), true)
  assert.throws(() => streamSelection(info, { position: -1 }))
  assert.throws(() => streamSelection(info, { position: 3600 }))
  assert.throws(() => streamSelection(info, { audio: 99 }))
  assert.throws(() => streamSelection(info, { subtitle: '3; exec' }))
  assert.throws(() => streamSelection({ ...info, video: { ...info.video, hdr: true } }, { subtitle: 3 }), /HDR/)
  assert.equal(mediaInfo({ ...probe, streams: probe.streams.slice(0, 1).concat({ index: 1, codec_type: 'audio', codec_name: 'aac' }) }).needed, false)
})
test('Home media capabilities are scoped to their owner, revoked with pairing, and cannot serve arbitrary files', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'lf-home-media-'))
  const app = await startServer({ dataDir: directory, webRoot: directory, port: 0, mdns: false, runtime: false })
  const base = `http://127.0.0.1:${app.server.address().port}`
  const owner = app.store.pair(app.store.code, 'C1', '192.168.1.2'), other = app.store.pair(app.store.code, 'Other TV', '192.168.1.3')
  const session = { id: 'a'.repeat(48), input: 'b'.repeat(48), stream: 'c'.repeat(48), device: owner.id, owner: owner.token, status: 'ready', info: mediaInfo(probe), epoch: 0, seen: Date.now(), abort: new AbortController() }
  session.folder = resolve(app.compatibility.root, session.stream)
  await mkdir(session.folder, { recursive: true })
  await writeFile(resolve(session.folder, 'index.m3u8'), '#EXTM3U\n#EXTINF:2,\nsegment000000.ts\n')
  await writeFile(resolve(session.folder, 'segment000000.ts'), 'fixture-segment')
  app.compatibility.jobs.set(session.id, session)
  const post = (action, token, headers = {}) => fetch(`${base}/_home/compat/${action}/${session.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lanternfin-Home': '1', Authorization: `Bearer ${token}`, ...headers }, body: '{}' })
  try {
    assert.equal((await fetch(`${base}/_home/compat/status/${session.id}`)).status, 401)
    assert.equal((await post('stop', other.token)).status, 400)
    assert.equal(app.compatibility.jobs.size, 1)
    assert.equal((await post('stop', owner.token, { Origin: 'http://evil.example' })).status, 403)
    const path = `${base}/_home/compat/output/${session.stream}`
    const manifest = await (await fetch(path + '/index.m3u8', { headers: { Origin: 'null' } })).text()
    assert.match(manifest, /#EXT-X-START:TIME-OFFSET=0,PRECISE=YES/)
    assert.doesNotMatch(manifest, new RegExp(owner.token))
    const range = await fetch(path + '/segment000000.ts', { headers: { Range: 'bytes=2-5' } })
    assert.equal(range.status, 206); assert.equal(await range.text(), 'xtur')
    assert.equal((await fetch(path + '/home.sqlite')).status, 401)
    app.store.revoke(owner.id)
    assert.equal((await fetch(path + '/segment000000.ts')).status, 401)
    await app.compatibility.destroy(session)
    assert.equal(await stat(session.folder).catch(() => null), null)
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }) }
})
test('a rapid seek during encoder detection cannot delete the newer stream or overwrite its encoder', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'lf-home-switch-'))
  const service = new Compatibility({ dataDir: directory, origin: () => '', blocked: () => [], authorize: () => true })
  const job = { id: 'test', info: mediaInfo(probe), epoch: 0, abort: new AbortController(), seen: Date.now() }
  service.jobs.set(job.id, job)
  let finishFirst, attempts = 0
  service.encoder = () => ++attempts === 1 ? new Promise(done => { finishFirst = done }) : Promise.resolve('cpu')
  service.convert = current => { current.status = 'ready' }
  try {
    const first = service.start(job, { position: 0, subtitle: 3 })
    while (!finishFirst) await new Promise(done => setImmediate(done))
    await service.start(job, { position: 30, subtitle: 3 })
    const folder = job.folder
    finishFirst('nvidia'); await first
    assert.equal((await stat(folder)).isDirectory(), true)
    assert.equal(job.encoder, 'cpu'); assert.equal(job.selection.position, 30)
    assert.equal(job.status, 'ready')
  } finally { await service.close(); await rm(directory, { recursive: true, force: true }) }
})

test('alternate MP4 audio preserves offsets across split chunks and byte ranges', async () => {
  const layout = { total:100, validator:'v1', tracks:[{id:2,typeAt:10,flagAt:22,flag:0},{id:3,typeAt:50,flagAt:64,flag:4}] }
  const response = { statusCode:206, headers:{'content-range':'bytes 12-64/100',etag:'v1'} }
  const filter = audioFilter(layout,3,response)
  const input = Buffer.alloc(53,42)
  const parts = []
  for await (const part of Readable.from([input.subarray(0,1),input.subarray(1,51),input.subarray(51)]).pipe(filter)) parts.push(part)
  const output = Buffer.concat(parts)
  assert.equal(output.length,53)
  assert.equal(output.subarray(0,2).toString(),'ee')
  assert.equal(output[52],7)
  assert.ok(output.subarray(2,52).every(b => b === 42))
  assert.throws(() => audioFilter(layout,99,response))
  assert.throws(() => audioFilter(layout,3,{...response,headers:{...response.headers,etag:'v2'}}))
})
