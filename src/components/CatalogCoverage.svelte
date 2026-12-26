<script>
  import { onMount } from 'svelte'
  import { homeHosted, homeReady, homeRequest, homeRows } from '@/scripts/lib/home-client'
  import { getActiveEntry } from '@/scripts/lib/creds.js'
  import { sharedSource } from '@/scripts/lib/home-library'
  import { sourceKey } from '../../shared/home-protocol.mjs'

  let sources = $state([]), selected = $state(''), report = $state(null), message = $state('Loading catalog coverage…'), busy = $state(false)
  let timer, serial = 0
  const labels = { synopsis:'Synopsis', genre:'Genre', cast:'Cast', director:'Director', year:'Release year' }
  async function read(refresh = false) {
    const ticket = ++serial
    clearTimeout(timer)
    if (!selected) return
    busy = true
    try {
      const result = await homeRequest('catalog/' + selected + '/coverage',refresh ? {refresh:true} : undefined,undefined,30000)
      if (ticket !== serial) return
      report = result
      message = result.refreshing ? 'Updating from your provider…' : result.failed ? 'The provider could not supply a complete catalog. You can retry.' : ''
      if (result.refreshing || result.wikidata?.matching || (!result.wikidata?.paused && result.wikidata?.state === 'updating')) timer = setTimeout(() => read(),result.refreshing ? 2200 : 6000)
    } catch {
      if (ticket === serial) message = 'Home could not read this source. Check your connection and retry.'
    } finally { if (ticket === serial) busy = false }
  }
  onMount(() => {
    let alive = true
    async function init() {
      if (!homeHosted()) { message = 'Open this report in your signed-in Lanternfin Home.'; return }
      try {
        await homeReady()
        const entry = sharedSource(await getActiveEntry())
        if (!alive) return
        sources = homeRows().filter(r => r.key.startsWith('source/') && r.value).map(r => ({key:r.key.slice(7),name:r.value.title}))
        const current = entry && sourceKey(entry)
        selected = sources.find(s => s.key === current)?.key || sources[0]?.key || ''
        if (selected) await read()
        else message = 'Add an Xtream account or online M3U playlist to see its catalog coverage.'
      } catch { if (alive) message = 'Home could not load the shared sources.' }
    }
    void init()
    return () => {alive = false; serial++; clearTimeout(timer)}
  })
</script>
<div class="space-y-5">
  {#if sources.length}
    <div class="flex flex-wrap items-end gap-3">
      <label class="grid gap-1 text-sm text-fg-2">Source
        <select class="rounded-lg border border-line bg-surface px-3 py-2 text-fg" value={selected} onchange={(event) => { selected=event.currentTarget.value; report=null; message='Loading catalog coverage…'; void read() }}>
          {#each sources as source}<option value={source.key}>{source.name}</option>{/each}
        </select>
      </label>
      <button class="btn" disabled={busy || report?.refreshing} onclick={() => read(true)}>Refresh catalog</button>
    </div>
  {/if}
  <p role="status" class="text-sm text-fg-2">{message || (report?.indexed ? 'Last indexed ' + new Date(report.indexed).toLocaleString() : '')}</p>
  {#if report?.coverage}
    <div class="grid gap-4 md:grid-cols-2">
      {#each (report.type === 'm3u' ? [['vod','Movies'],['episode','Episode entries']] : [['vod','Movies'],['series','Series']]) as [kind,title]}
        {@const counts = report.coverage[kind]}
        <section class="rounded-xl border border-line bg-surface p-5" aria-label={title + ' coverage'}>
          <h2 class="text-xl font-semibold">{title} <span class="text-fg-3">· {counts.total.toLocaleString()}</span></h2>
          {#if counts.total}
            <dl class="mt-4 space-y-3">
              {#each Object.entries(labels) as [field,label]}
                <div>
                  <div class="flex justify-between gap-3 text-sm"><dt>{label}</dt><dd class="tabular-nums">{counts[field].toLocaleString()} · {Math.round(100*counts[field]/counts.total)}%</dd></div>
                  <div aria-hidden="true" class="mt-1 h-1 rounded-full bg-surface-3"><div class="h-full rounded-full bg-accent" style:width={(counts[field]*100/counts.total)+'%'}></div></div>
                </div>
              {/each}
            </dl>
            {#if counts.yearFromTitle}<p class="mt-3 text-xs text-fg-3">{counts.yearFromTitle.toLocaleString()} release years come from years marked in title names.</p>{/if}
            {#if report.wikidata?.snapshot && kind !== 'episode'}
              <p class="mt-3 text-sm text-fg-2">Wikidata matched {(counts.matched || 0).toLocaleString()} of {counts.total.toLocaleString()} and supplied missing genres or credits for {(counts.enriched || 0).toLocaleString()}.</p>
            {/if}
          {:else}<p class="mt-3 text-sm text-fg-2">No entries of this type were indexed.</p>{/if}
        </section>
      {/each}
    </div>
    {#if report.wikidata}
      <section class="rounded-xl border border-line bg-surface p-5" aria-label="Wikidata updates">
        <h2 class="text-lg font-semibold">Wikidata</h2>
        <p class="mt-2 text-sm text-fg-2">{report.wikidata.snapshot ? 'Local copy updated ' + new Date(report.wikidata.snapshot).toLocaleDateString() + '.' : 'No local copy yet.'}
          {#if report.wikidata.matching}Matching your catalog…{/if}
          {#if report.wikidata.paused}Weekly downloads are paused on this Home.
          {:else if report.wikidata.state === 'updating'}Downloading the weekly update…
          {:else if report.wikidata.state === 'failed'}The last download failed. Home will retry automatically.{/if}
        </p>
        <p class="mt-2 text-sm text-fg-2">Home matches movies and series by title and release year. It skips ambiguous matches and uses Wikidata to fill missing genres, directors, and cast. Your library and watch history stay on Home.</p>
      </section>
    {/if}
    <p class="text-sm text-fg-2">{report.type === 'm3u' ? 'Home counts playlist entries identifiable as movies or episodes. Live and unclassified entries are excluded. M3U watch history is currently device-local.' : 'Coverage includes the provider’s catalog lists and details saved as you open titles in Home. Provider categories are counted separately from explicit genre tags when matching titles.'}</p>
  {/if}
</div>
