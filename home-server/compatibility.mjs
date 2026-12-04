import { spawn } from 'node:child_process'
import { mkdir, readFile, stat, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { relay, serveMediaFile } from './relay.mjs'
import { mediaInfo, streamSelection, conversionArgs } from './media-plan.mjs'

const id = () => randomBytes(24).toString('hex')
const send = (res, value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
const publicError = message => Object.assign(new Error(message), { public: true })
const pause = ms => new Promise(done => setTimeout(done, ms))
function executable(dataDir, name, env) {
  const local = resolve(dataDir, 'tools', name + (process.platform === 'win32' ? '.exe' : ''))
  return process.env[env] || (existsSync(local) ? local : name)
}
function collect(command, args, signal, timeout = 25000) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => child.kill(), timeout)
    const abort = () => child.kill(); signal?.addEventListener('abort', abort, { once: true })
    let text = '', over = false
    child.stdout.on('data', data => { text += data; if (text.length > 2 * 1024 * 1024) { over = true; child.kill() } })
    const finish = error => { clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : done(text) }
    child.on('error', () => finish(new Error('Media tools unavailable.')))
    child.on('close', code => finish(code === 0 && !over && !signal?.aborted ? null : new Error('Media operation failed.')))
    if (signal?.aborted) child.kill()
  })
}
export class Compatibility {
  constructor({ dataDir, origin, blocked, authorize, ffmpeg, ffprobe }) {
    this.root = resolve(dataDir, 'compat-cache'); this.origin = origin; this.blocked = blocked; this.authorize = authorize
    this.ffmpeg = ffmpeg || executable(dataDir, 'ffmpeg', 'LANTERNFIN_HOME_FFMPEG')
    this.ffprobe = ffprobe || executable(dataDir, 'ffprobe', 'LANTERNFIN_HOME_FFPROBE')
    this.jobs = new Map(); this.closed = false
    this.sweeper = setInterval(() => { for (const job of this.jobs.values()) if (Date.now() - job.seen > 90000 || !this.authorize(job.owner)) void this.destroy(job) }, 15000)
    this.sweeper.unref()
  }
  async available() {
    if (!this.tools) this.tools = Promise.all([collect(this.ffmpeg, ['-version'], undefined, 5000), collect(this.ffprobe, ['-version'], undefined, 5000)]).then(() => true, () => false)
    return this.tools
  }
  async encoder() {
    if (!this.hardware) this.hardware = collect(this.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=320x240:rate=30', '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-'], undefined, 8000).then(() => 'nvidia', () => 'cpu')
    return this.hardware
  }
  snapshot(job) {
    return { id: job.id, status: job.status, info: job.info, error: job.error, position: job.selection?.position, audio: job.selection?.audio, subtitle: job.selection?.subtitle, encoder: job.encoder,
      stream: job.status === 'ready' ? `/_home/compat/output/${job.stream}/index.m3u8` : undefined }
  }
  async removeFolder(folder) {
    if (folder && folder.startsWith(this.root + sep)) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
  async halt(job) {
    clearInterval(job.readyTimer); job.readyTimer = undefined
    if (job.child) { const child = job.child; job.child = undefined; child.kill(); await Promise.race([new Promise(done => child.once('close', done)), pause(3000)]) }
  }
  async destroy(job) {
    if (!job || this.jobs.get(job.id) !== job) return
    this.jobs.delete(job.id); job.epoch++; job.abort.abort(); await this.halt(job); await this.removeFolder(job.folder)
  }
  async close() { this.closed = true; clearInterval(this.sweeper); await Promise.all([...this.jobs.values()].map(job => this.destroy(job))) }
  async create(data, device, owner) {
    if (this.closed) throw new Error('Server closing.')
    if (!await this.available()) throw publicError('Install FFmpeg and ffprobe on the Home computer, then restart Lanternfin Home.')
    const url = new URL(data.url)
    if (!['movie', 'episode'].includes(data.mediaKind) || data.drm || !/^https?:$/.test(url.protocol) || url.username || url.password || url.href.length > 16384) throw publicError('Home compatibility supports unencrypted movies and episodes over HTTP or HTTPS.')
    const headers = {}
    for (const [key, value] of Object.entries(data.headers || {})) {
      if (!/^(user-agent|referer|origin|authorization|accept|accept-language|x-[a-z0-9-]+)$/i.test(key) || typeof value !== 'string' || value.length > 8192 || /[\r\n\0]/.test(value)) throw new Error('Invalid media headers.')
      headers[key] = value
    }
    // One conversion per paired device; starting another title replaces its old job.
    await Promise.all([...this.jobs.values()].filter(j => j.device === device.id).map(j => this.destroy(j)))
    if (this.jobs.size >= 2) throw publicError('Two Home compatibility streams are already active. Stop one before starting another.')
    const job = { id: id(), input: id(), device: device.id, owner, media: { url: url.href, headers }, seen: Date.now(), status: 'probing', epoch: 0, abort: new AbortController() }
    this.jobs.set(job.id, job)
    void this.probe(job)
    return this.snapshot(job)
  }
  async browserSession(grant, device, owner) {
    if (!grant.info?.conversion) throw publicError('Home could not determine the movie duration or tracks.')
    if (!await this.available()) throw publicError('Install FFmpeg and ffprobe on the Home computer to use compatible audio.')
    if (this.closed || !this.authorize(owner)) throw publicError('This Home session expired.')
    const current = this.jobs.get(grant.job)
    if (current) return this.snapshot(current)
    if (this.jobs.size >= 2) throw publicError('Two Home conversions are already active. Stop one before starting another.')
    const job = { id: id(), input: id(), device: device.id, owner, media: grant.media, info: grant.info.conversion,
      seen: Date.now(), status: 'inspected', epoch: 0, abort: new AbortController() }
    this.jobs.set(job.id, job)
    grant.job = job.id
    return this.snapshot(job)
  }
  async inspectFile(path) {
    if (this.closed || (this.inspections || 0) >= 2) throw publicError('Home is busy inspecting media. Try again in a moment.')
    this.inspections = (this.inspections || 0) + 1
    try {
      const probe = await collect(this.ffprobe, ['-v', 'error', '-rw_timeout', '5000000', '-protocol_whitelist', 'http,tcp',
        '-format_whitelist', 'matroska,webm,mov,mpegts,avi,mp3,aac,flac,ogg', '-probesize', '4000000', '-analyzeduration', '3000000',
        '-show_entries', 'format=format_name,duration:stream=index,id,codec_type,codec_name,channels,channel_layout,sample_rate,bit_rate,width,height,pix_fmt,color_transfer,duration:stream_tags=language:stream_disposition=default,attached_pic', '-of', 'json', this.origin() + path], undefined, 12000)
      const {format, streams} = JSON.parse(probe)
      const safe = value => typeof value === 'string' && /^[a-z0-9_.()+ -]{1,36}$/i.test(value) ? value : null
      const number = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null
      const audio = streams.filter(s => s.codec_type === 'audio').slice(0,64).map(s => ({
        trackId: number(s.id), codec: safe(s.codec_name), channels: number(s.channels), layout: safe(s.channel_layout),
        sampleRate: number(s.sample_rate), bitrate: number(s.bit_rate), language: /^[a-z]{2,3}$/i.test(s.tags?.language || '') ? s.tags.language : null, default: !!s.disposition?.default,
      }))
      const container = format.format_name.split(',').includes('mov') ? 'MP4' : safe(format.format_name.split(',')[0])
      let conversion
      if (container === 'matroska' || container === 'MP4') {
        try { conversion = mediaInfo({ format, streams }) } catch { /* Inspection also supports files without a finite timeline. */ }
      }
      return { container, audio, conversion, subtitles: streams.filter(s => s.codec_type === 'subtitle').slice(0,64).map(s => safe(s.codec_name)) }
    } catch { throw publicError('Home could not inspect this file. Check that ffprobe is installed on the Home computer and that the provider allows a second read.') }
    finally { this.inspections-- }
  }
  async probe(job) {
    try {
      const raw = await collect(this.ffprobe, ['-v', 'error', '-rw_timeout', '15000000', '-protocol_whitelist', 'http,tcp', '-format_whitelist', 'matroska,webm,mov,mpegts', '-probesize', '10000000', '-analyzeduration', '5000000', '-show_format', '-show_streams', '-of', 'json', `${this.origin()}/_home/compat/input/${job.input}`], job.abort.signal)
      if (!this.jobs.has(job.id)) return
      job.info = mediaInfo(JSON.parse(raw)); job.status = 'inspected'
    } catch { if (this.jobs.has(job.id)) { job.status = 'error'; job.error = 'Home could not inspect this file. Check provider access or try direct playback.' } }
  }
  async start(job, data) {
    if (!job.info) throw new Error('Media inspection has not completed.')
    const selection = streamSelection(job.info, data), epoch = ++job.epoch
    job.status = 'loading'; job.error = undefined
    await this.halt(job)
    if (epoch !== job.epoch || !this.jobs.has(job.id)) return
    await this.removeFolder(job.folder)
    if (epoch !== job.epoch || !this.jobs.has(job.id)) return
    const stream = id(), folder = resolve(this.root, stream)
    job.selection = selection; job.stream = stream; job.folder = folder
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const encoder = selection.encode ? await this.encoder() : 'copy'
    if (epoch !== job.epoch || !this.jobs.has(job.id)) { await this.removeFolder(folder); return }
    job.encoder = encoder
    this.convert(job, epoch)
  }
  convert(job, epoch) {
    const started = Date.now(), folder = job.folder
    const child = spawn(this.ffmpeg, conversionArgs(`${this.origin()}/_home/compat/input/${job.input}`, folder, job.info, job.selection, job.encoder), { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] })
    job.child = child
    const valid = () => job.epoch === epoch && this.jobs.has(job.id) && job.child === child && job.status !== 'error'
    const fail = () => {
      if (!valid()) return
      clearInterval(job.readyTimer); job.readyTimer = undefined
      job.status = 'error'; job.error = 'Home conversion stopped. Keep the computer awake and check provider access, then retry.'
      child.kill()
    }
    child.once('error', fail)
    child.once('close', code => {
      if (!valid()) return
      if (code !== 0 && job.status === 'loading' && job.encoder === 'nvidia') {
        // Driver/encoder session failures get a software fallback before playback.
        clearInterval(job.readyTimer); job.child = undefined; job.encoder = 'cpu'
        void this.removeFolder(folder).then(() => mkdir(folder, { recursive: true })).then(() => { if (job.epoch === epoch && this.jobs.has(job.id)) this.convert(job, epoch); else return this.removeFolder(folder) }).catch(() => { if (job.epoch === epoch && this.jobs.has(job.id)) { job.status = 'error'; job.error = 'Home could not prepare its playback cache.' } })
      } else if (code !== 0) fail()
    })
    let checking = false
    job.readyTimer = setInterval(async () => {
      if (checking || !valid()) return
      checking = true
      try {
        const manifest = await readFile(resolve(folder, 'index.m3u8'), 'utf8').catch(() => '')
        if (!valid()) return
        const durations = [...manifest.matchAll(/#EXTINF:([\d.]+)/g)].map(m => Number(m[1]))
        if (durations.length && (durations.reduce((a, b) => a + b, 0) >= 12 && durations.length >= 3 || manifest.includes('#EXT-X-ENDLIST'))) { job.status = 'ready'; clearInterval(job.readyTimer); job.readyTimer = undefined }
        else if (Date.now() - started > 45000) fail()
      } finally { checking = false }
    }, 150)
  }
  async command(action, jobId, data, device, token) {
    if (action === 'capabilities') return { available: await this.available(), version: 1 }
    if (action === 'inspect') return this.create(data, device, token)
    const job = this.jobs.get(jobId)
    if (!job || job.device !== device.id) throw publicError('This Home playback session expired. Retry the episode.')
    job.seen = Date.now()
    if (action === 'stop') { await this.destroy(job); return { stopped: true } }
    if (action === 'start') { void this.start(job, data).catch(error => { if (this.jobs.has(job.id)) { job.status = 'error'; job.error = error.public ? error.message : 'Home could not start this selection.' } }); return { ...this.snapshot(job), status: 'loading' } }
    if (action === 'pause') { job.epoch++; await this.halt(job); job.status = 'paused' }
    return this.snapshot(job)
  }
  async route(req, res, pathname) {
    const match = /^\/_home\/compat\/(input|output)\/([a-f0-9]{48})(?:\/(index\.m3u8|segment\d{6}\.ts))?$/.exec(pathname)
    if (!match) return false
    if (!['GET', 'HEAD'].includes(req.method)) { send(res, { error: 'Method not allowed.' }, 405); return true }
    const job = [...this.jobs.values()].find(j => (match[1] === 'input' ? j.input : j.stream) === match[2])
    if (!job || !this.authorize(job.owner)) { send(res, { error: 'Playback session expired.' }, 401); return true }
    if (match[1] === 'input') {
      if (!/^127\./.test(req.socket.remoteAddress.replace(/^::ffff:/, ''))) { send(res, { error: 'Not found.' }, 404); return true }
      await relay(req, res, job.media.url, { method: req.method, headers: { ...job.media.headers, ...(req.headers.range ? { range: req.headers.range } : {}) } }, false, this.blocked())
      return true
    }
    if (!match[3] || !job.folder) { send(res, { error: 'Not found.' }, 404); return true }
    const file = resolve(job.folder, match[3]), info = await stat(file).catch(() => null)
    if (!info?.isFile()) { send(res, { error: 'Segment unavailable.' }, 404); return true }
    if (match[3] === 'index.m3u8') {
      // LG otherwise joins a growing stream at its live edge, skipping the opening.
      const manifest = (await readFile(file, 'utf8')).replace('#EXTM3U', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES')
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl'); res.end(req.method === 'HEAD' ? undefined : manifest)
    } else {
      serveMediaFile(req, res, file, info.size, 'video/mp2t')
    }
    return true
  }
}
