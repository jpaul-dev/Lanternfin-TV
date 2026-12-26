import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const matches = (value, expected) => typeof value === 'string' && typeof expected === 'string' &&
  /^[A-Za-z0-9_-]+$/.test(value) && value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected))
const validPin = pin => typeof pin === 'string' && /^\d{4,8}$/.test(pin)
async function hashPin(pin) {
  if (!validPin(pin)) fail('Choose a PIN of 4 to 8 digits.')
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derive(pin, salt, 32)).toString('hex')
}

export class ViewerAccess {
  key = randomBytes(32)
  attempts = new Map()
  admins = new Map()
  constructor(store) { this.store = store }
  row(id) {
    const row = typeof id === 'string' && this.store.db.prepare('SELECT * FROM viewers WHERE id=?').get(id)
    if (!row) fail('Profile not found.', 404)
    return row
  }
  list(device) {
    return this.store.db.prepare('SELECT id,name,adult_access,pin IS NOT NULL AS locked,owner=? AS owned FROM viewers ORDER BY rowid').all(device)
      .map(({id,name,locked,owned,adult_access}) => ({ id, name, locked:!!locked, owned:!!owned,
        ...(locked && adult_access ? { canShowAdult:true } : {}) }))
  }
  issueAdminCode() {
    this.adminCode = randomBytes(16).toString('hex')
    this.adminUntil = Date.now() + 5 * 60000
    return this.adminCode
  }
  claimAdmin(code, device) {
    if (Date.now() >= this.adminUntil || !matches(code, this.adminCode)) fail('Admin code incorrect or expired.', 403)
    this.adminCode = undefined
    for (const [id, grant] of this.admins) if (grant.until <= Date.now()) this.admins.delete(id)
    const token = randomBytes(32).toString('base64url')
    this.admins.set(device, {token, until:Date.now() + 10 * 60000})
    return { token }
  }
  isAdmin(device, token) {
    const grant = this.admins.get(device)
    return !!grant && Date.now() < grant.until && matches(token, grant.token)
  }
  proof(row, device) {
    return createHmac('sha256', this.key).update(JSON.stringify([row.id, device, row.pin])).digest('base64url')
  }
  check(id, device, proof) {
    const row = this.row(id)
    if (row.pin && !matches(proof, this.proof(row, device))) fail('Enter the profile PIN to continue.', 423)
  }
  // A household member can create a PIN. Only a Home admin can grant
  // access. Newly granted profiles still have filtering switched on.
  policy(id) {
    const row = this.row(id)
    const canShowAdult = id !== 'household' && !!row.pin && !!row.adult_access
    return { canShowAdult, hideAdult:!canShowAdult || row.adult_access !== 1 }
  }
  setFilter(id, device, proof, hide) {
    this.check(id, device, proof)
    if (typeof hide !== 'boolean' || !this.policy(id).canShowAdult) fail('Ask the Home admin to allow this PIN-protected profile.',403)
    this.store.db.prepare('UPDATE viewers SET adult_access=? WHERE id=?').run(hide ? 2 : 1,id)
    return this.policy(id)
  }
  async verify(row, pin) {
    const now = Date.now()
    let attempt = this.attempts.get(row.id)
    if (!attempt || now >= attempt.until) this.attempts.set(row.id, attempt = {count:0, until:now + 5 * 60000})
    if (attempt.count >= 5) fail('Too many PIN attempts. Try again in five minutes.', 429)
    attempt.count++
    const [salt, expected] = row.pin.split(':')
    if (!validPin(pin) || !matches((await derive(pin, salt, 32)).toString('hex'), expected)) fail('Incorrect profile PIN.', 403)
    if (this.row(row.id).pin !== row.pin) fail('The PIN changed. Reopen the profile.',409)
    this.attempts.delete(row.id)
  }
  async unlock(id, pin, device) {
    const row = this.row(id)
    if (!row.pin) return {}
    await this.verify(row, pin)
    return { proof:this.proof(row, device) }
  }
  async create(name, pin, device) {
    this.store.viewerName(name)
    const verifier = pin ? await hashPin(pin) : null
    const viewer = this.store.createViewer(name, device, verifier)
    if (verifier) viewer.proof = this.proof({id:viewer.id,pin:verifier}, device)
    return viewer
  }
  async edit(data, device, admin) {
    if (data.adminToken && !admin) fail('Admin access expired. Enter a fresh admin code.',403)
    const row = this.row(data.id)
    if (!admin) {
      if (row.id === 'household') fail('Only the admin can rename Household.',403)
      if (row.pin) await this.verify(row, data.currentPin)
      else if (row.owner !== device) fail('Only the creating browser or the admin can edit this profile.',403)
    }
    if (row.id === 'household' && data.newPin !== undefined) fail('Household is always open.')
    const pin = data.newPin === undefined ? row.pin : data.newPin === '' ? null : await hashPin(data.newPin)
    const name = this.store.viewerName(data.name, row.id)
    let access = row.adult_access
    if (data.canShowAdult !== undefined) {
      if (!admin || typeof data.canShowAdult !== 'boolean') fail('Only the Home admin can grant adult access.',403)
      if (data.canShowAdult && (!pin || row.id === 'household')) fail('Set a PIN before granting adult access.')
      access = data.canShowAdult ? access || 2 : 0
    }
    if (!pin || row.id === 'household') access = 0
    else if (access && pin !== row.pin) access = 2
    const owner = !admin && row.pin && !pin ? device : row.owner
    if (data.previousName !== row.name || !this.store.db.prepare(
      'UPDATE viewers SET name=?,pin=?,owner=?,adult_access=? WHERE id=? AND name=? COLLATE BINARY AND pin IS ? AND adult_access=?'
    ).run(name,pin,owner,access,row.id,row.name,row.pin,row.adult_access).changes) fail('Profile changed. Reopen it to edit the latest version.',409)
    if (row.pin !== pin) this.attempts.delete(row.id)
    return { id:row.id, name }
  }
}

// Serialized into the HTML head so a locked profile's cached library stays
// hidden until this tab's proof has been checked by Home.
export function guardViewer(home, locked) {
  const picker = '/viewers/'
  if (location.pathname.replace(/\/$/,'') === '/viewers') return
  const key = 'lf_viewer_' + home
  const selected = () => {
    try { return sessionStorage.getItem(key) || localStorage.getItem(key) || 'household' }
    catch { return 'household' }
  }
  const id = selected()
  const guard = async () => {
    if (selected() !== id) { location.replace('/'); return }
    if (!locked.includes(id)) return
    document.documentElement.style.visibility = 'hidden'
    try {
      const response = await fetch('/_home/viewers/check', {headers:{
        'X-Lanternfin-Viewer':id, 'X-Viewer-Proof':sessionStorage.getItem(key + '_proof') || ''
      }})
      if (response.ok) { document.documentElement.style.visibility = ''; return }
    } catch { /* Re-enter through the picker after reconnecting. */ }
    location.replace(picker)
  }
  if (locked.includes(id)) {
    addEventListener('pagehide', () => { document.documentElement.style.visibility = 'hidden' })
    void guard()
  }
  addEventListener('pageshow', event => { if (event.persisted) location.reload() })
}
