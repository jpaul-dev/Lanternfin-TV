import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { setTimeout as wait } from 'node:timers/promises'
import { refreshWikidata } from './wikidata-refresh.mjs'
import { seriesImdb, matcher, openWikidata, snapshotState, week } from './wikidata.mjs'
import { coverage, createTerms, indexFeatures, titleFromProvider } from './catalog-ranking.mjs'

const directory = () => mkdtemp(join(tmpdir(),'lanternfin-wiki-'))
const names = [['vod','solaris','1972','Q1'],['vod','solaris','2002','Q2'],['series','solaris','1972','Q3'],
  ['vod','arrival','2016','Q4'],['vod','arrival','2016','Q5'],['vod','1917','2019','Q6']]
const localTitle = (name,year,kind='vod') => titleFromProvider(kind,{name,year,id:1})

test('exact title, kind and first-release year distinguish remakes and keep ambiguous titles out',()=>{
  const db=openWikidata(':memory:')
  try {
    for (const row of names) db.prepare('INSERT INTO wd_names VALUES(?,?,?,?)').run(...row)
    const match = (name,year,kind) => {const t=localTitle(name,year,kind); matcher(db)(t); return t.wikidata?.item}
    assert.equal(match('Solaris (1972) 4K'),'Q1')
    assert.equal(match('Solaris','2002'),'Q2')
    assert.equal(match('Solaris','1972','series'),'Q3')
    assert.equal(match('Arrival','2016'),undefined)
    assert.equal(match('Solaris'),undefined)
    assert.equal(match('Solaris (1972)','2002'),undefined)
    assert.equal(match('1917 (2019)'),'Q6')
  } finally { db.close() }
})

test('bulk download is fixed, weekly, atomic and backs off after an incomplete export',async()=>{
  const dir=await directory(),file=join(dir,'wikidata.sqlite')
  let calls=0, broken=false
  function request(url) {
    calls++
    const query=url.searchParams.get('query')
    if (query.includes('wdt:P345')) {
      assert.equal(url.origin,'https://query.wikidata.org')
      return Response.json({results:{bindings:[{item:{value:'http://www.wikidata.org/entity/Q6'},id:{value:'tt1234567'}}]}})
    }
    assert.equal(url.origin,'https://qlever.dev')
    assert.match(query,/wdt:P31\/wdt:P279\*/)
    const titles=query.includes('MIN(?when)')
    const value=titles?'1917':broken?'Changed':'War film'
    let text=(titles?'?item\t?text\t?date':'?item\t?text')+'\n<http://www.wikidata.org/entity/Q6>\t'+JSON.stringify(encodeURIComponent(value))+(titles?'\t2019-12-04T00:00:00Z':'')+'\n'
    if (!broken || calls%9!==4) text+='<http://www.wikidata.org/entity/ZLanternfinEnd>\t\n'
    return new Response(text,{headers:{'Content-Type':'text/tab-separated-values'}})
  }
  try {
    assert.equal(await refreshWikidata(file,{request}),true)
    assert.equal(await refreshWikidata(file,{request}),false)
    assert.equal(calls,9)
    const db=openWikidata(file)
    try {
      assert.equal(seriesImdb(db,'1917','2019'),'tt1234567')
      db.exec("DELETE FROM wd_imdb")
      const snapshot = snapshotState(db).snapshot
      assert.equal(await refreshWikidata(file,{request}),true)
      assert.equal(snapshotState(db).snapshot,snapshot)
      assert.equal(calls,10)
      assert.equal(seriesImdb(db,'1917 (2019) [HD]'),'tt1234567')
      assert.equal(seriesImdb(db,'1917 (2020)','2019'),undefined)
      assert.equal(seriesImdb(db,'1917'),undefined)
      db.exec("INSERT INTO wd_imdb VALUES('Q6','tt7654321')")
      assert.equal(seriesImdb(db,'1917','2019'),undefined)
      db.exec("DELETE FROM wd_imdb WHERE imdb='tt7654321'; INSERT INTO wd_names VALUES('series','1917','2019','Q7')")
      assert.equal(seriesImdb(db,'1917','2019'),undefined)
      const old=Date.now()-week-1
      db.prepare('UPDATE wd_state SET snapshot=?').run(old)
      broken=true
      await assert.rejects(refreshWikidata(file,{request}),/Incomplete/)
      assert.equal(snapshotState(db).snapshot,old)
      assert.equal(snapshotState(db).state,'failed')
      const t=localTitle('1917','2019')
      matcher(db)(t)
      assert.deepEqual(t.genre,['War film'])
      assert.equal(await refreshWikidata(file,{request}),false)
      assert.equal(calls,13)
    } finally { db.close() }
  } finally { await rm(dir,{recursive:true,force:true}) }
})

test('an existing Home catalog gains explained picks offline and drops corrected or superseded credits',async()=>{
  const dir=await directory(), wikidataFile=join(dir,'wikidata.sqlite'), file=join(dir,'catalog.sqlite')
  const wiki=openWikidata(wikidataFile), catalog=new DatabaseSync(file)
  let worker
  try {
    const titles=['First (2001)','Second (2005)','Premier (2001)'].map((name,i)=>titleFromProvider('vod',{id:i+1,name}))
    catalog.exec('CREATE TABLE titles(source TEXT,kind TEXT,id TEXT,data TEXT,PRIMARY KEY(source,kind,id)); CREATE TABLE editions(source TEXT PRIMARY KEY,version INTEGER,indexed INTEGER,summary TEXT); PRAGMA user_version=1')
    createTerms(catalog)
    for (const title of titles) {
      catalog.prepare('INSERT INTO titles VALUES(?,?,?,?)').run('local','vod',title.id,JSON.stringify(title))
      indexFeatures(catalog.prepare('INSERT INTO catalog_terms VALUES(?,?,?,?)'),'local',title)
      const qid=title.id === '3' ? 'Q1' : 'Q'+title.id
      wiki.prepare('INSERT INTO wd_names VALUES(?,?,?,?)').run('vod',title.name.split(' ')[0].toLowerCase(),title.year,qid)
      wiki.prepare('INSERT OR IGNORE INTO wd_facts(kind,item,director) VALUES(?,?,?)').run('vod',qid,'["Ada Moon"]')
    }
    wiki.exec("UPDATE wd_state SET snapshot=1,state='ready'")
    catalog.prepare('INSERT INTO editions VALUES(?,?,?,?)').run('local',1,Date.now(),JSON.stringify(coverage(titles)))
    worker=new Worker(new URL('./catalog-worker.mjs',import.meta.url),{workerData:{file,wikidataFile,blocked:[]},execArgv:[]})
    let request=0
    const call=(action,extra={})=>new Promise((resolve,reject)=>{
      worker.once('error',reject)
      worker.once('message',result=>{
        worker.off('error',reject)
        if(result.error)reject(Error('Worker failed'))
        else resolve(result.value)
      })
      worker.postMessage({request:++request,msg:{key:'local',version:1,source:{type:'xtream'},action,...extra}})
    })
    async function report() {
      for(let n=0;n<100;n++){
        const report=await call('coverage')
        if (!report.wikidata.matching) return report.coverage.vod
        await wait(10)
      }
      throw Error('Matching did not finish')
    }
    const history=[{kind:'vod',id:'1',changed:1,value:{completed:true}}]
    const first=await report()
    assert.equal(first.matched,3)
    assert.equal(first.enriched,3)
    const row=await call('row',{history})
    assert.deepEqual(row.items.map(i=>i.id),['2'])
    assert.ok(row.items[0].reasons.includes('Also directed by Ada Moon'))
    await call('detail',{kind:'vod',id:'2',info:{director:'Provider Credit'}})
    assert.equal((await report()).enriched,2)
    wiki.exec("DELETE FROM wd_names WHERE item='Q1'; UPDATE wd_state SET snapshot=2")
    const second=await report()
    assert.equal(second.matched,1)
    assert.equal(second.enriched,0)
    assert.equal(second.director,1)
    assert.deepEqual((await call('row',{history})).items,[])
    assert.equal(catalog.prepare("SELECT count(*) AS n FROM catalog_terms WHERE term='director/ada moon'").get().n,0)
    assert.equal(catalog.prepare("SELECT count(*) AS n FROM catalog_terms WHERE term='director/provider credit'").get().n,1)
  } finally { if(worker)await worker.terminate(); catalog.close();wiki.close();await rm(dir,{recursive:true,force:true}) }
})
