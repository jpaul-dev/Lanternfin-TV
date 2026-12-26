// Read-only adapter. Keep the original SkipDB dump intact, never add
// household records or export a derived timing database. See SKIPDB.md.
import { readFile, writeFile, mkdir, rename, unlink, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { seriesImdb } from './wikidata.mjs'
import { randomUUID } from 'node:crypto'

const maximum = 160 * 1024 * 1024
const source = 'https://github.com/SkipDB-TV/skipdb/releases/latest/download/skipdb-dump.json'
const fileName = 'skipdb-dump.json'
const integer = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max
const imdbId = id => typeof id === 'string' && /^tt\d{5,12}$/.test(id)
function parse(bytes) {
  if (!bytes.length || bytes.length > maximum) throw Error('Invalid dump size.')
  const data = JSON.parse(bytes.toString('utf8'))
  if (data.license !== 'ODbL 1.0 + Service Provider Reciprocity' || data.license_url !== 'https://skipdb.tv/license' ||
      !Array.isArray(data.segments) || data.count !== data.segments.length || !data.count ||
      !Number.isFinite(Date.parse(data.generated_at))) throw Error('Unexpected SkipDB format or license. Review the publisher’s terms before updating.')
  return data
}
export function introIndex(bytes) {
  const data = parse(bytes)
  const entries = new Map()
  let count = 0
  for (const r of data.segments) {
    if (r?.media_type !== 'series' || r.status !== 'approved' || r.segment_type !== 'intro' ||
        !imdbId(r.imdb_id) || !integer(r.season,10000) || !integer(r.episode,100000) ||
        !integer(r.start_ms,3600000) || !integer(r.end_ms,3900000) ||
        r.end_ms - r.start_ms < 2000 || r.end_ms - r.start_ms > 300000 ||
        (r.duration_ms != null && (!integer(r.duration_ms,86400000) || r.duration_ms <= r.end_ms))) continue
    const key = r.imdb_id + '/' + r.season + '/' + r.episode
    if (!entries.has(key)) entries.set(key,[])
    entries.get(key).push({ start:r.start_ms/1000, end:r.end_ms/1000, duration:r.duration_ms == null ? null : r.duration_ms/1000 })
    count++
  }
  if (!count) throw Error('No usable approved series intros.')
  const status = {available:true,generated:new Date(data.generated_at).toISOString(),count,episodes:entries.size}
  return {status, lookup({id,season,episode}) {
    if (!imdbId(id) || !integer(season,10000) || !integer(episode,100000)) return []
    const choices = entries.get(id + '/' + season + '/' + episode) || []
    return choices.length <= 32 ? choices : []
  }}
}

async function readDump(path) {
  if ((await stat(path)).size > maximum) throw Error('File too large.')
  return readFile(path)
}
async function download() {
  const response = await fetch(source,{signal:AbortSignal.timeout(120000)})
  if (!response.ok || !response.url.startsWith('https://')) throw Error('SkipDB download failed.')
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > maximum) throw Error('File too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function installDump(directory, input) {
  const bytes = input === '--update' ? await download() : await readDump(resolve(input))
  const { status } = introIndex(bytes)
  const target = resolve(directory,fileName)
  await mkdir(directory,{recursive:true,mode:0o700})
  const previous = await readDump(target).catch(e => { if (e.code !== 'ENOENT') throw e })
  if (previous && Date.parse(parse(previous).generated_at) > Date.parse(status.generated)) throw Error('The installed dump is newer.')
  if (!previous?.equals(bytes)) {
    const temporary = target + '.' + randomUUID()
    try {
      await writeFile(temporary,bytes,{flag:'wx',mode:0o600})
      await rename(temporary,target)
    } finally { await unlink(temporary).catch(()=>{}) }
  }
  return status
}

// Parse the dump off the HTTP thread, only when episode support is needed.
// A replacement is picked up on the next query without restarting Home.
export function skipLookup(directory) {
  const path = resolve(directory,fileName)
  let worker, next = 0
  const pending = new Map()
  function close() {
    const old = worker
    worker = undefined
    for (const done of pending.values()) done({available:false})
    pending.clear()
    if (old) void old.terminate()
  }
  async function query(input) {
    if (!worker) {
      const job = worker = new Worker(new URL(import.meta.url),{workerData:{skipFile:path}})
      job.on('message', ({key,result})=>{
        if (job !== worker) return
        pending.get(key)?.(result)
        pending.delete(key)
      })
      job.on('error',()=>{ if (job === worker) close() })
      job.on('exit',()=>{ if (job === worker) close() })
      job.unref()
    }
    if (pending.size >= 64) return {available:false}
    const key = ++next
    return new Promise(done=>{
      pending.set(key,done)
      worker.postMessage({key,input:{id:input?.id,season:input?.season,episode:input?.episode,
        name:typeof input?.name === 'string' && input.name.length <= 350 ? input.name : '',
        year:typeof input?.year === 'string' && input.year.length <= 4 ? input.year : ''}})
    })
  }
  return {query,close}
}
if (!isMainThread && workerData?.skipFile) {
  let current, stamp, loading, wiki
  async function refresh() {
    const file = workerData.skipFile
    const info = await stat(file)
    const version = info.mtimeMs + '/' + info.size
    if (version !== stamp) {
      current = introIndex(await readDump(file))
      stamp = version
    }
  }
  parentPort.on('message', async ({key,input})=>{
    try {
      loading ??= refresh().finally(()=>{ loading = null })
      await loading
      let resolved
      if (!input.id && input.name) {
        try {
          wiki ??= new DatabaseSync(resolve(workerData.skipFile,'..','wikidata.sqlite'),{readOnly:true})
          resolved = seriesImdb(wiki,input.name,input.year)
        } catch { /* Optional snapshot absent or not upgraded yet. */ }
      }
      const id = input.id || resolved
      parentPort.postMessage({key,result:{...current.status,resolved,segments:current.lookup({...input,id})}})
    } catch { parentPort.postMessage({key,result:{available:false}}) }
  })
} else if (isMainThread && process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (!process.argv[2]) throw Error('Choose the official skipdb-dump.json or pass --update.')
    const result = await installDump(resolve(process.env.LANTERNFIN_HOME_DATA || resolve(homedir(),'.lanternfin','home')),process.argv[2])
    console.log('SkipDB ·', result.generated, '·', result.episodes, 'episodes with approved intro candidates.')
    console.log('https://skipdb.tv/data · ODbL 1.0 + Service Provider Reciprocity · https://skipdb.tv/license')
  } catch(error) {
    console.error(error instanceof SyntaxError ? 'The download is not valid JSON.' : error.message)
    process.exitCode = 1
  }
}
