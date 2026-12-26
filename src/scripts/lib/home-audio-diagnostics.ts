import type { FileInfo, HomePlayback, PlaybackVideo } from './home-playback-tools'
import { trackDetails } from './home-playback-tools'

type CaptureVideo = PlaybackVideo & { captureStream?(): MediaStream }
const noValue = 'Not reported'
function codec(value: unknown) {
  return typeof value === 'string' && /^(?:mp4a|avc[13]|hev1|hvc1|vp0?[89]|av01|ac-3|ec-3|opus|flac|aac|mp3|dts|truehd|h26[45])(?:\.[a-z\d]{1,10})*$/i.test(value) ? value : noValue
}
const errors = ['None', 'Playback aborted', 'Network error', 'Decoder error', 'Source or format unsupported']
const mediaEvents = ['playing', 'waiting', 'stalled', 'error', 'seeking', 'volumechange'] as const
type Row = [string, string]

export function audioDiagnostics(video: CaptureVideo, player: HomePlayback, changed: () => void) {
  let history: string[] = [], sample = '', sound = '', stopSample: (() => void) | undefined, stopTone: (() => void) | undefined
  let epoch = 0
  let lastFailure = ''
  function record(event: string) {
    history.push(Math.floor(video.currentTime || 0) + 's  ' + event)
    history = history.slice(-8)
  }
  const note = (event: Event) => record(event.type)
  for (const name of mediaEvents) video.addEventListener(name, note)
  const unsubscribe = player.events(event => {
    const shaka = /^shaka:(drm|codec|network):([0-9]{3,5})\b/.exec(event.detail)
    // Record structured engine codes only. Free-form media errors can contain
    // a full provider URL, including the viewer's credentials.
    const hls = /^(?:(?:network|media): )?((?:buffer|frag|audioTrack|manifest|level|key|mux|demux|playlist|subtitleTrack|sourceBuffer|attachMedia)[a-zA-Z]{0,32}(?:Error|TimeOut|OnStall)|internalException|mediaSourceRequiresReset|unknown)$/.exec(event.detail)
    const detail = shaka ? shaka[1] + ' ' + shaka[2] : event.detail === 'hls.js -> shaka' ? 'HLS to Shaka' : hls?.[1]
    if (event.kind === 'fatal' && hls) lastFailure = 'HLS · ' + hls[1]
    if (event.kind === 'engine-error' && shaka) lastFailure = 'Shaka · ' + detail
    record(detail ? event.kind + ' · ' + detail : event.kind)
  })
  function stop() { epoch++; stopSample?.(); stopTone?.() }
  function measure() {
    if (stopSample) return
    if (video.paused || video.readyState < 2) { sample = 'Play the title, then run the sample again.'; changed(); return }
    const version = epoch, bytes = video.webkitAudioDecodedByteCount, position = video.currentTime
    let ctx: AudioContext | undefined, stream: MediaStream | undefined, timer: number | undefined
    let peak = 0, readings = 0
    // Capture into a separate silent graph. Never re-route the playing element
    // through a MediaElementSource, which would permanently change its output.
    try {
      if (video.captureStream) {
        stream = video.captureStream()
        if (stream.getAudioTracks().length) {
          ctx = new AudioContext()
          const analyser = ctx.createAnalyser(), sink = ctx.createGain()
          sink.gain.value = 0
          ctx.createMediaStreamSource(stream).connect(analyser).connect(sink).connect(ctx.destination)
          void ctx.resume().catch(() => {})
          const data = new Float32Array(analyser.fftSize)
          timer = window.setInterval(() => {
            if (ctx?.state !== 'running') return
            analyser.getFloatTimeDomainData(data)
            for (const value of data) peak = Math.max(peak, Math.abs(value))
            readings++
          }, 60)
        }
      }
    } catch { /* Decode counters and the playback clock are independently available. */ }
    sample = 'Listening to the stream for 3 seconds…'
    const finish = window.setTimeout(() => {
      if (version !== epoch) return
      const after = video.webkitAudioDecodedByteCount
      const delta = typeof bytes === 'number' && typeof after === 'number' && after >= bytes ? after - bytes : null
      const level = readings ? (peak ? 'Signal peak ' + (20 * Math.log10(peak)).toFixed(1) + ' dBFS' : 'Digital silence during the sample') : 'Signal meter unavailable'
      sample = level + ' · ' + (delta === null ? 'Decode counter unavailable' : delta.toLocaleString() + ' audio bytes decoded') + ' · Playback advanced ' + (video.currentTime - position).toFixed(1) + ' s'
      stopSample?.(); changed()
    }, 3000)
    stopSample = () => {
      clearTimeout(finish); clearInterval(timer)
      for (const track of stream?.getTracks() || []) track.stop()
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
      stopSample = undefined
      if (sample.startsWith('Listening')) sample = 'Sample cancelled.'
    }
    changed()
  }
  function testTone() {
    if (stopTone) return
    const version = epoch
    // A quiet 440 Hz AAC clip, served locally. Exercise normal browser audio output.
    const tone = new Audio('/_home/audio-check.m4a')
    const finish = (played: boolean) => {
      if (!stopTone || version !== epoch) return
      sound = played ? 'Test tone sent. If you heard it, browser audio reached your output.' : 'The browser could not play the test tone.'
      stopTone(); changed()
    }
    const timeout = setTimeout(() => finish(false), 4000)
    stopTone = () => {
      stopTone = undefined; clearTimeout(timeout); tone.onended = tone.onerror = null
      tone.pause(); tone.removeAttribute('src'); tone.load()
    }
    tone.onended = () => finish(true)
    tone.onerror = () => finish(false)
    sound = 'Playing the test tone…'; changed()
    void tone.play().catch(() => finish(false))
  }
  function finding(file?: FileInfo) {
    if (video.muted || video.volume === 0) return 'Player output is muted or at zero volume.'
    if (video.error) return 'The browser reported a playback failure. Check Media error and Recent events below.'
    if (file && !file.audio.length) return 'Home found no audio stream in this file.'
    if (sample.startsWith('Digital silence')) return 'The sampled passage was silent. Try a scene with dialogue or choose another track.'
    if (sample.startsWith('Signal peak')) return 'The stream contains an audio signal. Play the test tone to check device output.'
    return 'Sample a scene with dialogue, then compare it with the test tone.'
  }
  function rows(file: FileInfo | undefined, audioCount: number, activeTrack: number): Row[] {
    const stats = player.stats(), codecs = player.codecs(), engine = player.engine()
    const variant = engine?.kind === 'shaka' ? engine.instance.getVariantTracks().find((t: {active: boolean}) => t.active) : undefined
    const level = engine?.kind === 'hls' ? engine.instance.levels[engine.instance.currentLevel] : undefined
    const selected = variant || level
    const ready = ['No metadata','Metadata only','Current frame','Some data ahead','Ready to play']
    const results: Row[] = [
      ['Playback engine', stats?.engine || 'native'], ['Player output', (video.muted ? 'Muted' : 'Unmuted') + ' · volume ' + Math.round(video.volume * 100) + '%'],
      ['Audio selection', audioCount ? (activeTrack < 0 ? 'Selection unknown' : 'Track ' + (activeTrack+1)) + ' of ' + audioCount : 'Browser default · no track list exposed'],
      ['Engine audio codec', codec(selected?.audioCodec || codecs.audioCodec)], ['Engine video codec', codec(selected?.videoCodec || codecs.videoCodec)],
      ['Picture', video.videoWidth ? video.videoWidth + ' × ' + video.videoHeight : noValue],
      ['Stream bitrate', stats?.declaredBitrateBps ? (stats.declaredBitrateBps / 1e6).toFixed(2) + ' Mb/s' : noValue],
      ['Playback', (video.paused ? 'Paused' : 'Playing') + ' · ' + ready[video.readyState]],
      ['Buffer ahead', stats?.bufferedAheadSeconds == null ? noValue : stats.bufferedAheadSeconds.toFixed(1) + ' s'],
      ['Dropped frames', stats?.droppedFrames == null ? noValue : stats.droppedFrames + ' / ' + (stats.totalFrames ?? 'unknown')],
      ['Media error', errors[video.error?.code || 0] ?? 'Unknown'],
    ]
    if (lastFailure) results.push(['Last engine failure', lastFailure])
    if (file) {
      results.push(['File container', file.container || noValue], ['File audio tracks', String(file.audio.length)])
      file.audio.forEach((t,i) => results.push(['File track ' + (i+1), trackDetails(t) + (t.default ? ' · file default' : '')]))
      results.push(['File subtitles', file.subtitles.join(', ') || 'None listed'])
    }
    const capabilities = [['AAC','mp4a.40.2'], ['AC-3','ac-3'], ['E-AC-3','ec-3'], ['Opus','opus']].map(([name,c]) =>
      name + ' ' + (video.canPlayType('audio/mp4; codecs="' + c + '"') || 'unsupported'))
    results.push(['Browser codec check', capabilities.join(' · ')], ['Recent events', history.join(' → ') || 'None recorded'])
    if (sample) results.push(['Stream sample', sample])
    if (sound) results.push(['Output test', sound])
    return results
  }
  return { rows, finding, measure, testTone, stop, sampling: () => !!stopSample, sounding: () => !!stopTone,
    reset() { stop(); history = []; lastFailure = ''; sample = ''; sound = '' },
    dispose() { stop(); unsubscribe(); for (const name of mediaEvents) video.removeEventListener(name, note) },
  }
}
