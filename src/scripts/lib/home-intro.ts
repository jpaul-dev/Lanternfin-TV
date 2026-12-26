import type { VjsLikeHandle } from './player-runtime'
import { homeHosted, homeRequest } from './home-client'
import { viewerStorageKey } from './home-viewer'

type Segment = { start:number; end:number; duration:number | null }
const fieldKey = () => viewerStorageKey('lf_intro_disabled')
const imdb = (value:unknown) => String(value ?? '').trim().match(/^(?:https?:\/\/(?:www\.)?imdb\.com\/title\/)?(tt\d{5,12})\/?$/i)?.[1].toLowerCase()
export function introForCut(segments:Segment[], seconds:number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return
  const valid = segments.filter(s => s.start >= 0 && s.end > s.start && s.end < seconds)
  // Prefer the closest timed edition. A runtime mismatch is stronger
  // evidence than an undated marker, so never fall back across cuts.
  const timed = valid.filter(s => s.duration != null)
  const delta = (s:Segment) => Math.abs(seconds - (s.duration ?? seconds))
  const best = timed.length ? Math.min(...timed.map(delta)) : 0
  if (best > Math.min(10,Math.max(2,seconds * .003))) return
  const matches = timed.length ? timed.filter(s => delta(s) <= best + 1) : valid
  const first = matches[0]
  if (!first || matches.some(s => Math.abs(s.start - first.start) > 2 || Math.abs(s.end - first.end) > 2)) return
  return first
}

export function seriesIntros() {
  if (!homeHosted()) return
  const editor = document.querySelector<HTMLDetailsElement>('#series-intros')
  if (!editor) return
  const field = editor.querySelector<HTMLInputElement>('[name=imdb]')!
  const enabled = editor.querySelector<HTMLInputElement>('[name=enabled]')!
  const status = editor.querySelector<HTMLElement>('[role=status]')!
  const summary = editor.querySelector<HTMLElement>('[data-intro-state]')!
  let source = '', provider = '', id = '', name = '', year = '', version = 0
  let active: {player:VjsLikeHandle; season:number; episode:number} | undefined
  let cleanup: (()=>void) | undefined
  function report(label:string, note:string) {
    summary.textContent = label
    status.textContent = note
  }
  function clear() {
    ++version
    cleanup?.()
    cleanup = undefined
  }
  async function refresh() {
    clear()
    const serial = version
    if (!enabled.checked) return report('Off','Turn this on to see a button during matching intros.')
    if (!active) return report('On',id ? 'Home checks the episode when playback starts.' : 'Home will check local Wikidata for the series IMDb ID when playback starts. You can also enter one below.')
    const {player,season,episode} = active
    if (!Number.isInteger(season) || !Number.isInteger(episode)) return report('No match','This episode has no season or episode number.')
    try {
      const result = await homeRequest('intro',{id,season,episode,name,year})
      if (serial !== version) return
      if (!result.available) return report('Unavailable','Run skipdb.bat or ./skipdb.sh on the Home computer to install the data.')
      if (!id && !result.resolved) return report('Link series','No unique match in local Wikidata. Enter the series IMDb ID below.')
      if (result.resolved) field.placeholder = result.resolved + ' · Wikidata'
      if (!result.segments?.length) return report('No match','The local snapshot has no approved intro for this episode.')
      const video = player.getMediaElement?.()
      if (!video || !player.duration || !player.currentTime) return report('Unavailable','This player has no seekable timeline.')
      const getDuration = player.duration.bind(player)
      const time = player.currentTime.bind(player)
      const host = video.closest('.art-video-player,.video-js,.shaka-video-container') || video.parentElement
      if (!host) return
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'lf-skip-intro'
      button.textContent = 'Skip intro'
      button.title = 'Skip intro · Timing from SkipDB (ODbL 1.0 + reciprocity)'
      button.hidden = true
      host.append(button)
      let duration = NaN, marker:Segment|undefined
      const render = () => {
        const seconds = getDuration()
        if (seconds !== duration && Number.isFinite(seconds) && seconds > 0) {
          duration = seconds
          marker = introForCut(result.segments,seconds)
          if (marker) report('Matched','Skip intro appears during the opening sequence. Playback only jumps when you choose it.')
          else report('No match','The available timings don’t reliably match this version.')
        }
        const t = time()
        button.hidden = !marker || !(t >= marker.start && t < marker.end) || video.ended || video.readyState < 1
      }
      button.onclick = event => {
        event.stopPropagation()
        if (marker && !button.hidden) {
          time(marker.end)
          button.hidden = true
          video.focus({preventScroll:true})
        }
      }
      button.onkeydown = event => event.stopPropagation()
      const events = ['timeupdate','loadedmetadata','seeked','durationchange','lf-timeline','ended','emptied']
      events.forEach(name => video.addEventListener(name,render))
      cleanup = () => { events.forEach(name => video.removeEventListener(name,render)); button.remove() }
      render()
    } catch { if (serial === version) report('Unavailable','Home couldn’t check the local data. Playback is unaffected.') }
  }
  editor.querySelector('form')!.onsubmit = event => {
    event.preventDefault()
    const override = imdb(field.value)
    if (field.value.trim() && !override) return report('Check ID','Use the series IMDb ID beginning with tt.')
    if (override) localStorage.setItem(source,override)
    else localStorage.removeItem(source)
    field.placeholder = provider || 'tt1234567'
    id = override || provider
    field.value = override || ''
    void refresh()
  }
  enabled.onchange = () => {
    if (enabled.checked) localStorage.removeItem(fieldKey())
    else localStorage.setItem(fieldKey(),'1')
    void refresh()
  }
  return {
    configure(playlist:string, seriesId:number, info:Record<string,unknown>, cached:string|undefined, title:string, premiere:string) {
      name = title
      year = premiere
      source = viewerStorageKey('lf_series_imdb.'+playlist+'.'+seriesId)
      provider = imdb(info.imdb_id) || imdb(info.imdb) || imdb(info.imdb_url) || imdb(cached) || ''
      field.value = imdb(localStorage.getItem(source)) || ''
      field.placeholder = provider || 'tt1234567'
      id = field.value || provider
      enabled.checked = !localStorage.getItem(fieldKey())
      editor.hidden = false
      void refresh()
    },
    play(player:VjsLikeHandle, season:unknown, episode:unknown) {
      const number = (x:unknown) => /^\d+$/.test(String(x)) ? Number(x) : NaN
      active = {player, season:number(season),episode:number(episode)}
      void refresh()
    },
    stop() { clear(); active = undefined }
  }
}
