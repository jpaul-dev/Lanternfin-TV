import { createServer } from 'node:http'
import relay from './index'

const env = { TVDB_API_KEY: process.env.TVDB_API_KEY || '' }
if (!env.TVDB_API_KEY) throw new Error('Set TVDB_API_KEY to your own TheTVDB project key before starting the optional metadata relay.')
const port = Number(process.env.LANTERNFIN_METADATA_PORT || 47821)
const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'OPTIONS') { res.writeHead(405).end(); return }
    const request = new Request('http://localhost' + (req.url || '/'), { method: req.method })
    const result = await relay.fetch(request, env, req.socket.remoteAddress || 'local')
    res.writeHead(result.status, Object.fromEntries(result.headers))
    res.end(await result.text())
  } catch { res.writeHead(500).end('Metadata temporarily unavailable') }
})
server.listen(port, '127.0.0.1', () => console.log(`Metadata relay listening on http://127.0.0.1:${port}`))
