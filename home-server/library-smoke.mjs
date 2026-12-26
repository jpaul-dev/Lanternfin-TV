// Run with LANTERNFIN_TEST_MEDIA pointing to a three-minute local MP4.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { startServer, localAddresses } from './server.mjs'
import { openWikidata } from './wikidata.mjs'
import { sourceKey } from '../shared/home-protocol.mjs'

const media = process.env.LANTERNFIN_TEST_MEDIA
const fileSize = (await stat(media)).size
const ip = localAddresses()[0]
if (!ip) throw Error('A local network is required.')
const dataDir = await mkdtemp(resolve(tmpdir(),'lf-library-'))
const wiki = openWikidata(resolve(dataDir,'wikidata.sqlite'))
wiki.exec("INSERT INTO wd_names VALUES('series','north star','2005','Q14'); INSERT INTO wd_imdb VALUES('Q14','tt1234567')")
wiki.close()
const fixture = { imdb_id:'tt1234567',media_type:'series',status:'approved',segment_type:'intro',season:1,episode:1,start_ms:0,end_ms:30000,duration_ms:180000 }
await writeFile(resolve(dataDir,'skipdb-dump.json'),JSON.stringify({
  count:1,license:'ODbL 1.0 + Service Provider Reciprocity',license_url:'https://skipdb.tv/license',
  generated_at:'2026-01-01',segments:[fixture]
}))
const groups = [{category_id:'1',category_name:'Documentaries'},{category_id:'2',category_name:'Drama'},{category_id:'3',category_name:'Test group',is_adult:'1'}]
const items = ['North Star','Forest Walk','Flagged group item','Flagged individual'].map((name,i)=>({
  name,stream_id:20+i,series_id:20+i,category_id:String(i===3?1:i+1),is_adult:i===3?'1':'0',
  container_extension:'mp4',added:String(1770000000+i),last_modified:String(1770000000+i)
}))
const provider = createServer((req,res)=>{
  const url = new URL(req.url,'http://fixture')
  if (url.pathname.endsWith('.mp4')) {
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
    const start = Number(range?.[1] || 0), end = Math.min(fileSize - 1,Number(range?.[2] || fileSize-1))
    res.writeHead(range ? 206 : 200,{ 'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,
      ...(range ? {'Content-Range':'bytes '+start+'-'+end+'/'+fileSize} : {}) })
    createReadStream(media,{start,end}).pipe(res)
    return
  }
  const action = url.searchParams.get('action')
  const payload = !action ? {user_info:{auth:1,status:'Active'},server_info:{url:'fixture'}} :
    action.endsWith('_categories') ? groups : ['get_series','get_vod_streams','get_live_streams'].includes(action) ? items :
    action === 'get_series_info' ? {info:{name:items[0].name,releaseDate:'2005-01-05'},episodes:{1:[
      {id:88,episode_num:1,title:'The beginning',season:1,container_extension:'mp4',info:{duration_secs:180}}
    ]}} : []
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(payload))
})
await new Promise(done=>provider.listen(0,'0.0.0.0',done))
const app = await startServer({dataDir,port:0,mdns:false,runtime:false,webRoot:process.env.LANTERNFIN_TEST_WEB_ROOT})
const base = 'http://127.0.0.1:'+app.server.address().port
const source = {type:'xtream',title:'Sample library',serverUrl:'http://'+ip+':'+provider.address().port,username:'fixture',password:'test-only'}
const key = sourceKey(source)
app.store.sync([{key:'source/'+key,value:source,base:0,op:'fixture-library'},
  {key:'progress/'+key+'/vod/23',value:{position:15,duration:120,completed:false,name:items[3].name},base:0,op:'fixture-progress'}])
const browser = await chromium.launch({channel:'msedge',headless:true})
const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'})
const errors = []
page.on('pageerror', e=>errors.push(e.message))
page.setDefaultTimeout(12000)
const visit = path=>page.goto(base+path)
const snap = name=>page.screenshot({path:'artifacts/library-'+name+'.png'})
const checkClean = async () => {
  const text = await page.locator('body').innerText()
  assert.doesNotMatch(text,/Flagged individual|Flagged group item/)
}
try {
  await visit('/_home/join#'+app.store.invite)
  await page.getByRole('button',{name:'Household',exact:true}).click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('xt_playlists')||'{}').entries?.length)
  await page.waitForTimeout(1000)
  await checkClean()
  await visit('/movies')
  await page.getByText('North Star',{exact:true}).first().waitFor()
  await checkClean()
  const resources = () => page.evaluate(() => {
    const assets = performance.getEntriesByType('resource').filter(r=>r.name.includes('/_astro/'))
    return {bytes:assets.reduce((sum,r)=>sum+r.transferSize,0),count:assets.length,cached:assets.filter(r=>!r.transferSize && r.decodedBodySize).length}
  })
  const initial = await resources()
  await visit('/settings#settings-playlists')
  await page.locator('#settings-playlists-list [aria-controls^="playlist-health-"]').first().click()
  const health = page.locator('#settings-playlists-list [id^="playlist-health-"]').first()
  await health.locator('dl').waitFor()
  await health.screenshot({path:'artifacts/library-health.png'})
  assert(await health.evaluate(el=>el.scrollWidth <= el.clientWidth + 1))
  await visit('/movies')
  await page.getByText('North Star',{exact:true}).first().waitFor()
  const repeat = await resources()
  console.log('Hashed assets · first Movies visit', initial, '· return visit', repeat)
  assert(repeat.count && repeat.cached > repeat.count * .75)
  await visit('/movies/detail?id=23')
  await page.waitForURL(base+'/movies')
  await visit('/series/detail?id=22')
  await page.waitForURL(base+'/series')
  console.log('PASS Household filters the catalog, progress and direct detail links')
  const openFilters = async () => {
    await visit('/settings#settings-library')
    await page.locator('#content-filter').waitFor()
    await page.locator('#card-categories summary').first().click()
    await page.locator('#card-categories').getByRole('button',{name:'Movies',exact:true}).click()
  }
  await openFilters()
  assert(await page.locator('#hide-adult').isChecked())
  assert(await page.locator('#hide-adult').isDisabled())
  const toggle = name=>page.locator('#card-categories').getByRole('button',{name,exact:true}).click()
  await toggle('Hide Drama')
  await page.locator('#content-filter').scrollIntoViewIfNeeded()
  await snap('filters')
  await visit('/movies')
  await page.getByText('North Star',{exact:true}).first().waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(),/Forest Walk/)
  await openFilters()
  await toggle('Show Drama')
  await visit('/movies')
  await page.getByText('Forest Walk',{exact:true}).first().waitFor()
  console.log('PASS Categories hide and restore')
  await visit('/series/detail?id=20')
  await page.locator('#series-detail-resume').click()
  const skip = page.getByRole('button',{name:'Skip intro',exact:true})
  await skip.waitFor()
  await snap('intro')
  await skip.click()
  await page.waitForFunction(()=>document.querySelector('.art-video')?.currentTime >= 29)
  assert.equal(await skip.isVisible(),false)
  console.log('PASS local Wikidata fills missing IMDb ID and Skip intro jumps to the end of the matched opening')
  await visit('/viewers/')
  const request = (name,data)=>page.evaluate(async ({name,data})=>{
    const response=await fetch('/_home/'+name,{method:'POST',headers:{'Content-Type':'application/json','X-Lanternfin-Home':'1'},body:JSON.stringify(data)})
    if (!response.ok) throw Error('Profile setup failed '+response.status)
    return response.json()
  },{name,data})
  const profile = await request('viewers',{name:'Test viewer',pin:'1234'})
  const admin = await fetch(base+'/_home/control',{method:'POST',headers:{'Content-Type':'application/json','X-Home-Control':app.runtime().control},body:JSON.stringify({action:'admin-code'})}).then(r=>r.json())
  const {token} = await request('viewers/admin',{code:admin.code})
  await request('viewers/edit',{id:profile.id,previousName:'Test viewer',name:'Test viewer',adminToken:token,canShowAdult:true})
  await page.reload()
  await page.getByRole('button',{name:'Test viewer'}).click()
  await page.locator('input[name=currentPin]').fill('1234')
  await page.locator('#save-action').click()
  await page.waitForURL(base+'/')
  const filter = page.locator('#hide-adult')
  for (const hide of [false,true]) {
    await visit('/settings#settings-library')
    await page.waitForFunction(()=>document.querySelector('#hide-adult')?.disabled === false)
    assert.equal(await filter.isChecked(),!hide)
    await Promise.all([page.waitForEvent('load'),filter.click()])
    await visit('/movies')
    await page.getByText('North Star',{exact:true}).first().waitFor()
    if (hide) await checkClean()
    else await page.getByText('Flagged individual',{exact:true}).first().waitFor()
  }
  console.log('PASS private viewer can turn filtering off and back on')
  assert.deepEqual(errors,[])
} catch (error) {
  await snap('error')
  console.log('Screen',new URL(page.url()).pathname, (await page.locator('body').innerText()).slice(-260), errors.slice(0,3))
  throw error
} finally {
  await browser.close()
  await app.close()
  provider.closeAllConnections()
  provider.close()
  await rm(dataDir,{recursive:true,force:true})
}
