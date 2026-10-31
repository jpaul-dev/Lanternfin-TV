// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { homeCompatibilityPlayer, homeCandidate } from '../tv-app/home-player'
import type { Player } from '../tv-app/player'
import { homeRequest } from '../src/scripts/lib/home-client'

vi.mock('../src/scripts/lib/home-client', () => ({ homeEnabled: () => true, homeConnection: () => ({ url: 'http://192.168.1.10', token: 'paired', homeId: 'home' }), homeRequest: vi.fn() }))
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.mocked(homeRequest).mockReset() })
const info = { needed: true, duration: 3600, audio: [{ index: 1, language: 'eng', codec: 'dts', default: true }], subtitles: [{ index: 3, language: 'eng', codec: 'hdmv_pgs_subtitle' }] }
function fixture() {
  vi.useFakeTimers()
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const video = document.createElement('video'), report = vi.fn()
  const direct: Player = { play: vi.fn(), stop: vi.fn(), pause: vi.fn(), resume: vi.fn(), seek: vi.fn(), timeline: () => ({ position: 0, duration: 0 }) }
  let latest: any = { id: 'session', status: 'inspected', info }
  const starts: any[] = []
  vi.mocked(homeRequest).mockImplementation(async (path, body) => {
    if (path === 'compat/inspect') return { id: 'session', status: 'probing' }
    if (path === 'compat/start/session') { starts.push(body); latest = { ...latest, ...body as object, status: 'ready', stream: '/_home/compat/output/scoped/index.m3u8' }; return { ...latest, status: 'loading' } }
    if (path === 'compat/status/session') return latest
    return {}
  })
  const player = homeCompatibilityPlayer(video, report, () => direct, () => ({ audio: 'auto', subtitles: 'en' }))
  return { video, report, direct, player, starts }
}
it('uses the real episode duration for resume, seek and PGS changes; pause stops conversion and resume restarts at the same time', async () => {
  const { player, video, starts, direct } = fixture()
  player.play({ url: 'https://provider.example/episode.mkv', mediaKind: 'episode' }, 600)
  await vi.advanceTimersByTimeAsync(1)
  expect(direct.play).not.toHaveBeenCalled()
  expect(starts[0]).toEqual({ position: 600, audio: 1, subtitle: 3 })
  video.currentTime = 7; video.dispatchEvent(new Event('playing'))
  expect(player.timeline()).toEqual({ position: 607, duration: 3600 })
  expect(player.tracks?.().find(t => t.kind === 'subtitle')?.active).toBe(true)
  expect(player.selectTrack?.('subtitle', 'off')).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(starts.at(-1)).toEqual({ position: 607, audio: 1, subtitle: null })
  video.currentTime = 0; video.dispatchEvent(new Event('playing'))
  player.seek(300); player.seek(10)
  await vi.advanceTimersByTimeAsync(300)
  expect(starts.at(-1).position).toBe(917)
  video.currentTime = 3; video.dispatchEvent(new Event('playing')); player.pause()
  expect(homeRequest).toHaveBeenCalledWith('compat/pause/session', {}, expect.anything())
  player.resume(); await vi.advanceTimersByTimeAsync(1)
  expect(starts.at(-1).position).toBe(920)
  player.stop()
  expect(homeRequest).toHaveBeenCalledWith('compat/stop/session', {}, expect.anything())
  expect(player.timeline().duration).toBe(0)
})
it('late inspection cannot reopen a stopped title or start a converter', async () => {
  const { player, direct, starts } = fixture()
  let resolveInspection: (value: any) => void = () => {}
  vi.mocked(homeRequest).mockImplementation(path => path === 'compat/inspect' ? new Promise(done => { resolveInspection = done }) : Promise.resolve({}))
  player.play({ url: 'https://provider.example/movie.mkv', mediaKind: 'movie' })
  await vi.advanceTimersByTimeAsync(1); player.stop()
  resolveInspection({ id: 'old', status: 'probing' }); await vi.advanceTimersByTimeAsync(1)
  expect(starts).toHaveLength(0); expect(direct.play).not.toHaveBeenCalled()
  expect(homeRequest).toHaveBeenCalledWith('compat/stop/old', {}, expect.anything())
})
it('live TV and DRM stay on their existing playback path', () => {
  expect(homeCandidate({ url: 'https://provider.example/live', mediaKind: 'live' })).toBe(false)
  expect(homeCandidate({ url: 'https://provider.example/movie.mpd', mediaKind: 'movie', playback: { drm: { system: 'com.widevine.alpha' } } })).toBe(false)
})
