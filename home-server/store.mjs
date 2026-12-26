import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { validateHomeRow } from '../shared/home-protocol.mjs'

export const digest = token => createHash('sha256').update(token).digest('hex')
export class HomeStore {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL, version INTEGER NOT NULL, changed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS viewers (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
      INSERT OR IGNORE INTO viewers (id,name) VALUES ('household','Household');
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
    if (!this.db.prepare('SELECT value FROM metadata WHERE key=?').get('id')) this.db.prepare('INSERT INTO metadata VALUES (?,?)').run('id', randomBytes(16).toString('hex'))
    this.id = this.db.prepare('SELECT value FROM metadata WHERE key=?').get('id').value
    const viewerColumns = this.db.prepare('PRAGMA table_info(viewers)').all()
    if (!viewerColumns.some(column => column.name === 'owner')) this.db.exec('ALTER TABLE viewers ADD COLUMN owner TEXT')
    if (!viewerColumns.some(column => column.name === 'adult_access')) this.db.exec('ALTER TABLE viewers ADD COLUMN adult_access INTEGER NOT NULL DEFAULT 0')
    if (!viewerColumns.some(column => column.name === 'pin')) this.db.exec('ALTER TABLE viewers ADD COLUMN pin TEXT')
    // Existing devices keep their LAN credentials. Only a public invite sets this column.
    if (!this.db.prepare('PRAGMA table_info(devices)').all().some(column => column.name === 'public_origin'))
      this.db.exec('ALTER TABLE devices ADD COLUMN public_origin TEXT')
    this.renewCode()
    this.attempts = new Map()
    this.tvCodes = new Map()
  }
  renewCode() {
    this.code = String(randomInt(10000000, 100000000))
    this.invite = randomBytes(32).toString('base64url')
    this.publicInvite = randomBytes(32).toString('base64url')
    this.publicInvitePath = '/_home/join/' + randomBytes(16).toString('hex')
    this.codeExpires = Date.now() + 10 * 60 * 1000
    return this.code
  }
  joinWithLink(invite, name) {
    if (typeof invite !== 'string' || invite.length !== this.invite.length || digest(invite) !== digest(this.invite) || Date.now() >= this.codeExpires)
      throw Object.assign(new Error('This sign-in link is invalid or expired. Ask for a fresh link or enter the current pairing code.'), { status: 401 })
    return this.addDevice(name)
  }
  issueTVCode(deviceId) {
    const now = Date.now()
    for (const [hash, item] of this.tvCodes) if (item.expires <= now || item.owner === deviceId) this.tvCodes.delete(hash)
    let code
    do { code = String(randomInt(100000000, 1000000000)) } while (this.tvCodes.has(digest(code)))
    const expires = now + 5 * 60000
    this.tvCodes.set(digest(code), { owner: deviceId, expires })
    return { code, expires }
  }
  pair(code, name, address) {
    const now = Date.now(), attempt = this.attempts.get(address)
    if (attempt && attempt.until > now && attempt.count >= 5) throw Object.assign(new Error('Too many attempts. Try again in a minute.'), { status: 429 })
    const hash = typeof code === 'string' ? digest(code.replace(/\s/g, '')) : ''
    const tv = this.tvCodes.get(hash)
    const approved = tv && tv.expires > now && this.db.prepare('SELECT 1 FROM devices WHERE id=?').get(tv.owner)
    if (!approved && (hash !== digest(this.code) || now >= this.codeExpires)) {
      if (this.attempts.size > 1000) this.attempts.clear()
      this.attempts.set(address, { count: attempt?.until > now ? attempt.count + 1 : 1, until: now + 60000 })
      throw Object.assign(new Error('Code incorrect or expired. Get a new code on your paired phone or Home computer.'), { status: 401 })
    }
    const session = this.addDevice(name)
    if (approved) this.tvCodes.delete(hash)
    this.attempts.delete(address)
    return session
  }
  addDevice(name, publicOrigin = null) {
    if (this.devices().length >= 50) throw Object.assign(new Error('This home has 50 paired devices. Forget an old device in Settings before adding another.'), { status: 409 })
    const token = randomBytes(32).toString('base64url'), id = randomBytes(12).toString('hex')
    this.db.prepare('INSERT INTO devices (id,hash,name,created,public_origin) VALUES (?,?,?,?,?)').run(id, digest(token), String(name || 'Household device').slice(0, 80), Date.now(), publicOrigin)
    return { token, id, homeId: this.id }
  }
  authorize(token) { return typeof token === 'string' && token.length <= 100 ? this.db.prepare('SELECT id, name, public_origin AS publicOrigin FROM devices WHERE hash=?').get(digest(token)) : undefined }
  devices() { return this.db.prepare('SELECT id,name,created FROM devices ORDER BY created').all() }
  revoke(id) { this.db.prepare('DELETE FROM devices WHERE id=?').run(id) }
  viewers() { return this.db.prepare('SELECT id,name FROM viewers ORDER BY rowid').all() }
  viewerName(name, id = '') {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\x00-\x1f]/.test(name)) throw new Error('Choose a name between 1 and 40 characters.')
    if (this.db.prepare('SELECT id FROM viewers WHERE name=? AND id<>?').get(name.trim(), id)) throw new Error('A profile with that name already exists.')
    return name.trim()
  }
  createViewer(name, owner = null, pin = null) {
    if (this.viewers().length >= 32) throw new Error('This home has reached its 32-profile limit.')
    const viewer = { id: randomBytes(12).toString('hex'), name: this.viewerName(name) }
    this.db.prepare('INSERT INTO viewers (id,name,owner,pin) VALUES (?,?,?,?)').run(viewer.id, viewer.name, owner, pin)
    return viewer
  }
  viewerPrefix(viewer) {
    if (viewer === 'household') return ''
    if (typeof viewer !== 'string' || !this.db.prepare('SELECT id FROM viewers WHERE id=?').get(viewer)) throw new Error('Unknown viewer.')
    return `viewer/${viewer}/`
  }
  snapshot(since = 0, viewer = 'household') {
    const prefix = this.viewerPrefix(viewer)
    const version = this.db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM records').get().version
    const rows = this.db.prepare("SELECT * FROM records WHERE version > ? AND (key GLOB 'source/*' OR key GLOB ?) ORDER BY version").all(since, prefix + 'progress/*')
    return { homeId: this.id, version, rows: rows.map(r => ({ ...r, key: prefix && r.key.startsWith(prefix) ? r.key.slice(prefix.length) : r.key, value: JSON.parse(r.value) })) }
  }
  sync(changes, since = 0, viewer = 'household') {
    const prefix = this.viewerPrefix(viewer)
    if (!Array.isArray(changes) || changes.length > 250 || !Number.isSafeInteger(since) || since < 0) throw new Error('Invalid sync batch.')
    const items = changes.map(c => {
      if (!c || !Number.isSafeInteger(c.base) || c.base < 0 || typeof c.op !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(c.op)) throw new Error('Invalid sync operation.')
      return { ...c, value: validateHomeRow(c.key, c.value) }
    })
    let version = this.snapshot(Number.MAX_SAFE_INTEGER).version
    const accepted = [], conflicts = []
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const c of items) {
        const isProgress = c.key.startsWith('progress/')
        const key = isProgress ? prefix + c.key : c.key
        const opKey = isProgress ? prefix + c.op : c.op
        if (this.db.prepare('SELECT id FROM operations WHERE id=?').get(opKey)) { accepted.push(c.op); continue }
        const old = this.db.prepare('SELECT * FROM records WHERE key=?').get(key)
        if ((old?.version || 0) !== c.base) { conflicts.push(c.op); continue }
        if (!old && this.db.prepare('SELECT COUNT(*) AS n FROM records').get().n >= 20000) throw new Error('Home library storage limit reached.')
        if (c.key.startsWith('progress/') && c.value !== null) {
          const parent = this.db.prepare('SELECT value FROM records WHERE key=?').get(`source/${c.key.split('/')[1]}`)
          if (!parent || parent.value === 'null') { conflicts.push(c.op); continue }
        }
        this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?,?)').run(key, JSON.stringify(c.value), ++version, Date.now())
        this.db.prepare('INSERT INTO operations VALUES (?,?)').run(opKey, Date.now())
        accepted.push(c.op)
      }
      this.db.prepare('DELETE FROM operations WHERE created < ?').run(Date.now() - 30 * 86400000)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
    return { ...this.snapshot(since, viewer), accepted, conflicts }
  }
  close() { this.db.close() }
}
