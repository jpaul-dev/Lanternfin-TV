import { DatabaseSync } from 'node:sqlite'

export const week = 7 * 24 * 60 * 60 * 1000
export const groups = ['genre','director','cast']
export const normalizeTitle = value => value.normalize('NFKC').toLowerCase()
  .replace(/['’ʼ]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim()

export function openWikidata(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout=5000')
  if (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('wd_names','wd_facts','wd_state')").get().n === 3) return db
  db.exec('PRAGMA journal_mode=WAL')
  db.exec('CREATE TABLE IF NOT EXISTS wd_state (id INTEGER PRIMARY KEY, snapshot INTEGER DEFAULT 0, attempted INTEGER DEFAULT 0, state TEXT DEFAULT \'waiting\', retry INTEGER DEFAULT 0)')
  db.exec('INSERT OR IGNORE INTO wd_state(id) VALUES(1)')
  db.exec('CREATE TABLE IF NOT EXISTS wd_names (kind TEXT, name TEXT, year TEXT, item TEXT, PRIMARY KEY(kind,name,year,item)) WITHOUT ROWID')
  db.exec("CREATE TABLE IF NOT EXISTS wd_facts (kind TEXT, item TEXT, genre TEXT DEFAULT '[]', director TEXT DEFAULT '[]', cast TEXT DEFAULT '[]', PRIMARY KEY(kind,item)) WITHOUT ROWID")
  return db
}

export const snapshotState = db => db.prepare('SELECT snapshot,attempted,state,retry FROM wd_state WHERE id=1').get()

// Keep numeric titles, accents, and meaningful subtitles. Only remove known delivery markers from provider names.
function providerName(title) {
  const name = title.name.replace(/^\s*(?:\[(?:EN|US|UK|FR|ES|DE|IT)\]|(?:EN|US|UK|FR|ES|DE|IT)\s*\|)\s*/i,'')
    .replace(/\s*(?:\[(?:4K|UHD|FHD|HD|2160p|1080p|720p)\]|\((?:4K|UHD|FHD|HD|2160p|1080p|720p)\)|\s(?:4K|UHD|FHD|2160p|1080p|720p))\s*$/i,'')
  const match = name.match(/\s*[([]((?:18|19|20)\d{2})[)\]]\s*$/)
  if (match && match[1] !== title.year) return ''
  return normalizeTitle(match ? name.slice(0,match.index) : name)
}

export function matcher(db) {
  const find = db.prepare('SELECT item FROM wd_names WHERE kind=? AND name=? AND year=? LIMIT 2')
  const credits = db.prepare('SELECT genre,director,"cast" FROM wd_facts WHERE kind=? AND item=?')
  return title => {
    if (!title.year || !['vod','series'].includes(title.kind)) return
    const name = providerName(title)
    if (!name) return
    const ids = find.all(title.kind,name,title.year)
    if (ids.length !== 1) return
    const item = ids[0].item, facts = credits.get(title.kind,item)
    const fields = []
    for (const group of groups) {
      if (title[group].length || !facts) continue
      const values = JSON.parse(facts[group])
      if (values.length) { title[group] = values; fields.push(group) }
    }
    title.wikidata = {item,fields}
  }
}

export function providerOnly(title) {
  for (const group of title.wikidata?.fields || []) title[group] = []
  delete title.wikidata
  return title
}
