import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { startServer } from './server.mjs'

test('only owners, PIN holders and the local admin can manage personal profiles; locked sync requires a device-bound proof', async () => {
  const dir = await mkdtemp(resolve(tmpdir(),'lf-profile-permissions-'))
  const app = await startServer({dataDir:dir,port:0,mdns:false,runtime:false})
  const base = 'http://127.0.0.1:' + app.server.address().port + '/_home/'
  const owner = app.store.pair(app.store.code,'First browser','a'), guest = app.store.pair(app.store.code,'Second browser','b')
  const request = (device,path,data,headers={}) => fetch(base + path,{method:data ? 'POST' : 'GET',
    headers:{'X-Lanternfin-Home':'1',Authorization:'Bearer ' + device.token,...headers},body:data && JSON.stringify(data)})
  try {
    const {id} = await (await request(owner,'viewers',{name:'Alex'})).json()
    const edit = (device, changes) => request(device,'viewers/edit',{id,previousName:'Alex',name:'Alex',...changes})
    assert.equal((await edit(guest,{newPin:'1234'})).status,403)
    assert.equal((await edit(owner,{newPin:'1234'})).status,200)
    const headers = {'X-Lanternfin-Viewer':id}
    assert.equal((await request(owner,'state',undefined,headers)).status,423)
    assert.equal((await request(guest,'sync',{changes:[],since:0},headers)).status,423)
    assert.equal((await edit(owner,{name:'Other'})).status,403)
    const {proof} = await (await request(guest,'viewers/unlock',{id,pin:'1234'})).json()
    const valid = {...headers,'X-Viewer-Proof':proof}
    assert.equal((await request(guest,'state',undefined,valid)).status,200)
    assert.equal((await request(owner,'state',undefined,valid)).status,423)
    assert.equal((await edit(guest,{currentPin:'1234',name:'Lex'})).status,200)
    assert.equal((await request(guest,'state',undefined,valid)).status,200)
    const local = await request(owner,'control',{action:'admin-code'},{'X-Home-Control':app.runtime().control})
    const {code} = await local.json()
    const {token:adminToken} = await (await request(owner,'viewers/admin',{code})).json()
    const policy = async () => (await (await request(guest,'state',undefined,valid)).json()).policy
    assert.deepEqual(await policy(),{canShowAdult:false,hideAdult:true})
    assert.equal((await request(guest,'viewers/filter',{hideAdult:false},valid)).status,403)
    assert.equal((await request(owner,'viewers/filter',{hideAdult:false})).status,403)
    const access = (canShowAdult) => edit(owner,{previousName:'Lex',name:'Lex',adminToken,canShowAdult})
    assert.equal((await access(true)).status,200)
    assert.deepEqual(await policy(),{canShowAdult:true,hideAdult:true})
    assert.equal((await request(guest,'viewers/filter',{hideAdult:false},headers)).status,423)
    assert.equal((await request(guest,'viewers/filter',{hideAdult:false},valid)).status,200)
    assert.equal((await policy()).hideAdult,false)
    assert.equal((await request(guest,'viewers/filter',{hideAdult:true},valid)).status,200)
    assert.equal((await policy()).hideAdult,true)
    assert.equal((await access(false)).status,200)
    assert.equal((await policy()).canShowAdult,false)
    assert.equal((await request(guest,'viewers/admin',{code})).status,403)
    assert.equal((await edit(guest,{previousName:'Lex',adminToken})).status,403)
    assert.equal((await edit(owner,{previousName:'Lex',name:'Lex',newPin:'6789',adminToken})).status,200)
    assert.equal((await request(guest,'state',undefined,valid)).status,423)
    for (let i=0;i<5;i++) assert.equal((await request(guest,'viewers/unlock',{id,pin:'1234'})).status,403)
    assert.equal((await request(guest,'viewers/unlock',{id,pin:'6789'})).status,429)
    assert.equal((await edit(owner,{previousName:'Lex',name:'Lex',newPin:'9876',adminToken})).status,200)
    assert.equal((await request(guest,'viewers/unlock',{id,pin:'9876'})).status,200)
    assert.equal((await edit(owner,{id:'household',previousName:'Household',name:'Shared',newPin:'5678',adminToken})).status,400)
    assert.equal((await edit(guest,{id:'household',previousName:'Household',name:'Shared'})).status,403)
    assert.equal((await request(guest,'state')).status,200)
    const list = await (await request(guest,'viewers')).json()
    assert.deepEqual(list.viewers.find(v=>v.id===id),{id,name:'Lex',locked:true,owned:false})
    const legacy = app.store.createViewer('Existing')
    assert.equal((await edit(guest,{id:legacy.id,previousName:'Existing',name:'Existing',newPin:'7654'})).status,403)
    assert.equal((await edit(owner,{id:legacy.id,previousName:'Existing',name:'Existing',newPin:'7654',adminToken})).status,200)
  } finally { await app.close(); await rm(dir,{recursive:true}) }
})
