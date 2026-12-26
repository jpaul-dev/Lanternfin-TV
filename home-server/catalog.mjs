import { Worker } from 'node:worker_threads'
import { join } from 'node:path'

export class HomeCatalog {
  constructor(store,dataDir,blocked) {
    this.store = store
    this.file = join(dataDir,'catalog.sqlite')
    this.wikidataFile = join(dataDir,'wikidata.sqlite')
    this.blocked = blocked
    this.pending = new Map()
    this.next = 0
  }
  call(msg) {
    if (!this.worker) {
      const worker = new Worker(new URL('./catalog-worker.mjs',import.meta.url),{
        workerData:{file:this.file,wikidataFile:this.wikidataFile,blocked:this.blocked()},execArgv:[]})
      this.worker = worker
      worker.on('message',({request,value,error})=>{
        const p=this.pending.get(request)
        if (!p) return
        this.pending.delete(request)
        if (error) p.reject(Error('The local catalog is unavailable.'))
        else p.resolve(value)
      })
      const stopped=()=>{
        if (this.worker !== worker) return
        this.worker=undefined
        for (const p of this.pending.values()) p.reject(Error('The local catalog stopped.'))
        this.pending.clear()
      }
      worker.on('error',stopped)
      worker.on('exit',stopped)
    }
    return new Promise((resolve,reject)=>{
      const request=++this.next
      this.pending.set(request,{resolve,reject})
      this.worker.postMessage({request,msg})
    })
  }
  startWikidata() {
    let lastCheck = 0
    const check = () => {
      if (this.refreshWorker || Date.now()-lastCheck < 3500000 || !this.store.db.prepare("SELECT 1 FROM records WHERE key GLOB 'source/*' AND value<>'null' LIMIT 1").get()) return
      lastCheck = Date.now()
      const worker = new Worker(new URL('./wikidata-refresh.mjs',import.meta.url),{workerData:{wikidataFile:this.wikidataFile},execArgv:[]})
      this.refreshWorker = worker
      worker.on('message',()=>{ void this.call({action:'wikidata'}).catch(()=>{}) })
      worker.on('error',()=>console.warn('Home could not check for a weekly Wikidata update.'))
      worker.on('exit',()=>{ this.refreshWorker = undefined })
    }
    this.checkWikidata = check
    check()
    this.wikiTimer = setInterval(check,3600000)
    this.wikiTimer.unref()
  }
  async close() {
    clearInterval(this.wikiTimer)
    if (this.refreshWorker) await this.refreshWorker.terminate()
    if (this.worker) await this.worker.terminate()
  }
  drop(key) { return this.call({action:'drop',key}) }
  async result(key,action,data,viewer) {
    const getSource = this.store.db.prepare('SELECT version,value FROM records WHERE key=?')
    const row = getSource.get('source/'+key)
    if (!row || row.value==='null') throw Object.assign(Error('This source is no longer shared.'),{status:404})
    const source = JSON.parse(row.value)
    this.checkWikidata?.()
    const msg={key,action,source,version:row.version}
    if (action==='coverage') msg.force=data?.refresh === true
    if (action==='detail') {
      if (!['vod','series'].includes(data?.kind) || !/^[1-9]\d{0,14}$/.test(data?.id) || !data.info || typeof data.info !== 'object') throw Error('Invalid title details.')
      Object.assign(msg,{kind:data.kind,id:String(data.id),info:data.info})
    }
    if (action==='row') {
      const prefix=this.store.viewerPrefix(viewer)+'progress/'+key+'/'
      const rows=this.store.db.prepare("SELECT key,changed,value FROM records WHERE key GLOB ? AND value<>'null'").iterate(prefix+'*')
      msg.history=Array.from(rows,r=>{
        const [kind,id]=r.key.slice(prefix.length).split('/')
        const {seriesId,position,duration,completed}=JSON.parse(r.value)
        return {kind,id,changed:r.changed,value:{seriesId,position,duration,completed}}
      })
      msg.hidden={}
      for (const kind of ['vod','series']) {
        const list=data?.hidden?.[kind] ?? []
        if (!Array.isArray(list) || list.length>10000 || list.some(v=>typeof v!=='string' || v.length>300)) throw Error('Invalid hidden categories.')
        msg.hidden[kind]=list
      }
    }
    const result=await this.call(msg)
    if (getSource.get('source/'+key)?.version !== row.version) throw Object.assign(Error('The source changed. Try again.'),{status:409})
    if (action === 'coverage') result.wikidata.paused = process.env.LANTERNFIN_HOME_WIKIDATA === '0'
    return result
  }
}
