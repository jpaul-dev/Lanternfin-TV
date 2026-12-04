import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { coverage, createTerms, indexFeatures, recommend as rank, titleFromProvider } from './catalog-ranking.mjs'
import { localAddresses, startServer } from './server.mjs'
import { sourceKey } from '../shared/home-protocol.mjs'

const movies = [
  {stream_id:1,name:'North Harbor',genre:'Mystery',director:'Ada Moon',plot:'Investigating a lighthouse disappearance.',year:2001},
  {stream_id:2,name:'The Crossing',director:'Ada Moon',genre:'Drama',cast:'Lev Shore',year:2005},
  {stream_id:3,name:'The Crossing 4K',director:'Ada Moon',year:2005},
  {stream_id:4,name:'Ocean Signal',genre:'Mystery',category_id:2},
  {stream_id:5,name:'A Night Out',genre:'Comedy',plot:'N/A'},
  {stream_id:6,name:'Last Laugh',genre:'Comedy'},
]
const titles=movies.map(m=>titleFromProvider('vod',m,new Map([['2','Hidden']])))
function testCatalog(titles) {
  const db=new DatabaseSync(':memory:')
  db.exec('CREATE TABLE titles(source TEXT,kind TEXT,id TEXT,data TEXT,PRIMARY KEY(source,kind,id))')
  createTerms(db)
  const insert=db.prepare('INSERT INTO catalog_terms VALUES(?,?,?,?)')
  for (const t of titles) {
    db.prepare('INSERT INTO titles VALUES(?,?,?,?)').run('fixture',t.kind,t.id,JSON.stringify(t))
    indexFeatures(insert,'fixture',t)
  }
  return {db,summary:coverage(titles)}
}
const recommend = (index,history,hidden) => rank(index.db,'fixture',index.summary,history,hidden)
const history=(id,extra={})=>({kind:'vod',id:String(id),changed:100,value:{position:600,duration:1400,completed:true,...extra}})

test('coverage counts usable metadata and recommendations explain real matches, suppress variants and short plays',()=>{
  assert.deepEqual(coverage(titles).vod,{total:6,yearFromTitle:0,synopsis:1,genre:5,cast:1,director:3,year:3})
  const index=testCatalog(titles)
  const row=recommend(index,[history(1)],{vod:['Hidden']})
  assert.equal(row.seed,'North Harbor')
  assert.equal(row.items.length,1)
  assert.deepEqual(row.items[0].reasons,['Also directed by Ada Moon','Both released in the 2000s'])
  assert.equal(recommend(index,[history(1,{position:35,completed:false})]).seed,null)
  assert.equal(recommend(index,[history(5)]).items[0].id,'6')
  assert.equal(recommend(index,[history(1),history(3,{position:15,completed:false})]).items.some(i=>i.id==='2'),false)
})

test('recognizes a marked release year and keeps a numeric movie title intact',()=>{
  const source=titleFromProvider('vod',{stream_id:10,name:'1917 (2019)'})
  assert.equal(source.year,'2019')
  assert.equal(coverage([source]).vod.yearFromTitle,1)
  assert.equal(titleFromProvider('vod',{stream_id:10,name:'1917'}).year,'')
})

test('episode progress uses the series as a seed and supports matches from local plot terms',()=>{
  const catalog=testCatalog(['Coastal Files','The Beacon','Other'].map((name,i)=>titleFromProvider('series',{
    series_id:i+1,name,plot:i<2?'lighthouse disappearances':'baking contest'})))
  const row=recommend(catalog,[{...history(1000),kind:'episode',value:{seriesId:1,completed:true}}])
  assert.equal(row.seed,'Coastal Files')
  assert.deepEqual(row.items.map(i=>i.id),['2'])
  assert.match(row.items[0].reasons[0],/Both descriptions mention/)
})

test('Home indexes the provider, protects PIN histories, reuses the index and removes deleted catalogs',
  {skip:!localAddresses().length},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'lf-catalog-'))
  const calls=[]
  let providerUnavailable = false
  const provider=createServer((req,res)=>{
    const url=new URL(req.url,'http://fixture')
    if (url.pathname==='/playlist') return res.end('#EXTM3U\n#EXTINF:-1 tvg-type="movie" group-title="Drama" genre="Adventure" director="A. Shore",Island (2001)\nhttp://media.example/movie/1\n#EXTINF:-1,News\nhttp://media.example/live/2')
    const action=url.searchParams.get('action');calls.push(action)
    if (providerUnavailable && action === 'get_series') {res.writeHead(503);res.end();return}
    res.end(JSON.stringify(action==='get_vod_streams'?movies:action==='get_vod_categories'?[{category_id:2,category_name:'Hidden'}]:[]))
  })
  await new Promise(done=>provider.listen(0,'0.0.0.0',done))
  const origin='http://'+localAddresses()[0]+':'+provider.address().port
  const options={dataDir:dir,webRoot:dir,port:0,mdns:false,runtime:false}
  let app
  try {
    app=await startServer(options)
    const token=app.store.addDevice('Fixture').token
    const shared={type:'xtream',title:'Fixture',serverUrl:origin,username:'fixture',password:'fixture'}
    const key=sourceKey(shared), sourceRow='source/'+key
    const request=(path,data,headers={})=>fetch('http://127.0.0.1:'+app.server.address().port+'/_home/'+path,{
      method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'X-Lanternfin-Home':'1','Content-Type':'application/json',...headers},
      body:data===undefined?undefined:JSON.stringify(data)})
    const change=(key,value)=>({key,value,base:0,op:crypto.randomUUID()})
    app.store.sync([change(sourceRow,shared),change('progress/'+key+'/vod/1',history(1).value)])
    const profile=await (await request('viewers',{name:'Separate viewer',pin:'1234'})).json()
    const locked={'X-Lanternfin-Viewer':profile.id}
    const proof=await (await request('viewers/unlock',{id:profile.id,pin:'1234'})).json()
    const authorized={...locked,'X-Viewer-Proof':proof.proof}
    app.store.sync([change('progress/'+key+'/vod/5',history(5).value)],0,profile.id)
    const path='catalog/'+key+'/'
    assert.equal((await request(path+'row',{},locked)).status,423)
    assert.equal((await request(path+'row',{}, {Authorization:''})).status,401)
    async function report(key) {
      for(let i=0;i<100;i++) {
        const r=await (await request('catalog/'+key+'/coverage')).json()
        if(r.indexed && !r.refreshing)return r
        if(r.failed || r.error)assert.fail(r.error || 'provider index failed')
        await wait(50)
      }
      assert.fail('Index did not finish')
    }
    const first=await report(key)
    assert.equal(first.coverage.vod.total,6)
    assert.equal((await (await request(path+'row',{})).json()).seed,'North Harbor')
    assert.equal((await (await request(path+'row',{},authorized)).json()).seed,'A Night Out')
    assert.deepEqual(calls.sort(),['get_series','get_series_categories','get_vod_categories','get_vod_streams'])
    await request(path+'detail',{kind:'vod',id:'4',info:{director:'Ada Moon',description:'Remote shores'}})
    assert.equal((await report(key)).coverage.vod.director,4)
    const m3u={type:'m3u',title:'Test playlist',url:origin+'/playlist'},mkey=sourceKey(m3u)
    app.store.sync([change('source/'+mkey,m3u)])
    assert.deepEqual((await report(mkey)).coverage.vod,{total:1,yearFromTitle:1,year:1,genre:1,director:1,synopsis:0,cast:0})
    await app.close()
    app=await startServer(options)
    assert.equal((await request(path+'row',{},authorized)).status,423)
    authorized['X-Viewer-Proof']=(await (await request('viewers/unlock',{id:profile.id,pin:'1234'})).json()).proof
    assert.equal((await report(key)).coverage.vod.director,4)
    assert.equal(calls.length,4)
    // Make the index due, then fail the last provider request. The previous complete snapshot survives.
    const cache=new DatabaseSync(join(dir,'catalog.sqlite'))
    cache.prepare('UPDATE editions SET indexed=? WHERE source=?').run(Date.now()-2*86400000,key)
    cache.close()
    providerUnavailable=true
    const stale=await report(key)
    assert.equal(stale.failed,true)
    assert.equal(stale.coverage.vod.director,4)
    assert.equal((await (await request(path+'row',{},authorized)).json()).seed,'A Night Out')
    const base=app.store.snapshot().rows.find(r=>r.key===sourceRow).version
    await request('sync',{changes:[{...change(sourceRow,null),base}]})
    assert.equal((await request(path+'coverage')).status,404)
  } finally {
    await app?.close()
    await new Promise(done=>provider.close(done))
    await rm(dir,{recursive:true,force:true})
  }
})
