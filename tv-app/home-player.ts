import { homeConnection, homeEnabled, homeRequest } from '../src/scripts/lib/home-client'
import { localDownload } from './downloads'
import { htmlPlayer, languageName, type Player, type Report, type State } from './player'
import { LANGUAGES, languageScore, type Preferences } from './preferences'
import type { Media } from './media'

type Track = { index: number; codec: string; language: string; label: string; default: boolean }
type Session = { id: string; status: string; info?: { duration: number; needed: boolean; audio: Track[]; subtitles: Track[] }; error?: string; stream?: string; position?: number; audio?: number; subtitle?: number | null }
type PreferencesReader = () => Pick<Preferences, 'audio' | 'subtitles'>
function trackLabel(track: Track): string {
  const language = Object.entries(LANGUAGES).find(([key]) => key !== 'auto' && languageScore(track.language, key))?.[1] || languageName(track.language)
  const title = track.label && ![track.language, track.codec, language].includes(track.label) ? track.label : ''
  return [language, title].filter(Boolean).join(' · ') || 'Track ' + (track.index + 1)
}
export function homeCandidate(media: Media): boolean {
  return ['movie', 'episode'].includes(media.mediaKind || '') && !media.playback?.drm && !media.playback?.problem && !localDownload(media) &&
    !/\.(m3u8|mpd|ts)(?:\?|$)/i.test(media.url) && !['hls', 'dash', 'mpd', 'mpegts'].includes(media.playback?.manifestType || '')
}

/** Keep the original provider/title identity in the library while a scoped Home
 * session supplies native HLS. Its local timeline is translated into episode time. */
export function homeCompatibilityPlayer(video: HTMLVideoElement, report: Report, makeDirect: (report: Report) => Player, preferences: PreferencesReader): Player {
  let mode: 'direct' | 'checking' | 'home' = 'direct', generation = 0, operation = 0, suppressed = false
  let session: Session | undefined, connection = homeConnection(), offset = 0, duration = 0, savedPosition = 0, pendingPosition: number | undefined
  let audio: number | undefined, subtitle: number | null = null, paused = false, lastState: State = 'idle'
  let heartbeat: ReturnType<typeof setInterval> | undefined, seeking: ReturnType<typeof setTimeout> | undefined
  let setup = Promise.resolve(), statusFlight = false
  const emit: Report = (state, detail) => { lastState = state; report(state, detail) }
  const direct = makeDirect((state, detail) => { if (mode === 'direct' && !suppressed) emit(state, detail) })
  const native = htmlPlayer(video, (state, detail) => {
    if (mode !== 'home' || suppressed || state === 'idle') return
    if (state === 'playing' && paused) { native.pause(); return }
    if (state === 'ended') { savedPosition = duration; clearInterval(heartbeat); heartbeat = undefined; release(); emit(state); return }
    emit(state, state === 'playing' ? 'Playing via Lanternfin Home' : state === 'loading' ? 'Opening Home compatibility stream…' : detail)
  })
  function position() {
    if (pendingPosition !== undefined) return pendingPosition
    if (mode === 'home' && Number.isFinite(video.currentTime) && !['loading', 'error', 'ended'].includes(lastState)) savedPosition = Math.min(duration, offset + video.currentTime)
    return savedPosition
  }
  function request(path: string, data?: unknown) { return homeRequest('compat/' + path, data, connection) as Promise<Session> }
  function release() { const previous = session, previousConnection = connection; session = undefined; if (previous) void homeRequest('compat/stop/' + previous.id, {}, previousConnection).catch(() => {}) }
  function silence(action: () => void) { suppressed = true; try { action() } finally { suppressed = false } }
  function fail(message: string) { silence(() => native.stop()); clearInterval(heartbeat); heartbeat = undefined; pendingPosition = undefined; emit('error', message); release() }
  async function waitFor(id: string, token: number, op: number, state: 'inspected' | 'ready'): Promise<Session | undefined> {
    const started = Date.now()
    for (;;) {
      if (token !== generation || op !== operation) return
      const current = await request('status/' + id)
      if (token !== generation || op !== operation) return
      if (current.status === 'error') throw new Error(current.error || 'Home could not prepare this episode.')
      if (current.status === state) return current
      if (Date.now() - started > 50000) throw new Error('Home took too long to prepare this episode. Check the computer and provider connection, then retry.')
      await new Promise(done => setTimeout(done, 300))
    }
  }
  function keepAlive() {
    clearInterval(heartbeat)
    heartbeat = setInterval(() => {
      if (!session || statusFlight) return
      const id = session.id, token = generation
      statusFlight = true
      void request('status/' + id).then(current => { if (generation === token && session?.id === id && current.status === 'error') fail(current.error || 'Home conversion stopped. Retry the episode.') })
        .catch(() => { if (generation === token && session?.id === id) fail('Lanternfin Home is unavailable. Keep the Home computer awake, then retry.') })
        .finally(() => { statusFlight = false })
    }, 5000)
  }
  async function restart(target: number) {
    if (!session) return
    const id = session.id, token = generation, op = ++operation
    pendingPosition = savedPosition = target
    silence(() => native.stop())
    emit('loading', subtitle === null ? 'Preparing compatible audio on Lanternfin Home…' : 'Preparing audio and captions on Lanternfin Home…')
    try {
      await request('start/' + id, { position: target, audio, subtitle })
      if (token !== generation || op !== operation) return
      const ready = await waitFor(id, token, op, 'ready')
      if (!ready?.stream || token !== generation || op !== operation) return
      if (ready.position !== target || ready.audio !== audio || ready.subtitle !== subtitle) throw new Error('The Home playback selection changed. Retry the episode.')
      session = ready; offset = target; pendingPosition = undefined
      native.play(new URL(ready.stream, connection!.url).href)
      if (paused) { native.pause(); await request('pause/' + id, {}) }
    } catch (error) { if (token === generation && op === operation) fail(error instanceof Error ? error.message : 'Home compatibility could not start.') }
  }
  function choose(tracks: Track[], language: string) {
    return [...tracks].sort((a, b) => languageScore(b.language, language) - languageScore(a.language, language) || Number(b.default) - Number(a.default))[0]
  }
  async function prepare(media: Media, start: number, token: number) {
    await direct.whenStopped?.()
    if (token !== generation) return
    let created: Session | undefined
    const op = operation
    try {
      created = await request('inspect', { url: media.url, mediaKind: media.mediaKind, headers: media.playback?.headers })
      if (token !== generation) { void request('stop/' + created.id, {}).catch(() => {}); return }
      session = created
      const inspected = await waitFor(created.id, token, op, 'inspected')
      if (!inspected?.info || token !== generation) return
      session = inspected
      if (!inspected.info.needed) { release(); mode = 'direct'; direct.play(media, start); return }
      mode = 'home'; duration = inspected.info.duration
      const pref = preferences(), language = pref.audio === 'auto' ? navigator.language || 'en' : pref.audio
      audio = choose(inspected.info.audio, language)?.index
      const captions = pref.subtitles === 'auto' ? language : pref.subtitles
      subtitle = pref.subtitles === 'off' ? null : inspected.info.subtitles.find(t => languageScore(t.language, captions))?.index ?? null
      keepAlive(); await restart(Math.min(start, duration - 1))
    } catch {
      if (token !== generation) return
      release(); mode = 'direct'; direct.play(media, start)
    }
  }
  const player: Player = {
    play(input, start = 0) {
      player.stop(); connection = homeConnection(); savedPosition = Math.max(0, start); paused = false
      const media = typeof input === 'string' ? { url: input } : input
      if (!homeEnabled() || !connection || !homeCandidate(media)) { mode = 'direct'; direct.play(media, start); return }
      mode = 'checking'; const token = generation
      emit('loading', 'Checking audio and captions with Lanternfin Home…')
      setup = setup.then(() => prepare(media, start, token)).catch(() => {})
    },
    stop() { generation++; operation++; clearInterval(heartbeat); clearTimeout(seeking); heartbeat = seeking = undefined; release(); silence(() => { native.stop(); direct.stop() }); mode = 'direct'; paused = false; duration = offset = savedPosition = 0; pendingPosition = undefined; emit('idle') },
    pause() {
      if (mode !== 'home') { direct.pause(); return }
      savedPosition = position(); paused = true; native.pause(); emit('paused')
      if (session) { operation++; const id = session.id; void request('pause/' + id, {}).catch(() => {}) }
    },
    resume() { if (mode !== 'home') direct.resume(); else { paused = false; void restart(savedPosition) } },
    seek(delta) {
      if (mode !== 'home') { direct.seek(delta); return }
      if (!Number.isFinite(delta) || !duration) return
      pendingPosition = Math.max(0, Math.min(duration - 1, position() + delta)); clearTimeout(seeking)
      seeking = setTimeout(() => { void restart(pendingPosition ?? savedPosition) }, 250)
    },
    timeline() { return mode === 'home' ? { position: position(), duration } : mode === 'checking' ? { position: savedPosition, duration: 0 } : direct.timeline() },
    tracks() {
      if (mode !== 'home' || !session?.info) return direct.tracks?.() || []
      return [...session.info.audio.map(t => ({ id: `home-a-${t.index}`, kind: 'audio' as const, label: `${trackLabel(t)} · Home AAC`, language: t.language, active: t.index === audio })),
        ...session.info.subtitles.map(t => ({ id: `home-s-${t.index}`, kind: 'subtitle' as const, label: `${trackLabel(t)} · PGS (Home)`, language: t.language, active: t.index === subtitle }))]
    },
    selectTrack(kind, id) {
      if (mode !== 'home') return direct.selectTrack?.(kind, id) || false
      const track = player.tracks!().find(t => t.id === id && t.kind === kind)
      if (!(kind === 'subtitle' && id === 'off') && !track) return false
      const target = position()
      if (kind === 'audio') audio = Number(id.slice(7)); else subtitle = id === 'off' ? null : Number(id.slice(7))
      void restart(target); return true
    },
    diagnostics() { return mode === 'home' ? { engine: 'html', width: video.videoWidth, height: video.videoHeight } : direct.diagnostics?.() || { engine: 'html' } },
    qualities() { return mode === 'home' ? [] : direct.qualities?.() || [] }, selectQuality(id) { return mode === 'home' ? false : direct.selectQuality?.(id) || false },
    aspects() { return direct.aspects?.() || [] }, setAspect(aspect) { return direct.setAspect?.(aspect) || false },
    speeds() { return mode === 'home' ? [1] : direct.speeds?.() || [] }, speed() { return mode === 'home' ? 1 : direct.speed?.() || 1 }, setSpeed(rate) { return mode === 'home' ? rate === 1 : direct.setSpeed?.(rate) || false },
    subtitlePresentation() { return mode === 'home' ? undefined : direct.subtitlePresentation?.() }, setSubtitlePresentation(value) { return mode === 'home' ? false : direct.setSubtitlePresentation?.(value) || false },
  }
  return player
}
