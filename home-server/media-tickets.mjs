import { randomBytes, createHmac } from 'node:crypto'
import { readAudioLayout, audioFilter } from './mp4-audio.mjs'
import { mediaRequest, mediaPath, relay } from './relay.mjs'

// Native media processes can issue range and playlist requests without browser
// cookies. Each grant names one title and the children found in its playlists.
export class MediaTickets {
  grants = new Map()
  layoutReads = 0
  constructor(authorize) { this.authorize = authorize }
  issue(path, token, screenOrigin) {
    const media = mediaRequest(path)
    const now = Date.now()
    for (const [id, grant] of this.grants) if (grant.expires < now || !this.authorize(grant.token)) this.grants.delete(id)
    if (this.grants.size >= 128) throw new Error('Too many active media sessions.')
    const id = randomBytes(24).toString('hex')
    const grant = { id, token, context: media.context, children: new Map(), screenOrigin,
      expires: now + (screenOrigin ? 120000 : 4 * 3600000), deadline: screenOrigin ? now + 8 * 3600000 : Infinity }
    this.grants.set(id, grant)
    grant.root = this.address(grant, media.url)
    grant.media = media
    return { id, url: grant.root }
  }
  address(grant, raw) {
    const url = new URL(raw)
    const key = createHmac('sha256',grant.id).update(url.href).digest('hex').slice(0,32)
    if (!grant.children.has(key) && grant.children.size >= 32768) grant.children.delete(grant.children.keys().next().value)
    grant.children.set(key,url.href)
    const ext = /\.([a-z0-9]{1,6})$/i.exec(url.pathname)?.[1] || 'media'
    return `/_home/${grant.screenOrigin ? 'screen' : 'play'}/${grant.id}/${key}.${ext}`
  }
  owned(id, token) {
    const grant = this.grants.get(id)
    if (!grant || grant.token !== token || grant.expires < Date.now() || !this.authorize(token)) throw new Error('Expired playback session.')
    return grant
  }
  async audioAddress(grant, track, blocked) {
    if (!Number.isSafeInteger(track) || !grant.info?.audio.some(a => a.trackId === track) || grant.info.container !== 'MP4') throw new Error('Unknown audio track.')
    if (!grant.layout && !grant.layoutTask) {
      if (this.layoutReads >= 2) throw new Error('Home is busy reading file tracks.')
      this.layoutReads++
      grant.layoutTask = readAudioLayout(grant.media, blocked)
        .then(layout => { grant.layout = layout })
        .finally(() => { delete grant.layoutTask; this.layoutReads-- })
    }
    await grant.layoutTask
    const layout = grant.layout
    if (!layout.tracks.some(t => t.id === track)) throw new Error('Track is unavailable.')
    return grant.root.replace(/\.[a-z0-9]+$/i, '.a' + track + '.mp4')
  }
  release(id, token) {
    const grant = this.grants.get(id)
    if (grant && grant.token === token) { this.grants.delete(id); return grant }
  }
  forScreen(id, token, origin, track) {
    const source = this.owned(id, token)
    if (source.screenOrigin || /\.mpd(?:$|[?#])/i.test(source.media.url)) throw new Error('Unsupported screen source.')
    if (track != null && (!Number.isSafeInteger(track) || !source.layout?.tracks.some(t => t.id === track))) throw new Error('Unknown audio track.')
    const result = this.issue(mediaPath(source.media.url, source.context), token, origin)
    if (track != null) {
      this.grants.get(result.id).layout = source.layout
      result.url = result.url.replace(/\.[a-z0-9]+$/i, '.a' + track + '.mp4')
    }
    return { id: result.id, url: origin + result.url }
  }
  async serve(req, res, pathname, blocked, screenOrigin) {
    const match = /^\/_home\/(?:play|screen)\/([a-f0-9]{48})\/([a-f0-9]{32})(?:\.a(\d{1,10}))?\.[a-z0-9]{1,6}$/i.exec(pathname)
    const grant = match && this.grants.get(match[1])
    const raw = grant?.children.get(match[2])
    const audio = match?.[3] ? Number(match[3]) : null
    const rootKey = grant?.root.split('/').pop().split('.')[0]
    const allowedAudio = audio === null || match[2] === rootKey && grant.layout?.tracks.some(t => t.id === audio)
    if (!raw || grant.screenOrigin !== screenOrigin || !allowedAudio || grant.expires < Date.now() || !this.authorize(grant.token) ||
        !(screenOrigin ? ['GET','HEAD','OPTIONS'] : ['GET','HEAD']).includes(req.method)) {
      res.writeHead(screenOrigin ? 404 : 403); res.end(); return
    }
    if (screenOrigin) {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept')
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
    }
    grant.expires = Math.min(grant.deadline, Date.now() + 4 * 3600000)
    let target = raw
    // Low-latency HLS players request a particular update to a playlist.
    // Keep the stored provider URL, including its signed query, intact.
    if (req.url.includes('?') && /\.m3u8(?:[?#]|$)/i.test(raw)) {
      const request = new URL(req.url, 'http://home').searchParams
      const directives = new URLSearchParams()
      for (const key of ['_HLS_msn', '_HLS_part', '_HLS_skip']) {
        const value = request.get(key)
        if (value && (key === '_HLS_skip' ? /^(YES|v2)$/ : /^\d{1,20}$/).test(value)) directives.set(key,value)
      }
      if (directives.size) {
        const url = new URL(raw)
        const parts = url.search.slice(1).split('&').filter(item => item && !directives.has(item.split('=')[0]))
        url.search = parts.concat(directives.toString()).join('&')
        target = url.href
      }
    }
    const { headers } = mediaRequest(mediaPath(target,grant.context))
    // A playlist has to be rewritten in full. Segments and progressive video
    // keep the native player's byte ranges for seeking.
    if (req.headers.range && !/\.m3u8(?:[?#]|$)/i.test(raw)) headers.range = req.headers.range
    await relay(req,res,target,{ method:req.method, headers },true,blocked,grant.context,child => this.address(grant,child), audio === null ? undefined : response => audioFilter(grant.layout, audio, response), !!screenOrigin)
  }
}
