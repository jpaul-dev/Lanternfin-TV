import { parentPort, workerData } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { upstream } from './relay.mjs'
import { parseM3U } from '../src/scripts/lib/m3u-parser.ts'
import { markedAdult } from "../shared/content-rating.mjs"
import { coverage, fields, createTerms, indexFeatures, descriptiveFields, markedYear, recommend, titleFromProvider, countWikidata } from './catalog-ranking.mjs'
import { openWikidata, snapshotState, matcher, providerOnly } from './wikidata.mjs'

const db = new DatabaseSync(workerData.file)
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS editions(source TEXT PRIMARY KEY, version INTEGER, indexed INTEGER, summary TEXT);
  CREATE TABLE IF NOT EXISTS titles(source TEXT, kind TEXT, id TEXT, data TEXT, PRIMARY KEY(source,kind,id));
  CREATE TABLE IF NOT EXISTS details(source TEXT, kind TEXT, id TEXT, name TEXT, data TEXT, PRIMARY KEY(source,kind,id));`)
const jobs = new Map(), failures = new Map()
createTerms(db)
const insertTerm = db.prepare('INSERT INTO catalog_terms VALUES(?,?,?,?)')
if (db.prepare('PRAGMA user_version').get().user_version < 1) {
  // Upgrade an existing coverage snapshot from disk even when the provider is offline.
  db.exec('BEGIN')
  try {
    const update = db.prepare('UPDATE titles SET data=? WHERE rowid=?')
    for (const existing of db.prepare('SELECT source,summary FROM editions').all()) {
      const stats = JSON.parse(existing.summary)
      for (const kind of Object.keys(stats)) stats[kind].yearFromTitle = 0
      for (const row of db.prepare('SELECT rowid,data FROM titles WHERE source=? ORDER BY rowid').iterate(existing.source)) {
        const t = JSON.parse(row.data)
        if (t.id.length === 64 && t.year && !t.yearFromTitle) {
          // Older playlist snapshots inferred a year even from unmarked numeric titles.
          const year = markedYear(t.name)
          if (!year) stats[t.kind].year--
          t.year = year
          t.yearFromTitle = Boolean(year)
          update.run(JSON.stringify(t),row.rowid)
        }
        if (!t.year && markedYear(t.name)) {
          t.year = markedYear(t.name)
          t.yearFromTitle = true
          stats[t.kind].year++
          update.run(JSON.stringify(t),row.rowid)
        }
        if (t.yearFromTitle) stats[t.kind].yearFromTitle++
        indexFeatures(insertTerm,existing.source,t)
      }
      db.prepare('UPDATE editions SET summary=? WHERE source=?').run(JSON.stringify(stats),existing.source)
    }
    db.exec('PRAGMA user_version=1; COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
const edition = source => db.prepare('SELECT version,indexed,summary FROM editions WHERE source=?').get(source)
const wiki = openWikidata(workerData.wikidataFile)
const match = matcher(wiki)
db.exec('CREATE TABLE IF NOT EXISTS wikidata_editions(source TEXT PRIMARY KEY, snapshot INTEGER, cursor INTEGER)')
const checkpoint = db.prepare('INSERT OR REPLACE INTO wikidata_editions VALUES(?,?,?)')
const writeTitle = db.prepare('UPDATE titles SET data=? WHERE source=? AND kind=? AND id=?')
const writeStats = db.prepare('UPDATE editions SET summary=? WHERE source=?')
const removeTerm = db.prepare('DELETE FROM catalog_terms WHERE source=? AND kind=? AND term=? AND id=?')

function replaceTitle(key,before,title,stats) {
  const counts = stats[title.kind]
  for (const field of fields) counts[field] += Number(Boolean(title[field]?.length))-Number(Boolean(before[field]?.length))
  counts.yearFromTitle += Number(Boolean(title.yearFromTitle))-Number(Boolean(before.yearFromTitle))
  countWikidata(counts,before,-1)
  countWikidata(counts,title,1)
  indexFeatures(removeTerm,key,before)
  indexFeatures(insertTerm,key,title)
  writeTitle.run(JSON.stringify(title),key,title.kind,title.id)
}

// Pin a single committed export while updating a batch of titles, including its checkpoint.
function withSnapshot(work) {
  wiki.exec('BEGIN')
  try { return work(snapshotState(wiki).snapshot) }
  finally { wiki.exec('ROLLBACK') }
}
function applyBatch() {
  return withSnapshot(stamp=>{
    if (!stamp) return false
    const source = db.prepare(`SELECT e.source,e.summary,CASE WHEN w.snapshot=? THEN w.cursor ELSE 0 END AS cursor
      FROM editions e LEFT JOIN wikidata_editions w USING(source)
      WHERE w.snapshot IS NULL OR w.snapshot<>? OR w.cursor>=0 LIMIT 1`).get(stamp,stamp)
    if (!source) return false
    const rows = db.prepare('SELECT rowid,data FROM titles NOT INDEXED WHERE rowid>? AND source=? ORDER BY rowid LIMIT 400').all(source.cursor,source.source)
    const stats = JSON.parse(source.summary)
    db.exec('BEGIN')
    try {
      for (const row of rows) {
        const before = JSON.parse(row.data), title = providerOnly({...before})
        match(title)
        if (JSON.stringify(title.wikidata) !== JSON.stringify(before.wikidata) ||
            title.wikidata?.fields.some(field=>JSON.stringify(title[field]) !== JSON.stringify(before[field]))) {
          replaceTitle(source.source,before,title,stats)
        }
      }
      writeStats.run(JSON.stringify(stats),source.source)
      checkpoint.run(source.source,stamp,rows.length === 400 ? rows.at(-1).rowid : -1)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return true
  })
}
let applying = false
function scheduleMatches() {
  if (applying) return
  applying = true
  function step() {
    try { if (applyBatch()) { setImmediate(step); return } }
    catch { console.warn('Local Wikidata matching paused. Home will retry.') }
    applying = false
  }
  setImmediate(step)
}
scheduleMatches()
async function providerText(url, signal) {
  const { response } = await upstream(url, {signal}, 0, workerData.blocked)
  try {
    if (response.statusCode !== 200) throw Error('Provider request failed')
    const encoding = response.headers['content-encoding']
    const decode = {gzip:createGunzip,deflate:createInflate,br:createBrotliDecompress}[encoding]
    if (encoding && encoding !== 'identity' && !decode) throw Error('Unsupported encoding')
    const stream = decode ? response.pipe(decode()) : response
    if (decode) response.on('error', error => stream.destroy(error))
    let bytes = 0
    const chunks = []
    for await (const chunk of stream) {
      bytes += chunk.length
      if (bytes > 96 * 1024 * 1024) { stream.destroy(); throw Error('Catalog too large') }
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,'')
  } finally { response.destroy() }
}
async function xtreamList(account, action, keys, signal) {
  const url = new URL(account.serverUrl.replace(/\/+$/, '') + '/player_api.php')
  url.search = new URLSearchParams({username:account.username,password:account.password,action}).toString()
  const data = JSON.parse(await providerText(url.href,signal))
  if (Array.isArray(data)) return data
  for (const k of keys) if (Array.isArray(data?.[k])) return data[k]
  throw Error('Unexpected catalog format')
}
async function providerCatalog(source, signal) {
  if (source.type === 'm3u') {
    const raw = await providerText(source.url, signal)
    if (!/^\s*#EXTM3U\b/i.test(raw) && !/^#EXTINF:/m.test(raw)) throw Error('Invalid playlist')
    const titles = new Map()
    for (const e of parseM3U(raw).entries) {
      const type = e.tvgType?.toLowerCase(), path = e.url.split(/[?#]/)[0]
      const kind = /^(movie|vod)$/.test(type) || /\/movie\//i.test(path) ? 'vod' :
        /^(series|episode)$/.test(type) || /\/series\//i.test(path) ? 'episode' : null
      if (!kind || !e.name) continue
      const id = createHash('sha256').update(e.url).digest('hex')
      titles.set(kind+'/'+id,{kind,id,name:e.name.slice(0,200),...descriptiveFields(e.metadata || {},e.name),
        categories:e.categories,categoryIds:[]})
    }
    return [...titles.values()]
  }
  for (const account of [source,...(source.mirrors || [])]) {
    try {
      const titles = new Map()
      for (const [kind,action] of [['vod','get_vod_streams'],['series','get_series']]) {
        const cats = await xtreamList(account,'get_'+kind+'_categories',['categories'],signal)
        const map = new Map(cats.filter(x=>x?.category_id != null).map(x=>[String(x.category_id),String(x.category_name || '').trim().slice(0,200)]))
        map.adultIds = new Set(cats.filter(c => markedAdult(c)).map(c => String(c.category_id)))
        const rows = await xtreamList(account,action,['streams','movies','series','results'],signal)
        for (const row of rows) {
          const t = titleFromProvider(kind,row,map)
          if (t) titles.set(kind+'/'+t.id,t)
        }
      }
      return [...titles.values()]
    } catch { if (signal.aborted) break }
  }
  throw Error('Catalog unavailable')
}
function save(key,version,titles,stamp) {
  const detailRows = new Map(db.prepare('SELECT * FROM details WHERE source=?').all(key).map(r=>[r.kind+'/'+r.id,r]))
  const insert = db.prepare('INSERT INTO titles VALUES(?,?,?,?)')
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM catalog_terms WHERE source=?').run(key)
    db.prepare('DELETE FROM titles WHERE source=?').run(key)
    db.prepare('DELETE FROM details WHERE source=?').run(key)
    const keep = db.prepare('INSERT INTO details VALUES(?,?,?,?,?)')
    for (const t of titles) {
      const detail = detailRows.get(t.kind+'/'+t.id)
      if (detail && detail.name === t.name) {
        keep.run(key,t.kind,t.id,t.name,detail.data)
        Object.assign(t,JSON.parse(detail.data))
      }
      if (stamp) match(t)
      insert.run(key,t.kind,t.id,JSON.stringify(t))
      indexFeatures(insertTerm,key,t)
    }
    db.prepare('INSERT OR REPLACE INTO editions VALUES(?,?,?,?)').run(key,version,Date.now(),JSON.stringify(coverage(titles)))
    checkpoint.run(key,stamp,-1)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
function refresh({key,source,version},force) {
  const old = edition(key), job = jobs.get(key), now = Date.now()
  if (job && job.version === version) return
  if (job) job.controller.abort()
  if (old?.version === version && now-old.indexed < (force ? 30000 : 86400000)) return
  const failure = failures.get(key)
  if (failure?.version === version && now-failure.time < (force ? 5000 : 300000)) return
  const controller = new AbortController()
  const queuedDetails = new Map()
  jobs.set(key,{version,controller,queuedDetails})
  const deadline = setTimeout(()=>controller.abort(),120000)
  void providerCatalog(source,controller.signal).then(titles=>{
    if (controller.signal.aborted) throw Error('Refresh canceled')
    withSnapshot(stamp=>save(key,version,titles,stamp))
    for (const detail of queuedDetails.values()) addDetail(detail)
    failures.delete(key)
  }).catch(()=>{ if (jobs.get(key)?.controller === controller) failures.set(key,{version,time:Date.now()}) })
    .finally(()=>{clearTimeout(deadline); if (jobs.get(key)?.controller === controller) jobs.delete(key)})
}
function drop(key) {
  jobs.get(key)?.controller.abort()
  jobs.delete(key); failures.delete(key)
  db.exec('BEGIN')
  try {
    for (const table of ['catalog_terms','titles','details','editions','wikidata_editions']) db.prepare('DELETE FROM '+table+' WHERE source=?').run(key)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
function addDetail({key,kind,id,info}) {
  const row = db.prepare('SELECT data FROM titles WHERE source=? AND kind=? AND id=?').get(key,kind,id)
  if (!row) return
  const before=JSON.parse(row.data), title=providerOnly({...before}), incoming=titleFromProvider(kind,{...info,id,name:title.name})
  if (!incoming) return
  const extra = db.prepare('SELECT data FROM details WHERE source=? AND kind=? AND id=?').get(key,kind,id)
  const patch=extra ? JSON.parse(extra.data) : {}, stats=JSON.parse(edition(key).summary)
  let changed=false
  for (const field of fields) {
    if (field === 'year' && incoming.year && !incoming.yearFromTitle && title.yearFromTitle) {
      patch.yearFromTitle = title.yearFromTitle = false
      patch.year = incoming.year
      changed = true
    }
    if (field === 'year' && incoming.yearFromTitle) continue
    if (!incoming[field]?.length || JSON.stringify(incoming[field]) === JSON.stringify(title[field])) continue
    title[field]=patch[field]=incoming[field]; changed=true
  }
  if (!changed) return
  withSnapshot(stamp=>{ if (stamp) match(title) })
  db.exec('BEGIN')
  try {
    replaceTitle(key,before,title,stats)
    db.prepare('INSERT OR REPLACE INTO details VALUES(?,?,?,?,?)').run(key,kind,id,title.name,JSON.stringify(patch))
    writeStats.run(JSON.stringify(stats),key)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
function handle(msg) {
  const {key,action}=msg
  scheduleMatches()
  if (action === 'wikidata') return {}
  if (action === 'drop') { drop(key); return {} }
  if (action === 'detail') {
    refresh(msg,false)
    const pending = jobs.get(key)?.queuedDetails
    if (pending && pending.size < 250) pending.set(msg.kind+'/'+msg.id,msg)
    addDetail(msg)
    return {}
  }
  refresh(msg,msg.force)
  const old=edition(key)
  const result={indexed:old?.indexed || null,refreshing:jobs.has(key),failed:failures.has(key),type:msg.source.type}
  if (action === 'coverage') {
    const {snapshot,state,retry} = snapshotState(wiki)
    const local = db.prepare('SELECT snapshot,cursor FROM wikidata_editions WHERE source=?').get(key)
    return {...result,coverage:old ? JSON.parse(old.summary) : null,wikidata:{snapshot,state,retry,
      matching:Boolean(old && snapshot && (local?.snapshot !== snapshot || local.cursor !== -1))}}
  }
  if (!old || !msg.history.length || msg.source.type !== 'xtream') return {...result,seed:null,items:[],empty:'no-history'}
  return {...result,...recommend(db,key,JSON.parse(old.summary),msg.history,msg.hidden)}
}
parentPort.on('message',({request,msg})=>{
  try { parentPort.postMessage({request,value:handle(msg)}) }
  catch { parentPort.postMessage({request,error:true}) }
})
