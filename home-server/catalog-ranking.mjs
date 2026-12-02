// All inputs are provider metadata or the selected viewer's local progress.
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

export function titleFromProvider(kind, raw, categories = new Map()) {
  if (!raw || typeof raw !== 'object') return
  const id = String((kind === 'series' ? raw.series_id : raw.stream_id) ?? raw.id ?? '')
  const name = text(raw.name || raw.title)
  if (!/^[1-9]\d{0,14}$/.test(id) || !name) return
  const ids = [...new Set([raw.category_id, ...(Array.isArray(raw.category_ids) ? raw.category_ids : [])].filter(v => v != null).map(String))]
  return { id, kind, name, year: yearOf(raw.year || raw.releaseDate || raw.release_date || raw.releasedate),
    synopsis: text(raw.plot || raw.description || raw.overview, 1600), genre: list(raw.genre || raw.genres, 12),
    director: list(raw.director, 6), cast: list(raw.cast || raw.actors, 12), categoryIds: ids,
    categories: [...new Set([text(raw.category_name), ...ids.map(id => categories.get(id))].filter(Boolean))] }
}

export const fields = ['synopsis', 'genre', 'cast', 'director', 'year']
export function coverage(titles) {
  const summary = {}
  for (const kind of ['vod','series','episode']) {
    const group = titles.filter(t => t.kind === kind)
    summary[kind] = { total: group.length }
    for (const field of fields) summary[kind][field] = group.reduce((n,t) => n + Number(Boolean(t[field]?.length)), 0)
  }
  return summary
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
  for (const value of words(t.synopsis)) add('word',value)
  return keyed
}
export function prepareCatalog(titles) {
  const byId = new Map(), postings = new Map()
  for (const t of titles) {
    const item = {t,identity:identity(t)}
    byId.set(keyOf(t.kind,t.id),item)
    for (const key of featuresOf(t).keys()) {
      let list = postings.get(key)
      if (!list) postings.set(key,list = [])
      list.push(item)
    }
  }
  return {byId,postings}
}
const weights = { director:6, genre:4, cast:3, word:1, category:1 }
function reasons(matches) {
  const notes = []
  for (const [group,label] of [['director','Also directed by'],['genre','Both tagged'],['cast','Also features'],['word','Both descriptions mention'],['category','Both in provider category']]) {
    const values = matches.filter(m => m.group === group).sort((a,b) => b.weight-a.weight || a.value.localeCompare(b.value))
    if (values.length) notes.push(label + ' ' + (group === 'word' ? '“' + values[0].value + '”' : values[0].value))
    if (notes.length === 2) break
  }
  return notes
}
export function recommend(catalog, history, hidden = {}) {
  const {byId,postings} = catalog, seen = new Set(), seeds = new Map()
  const excluded = {vod:new Set(hidden.vod),series:new Set(hidden.series)}
  const allowed = t => ![...t.categoryIds,...t.categories].some(value => excluded[t.kind]?.has(value))
  for (const row of history) {
    const p = row.value, kind = row.kind === 'episode' ? 'series' : 'vod'
    const item = byId.get(keyOf(kind,kind === 'series' ? p.seriesId : row.id))
    if (!item || !allowed(item.t)) continue
    if (p.completed || p.position > 0) seen.add(item.identity)
    // A crash, trailer-length preview or seek alone gives weak evidence.
    if (!p.completed && !(p.position >= 300 && p.duration > 0 && p.position / p.duration >= 0.2)) continue
    seeds.set(item,Math.max(row.changed,seeds.get(item) || 0))
  }
  for (const [seed] of [...seeds].sort((a,b)=>b[1]-a[1]).slice(0,8)) {
    const scores = new Map()
    for (const [key,f] of featuresOf(seed.t)) {
      const freq = postings.get(key).length
      if (f.group === 'word' && (freq < 2 || freq > Math.max(2,byId.size * 0.15))) continue
      if (f.group === 'category' && /^(movies?|series|vod|all|english|uncategorized|unknown)$/i.test(f.value)) continue
      const weight = weights[f.group] * (1 + Math.min(3,Math.log((byId.size + 1)/(freq + 1))))
      for (const candidate of postings.get(key)) {
        if (candidate.t.kind !== seed.t.kind || seen.has(candidate.identity) || !allowed(candidate.t)) continue
        let hit = scores.get(candidate)
        if (!hit) scores.set(candidate,hit={points:{},matches:[]})
        hit.points[f.group]=(hit.points[f.group] || 0)+weight
        hit.matches.push({...f,weight})
      }
    }
    const ranked = []
    for (const [item,hit] of scores) {
      if (hit.matches.length === 1 && hit.matches[0].group === 'word') continue
      const p = hit.points
      // Long cast lists and plots should not overwhelm a shared director or genre.
      const score = (p.director || 0) + Math.min(22, p.genre || 0) + Math.min(20, p.cast || 0)
        + Math.min(9, p.word || 0) + (p.category || 0)
      ranked.push({item,hit,score})
    }
    ranked.sort((a,b)=>b.score-a.score || a.item.t.name.localeCompare(b.item.t.name) || a.item.t.id.localeCompare(b.item.t.id))
    const results = []
    for (const {item,hit} of ranked) {
      if (seen.has(item.identity)) continue
      seen.add(item.identity)
      results.push({kind:item.t.kind,id:item.t.id,name:item.t.name,year:item.t.year,reasons:reasons(hit.matches)})
      if (results.length === 10) break
    }
    if (results.length) return {seed:seed.t.name,items:results}
  }
  return {seed:null,items:[],empty:seeds.size ? 'no-matches' : 'no-history'}
}
