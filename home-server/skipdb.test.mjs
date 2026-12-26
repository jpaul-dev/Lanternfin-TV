import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installDump, introIndex, skipLookup } from './skipdb.mjs'

const sample = {status:'approved',media_type:'series',segment_type:'intro',imdb_id:'tt1234567',
  season:1,episode:1,start_ms:12000,end_ms:30000,duration_ms:180000}
const bytes = (segments,generated_at='2026-01-01') => Buffer.from(JSON.stringify({
  license:'ODbL 1.0 + Service Provider Reciprocity', license_url:'https://skipdb.tv/license',
  count:segments.length,generated_at,segments
}))
test('only usable, approved, exact series intro candidates are indexed',()=>{
  const index = introIndex(bytes([sample,...[{status:'pending'},{status:'rejected'},{segment_type:'outro'},
    {end_ms:0},{end_ms:999999},{media_type:'movie'},{start_ms:-1},{duration_ms:28000}].map(x=>({...sample,...x}))]))
  assert.equal(index.status.count,1)
  assert.deepEqual(index.lookup({id:sample.imdb_id,season:1,episode:1}),[{start:12,end:30,duration:180}])
  assert.deepEqual(index.lookup({id:sample.imdb_id,season:2,episode:1}),[])
  assert.throws(()=>introIndex(Buffer.from('{}')))
})
test('local dump stays unchanged, rejects stale or invalid replacements, refreshes without restart',async()=>{
  const dir = await mkdtemp(join(tmpdir(),'lf-intros-'))
  const input = join(dir,'input.json'), target = join(dir,'skipdb-dump.json')
  const worker = skipLookup(dir)
  try {
    const get = () => worker.query({id:sample.imdb_id,season:1,episode:1})
    assert.equal((await get()).available,false)
    await writeFile(input,bytes([sample]))
    await installDump(dir,input)
    assert.equal((await get()).segments[0].start,12)
    assert.deepEqual(await readFile(target),bytes([sample]))
    for (const bad of [Buffer.from('bad'),bytes([sample],'2025-01-01')]) {
      await writeFile(input,bad)
      await assert.rejects(installDump(dir,input))
    }
    assert.deepEqual(await readFile(target),bytes([sample]))
    await writeFile(input,bytes([{...sample,start_ms:5000}],'2026-01-02'))
    await installDump(dir,input)
    assert.equal((await get()).segments[0].start,5)
  } finally { worker.close(); await rm(dir,{recursive:true,force:true}) }
})
