import { homeRequest } from './home-client'
import type { FileInfo, Menu } from './home-playback-tools'
import { labelAudioTracks } from './audio-tracks'

type Track = { index: number; codec: string; language: string; default: boolean }
export type MovieInfo = { duration: number; video: { codec: string; hdr: boolean }; audio: Track[]; subtitles: Track[] }
type Job = { id: string; status: string; stream?: string; error?: string; audio?: number; subtitle?: number | null; position?: number }

export function needsHomeAudio(file: FileInfo, video: HTMLVideoElement) {
  const info = file.conversion
  if (!info) return false
  const audio = info.audio.find(t => t.default) ?? info.audio[0]
  // Dolby/DTS support claims for MP4 do not establish working DTS or TrueHD
  // playback inside Matroska. Use the same compatibility policy as the LG app.
  if (['dts','truehd','mlp'].includes(audio?.codec)) return true
  if (file.container === 'matroska' && !video.canPlayType('video/x-matroska')) return true
  const codecs: Record<string,string> = { ac3:'ac-3', eac3:'ec-3' }
  const codec = codecs[audio?.codec]
  return !!codec && !video.canPlayType('audio/mp4; codecs="' + codec + '"')
}

/** Some Xtream catalogs label Matroska movies as MP4. Read only the EBML
 * signature through the same playback grant, before opening the decoder. */
export async function hasMatroskaHeader(address: string): Promise<boolean> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 2200)
  try {
    const response = await fetch(address, { headers:{ Range:'bytes=0-3' }, signal:controller.signal })
    const reader = response.body?.getReader()
    if (!reader || !response.ok) return false
    const signature = [0x1a,0x45,0xdf,0xa3]
    let matched = 0
    while (matched < signature.length) {
      const { done, value } = await reader.read()
      if (done) return false
      for (const byte of value) {
        if (byte !== signature[matched++]) return false
        if (matched === signature.length) return true
      }
    }
    return true
  } catch { return false } finally { clearTimeout(timer); controller.abort() }
}

/** A compatibility playlist starts at a movie offset and grows as Home encodes.
 * Present the original movie timeline to the library, transport and progress sync. */
export function homeMovieConversion(video: HTMLVideoElement, attach: (url: string) => void, detach: () => void, notify: (message: string) => void, supportsHls: () => boolean) {
  let file: FileInfo | undefined, source = '', job: Job | undefined, creating: Promise<Job> | undefined
  let generation = 0, revision = 0, target = 0, offset = 0, mediaStart = 0, audio: number | undefined, subtitle: number | null = null
  let attached = false, anchored = false, playing = false, parked = false, failure = '', message = ''
  let heartbeat: ReturnType<typeof setInterval> | undefined, parking: ReturnType<typeof setTimeout> | undefined
  let command = Promise.resolve(), statusPending = false
  const duration = () => file?.conversion?.duration ?? 0
  const position = () => attached && anchored ? Math.min(duration(), offset + Math.max(0,video.currentTime - mediaStart)) : target
  function update(text: string) { message = text; notify(text); video.dispatchEvent(new Event('lf-timeline')) }
  function stop(id: string) {
    void fetch('/_home/compat/stop/' + id, { method:'POST', keepalive:true, headers:{'Content-Type':'application/json','X-Lanternfin-Home':'1'},body:'{}' }).catch(() => {})
  }
  function reset() {
    generation++; revision++; clearInterval(heartbeat); clearTimeout(parking)
    file = undefined; creating = undefined; attached = anchored = playing = parked = false; target = offset = mediaStart = 0
    failure = message = ''; if (job) stop(job.id); job = undefined
  }
  function fail(text: string) {
    revision++; target = position(); attached = anchored = playing = false; failure = text
    if (job) stop(job.id)
    job = undefined; creating = undefined; clearTimeout(parking); clearInterval(heartbeat); detach()
    update(text)
  }
  async function session(token: number) {
    if (job) return job
    if (!creating) creating = homeRequest('media-convert', {id:source}).then((result: Job) => {
      if (generation !== token) { stop(result.id); throw new Error('Cancelled') }
      job = result
      clearInterval(heartbeat)
      heartbeat = setInterval(async () => {
        if (statusPending || !job) return
        statusPending = true
        try {
          const status = await homeRequest('compat/status/' + result.id)
          if (job?.id === result.id && status.status === 'error') fail(status.error || 'Home conversion stopped.')
        } catch { if (job?.id === result.id) fail('Lost the connection to Lanternfin Home. Press Play to retry.') }
        finally { statusPending = false }
      }, 8000)
      return result
    })
    return creating
  }
  function schedulePark() {
    clearTimeout(parking)
    parking = setTimeout(() => {
      if (!attached || playing || !job) return
      target = position(); attached = anchored = false; parked = true
      const id = job.id
      command = command.then(() => homeRequest('compat/pause/' + id, {})).then(() => {}).catch(() => {})
      detach(); update('Paused · Home AAC')
    }, 20000)
  }
  async function restart(at: number) {
    if (!file) return
    if (!supportsHls()) { target = at; fail('This browser cannot play Home’s HLS audio conversion. Open Playback tools to use the original file or reopen Home in an HLS-capable browser.'); return }
    const turn = ++revision, token = generation
    clearTimeout(parking)
    target = Math.max(0,Math.min(at,duration() - .1))
    const selected = {position: target, audio, subtitle}
    attached = anchored = parked = false; failure = ''; detach()
    update(subtitle === null ? 'Preparing compatible audio on Home…' : 'Preparing audio and PGS captions on Home…')
    try {
      const sessionJob = await session(token)
      if (!sessionJob || turn !== revision) return
      const start = command.then(async () => { if (turn === revision) await homeRequest('compat/start/' + sessionJob.id, selected) })
      command = start.catch(() => {})
      await start
      const deadline = Date.now() + 55000
      for (;;) {
        if (turn !== revision) return
        const state: Job = await homeRequest('compat/status/' + sessionJob.id)
        if (turn !== revision) return
        if (state.status === 'error') throw new Error(state.error || 'Home could not convert this track.')
        if (state.status === 'ready' && state.stream && state.position === selected.position && state.audio === selected.audio && state.subtitle === selected.subtitle) {
          offset = target; mediaStart = 0; attached = true
          update('Home AAC' + (subtitle !== null ? ' · PGS captions' : ''))
          attach(new URL(state.stream,location.origin).href)
          if (!playing) schedulePark()
          return
        }
        if (Date.now() > deadline) throw new Error('Home took too long to prepare this selection.')
        await new Promise(resolve => setTimeout(resolve,250))
      }
    } catch (error) { if (turn === revision) fail(error instanceof Error ? error.message : 'Home conversion failed. Press Play to retry.') }
  }
  function start(info: FileInfo, ticket: string, at: number, play: boolean, track?: number, captions: number | null = null) {
    if (!info.conversion) return
    reset(); file = info; source = ticket; playing = play
    audio = track ?? (info.conversion.audio.find(t => t.default) ?? info.conversion.audio[0])?.index
    subtitle = captions
    void restart(at)
  }
  function play() {
    playing = true; clearTimeout(parking)
    if (parked || failure) void restart(target >= duration() ? 0 : target)
    else if (attached && video.readyState >= 2) void video.play().catch(() => { playing = false; schedulePark() })
  }
  function pause() { playing = false; if (attached) { video.pause(); schedulePark() } }
  function onReady() {
    if (!attached) return
    video.playbackRate = 1
    if (!anchored) {
      mediaStart = video.seekable.length ? video.seekable.start(0) : 0
      anchored = true
      // Begin at the first available segment instead of joining a growing playlist at the live edge.
      if (video.currentTime > mediaStart + 1) video.currentTime = mediaStart
    }
    if (playing) play()
    else video.pause()
  }
  function onPause() { if (attached && anchored && !video.ended) pause() }
  function onPlay() { if (attached && anchored) { playing = true; clearTimeout(parking) } }
  function onEnded() {
    if (!attached || !file) return
    target = position()
    if (target < duration() - 5) { fail('Home playback ended early. Press Play to resume from this position.'); return }
    target = duration()
    attached = anchored = playing = false; parked = true
    clearTimeout(parking); clearInterval(heartbeat)
    if (job) stop(job.id)
    job = undefined; creating = undefined
  }
  const listeners = { loadeddata:onReady, pause:onPause, play:onPlay, ended:onEnded }
  for (const [event,fn] of Object.entries(listeners)) video.addEventListener(event,fn)
  return {
    get active() { return !!file }, get info() { return file }, get message() { return message }, get paused() { return !playing },
    start, play, pause, position, duration, reset,
    seek(at: number) { if (Number.isFinite(at) && Math.abs(position() - at) > .4) void restart(at) },
    failed() { if (file) fail('The browser could not play the Home conversion. Press Play to retry.') },
    menu(kind: 'audio' | 'subtitles'): Menu {
      const tracks = file?.conversion?.[kind] ?? []
      const choices = labelAudioTracks(tracks.map(t => ({id:String(t.index),language:t.language,name:kind === 'audio' ? t.codec.toUpperCase() + ' → AAC' : 'PGS · Home',
        active:t.index === (kind === 'audio' ? audio : subtitle)})))
      return { choices:kind === 'subtitles' && tracks.length ? [{id:'off',label:'Off',active:subtitle === null},...choices] : choices, select(id) {
        if (kind === 'subtitles' && id === 'off') subtitle = null
        else if (!tracks.some(t => String(t.index) === id)) return
        else if (kind === 'audio') audio = Number(id); else subtitle = Number(id)
        void restart(position())
      } }
    },
    dispose() { reset(); for (const [event,fn] of Object.entries(listeners)) video.removeEventListener(event,fn) },
  }
}
export type HomeMovieConversion = ReturnType<typeof homeMovieConversion>
