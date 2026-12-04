export function mediaInfo(probe) {
  const streams = Array.isArray(probe.streams) ? probe.streams : []
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const duration = Number(probe.format?.duration || video?.duration)
  if (!video || !Number.isFinite(duration) || duration < 1 || duration > 86400) throw new Error('A finite movie or episode is required.')
  const track = s => ({ index: s.index, codec: s.codec_name, language: String(s.tags?.language || '').slice(0, 40), label: String(s.tags?.title || s.tags?.language || s.codec_name || 'Track').slice(0, 100), default: !!s.disposition?.default })
  const audio = streams.filter(s => s.codec_type === 'audio').map(track)
  const subtitles = streams.filter(s => s.codec_type === 'subtitle' && s.codec_name === 'hdmv_pgs_subtitle').map(track)
  return { duration, video: { index: video.index, codec: video.codec_name, width: video.width, height: video.height, hdr: ['smpte2084', 'arib-std-b67'].includes(video.color_transfer), pixelFormat: video.pix_fmt }, audio, subtitles,
    needed: audio.some(s => ['dts', 'truehd', 'mlp'].includes(s.codec)) || subtitles.length > 0 }
}
export function streamSelection(info, data) {
  const position = Number(data.position ?? 0)
  if (!Number.isFinite(position) || position < 0 || position > info.duration - .1) throw new Error('Invalid playback position.')
  const audio = data.audio === undefined ? info.audio.find(t => t.default) || info.audio[0] : info.audio.find(t => t.index === data.audio)
  const subtitle = data.subtitle == null ? null : info.subtitles.find(t => t.index === data.subtitle)
  if (info.audio.length && !audio || data.subtitle != null && !subtitle) throw new Error('Invalid track selection.')
  // Accurately discard pre-keyframe video when resuming/seeking. At the beginning,
  // compatible H.264/HEVC video can pass through unchanged when captions are off.
  const encode = !!subtitle || position > 0 || !['h264', 'hevc'].includes(info.video.codec)
  if (encode && info.video.hdr) throw Object.assign(new Error('Home caption rendering does not support HDR conversion yet. Choose an SDR version or play this title on Android.'), { public: true })
  return { position, audio: audio?.index, subtitle: subtitle?.index ?? null, encode }
}
export function conversionArgs(input, folder, info, selection, encoder = 'cpu') {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-threads', '4', '-readrate', '1', '-readrate_initial_burst', '16', '-rw_timeout', '20000000', '-protocol_whitelist', 'http,tcp', '-format_whitelist', 'matroska,webm,mov,mpegts', '-probesize', '10000000', '-analyzeduration', '5000000']
  if (selection.position > 0) args.push('-ss', String(selection.position))
  args.push('-i', input, '-t', String(info.duration - selection.position))
  if (selection.subtitle !== null) args.push('-filter_complex_threads', '4', '-filter_complex', `[0:${info.video.index}][0:${selection.subtitle}]overlay=eof_action=pass:shortest=0,scale=w=min(1920\\,iw):h=-2,format=yuv420p[v]`, '-map', '[v]')
  else { args.push('-map', `0:${info.video.index}`); if (selection.encode) args.push('-vf', 'scale=w=min(1920\\,iw):h=-2,format=yuv420p') }
  if (selection.audio !== undefined) args.push('-map', `0:${selection.audio}`)
  if (!selection.encode) args.push('-c:v', 'copy')
  else {
    if (encoder === 'nvidia') args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'hq', '-rc', 'vbr', '-cq', '20', '-b:v', '0')
    else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-threads', '8')
    args.push('-maxrate', '12M', '-bufsize', '24M', '-g', '48', '-force_key_frames', 'expr:gte(t,n_forced*2)')
  }
  args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '2048', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '60', '-hls_delete_threshold', '6', '-hls_flags', 'independent_segments+temp_file+delete_segments', '-hls_segment_filename', `${folder}/segment%06d.ts`, `${folder}/index.m3u8`)
  return args
}
