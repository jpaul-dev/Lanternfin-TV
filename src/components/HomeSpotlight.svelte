<script>
  import { onMount } from "svelte"
  import { IconPlayerPlayFilled, IconChevronRight } from "@tabler/icons-svelte"
  import { t, LOCALE_EVENT } from "@/scripts/lib/i18n.js"
  import { getActiveEntry } from "@/scripts/lib/creds.js"
  import { ensureLoaded, getContinueWatching, getRecents } from "@/scripts/lib/preferences.js"
  import { getCached, hydrate } from "@/scripts/lib/cache.js"
  import { readCachedLiveChannels } from "@/scripts/lib/live-catalog.ts"
  import { getProgrammesSync, getNowNextForChannel } from "@/scripts/lib/epg-data.js"
  import { sanitizeProviderBackdropUrl } from "@/scripts/lib/morph-detail.js"
  import { cachedImg } from "@/scripts/lib/img-cache.ts"

  let { useHistory } = $props()
  let feature = $state.raw(null)
  let revision = 0

  function newest(items) {
    return items.reduce((pick, item) => {
      if (!item.logo) return pick
      return !pick || item.added > pick.added ? item : pick
    }, null)
  }

  async function selectFeature(id, history) {
    const progress = history && getContinueWatching(id, 8)
      .find(row => row.kind === "vod" || row.seriesId != null)
    const shows = getCached(id, "series")?.data || []
    const movies = getCached(id, "vod")?.data || []
    const show = progress ? progress.kind === "episode" : false
    const resumeId = show ? progress.seriesId : progress?.id
    const current = progress && (show ? shows : movies).find(item => String(item.id) === String(resumeId))
    const freshShow = !progress && newest(shows)
    const freshMovie = !progress && newest(movies)
    const series = show || (freshShow && (!freshMovie || freshShow.added >= freshMovie.added))
    const item = current || (series ? freshShow : freshMovie)
    if (progress || item) {
      const key = series ? "series" : "vod"
      const titleId = resumeId ?? item.id
      const cacheKey = key + "_info_" + titleId
      await hydrate(id, cacheKey)
      const info = getCached(id, cacheKey)?.data?.info
      const poster = item?.logo || progress?.seriesLogo || progress?.logo
      const candidate = sanitizeProviderBackdropUrl(info?.backdrop_path, poster)
      const backdrop = /^https?:\/\//i.test(candidate || "") ? candidate : null
      const href = (series ? "/series/detail?id=" : "/movies/detail?id=") + encodeURIComponent(titleId)
      const episode = show ? [progress.season != null && "S" + progress.season,
        progress.episodeNum != null && "E" + progress.episodeNum].filter(Boolean).join(" ") : ""
      const percent = progress?.duration > 0 ? Math.min(100, Math.round(progress.position / progress.duration * 100)) : 0
      const section = t(series ? "nav.series" : "nav.movies")
      return {
        poster, backdrop, href, percent,
        title: item?.name || progress?.seriesName || progress?.name || section,
        eyebrow: progress ? t("strip.continueWatching") : section,
        meta: [episode, show && progress.episodeTitle, String(item?.year || "").slice(0, 4), item?.genre || info?.genre || item?.category].filter(Boolean).join(" · "),
        description: info?.plot || item?.plot || info?.description,
        play: progress && (href + "&autoplay=1" + (show ? "&episode=" + encodeURIComponent(progress.id) : "")),
        label: percent ? t("tv.detail.resumePercent", { percent }) : t("detail.action.play"),
      }
    }
    const channels = readCachedLiveChannels(id)
    if (!channels.length) return null
    const recent = history && getRecents(id, "live")[0]
    const channel = (recent && channels.find(row => String(row.id) === String(recent.id))) || channels[0]
    const schedule = getProgrammesSync(id)?.programmes
    const currentShow = schedule && getNowNextForChannel(schedule, channel, id)?.current
    return {
      live: true, poster: channel.logo, title: currentShow?.title || channel.name,
      eyebrow: t("nav.livetv"),
      meta: [currentShow && channel.name, channel.category,
        t("hub.channelCount", { count: channels.length.toLocaleString() })].filter(Boolean).join(" · "),
      href: "/livetv", play: "/livetv?channel=" + encodeURIComponent(channel.id),
      label: t("aria.watchLiveTv"), description: currentShow?.description,
    }
  }

  async function reload(token) {
    const [active] = await Promise.all([getActiveEntry(), ensureLoaded()])
    if (token !== revision) return
    if (!active) { feature = null; return }
    await Promise.allSettled(["series", "vod", "live", "m3u"].map(key => hydrate(active._id, key)))
    if (token !== revision) return
    const next = await selectFeature(active._id, useHistory)
    if (token === revision) feature = next
  }

  function refresh() {
    const token = ++revision
    void reload(token).catch(() => { if (token === revision) feature = null })
  }

  $effect(() => {
    // A hidden Continue watching shelf must also hide history in the hero.
    void useHistory
    feature = null
    refresh()
  })

  onMount(() => {
    const events = [LOCALE_EVENT, "xt:catalog-warmed", "xt:progress-changed", "xt:recents-changed"]
    const reset = () => { feature = null; refresh() }
    events.forEach(event => document.addEventListener(event, refresh))
    document.addEventListener("xt:active-changed", reset)
    const timer = window.setInterval(() => { if (feature?.live && !document.hidden) refresh() }, 60_000)
    return () => {
      ++revision
      window.clearInterval(timer)
      events.forEach(event => document.removeEventListener(event, refresh))
      document.removeEventListener("xt:active-changed", reset)
    }
  })
</script>

{#if feature}
  <section class="spotlight" aria-labelledby="feature-title">
    {#if feature.backdrop || feature.poster}
      <img class="spotlight-art" class:soft={!feature.backdrop}
        use:cachedImg={{ url: feature.backdrop || feature.poster, kind: feature.live ? "logo" : "poster" }}
        alt="" referrerpolicy="no-referrer" decoding="async" />
    {/if}
    <div class="spotlight-copy">
      <span class="spotlight-kicker">{feature.eyebrow}</span>
      <h2 id="feature-title"><a href={feature.href}>{feature.title}</a></h2>
      {#if feature.meta}<p class="spotlight-meta">{feature.meta}</p>{/if}
      {#if feature.description}<p class="spotlight-description">{feature.description}</p>{/if}
      {#if feature.percent}
        <div class="spotlight-track"><div style:width={feature.percent + "%"}></div></div>
      {/if}
      <div class="spotlight-actions">
        {#if feature.play}
          <a class="btn-primary" href={feature.play}>
            <IconPlayerPlayFilled aria-hidden="true" size={16} />{feature.label}
          </a>
        {/if}
        <a class={feature.play ? "btn" : "btn-primary"} href={feature.href}>
          {feature.live ? t("aria.browse") : t("list.menu.open")}
          <IconChevronRight aria-hidden="true" size={18} />
        </a>
      </div>
    </div>
    {#if feature.poster && !feature.backdrop}
      <img class="spotlight-cover" class:channel={feature.live}
        use:cachedImg={{ url: feature.poster, kind: feature.live ? "logo" : "poster" }}
        alt="" referrerpolicy="no-referrer" decoding="async" />
    {/if}
  </section>
{/if}
