import { describe, expect, it } from 'vitest'
import { liveReplayWindow } from '../src/scripts/lib/home-live-replay'

function ranges(...entries: number[][]): TimeRanges {
  return { length: entries.length, start: i => entries[i][0], end: i => entries[i][1] }
}
function video(currentTime: number, buffered: TimeRanges, seekable = buffered) {
  return { currentTime, buffered, seekable } as HTMLVideoElement
}
const shaka = { kind: 'shaka' as const, instance: { seekRange: () => ({ start: 80, end: 600 }) } }

describe('Home live replay', () => {
  it('starts at tune-in and caps the oldest position at five minutes behind live', () => {
    const media = video(598, ranges([200, 605]))
    expect(liveReplayWindow(media, shaka, 590)).toEqual({ start: 590, end: 600, edge: 600 })
    expect(liveReplayWindow(media, shaka, 200)?.start).toBe(300)
  })
  it('only offers the continuous interval around playback after browser eviction', () => {
    const media = video(490, ranges([300, 380], [480, 510], [580, 605]))
    expect(liveReplayWindow(media, shaka, 200)).toEqual({ start: 480.1, end: 509.9, edge: 600 })
  })
  it('limits native replay to the interval the browser can still seek', () => {
    const media = video(90, ranges([5, 100]), ranges([80, 100]))
    expect(liveReplayWindow(media, null, 5)).toEqual({ start: 80, end: 99.5, edge: 99.5 })
  })
  it('can return to live after a long pause but offers no rewind before playback starts', () => {
    const media = video(100, ranges([500, 605]))
    expect(liveReplayWindow(media, shaka, 90)).toEqual({ start: 600, end: 600, edge: 600 })
    expect(liveReplayWindow(media, shaka, NaN)).toBeUndefined()
    expect(liveReplayWindow(video(0, ranges()), null, 0)).toBeUndefined()
  })
})
