<script>
  import { onMount } from 'svelte'
  import { getActiveEntry } from '@/scripts/lib/creds.js'
  import { homeRequest, homeRows } from '@/scripts/lib/home-client'
  import { visibleTitle, hydrate } from "@/scripts/lib/cache.js"
  import { sharedSource } from '@/scripts/lib/home-library'
  import { sourceKey } from '../../shared/home-protocol.mjs'
  import { ensureLoaded, getHiddenCategories } from '@/scripts/lib/preferences.js'

  let row = $state(null)
  let message = $state('')
  onMount(() => {
    let serial = 0, timer, lastSignature = '', loadingSignature = '', activeKey = '', live = true
    // Let navigation and the primary shelves finish before ranking a
    // potentially large catalog. Cancel pending work on rapid page changes.
    let queued, leaving = false
    function schedule(force = false) {
      if (leaving || !live) return
      clearTimeout(queued)
      queued = setTimeout(() => void load(force),180)
    }
    async function load(force = false) {
      const ticket = serial
      try {
        const active = await getActiveEntry()
        if (!live || leaving || ticket !== serial) return
        const source = sharedSource(active)
        if (!source || source.type !== 'xtream') { row = null; message = ''; return }
        const key = sourceKey(source)
        if (key !== activeKey) { row = null; message = ''; activeKey = key }
        await ensureLoaded()
        if (!live || leaving || ticket !== serial) return
        const hidden = { vod: [...getHiddenCategories(active._id,'vod')], series: [...getHiddenCategories(active._id,'series')] }
        const prefix = 'progress/' + key + '/'
        const history = homeRows()
        if (!history.some(r => r.key.startsWith(prefix) && r.value)) {
          lastSignature = ''
          loadingSignature = ''
          row = null
          message = 'Watch a movie or an episode in this profile to get suggestions.'
          return
        }
        const version = history.reduce((max,r) => r.key.startsWith(prefix) || r.key === 'source/' + key ? Math.max(max,r.version || 0) : max,0)
        const signature = JSON.stringify([key,version,hidden])
        if ((!force && signature === lastSignature) || signature === loadingSignature) return
        loadingSignature = signature
        const result = await homeRequest('catalog/' + key + '/row',{hidden},undefined,30000)
        if (!live || ticket !== serial || loadingSignature !== signature) return
        loadingSignature = ''
        lastSignature = signature
        await Promise.all([hydrate(active._id, "vod"), hydrate(active._id, "series")])
        if (!live || ticket !== serial) return
        if (result.seed && !visibleTitle(active._id,result.seedKind,result.seedId)) result.seed = null
        result.items = result.items.filter(item => visibleTitle(active._id,item.kind,item.id))
        row = result
        message = result.items.length ? '' : result.refreshing ? 'Checking the catalog on your Home computer…'
          : result.failed && !result.indexed ? 'Home could not read this catalog.'
          : result.empty === 'no-history' ? 'Watch a movie or an episode in this profile to get suggestions.'
          : 'No unwatched titles have a strong enough match yet.'
        clearTimeout(timer)
        if (result.refreshing) timer = setTimeout(() => load(true),2200)
      } catch {
        if (live && ticket === serial) { loadingSignature = ''; lastSignature = ''; row = null; message = 'Suggestions are temporarily unavailable.' }
      }
    }
    const change = () => { serial++; clearTimeout(timer); loadingSignature = ''; row = null; message = ''; lastSignature = ''; schedule(true) }
    const sync = () => schedule()
    const suspend = () => { leaving = true; serial++; loadingSignature = ''; clearTimeout(timer); clearTimeout(queued) }
    const resume = () => { if (leaving) { leaving = false; schedule(true) } }
    window.addEventListener('pagehide',suspend)
    window.addEventListener('pageshow',resume)
    const events = [['xt:active-changed',change],['xt:hidden-categories-changed',change],['lf:home-changed',sync]]
    for (const [event,fn] of events) document.addEventListener(event,fn)
    schedule()
    return () => {
      live = false
      suspend()
      window.removeEventListener('pagehide',suspend)
      window.removeEventListener('pageshow',resume)
      for (const [event,fn] of events) document.removeEventListener(event,fn)
    }
  })
</script>

{#if row || message}
  <section class="space-y-3" aria-labelledby="home-because-title">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="home-because-title" class="text-xl font-semibold text-fg">{row?.seed ? 'Because you watched ' + row.seed : 'Because you watched'}</h2>
      <a class="text-sm text-accent underline" href="/catalog-coverage/">Catalog coverage</a>
    </div>
    {#if message}<p class="text-sm text-fg-2">{message}</p>{/if}
    {#if row?.items.length}
      <ul class="flex gap-3 overflow-x-auto pb-3 snap-x" aria-label="Suggested titles">
        {#each row.items as item (item.kind + item.id)}
          <li class="w-56 shrink-0 snap-start">
            <a class="flex h-full flex-col gap-2 rounded-xl border border-line bg-surface p-4 hover:border-accent focus-visible:outline-accent"
               href={(item.kind === 'vod' ? '/movies/detail?id=' : '/series/detail?id=') + encodeURIComponent(item.id)}>
              <span class="text-xs text-fg-3">{item.kind === 'vod' ? 'Movie' : 'Series'}{item.year ? ' · ' + item.year : ''}</span>
              <strong class="text-fg">{item.name}</strong>
              <span class="mt-auto grid gap-1 pt-2 text-sm text-fg-2">{#each item.reasons as reason}<span>{reason}</span>{/each}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
