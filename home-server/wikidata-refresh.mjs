import { Readable } from 'node:stream'
import { createInterface } from 'node:readline'
import { parentPort, workerData } from 'node:worker_threads'
import { normalizeTitle, openWikidata, snapshotState, week } from './wikidata.mjs'

const endpoint = 'https://qlever.dev/api/wikidata'
const prefixes = 'PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>'
const roots = {vod:'Q11424',series:'Q5398426'}
const properties = {genre:'P136',director:'P57',cast:'P161'}
const limits = {genre:12,director:6,cast:12}
const end = '<http://www.wikidata.org/entity/ZLanternfinEnd>'

function exportQuery(kind, field) {
  const member = '?item wdt:P31/wdt:P279* wd:' + roots[kind]
  const date = kind === 'series' ? '(wdt:P577|wdt:P580)' : 'wdt:P577'
  // URI-encoding also protects tabs, quotes, and newlines in original-language titles during TSV export.
  const columns = field === 'titles' ? '?item (ENCODE_FOR_URI(STR(?name)) AS ?text) ?date' : '?item (ENCODE_FOR_URI(STR(?names)) AS ?text)'
  const select = field === 'titles'
    ? `{ SELECT ?item (MIN(?when) AS ?date) WHERE { ${member} ; ${date} ?when } GROUP BY ?item }
       { ?item rdfs:label ?name FILTER(LANG(?name)="en") } UNION { ?item wdt:P1476 ?name }`
    : `SELECT ?item (GROUP_CONCAT(DISTINCT ?label;SEPARATOR="|") AS ?names) WHERE {
         ${member} ; wdt:${properties[field]} ?value . ?value rdfs:label ?label FILTER(LANG(?label)="en")
       } GROUP BY ?item`
  // The sorted terminal row lets us reject truncated HTTP 200 streams, even at a clean row boundary.
  return prefixes + ` SELECT ${columns} WHERE { { { ${select} } BIND(0 AS ?tail) } UNION { VALUES (?item ?tail) { (wd:ZLanternfinEnd 1) } } } ORDER BY ?tail`
}

async function readExport(kind,field,write,request) {
  const url = new URL(endpoint)
  url.searchParams.set('query',exportQuery(kind,field))
  const response = await request(url,{headers:{Accept:'text/tab-separated-values','User-Agent':'Lanternfin-Home/0.1 (https://github.com/jpaul-dev/Lanternfin-TV)'},signal:AbortSignal.timeout(10*60*1000)})
  if (!response.ok || !response.headers.get('content-type')?.includes('tab-separated-values')) {
    await response.body?.cancel()
    const retry = response.headers.get('retry-after')
    const error = Error('Wikidata export unavailable (HTTP ' + response.status + ')')
    if (retry) error.retryAt = /^\d+$/.test(retry) ? Date.now()+Number(retry)*1000 : Date.parse(retry)
    throw error
  }
  let header = false, complete = false, count = 0
  const stream = Readable.fromWeb(response.body)
  const lines = createInterface({input:stream,crlfDelay:Infinity})
  try {
    for await (const line of lines) {
      if (!header) {
        if (line !== (field === 'titles' ? '?item\t?text\t?date' : '?item\t?text')) throw Error('Unexpected Wikidata export columns')
        header = true
        continue
      }
      if (!line) continue
      const [iri,...cells] = line.split('\t')
      if (complete) throw Error('Unexpected data after Wikidata export')
      if (iri === end) {complete = true; continue}
      const item = iri.match(/^<http:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)>$/)?.[1]
      if (!item || cells.length !== (field === 'titles' ? 2 : 1)) throw Error('Malformed Wikidata row')
      const value = decodeURIComponent(JSON.parse(cells[0]))
      if (field === 'titles') {
        const year = cells[1].match(/^\+?((?:18|19|20)\d{2})-/)?.[1]
        const name = normalizeTitle(value)
        if (year && name && name.length <= 300) {write.run(kind,name,year,item); count++}
      } else {
        const values = value.split('|').filter(v=>v && v.length<=90).sort().slice(0,limits[field])
        if (values.length) {write.run(kind,item,JSON.stringify(values)); count++}
      }
    }
    if (!complete || !count) throw Error('Incomplete Wikidata export')
  } finally { lines.close(); stream.destroy() }
  return count
}

// This small, fixed query goes to Wikidata itself. No household input is sent.
// Consume the whole JSON document before replacing any local mappings.
export async function importSeriesIds(db, request=fetch) {
  const url = new URL('https://query.wikidata.org/sparql')
  url.searchParams.set('query','SELECT ?item ?id WHERE { ?item wdt:P31/wdt:P279* wd:Q5398426 ; wdt:P345 ?id . }')
  url.searchParams.set('format','json')
  const response = await request(url,{headers:{Accept:'application/sparql-results+json','User-Agent':'Lanternfin-Home/0.1 (https://github.com/jpaul-dev/Lanternfin-TV)'},signal:AbortSignal.timeout(85000)})
  if (!response.ok) throw Error('Wikidata ID export unavailable (HTTP ' + response.status + ')')
  const {results} = await response.json()
  if (!Array.isArray(results?.bindings)) throw Error('Malformed Wikidata ID export')
  const write = db.prepare('INSERT OR IGNORE INTO wd_imdb VALUES(?,?)')
  let count = 0
  db.exec('DELETE FROM wd_imdb')
  for (const row of results.bindings) {
    const item = row.item?.value?.match(/^http:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/)?.[1]
    const id = row.id?.value
    if (item && /^tt\d{5,12}$/.test(id)) count += write.run(item,id).changes
  }
  if (!count) throw Error('Empty Wikidata ID export')
  return count
}

export async function refreshWikidata(file, {request=fetch, progress=()=>{}}={}) {
  const db = openWikidata(file)
  try {
    const now = Date.now(), previous = snapshotState(db)
    // Upgrade existing installations without re-fetching every film and credit.
    const fresh = previous.snapshot > now-week
    if (previous.retry > now || (fresh && db.prepare('SELECT 1 FROM wd_imdb LIMIT 1').get())) return false
    // Also stops a second Home process or a manual check from starting the same download.
    const lease = db.prepare("UPDATE wd_state SET attempted=?,state='updating',retry=? WHERE id=1 AND attempted=? AND retry<=?")
    if (!lease.run(now,now+2*3600000,previous.attempted,now).changes) return false
    db.exec('BEGIN IMMEDIATE')
    try {
      const ids = await importSeriesIds(db,request)
      progress('series','imdb',ids)
      if (!fresh) db.exec('DELETE FROM wd_names; DELETE FROM wd_facts')
      for (const kind of fresh ? [] : Object.keys(roots)) {
        for (const field of ['titles',...Object.keys(properties)]) {
          const write = field === 'titles' ? db.prepare('INSERT OR IGNORE INTO wd_names VALUES(?,?,?,?)')
            : db.prepare(`INSERT INTO wd_facts(kind,item,${field}) VALUES(?,?,?) ON CONFLICT(kind,item) DO UPDATE SET ${field}=excluded.${field}`)
          const count = await readExport(kind,field,write,request)
          progress(kind,field,count)
        }
      }
      db.prepare("UPDATE wd_state SET snapshot=?,state='ready',retry=0 WHERE id=1").run(fresh ? previous.snapshot : Date.now())
      db.exec('COMMIT')
      return true
    } catch (error) {
      db.exec('ROLLBACK')
      db.prepare("UPDATE wd_state SET state='failed',retry=? WHERE id=1").run(Math.max(Date.now()+6*3600000,error.retryAt || 0))
      throw error
    }
  } finally { db.close() }
}

if (workerData?.wikidataFile) {
  try {
    if (await refreshWikidata(workerData.wikidataFile)) parentPort.postMessage('ready')
  } catch (error) { console.warn('Weekly Wikidata refresh:',error.message) }
}
