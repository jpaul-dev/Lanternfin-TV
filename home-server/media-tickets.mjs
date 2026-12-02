import { randomBytes, createHmac } from 'node:crypto'
import { mediaRequest, mediaPath, relay } from './relay.mjs'

// Native media processes can issue range and playlist requests without browser
// cookies. Each grant names one title and the children found in its playlists.
export class MediaTickets {
  grants = new Map()
  constructor(authorize) { this.authorize = authorize }
  issue(path, token) {
    const media = mediaRequest(path)
    const now = Date.now()
    for (const [id, grant] of this.grants) if (grant.expires < now || !this.authorize(grant.token)) this.grants.delete(id)
    if (this.grants.size >= 128) throw new Error('Too many active media sessions.')
    const id = randomBytes(24).toString('hex')
    const grant = { id, token, context: media.context, children: new Map(), expires: now + 4 * 3600000 }
    this.grants.set(id, grant)
    return { id, url: this.address(grant, media.url) }
  }
  address(grant, raw) {
    const url = new URL(raw)
    const key = createHmac('sha256',grant.id).update(url.href).digest('hex').slice(0,32)
    if (!grant.children.has(key) && grant.children.size >= 32768) grant.children.delete(grant.children.keys().next().value)
    grant.children.set(key,url.href)
    const ext = /\.([a-z0-9]{1,6})$/i.exec(url.pathname)?.[1] || 'media'
    return `/_home/play/${grant.id}/${key}.${ext}`
  }
  release(id, token) { if (this.grants.get(id)?.token === token) this.grants.delete(id) }
  async serve(req, res, pathname, blocked) {
    const match = /^\/_home\/play\/([a-f0-9]{48})\/([a-f0-9]{32})\.[a-z0-9]{1,6}$/i.exec(pathname)
    const grant = match && this.grants.get(match[1])
    const raw = grant?.children.get(match[2])
    if (!raw || grant.expires < Date.now() || !this.authorize(grant.token) || !['GET','HEAD'].includes(req.method)) {
      res.writeHead(403); res.end(); return
    }
    grant.expires = Date.now() + 4 * 3600000
    const { headers } = mediaRequest(mediaPath(raw,grant.context))
    // A playlist has to be rewritten in full. Segments and progressive video
    // keep the native player's byte ranges for seeking.
    if (req.headers.range && !/\.m3u8(?:[?#]|$)/i.test(raw)) headers.range = req.headers.range
    await relay(req,res,raw,{ method:req.method, headers },true,blocked,grant.context,child => this.address(grant,child))
  }
}
