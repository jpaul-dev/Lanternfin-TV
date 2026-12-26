import type { ResolvedEngine } from './player-telemetry'

export const LIVE_REPLAY_SECONDS = 5 * 60

// Only offer pictures the browser actually kept. A provider can advertise a
// longer archive, or remove a segment while its decoded interval is still here.
export function liveReplayWindow(video: HTMLVideoElement, engine: ResolvedEngine | null, joinedAt: number) {
  const { buffered, seekable, currentTime } = video
  const shakaRange = engine?.kind === 'shaka' ? engine.instance.seekRange() : undefined
  const seekEnd = seekable.length ? seekable.end(seekable.length - 1) : 0
  const sync = engine?.kind === 'hls' ? engine.instance.liveSyncPosition : undefined
  const edge = shakaRange?.end || sync || (Number.isFinite(seekEnd) ? seekEnd - 0.5 : 0)
  if (!(edge > 0) || !Number.isFinite(edge) || !Number.isFinite(joinedAt)) return

  for (let i = 0; i < buffered.length; i++) {
    const first = buffered.start(i), last = buffered.end(i)
    if (currentTime < first - 0.25 || currentTime > last + 0.25) continue
    let start = Math.max(joinedAt, edge - LIVE_REPLAY_SECONDS, first + 0.1, shakaRange?.start || 0)
    let end = Math.min(edge, last - 0.1)
    if (!engine) {
      // AVFoundation can evict playlist entries even while reporting them buffered.
      let nativeRange = false
      for (let j = 0; j < seekable.length; j++) {
        if (currentTime < seekable.start(j) - 0.25 || currentTime > seekable.end(j) + 0.25) continue
        start = Math.max(start, seekable.start(j))
        end = Math.min(end, seekable.end(j))
        nativeRange = true
        break
      }
      if (!nativeRange) break
    }
    if (end - start >= 1) return { start, end, edge }
  }
  // A paused viewer can fall out of the window and still jump to live.
  return { start: edge, end: edge, edge }
}
