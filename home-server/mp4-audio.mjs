// A progressive MP4 can keep its native decoder and byte-range seeking even in
// browsers without audioTracks. Hide the other audio track boxes in the movie
// header. Sample data, subtitles, video and every byte offset stay in place.
import { Transform } from 'node:stream'
import { upstream } from './relay.mjs'

const invalid = () => new Error('Track selection is unavailable for this file.')
function header(bytes, at) {
  if (at + 8 > bytes.length) throw invalid()
  const type = bytes.toString('latin1', at + 4, at + 8)
  const short = bytes.readUInt32BE(at)
  const length = short === 1 ? 16 : 8
  const size = short === 1 ? Number(bytes.readBigUInt64BE(at + 8)) : short
  if (!Number.isSafeInteger(size) || size < length) throw invalid()
  return { type, size, data: at + length, at, end: at + size }
}
function children(bytes, parent) {
  const list = []
  for (let at = parent.data; at < parent.end;) {
    const box = header(bytes, at)
    if (box.end > parent.end || list.length >= 256) throw invalid()
    list.push(box)
    at = box.end
  }
  return list
}
function audioBoxes(bytes, offset) {
  const movie = header(bytes, 0)
  const boxes = children(bytes, movie)
  if (movie.type !== 'moov' || movie.end !== bytes.length || boxes.some(b => b.type === 'mvex')) throw invalid()
  const tracks = []
  for (const trak of boxes.filter(b => b.type === 'trak')) {
    const parts = children(bytes, trak)
    const mdia = parts.find(b => b.type === 'mdia')
    const tkhd = parts.find(b => b.type === 'tkhd')
    if (!mdia || !tkhd) throw invalid()
    const handler = children(bytes, mdia).find(b => b.type === 'hdlr')
    if (!handler || handler.data + 12 > handler.end) throw invalid()
    if (bytes.toString('latin1', handler.data + 8, handler.data + 12) !== 'soun') continue
    const version = bytes[tkhd.data]
    const idOffset = tkhd.data + (version === 1 ? 20 : 12)
    if (version > 1 || idOffset + 4 > tkhd.end) throw invalid()
    const id = bytes.readUInt32BE(idOffset)
    if (!id || tracks.some(track => track.id === id)) throw invalid()
    tracks.push({ id, typeAt: offset + trak.at + 4, flagAt: offset + tkhd.data + 3, flag: bytes[tkhd.data + 3] })
  }
  return tracks
}

export async function readAudioLayout(media, blocked) {
  const signal = AbortSignal.timeout(10000)
  let total, validator
  async function range(at, length) {
    const end = Math.min(at + length, total ?? Infinity) - 1
    const { response } = await upstream(media.url, { signal, headers: { ...media.headers, range: 'bytes=' + at + '-' + end } }, 0, blocked)
    try {
      const r = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range'])
      const tag = response.headers.etag || response.headers['last-modified']
      if (response.statusCode !== 206 || !r || +r[1] !== at || +r[2] !== end || !Number.isSafeInteger(+r[3]) || (total && total !== +r[3]) || (validator && validator !== tag) || response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') throw invalid()
      total = +r[3]; validator = tag
      const chunks = []
      let bytes = 0
      for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > length) throw invalid()
        chunks.push(chunk)
      }
      if (bytes !== end - at + 1) throw invalid()
      return Buffer.concat(chunks)
    } finally { response.destroy() }
  }
  let at = 0
  for (let count = 0; count < 64 && at < (total ?? Infinity); count++) {
    const box = header(await range(at, 16), 0)
    if (at + box.size > total) throw invalid()
    if (box.type === 'moov') {
      if (box.size > 16 * 1024 * 1024) throw invalid()
      return { tracks: audioBoxes(await range(at, box.size), at), total, validator }
    }
    at += box.size
  }
  throw invalid()
}

export function audioFilter(layout, id, response) {
  if (!layout.tracks.some(t => t.id === id)) throw invalid()
  const ranged = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers['content-range'])
  const tag = response.headers.etag || response.headers['last-modified']
  if (response.statusCode === 206 ? !ranged || +ranged[2] !== layout.total : response.statusCode !== 200 || Number(response.headers['content-length']) !== layout.total) throw invalid()
  if (layout.validator && tag !== layout.validator || response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') throw invalid()
  const patches = layout.tracks.map(track => track.id === id
    ? { at: track.flagAt, bytes: Buffer.from([track.flag | 3]) }
    : { at: track.typeAt, bytes: Buffer.from('free') })
  let position = ranged ? +ranged[1] : 0
  return new Transform({ transform(chunk, _encoding, done) {
    for (const patch of patches) {
      const start = Math.max(position, patch.at), end = Math.min(position + chunk.length, patch.at + patch.bytes.length)
      if (start < end) patch.bytes.copy(chunk, start - position, start - patch.at, end - patch.at)
    }
    position += chunk.length
    done(null, chunk)
  } })
}
