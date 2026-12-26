// Ranking uses the Home catalog and the selected viewer's local progress.
const missing = /^(?:n\/?a|none|null|undefined|unknown|not available|no (?:description|overview|plot|synopsis)(?: available)?)[.!]?$/i
function text(value, limit = 200) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const cleaned = String(value).replace(/<[^>]{1,300}>/g, ' ').replace(/\s+/g, ' ').trim()
  return missing.test(cleaned) ? '' : cleaned.slice(0, limit)
}
const fold = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').trim()
function list(value, limit) {
  const items = Array.isArray(value) ? value : text(value, 1200).split(/[,;|]/)
  return [...new Set(items.map(v => text(v?.name ?? v, 90)).filter(Boolean))].slice(0, limit)
}
const stop = new Set('about after again against along another around because before between both could during each finds first from have into last lives more most must only other over their them then there these they this through time until when where which while will with world young story life film series season episode'.split(' '))
const words = value => new Set((fold(value).match(/[\p{L}]{4,}/gu) || []).filter(w => !stop.has(w)))
const yearOf = value => text(value).match(/\b(?:18|19|20)\d{2}\b/)?.[0] || ''

export const markedYear = name => name.match(/[([]\s*((?:18|19|20)\d{2})\s*[)\]]/)?.[1] || ''
import { markedAdult } from "../shared/content-rating.mjs"

export function titleFromProvider(kind, raw, categories = new Map()) {
  if (!raw || typeof raw !== 'object') return
  const id = String((kind === 'series' ? raw.series_id : raw.stream_id) ?? raw.id ?? '')
  const name = text(raw.name || raw.title)
  if (!/^[1-9]\d{0,14}$/.test(id) || !name) return
  const ids = [...new Set([raw.category_id, ...(Array.isArray(raw.category_ids) ? raw.category_ids : [])].filter(v => v != null).map(String))]
  return {id,kind,name,...(markedAdult(raw) || ids.some(id => categories.adultIds?.has(id)) ? {isAdult:true} : {}),...descriptiveFields(raw,name), categoryIds:ids,
    categories:[...new Set([text(raw.category_name),...ids.map(id=>categories.get(id))].filter(Boolean))]}
}
export function descriptiveFields(raw,name) {
  const providedYear = [raw.year,raw.releaseDate,raw.release_date,raw.releasedate].map(yearOf).find(Boolean)
  const year = providedYear || markedYear(name)
  return { year, yearFromTitle: Boolean(year && !providedYear),
    synopsis: text(raw.plot || raw.description || raw.overview, 1600), genre: list(raw.genre || raw.genres, 12),
    director: list(raw.director, 6), cast: list(raw.cast || raw.actors, 12) }
}

export const fields = ['synopsis', 'genre', 'cast', 'director', 'year']
export function coverage(titles) {
  const summary = {}
  for (const kind of ['vod','series','episode']) {
    const group = titles.filter(t => t.kind === kind)
    summary[kind] = { total: group.length, yearFromTitle: group.filter(t=>t.yearFromTitle).length }
    for (const field of fields) summary[kind][field] = group.reduce((n,t) => n + Number(Boolean(t[field]?.length)), 0)
    for (const title of group) countWikidata(summary[kind],title,1)
  }
  return summary
}
export function countWikidata(counts,title,delta) {
  if (!title.wikidata) return
  counts.matched = (counts.matched || 0) + delta
  if (title.wikidata.fields.length) counts.enriched = (counts.enriched || 0) + delta
}
function identity(t) {
  // Strip delivery labels only. Keep a known release year to distinguish remakes.
  const name = fold(t.name).replace(/^\s*(?:\[[a-z]{2,3}\]|[a-z]{2,3}\s*[|:])\s*/i, '')
    .replace(/\b(2160p|1080p|720p|uhd|fhd|4k)\b/gi, '').replace(/[()[\]]/g, ' ').trim()
  const year = t.year || yearOf(name)
  return [t.kind, name.replace(/\b(?:18|19|20)\d{2}\s*$/, '').replace(/[^\p{L}\p{N}]+/gu,' ').trim() || name, year].join('|')
}
const keyOf = (kind,id) => kind + '/' + id
function featuresOf(t) {
  const keyed = new Map()
  function add(group,value) {
    if (value) keyed.set(group + '/' + fold(value), {group,value})
  }
  for (const group of ['genre','cast','director']) for (const value of t[group]) add(group,value)
  for (const value of t.categories) add('category',value)
  if (t.year) add('decade', t.year.slice(0,3) + '0s')
  for (const value of words(t.synopsis)) add('word',value)
  return keyed
}
// Stored on the Home computer. The composite key lets SQLite read only the
// postings for the selected title's features instead of loading every synopsis.
export function createTerms(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_terms (
    source TEXT, kind TEXT, term TEXT, id TEXT, PRIMARY KEY(source,kind,term,id)
  ) WITHOUT ROWID`)
}
export function indexFeatures(insert,source,t) {
  for (const term of featuresOf(t).keys()) insert.run(source,t.kind,term,t.id)
}

const weights = { director:6, genre:4, cast:3, word:1, category:1, decade:0.6 }
function reasons(matches) {
  const notes = []
  for (const [group,label] of [['director','Also directed by'],['genre','Both tagged'],['cast','Also features'],['word','Both descriptions mention'],['category','Both in provider category'],['decade','Both released in the']]) {
    const values = matches.filter(m => m.group === group).sort((a,b) => b.weight-a.weight || a.value.localeCompare(b.value))
    if (values.length) notes.push(label + ' ' + (group === 'word' ? '“' + values[0].value + '”' : values[0].value))
    if (notes.length === 2) break
  }
  return notes
}
export function recommend(db,source,summary,history,hidden = {}) {
  const seen = new Set(), seeds = new Map(), lookedUp = new Map()
  const excluded = {vod:new Set(hidden.vod),series:new Set(hidden.series)}
  const allowed = t => !markedAdult(t) && ![...t.categoryIds,...t.categories].some(value => excluded[t.kind]?.has(value))
  const lookup = db.prepare('SELECT data FROM titles WHERE source=? AND kind=? AND id=?')
  for (const row of history) {
    const p = row.value, kind = row.kind === 'episode' ? 'series' : 'vod'
    const id = kind === 'series' ? p.seriesId : row.id
    if (id == null) continue
    const key = keyOf(kind,id)
    if (!lookedUp.has(key)) {
      const stored = lookup.get(source,kind,String(id))
      lookedUp.set(key,stored ? JSON.parse(stored.data) : null)
    }
    const t = lookedUp.get(key)
    if (!t || !allowed(t)) continue
    if (p.completed || p.position > 0) {
      seen.add(identity(t))
      if (t.wikidata) seen.add(t.wikidata.item)
    }
    if (!p.completed && !(p.position >= 300 && p.duration > 0 && p.position / p.duration >= 0.2)) continue
    seeds.set(t,Math.max(row.changed,seeds.get(t) || 0))
  }

  const frequency = db.prepare('SELECT count(*) AS n FROM catalog_terms WHERE source=? AND kind=? AND term=?')
  // Cap each family's contribution so a long cast list cannot overwhelm a shared director.
  const candidates = db.prepare(`
    WITH wanted AS (
      SELECT value ->> 'term' AS term, value ->> 'group' AS family, value ->> 'weight' AS weight FROM json_each(?)
    ), scores AS (
      SELECT p.id,
        sum(CASE WHEN family='director' THEN weight ELSE 0 END)
        + min(22,sum(CASE WHEN family='genre' THEN weight ELSE 0 END))
        + min(20,sum(CASE WHEN family='cast' THEN weight ELSE 0 END))
        + min(9,sum(CASE WHEN family='word' THEN weight ELSE 0 END))
        + max(CASE WHEN family='decade' THEN weight ELSE 0 END)
        + max(CASE WHEN family='category' THEN weight ELSE 0 END) AS score
      FROM wanted w CROSS JOIN catalog_terms p
      WHERE p.source=? AND p.kind=? AND p.term=w.term
      GROUP BY p.id HAVING max(family NOT IN ('word','decade')) OR sum(family='word') >= 2
    )
    SELECT id FROM scores ORDER BY score DESC, id
  `)
  for (const [seed] of [...seeds].sort((a,b)=>b[1]-a[1]).slice(0,8)) {
    const wanted = new Map()
    const total = summary[seed.kind].total
    for (const [term,f] of featuresOf(seed)) {
      const freq = frequency.get(source,seed.kind,term).n
      if (freq < 2) continue
      if (f.group === 'word' && freq > Math.max(2,total*0.15)) continue
      if (f.group === 'category' && /^(movies?|series|vod|all|english|uncategorized|unknown)$/i.test(f.value)) continue
      const weight = weights[f.group] * (1 + Math.min(3,Math.log((total+1)/(freq+1))))
      wanted.set(term,{...f,term,weight})
    }
    if (!wanted.size) continue
    const results = []
    for (const {id} of candidates.iterate(JSON.stringify([...wanted.values()]),source,seed.kind)) {
      const t = JSON.parse(lookup.get(source,seed.kind,id).data)
      const group = identity(t)
      if (seen.has(group) || seen.has(t.wikidata?.item) || !allowed(t)) continue
      seen.add(group)
      if (t.wikidata) seen.add(t.wikidata.item)
      const matches = [...featuresOf(t).keys()].filter(k=>wanted.has(k)).map(k=>wanted.get(k))
      results.push({kind:t.kind,id:t.id,name:t.name,year:t.year,reasons:reasons(matches)})
      if (results.length === 10) break
    }
    if (results.length) return {seed:seed.name,seedId:seed.id,seedKind:seed.kind,items:results}
  }
  return {seed:null,items:[],empty:seeds.size ? 'no-matches' : 'no-history'}
}
