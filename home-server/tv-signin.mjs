import { randomBytes } from 'node:crypto'

const deviceNames = { android:'Android TV', webos:'LG TV', tizen:'Samsung TV' }
const secret = () => randomBytes(32).toString('base64url')

// Only the request ID goes in the QR. A separate secret stays with the requesting TV.
export class TVSignIns {
  constructor(store, clock = Date.now) { this.store = store; this.clock = clock; this.requests = new Map() }
  find(id) {
    const entry = this.requests.get(id)
    if (entry && entry.expires <= this.clock()) { this.requests.delete(id); return }
    return entry
  }
  start(platform,address) {
    for (const id of this.requests.keys()) this.find(id)
    if (this.requests.size >= 128 || [...this.requests.values()].filter(r=>r.address === address).length >= 6)
      throw Object.assign(Error('Too many pending TV requests. Try again in five minutes.'),{status:429})
    const id = secret(), entry = { name:Object.hasOwn(deviceNames,platform) ? deviceNames[platform] : 'TV',
      key:secret(), address, expires:this.clock()+300000, state:'pending' }
    this.requests.set(id,entry)
    return { id, key:entry.key, expires:entry.expires }
  }
  describe(id) {
    const entry = this.find(id)
    return entry ? {name:entry.name,state:entry.state} : {state:'expired'}
  }
  decide(id,allow,device) {
    const entry = this.find(id)
    if (!entry || entry.state !== 'pending') return this.describe(id)
    if (typeof allow !== 'boolean') throw Error('Choose Yes or No.')
    entry.state = allow ? 'approved' : 'denied'
    entry.owner = device.id
    return this.describe(id)
  }
  tv(action,id,key) {
    const entry = this.find(id)
    if (!entry || entry.key !== key) return {state:'expired'}
    if (action === 'cancel' || action === 'finish') {
      if (action === 'cancel' && entry.session) this.store.revoke(entry.session.id)
      this.requests.delete(id)
      return {state:'closed'}
    }
    if (entry.state !== 'approved') return {state:entry.state}
    if (!this.store.db.prepare('SELECT id FROM devices WHERE id=?').get(entry.owner)) {
      if (entry.session) this.store.revoke(entry.session.id)
      entry.state = 'denied'
      return {state:'denied'}
    }
    // A lost response can be retried without enrolling a second device.
    entry.session ??= this.store.addDevice(entry.name)
    return {state:'approved',token:entry.session.token,homeId:entry.session.homeId}
  }
}
