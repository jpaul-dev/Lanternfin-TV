import type { HomeMovieConversion, MovieInfo } from './home-movie-conversion'
import type { AudioTrackSource } from './audio-tracks'
import { labelAudioTracks } from './audio-tracks'
import type { HlsSubtitleSource, SubtitleManager, SubtitleRegistrar } from './subtitle-tracks'
import type { EngineEvent, EngineStats, ResolvedEngine } from './player-telemetry'

export interface HomePlayback {
  restoreOriginal?(): void
  conversion?: HomeMovieConversion
  initialFile?(): FileInfo | undefined
  live(): boolean
  source(): string | null
  screenSource?(): string | null
  engine(): ResolvedEngine | null
  audio(): AudioTrackSource | null
  hlsCaptions(): HlsSubtitleSource | null
  captions: SubtitleManager
  registrar: SubtitleRegistrar
  stats(): EngineStats | null
  events(listener: (event: EngineEvent) => void): () => void
  codecs(): { audioCodec: string | null; videoCodec: string | null }
}
export interface FileAudio {
  trackId: number | null; language: string | null; codec: string | null; channels: number | null
  layout: string | null; sampleRate: number | null; bitrate: number | null; default: boolean
}
export interface FileInfo { conversion?: MovieInfo; container: string | null; audio: FileAudio[]; subtitles: (string | null)[] }
interface Choice { id: string; label: string; active: boolean }
export interface Menu { choices: Choice[]; select(id: string): void }
const empty = (): Menu => ({ choices: [], select() {} })
type NativeAudio = { language: string; label: string; enabled: boolean }
export type PlaybackVideo = HTMLVideoElement & { audioTracks?: ArrayLike<NativeAudio>; webkitAudioDecodedByteCount?: number }

export function audioMenu(video: PlaybackVideo, player: HomePlayback): Menu {
  const source = player.audio()
  if (source?.list().length) return { choices: source.list(), select: id => source.select(id) }
  const tracks = Array.from(video.audioTracks ?? [])
  const choices = labelAudioTracks(tracks.map((t, i) => ({ id: String(i), language: t.language, name: t.label, active: t.enabled })))
  return { choices, select(id) {
    const selected = tracks[Number(id)]
    if (selected) for (const track of tracks) track.enabled = track === selected
  } }
}

export function captionsMenu(video: HTMLVideoElement, player: HomePlayback): Menu {
  const off = { id: 'off', label: 'Off', active: false }
  const source = player.hlsCaptions()
  const engine = player.engine()
  let menu: Menu
  if (source?.list().length) {
    menu = { choices: source.list(), select: id => source.select(id === 'off' ? null : id) }
  } else if (engine?.kind === 'shaka') {
    const tracks: { id: number; label?: string; language: string; active: boolean }[] = engine.instance.getTextTracks()
    menu = { choices: tracks.map(t => ({ id: String(t.id), label: t.label || t.language || 'Subtitles', active: t.active })),
      select: id => engine.instance.selectTextTrack(tracks.find(t => String(t.id) === id) ?? null) }
  } else {
    const managed = player.captions.tracks()
    // Artplayer's empty placeholder and retired, pooled text tracks aren't subtitles for this title.
    const placeholder = Array.from(video.querySelectorAll('track')).filter(el => !el.getAttribute('src')).map(el => el.track)
    const native = Array.from(video.textTracks).filter(t => ['captions','subtitles'].includes(t.kind) && !placeholder.includes(t) && !player.registrar.owns?.(t))
    // Prefer the browser's native in-band track when it represents the same
    // captions as the MP4 extractor. Keep distinct managed languages selectable.
    const other = managed.filter(m => !native.some(t => t.label && t.label === m.label))
    const choices = [
      ...native.map((t,i) => ({ id: 'native-' + i, label: t.label || t.language || 'Subtitles ' + (i+1), active: t.mode === 'showing' })),
      ...other.map(t => ({ ...t, id: 'managed-' + t.id })),
    ]
    menu = { choices, select(id) {
      player.captions.select(id.startsWith('managed-') ? Number(id.slice(8)) : -1)
      native.forEach((t,i) => { t.mode = id === 'native-' + i ? 'showing' : 'disabled' })
    } }
  }
  if (!menu.choices.length) return empty()
  off.active = !menu.choices.some(t => t.active)
  return { ...menu, choices: [off, ...menu.choices] }
}

function rendition(height: number | undefined, bitrate: number | undefined, i: number) {
  return [height && height + 'p', bitrate && (bitrate / 1e6).toFixed(1) + ' Mb/s'].filter(Boolean).join(' · ') || 'Quality ' + (i+1)
}

export function qualityMenu(player: HomePlayback): Menu {
  const engine = player.engine()
  if (engine?.kind === 'shaka') {
    const shaka = engine.instance
    const levels: { height: number; bandwidth: number; active: boolean }[] = shaka.getVideoTracks?.() || []
    if (levels.length < 2 || !shaka.selectVideoTrack) return empty()
    const auto = shaka.getConfiguration().abr.enabled
    return { choices: [{ id: 'auto', label: 'Auto', active: auto }, ...levels.map((l,i) => ({
      id: String(i), label: rendition(l.height, l.bandwidth, i), active: !auto && l.active,
    }))], select(id) {
      if (shaka.configure({ abr: { enabled: id === 'auto' } }) && id !== 'auto' && levels[Number(id)]) shaka.selectVideoTrack(levels[Number(id)], true, 4)
    } }
  }
  if (engine?.kind !== 'hls') return empty()
  const hls = engine.instance
  const levels: { height?: number; bitrate?: number }[] = hls.levels
  if (!levels || levels.length < 2) return empty()
  return {
    choices: [{ id: 'auto', label: 'Auto', active: hls.autoLevelEnabled }, ...levels.map((l,i) => ({
      id: String(i), label: rendition(l.height, l.bitrate, i),
      active: !hls.autoLevelEnabled && hls.manualLevel === i,
    }))],
    select(id) { hls.nextLevel = id === 'auto' ? -1 : Number(id) },
  }
}

export function fillMenu(select: HTMLSelectElement, menu: Menu, fallback: string, busy = false) {
  const options = menu.choices.length ? menu.choices : [{ id: '', label: fallback, active: true }]
  const signature = JSON.stringify(options.map(o => [o.id, o.label]))
  if (select.dataset.options !== signature) {
    select.replaceChildren(...options.map(o => new Option(o.label, o.id)))
    select.dataset.options = signature
  }
  select.value = (options.find(o => o.active) ?? options[0]).id
  select.disabled = busy || options.length < 2
  select.onchange = () => menu.select(select.value)
}

export function trackDetails(t: FileAudio) {
  return [t.language, t.codec?.toUpperCase(), t.channels && t.channels + ' ch', t.layout, t.sampleRate && t.sampleRate / 1000 + ' kHz', t.bitrate && Math.round(t.bitrate / 1000) + ' kb/s'].filter(Boolean).join(' · ')
}

export function filePlayback(video: HTMLVideoElement, player: HomePlayback, changed: () => void) {
  let controller = new AbortController()
  let file: FileInfo | undefined, selected = 'default', busy = false, message = ''
  function ticket() {
    const url = new URL(player.source() || '/', location.href)
    if (player.live() || url.origin !== location.origin || /\.(m3u8|mpd)$/i.test(url.pathname)) return
    return /^\/_home\/play\/([a-f0-9]{48})\//.exec(url.pathname)?.[1]
  }
  async function request<T>(path: string, extra = {}): Promise<T> {
    const response = await fetch('/_home/' + path, { method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-Lanternfin-Home': '1' }, body: JSON.stringify({ id: ticket(), ...extra }) })
    const body = await response.json()
    if (!response.ok) throw new Error('Home could not read this file.')
    return body as T
  }
  async function inspect() {
    if (!ticket() || file || busy) return
    const { signal } = controller
    busy = true; message = 'Reading the file on Home…'; changed()
    try {
      const info = await request<FileInfo>('media-info')
      if (signal.aborted) return
      file = info; message = ''
    } catch {
      if (!signal.aborted) message = 'File inspection failed. Check that Home has ffprobe and the provider allows another connection. You can retry.'
    } finally { if (!signal.aborted) { busy = false; changed() } }
  }
  function load(url: string, position: number, rate: number, playing: boolean, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      let playStarted = !playing, lastSeek = -Infinity, settledAt = 0
      const timer = setInterval(check, 80)
      const timeout = setTimeout(failed, 15000)
      function done(ok: boolean) {
        clearInterval(timer); clearTimeout(timeout)
        video.removeEventListener('error', failed)
        signal.removeEventListener('abort', failed)
        if (ok) resolve(); else reject(new Error('Track failed to load'))
      }
      function failed() { done(false) }
      function check() {
        if (!playStarted || video.src !== url || video.readyState < 2 || video.seeking) return
        video.playbackRate = rate
        const target = Math.min(position, Number.isFinite(video.duration) ? video.duration : position)
        const now = performance.now()
        if (video.currentTime < target - .25 || video.currentTime > target + 3) {
          settledAt = 0
          // Some native engines discard a seek issued during the first metadata
          // event. Seek on a playable element and confirm it survives startup.
          if (now - lastSeek > 700) {
            lastSeek = now
            try { video.currentTime = target } catch { failed() }
          }
        } else if (!settledAt) settledAt = now
        else if (now - settledAt >= 160) done(true)
      }
      video.addEventListener('error', failed)
      signal.addEventListener('abort', failed, { once: true })
      video.src = url
      video.load()
      if (playing) void video.play().then(() => { playStarted = true }, failed)
    })
  }
  async function switchTrack(id: string) {
    if (busy || !file || id === selected) return
    const { signal } = controller
    busy = true; message = 'Switching audio…'; changed()
    const previous = video.src
    let position = 0, rate = 1, playing = false, replaced = false
    try {
      const address = id === 'default' ? player.source() : (await request<{ url: string }>('media-audio', { track: Number(id) })).url
      if (signal.aborted) return
      const url = new URL(address!, location.href)
      if (url.origin !== location.origin || !url.pathname.startsWith('/_home/play/' + ticket() + '/')) throw new Error()
      position = video.currentTime; rate = video.playbackRate; playing = !video.paused
      replaced = true
      await load(url.href, position, rate, playing, signal)
      selected = id; message = ''
    } catch {
      if (signal.aborted) return
      message = 'This track could not play.'
      if (replaced && selected !== id) {
        try { await load(previous, position, rate, playing, signal) } catch { /* The normal media-error display remains available. */ }
      }
    } finally { if (!signal.aborted) { busy = false; changed() } }
  }
  return {
    inspect, available: ticket, get info() { return file ?? player.initialFile?.() },
    convert() {
      const info = file ?? player.initialFile?.(), id = ticket()
      if (id && info?.conversion) player.conversion?.start(info, id, video.currentTime, !video.paused)
    }, get busy() { return busy }, get message() { return message },
    menu(): Menu {
      const info = file ?? player.initialFile?.()
      if (!info?.audio.length) return empty()
      const choices = labelAudioTracks(info.audio.map((track,i) => ({
        id: String(track.trackId ?? i), language: track.language,
        name: [track.codec?.toUpperCase(), track.layout || (track.channels && track.channels + ' ch')].filter(Boolean).join(' · '),
        active: String(track.trackId) === selected,
      })))
      if (choices.length === 1) return { choices, select() {} }
      if (info.container !== 'MP4' || info.audio.some(t => !t.trackId)) return empty()
      return { choices: [{ id: 'default', label: 'Browser default', active: selected === 'default' }, ...choices],
        select: id => { void switchTrack(id) } }
    },
    reset() { controller.abort(); controller = new AbortController(); file = undefined; selected = 'default'; busy = false; message = '' },
  }
}
