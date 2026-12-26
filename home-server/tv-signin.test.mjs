import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TVSignIns } from './tv-signin.mjs'
import { HomeStore } from './store.mjs'
import { startServer } from './server.mjs'

test('TV-only collection, expiry, refusal, cancellations, safe retries and revocation',()=>{
  const store = new HomeStore(':memory:')
  let now = 0
  const requests = new TVSignIns(store,()=>now), owner = store.addDevice('Phone')
  try {
    const fresh = () => requests.start('webos','tv')
    const one = fresh(), two = fresh()
    assert.equal(requests.tv('poll',one.id,one.key).state,'pending')
    assert.equal(requests.tv('poll',one.id,one.id).state,'expired')
    requests.decide(one.id,false,owner)
    requests.decide(one.id,true,owner)
    assert.deepEqual(requests.tv('poll',one.id,one.key),{state:'denied'})
    requests.decide(two.id,true,owner)
    const grant=requests.tv('poll',two.id,two.key)
    assert.ok(store.authorize(grant.token))
    assert.deepEqual(requests.tv('poll',two.id,two.key),grant)
    assert.equal(store.devices().length,2)
    assert.equal(requests.describe(two.id).token,undefined)
    requests.tv('finish',two.id,two.key)
    assert.equal(requests.tv('poll',two.id,two.key).state,'expired')
    const revoked = fresh(); requests.decide(revoked.id,true,owner); store.revoke(owner.id)
    assert.equal(requests.tv('poll',revoked.id,revoked.key).state,'denied')
    const cancelled = fresh(); requests.tv('cancel',cancelled.id,cancelled.key)
    assert.equal(requests.describe(cancelled.id).state,'expired')
    const expired = fresh(); now += 300001
    assert.equal(requests.decide(expired.id,true,owner).state,'expired')
  } finally {store.close()}
})

test('signed-in phone can approve through its portal while TV enrollment stays on the LAN',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'lanternfin-tv-signin-'))
  const portal='https://home.example', app=await startServer({dataDir:dir,port:0,runtime:false,mdns:false,accessOrigin:portal})
  const base='http://127.0.0.1:'+app.server.address().port
  const publicDevice=app.store.addDevice('Phone',portal)
  const portalHeaders={host:'home.example',origin:portal}
  const signed={...portalHeaders,cookie:'__Host-lf_home='+publicDevice.token}
  const request=(path,headers,data)=>new Promise((resolve,reject)=>{
    const req=http.request(base+path,{method:data?'POST':'GET',headers:{...headers,'Content-Type':'application/json','X-Lanternfin-Home':'1'}},res=>{
      const chunks=[]
      res.on('data',chunk=>chunks.push(chunk))
      res.on('end',()=>resolve({status:res.statusCode,json:()=>JSON.parse(Buffer.concat(chunks).toString())}))
    })
    req.on('error',reject); req.end(data && JSON.stringify(data))
  })
  try {
    const unpaired=await request('/_home/tv-signin/start',{}, {platform:'android'})
    assert.equal(unpaired.status,200)
    const start=await unpaired.json(), path=new URL(start.url).pathname
    assert.equal(new URL(start.url).origin,portal)
    assert.ok(!start.url.includes(start.key))
    assert.equal((await request(path,portalHeaders)).status,200)
    assert.equal((await request(path.replace(start.id,'A'.repeat(43)),portalHeaders)).status,404)
    assert.equal((await request('/_home/tv-signin/start',signed,{platform:'tizen'})).status,404)
    assert.equal((await request('/_home/tv-signin/decide',portalHeaders,{id:start.id,allow:true})).status,404)
    assert.equal((await request('/_home/tv-signin/decide',{}, {id:start.id,allow:true})).status,401)
    assert.equal((await request('/_home/tv-signin/decide',{...signed,origin:'https://elsewhere.example'}, {id:start.id,allow:true})).status,404)
    const choice=await (await request('/_home/tv-signin/decide',signed,{id:start.id,allow:true})).json()
    assert.deepEqual(choice,{name:'Android TV',state:'approved'})
    assert.equal((await request('/_home/tv-signin/poll',signed,start)).status,404)
    const grant=await (await request('/_home/tv-signin/poll',{},start)).json()
    assert.equal(grant.homeId,app.store.id)
    assert.equal(app.store.authorize(grant.token).publicOrigin,null)
    await request('/_home/tv-signin/finish',{},start)
    assert.equal((await request(path,portalHeaders)).status,404)
  } finally { await app.close();await rm(dir,{recursive:true,force:true}) }
})
