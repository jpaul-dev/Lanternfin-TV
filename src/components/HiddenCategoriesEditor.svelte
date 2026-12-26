<script>
  import { onMount } from "svelte"
  import { getActiveEntry, loadCreds } from "@/scripts/lib/creds.js"
  import { categoryRows, hydrate } from "@/scripts/lib/cache.js"
  import { getHiddenCategories, setCategoryHidden, ensureLoaded, getCategoryMode, getAllowedCategories, setCategoryAllowed, setAllowedCategories } from "@/scripts/lib/preferences.js"
  import { kindLabelPlural } from "@/scripts/lib/kinds.js"

  let kind = $state("live"), query = $state(""), message = $state("")
  let source = $state(""), categories = $state.raw([]), hidden = $state.raw(new Set())
  let select = false, generation = 0, open = false, host
  const matches = $derived(categories.filter(name => name.toLowerCase().includes(query.trim().toLowerCase())))
  let limit = $state(80)
  function sync() {
    select = getCategoryMode(source, kind) === "select"
    const allowed = getAllowedCategories(source, kind)
    const blocked = getHiddenCategories(source, kind)
    hidden = new Set(categories.filter(name => select ? allowed.size && !allowed.has(name) : blocked.has(name)))
  }
  async function load(next = kind) {
    if (!open) return
    const ticket = ++generation
    kind = next
    query = ""; limit = 80; categories = []; hidden = new Set()
    message = "Loading categories…"
    try {
      const [entry] = await Promise.all([getActiveEntry(), ensureLoaded()])
      if (generation !== ticket) return
      if (!entry) { message = "Add a playlist first."; return }
      source = entry._id
      const key = kind === "live" && entry.type !== "xtream" ? "m3u" : kind
      if (entry.type !== "xtream" && kind !== "live") { message = "This playlist uses Live TV categories."; return }
      await hydrate(entry._id, key)
      if (generation !== ticket) return
      let rows = categoryRows(source, key)
      if (!rows.length) {
        const catalog = await import("@/scripts/lib/catalog.js")
        const get = { live:catalog.ensureLive, vod:catalog.ensureVod, series:catalog.ensureSeries }[next]
        await get(await loadCreds(), entry._id)
        if (generation !== ticket) return
        rows = categoryRows(source, key)
      }
      // svelte-ignore prefer_svelte_reactivity -- local scratch set, only the sorted array is rendered
      const names = new Set()
      for (const row of rows) {
        if (row.category) names.add(row.category)
        for (const name of row.categories || []) if (name) names.add(name)
      }
      categories = [...names].sort(new Intl.Collator(undefined,{numeric:true}).compare)
      sync()
      message = categories.length ? "" : "No categories in this section."
    } catch { if (generation === ticket) message = "Couldn’t load categories. Reopen this section to retry." }
  }
  function toggle(name) {
    if (!select) setCategoryHidden(source, kind, name, !hidden.has(name))
    else {
      // Empty allowlists mean all, so first materialize the currently visible set.
      const allowed = getAllowedCategories(source,kind)
      if (!allowed.size || (allowed.size === 1 && allowed.has(name))) {
        if (categories.length - hidden.size <= 1) {
          message = "Keep at least one category selected in Show only mode."
          return
        }
        setAllowedCategories(source,kind,categories.filter(key => key !== name && !hidden.has(key)))
      } else setCategoryAllowed(source,kind,name,hidden.has(name))
    }
    message = ""
    sync()
  }
  onMount(() => {
    const details = host.closest("details")
    const update = () => { open = !!details?.open; if (open) void load(); else generation++ }
    const events = ["xt:active-changed", "xt:cache-revalidated"]
    details?.addEventListener("toggle",update)
    events.forEach(event => document.addEventListener(event,update))
    update()
    return () => { generation++; details?.removeEventListener("toggle",update); events.forEach(event => document.removeEventListener(event,update)) }
  })
</script>
<div bind:this={host} class="chooser">
  <div class="kinds">
    {#each ["live","vod","series"] as tab (tab)}
      <button type="button" aria-pressed={tab === kind} onclick={() => load(tab)}>{kindLabelPlural(tab)}</button>
    {/each}
  </div>
  {#if categories.length}
    <input type="search" aria-label="Find a category" placeholder="Find a category" bind:value={query} oninput={() => limit = 80} />
    <small>{hidden.size} hidden · Changes save automatically for this profile on this device.</small>
  {/if}
  <div aria-live="polite">{message || (!matches.length ? "No matching categories." : "")}</div>
  <div class="groups">
    {#each matches.slice(0,limit) as name (name)}
      <button type="button" class="choice" onclick={() => toggle(name)} aria-label={(hidden.has(name) ? "Show " : "Hide ") + name}>
        <span>{name}</span><strong>{hidden.has(name) ? "Show" : "Hide"}</strong>
      </button>
    {/each}
    {#if matches.length > limit}<button type="button" onclick={() => limit += 80}>More categories</button>{/if}
  </div>
</div>
<style>
  .chooser { display:grid; gap:10px; min-width:0; font-size:.91rem }
  .kinds { display:flex; flex-wrap:wrap; gap:6px }
  button,input { min-height:44px; border:1px solid var(--color-line,#495973); padding:8px 13px; border-radius:12px; color:inherit; background:var(--color-surface-2,#192139); cursor:pointer }
  input { width:100%; min-width:0; cursor:text }
  button[aria-pressed=true] { color:var(--color-on-accent,#0c1b28); background:var(--color-accent,#59dbc3) }
  .groups { max-height:min(45vh,430px); overflow:auto; display:grid; gap:5px }
  .choice { display:flex; align-items:center; justify-content:space-between; gap:12px; text-align:start }
  span { overflow-wrap:anywhere }
  strong { color:var(--color-accent,#59dbc3); font-weight:600 }
  small { font-size:.84rem; opacity:.85 }
  :is(input,button):focus-visible { outline:2px solid currentColor; outline-offset:-3px }
</style>
