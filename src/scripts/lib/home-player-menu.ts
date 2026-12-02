import { audioMenu, captionsMenu, filePlayback, fillMenu, qualityMenu, type HomePlayback, type PlaybackVideo } from './home-playback-tools'
import { audioDiagnostics } from './home-audio-diagnostics'
import { qualityLabel } from './quality-badge'

export function homePlayerMenu(root: HTMLElement, video: PlaybackVideo, player: HomePlayback) {
  const surface = root.querySelector('.art-video-player') ?? root
  const bar = root.querySelector('.art-controls-left') ?? root.querySelector('.lf-actions')!
  const open = document.createElement('button')
  open.type = 'button'
  open.className = 'lf-tools-open'
  open.setAttribute('aria-haspopup','dialog')
  open.innerHTML = 'Playback tools <span hidden></span>'
  bar.appendChild(open)
  const dialog = document.createElement('dialog')
  dialog.className = 'lf-playback-dialog'
  dialog.setAttribute('aria-label','Playback tools')
  dialog.innerHTML = `<header><h2>Playback tools</h2><button type="button" data-close aria-label="Close playback tools">×</button></header>
    <nav aria-label="Playback panels"><button type="button" data-tracks aria-pressed="true">Tracks &amp; quality</button><button type="button" data-debug aria-pressed="false">Audio diagnostics</button></nav>
    <section data-controls><label>Audio track<select aria-label="Audio track" data-audio></select></label><label>Subtitles<select aria-label="Subtitles" data-cc></select></label>
    <label>Video quality<select aria-label="Video quality" data-quality></select></label><label>Playback speed<select aria-label="Playback speed" data-speed></select></label>
    <div class="lf-tool-actions" data-delay hidden><span>Subtitle timing</span><button type="button" data-earlier aria-label="Subtitles half a second earlier">−0.5 s</button><output></output><button type="button" data-later aria-label="Subtitles half a second later">+0.5 s</button></div></section>
    <section data-diagnostics hidden><p data-finding></p><div class="lf-tool-actions"><button type="button" data-sample>Sample stream audio</button><button type="button" data-mute></button><button type="button" data-tone>Play test tone</button><button type="button" data-copy>Copy report</button></div>
    <dl></dl><textarea hidden readonly aria-label="Audio diagnostics report"></textarea><p role="status" data-copy-status></p></section>
    <footer><button type="button" data-inspect>Inspect file tracks</button><button type="button" data-convert hidden>Use compatible audio</button><p data-hint></p><p role="status" data-status></p></footer>`
  surface.appendChild(dialog)
  const el = <T extends Element = HTMLElement>(name: string) => dialog.querySelector<T>('[data-' + name + ']')!
  const button = (name: string) => el<HTMLButtonElement>(name)
  const select = (name: string) => Array.from(dialog.getElementsByTagName('select')).find(item => item.hasAttribute('data-' + name))!
  const area = dialog.querySelector('textarea')!
  const dl = dialog.querySelector('dl')!
  const badge = open.querySelector('span')!
  const speed = select('speed')
  for (const rate of [.5,.75,1,1.25,1.5,1.75,2]) speed.add(new Option(rate + '×', String(rate)))
  speed.onchange = () => { video.defaultPlaybackRate = Number(speed.value); video.playbackRate = video.defaultPlaybackRate; render() }
  const file = filePlayback(video, player, render)
  const debug = audioDiagnostics(video, player, render)
  let showingDebug = false, refresh: number | undefined, lastRows = '', report = ''
  function updateBadge() {
    const quality = qualityLabel(video.videoWidth, video.videoHeight)
    badge.hidden = !quality
    badge.textContent = quality || ''
  }
  function render() {
    if (!dialog.open) return
    const browser = audioMenu(video, player)
    const fallback = file.menu()
    const conversion = player.conversion
    const audio = conversion?.active ? conversion.menu('audio') : browser.choices.length >= 2 || !fallback.choices.length ? browser : fallback
    fillMenu(select('audio'), audio, 'Browser default', file.busy)
    const captions = conversion?.active ? conversion.menu('subtitles') : captionsMenu(video, player)
    fillMenu(select('cc'), captions, 'No selectable subtitles')
    const dimensions = video.videoWidth ? video.videoWidth + ' × ' + video.videoHeight : 'Waiting for video'
    fillMenu(select('quality'), qualityMenu(player), dimensions)
    speed.value = String(video.playbackRate)
    speed.disabled = !!conversion?.active
    speed.parentElement!.hidden = player.live()
    el('controls').hidden = showingDebug
    el('diagnostics').hidden = !showingDebug
    button('tracks').setAttribute('aria-pressed',String(!showingDebug))
    button('debug').setAttribute('aria-pressed',String(showingDebug))
    button('inspect').hidden = !file.available() || !!file.info
    button('inspect').disabled = file.busy
    button('convert').hidden = !file.info?.conversion && !conversion?.active
    button('convert').textContent = conversion?.active ? 'Use original file' : 'Use compatible audio'
    const hints = []
    if (file.available() && !file.info) hints.push('Read audio formats, channels and embedded subtitles from the file on Home.')
    if (file.info?.subtitles.length && !captions.choices.length) hints.push('Home found ' + [...new Set(file.info.subtitles)].join(', ') + ' subtitles.' + (file.info.conversion?.subtitles.length ? ' Choose compatible audio to display PGS captions.' : ' These tracks are unavailable in the browser.'))
    if (file.info && file.info.audio.length > 1 && audio.choices.length < 2) hints.push(file.info.conversion ? 'Choose compatible audio to switch tracks through Home.' : 'This browser cannot switch the audio tracks in this container.')
    el('hint').textContent = hints.join(' ')
    el('status').textContent = conversion?.active ? conversion.message : file.message
    const offset = player.captions.nudgeDelay(0)
    el('delay').hidden = offset === null
    if (offset !== null) dialog.querySelector('output')!.textContent = offset.toFixed(1) + ' s'
    if (!showingDebug) return
    el('finding').textContent = debug.finding(file.info)
    button('mute').textContent = video.muted ? 'Unmute player' : 'Mute player'
    const choices = audio.choices.filter(c => c.id !== 'default')
    const rows = debug.rows(file.info, choices.length, choices.findIndex(t => t.active))
    if (conversion?.active) rows.unshift(['Home conversion', conversion.message])
    report = ['Lanternfin Home · Audio diagnostics', ...rows.map(([k,v]) => k + ': ' + v)].join('\n')
    if (report !== lastRows) {
      lastRows = report
      dl.replaceChildren(...rows.flatMap(([k,v]) => {
        const dt = document.createElement('dt'), dd = document.createElement('dd')
        dt.textContent = k; dd.textContent = v
        return [dt,dd]
      }))
    }
    button('sample').disabled = debug.sampling()
    button('tone').disabled = debug.sounding()
  }
  open.onclick = () => {
    showingDebug = false; area.hidden = true; el('copy-status').textContent = ''
    dialog.showModal(); render(); button('tracks').focus()
    clearInterval(refresh); refresh = window.setInterval(render, 500)
  }
  button('earlier').onclick = () => { player.captions.nudgeDelay(-.5); render() }
  button('later').onclick = () => { player.captions.nudgeDelay(.5); render() }
  button('mute').onclick = () => { video.muted = !video.muted; render() }
  button('close').onclick = () => dialog.close()
  button('tracks').onclick = () => { showingDebug = false; render() }
  button('debug').onclick = () => { showingDebug = true; render() }
  button('convert').onclick = () => { if (player.conversion?.active) player.restoreOriginal?.(); else file.convert(); render() }
  button('inspect').onclick = () => void file.inspect()
  button('sample').onclick = debug.measure
  button('tone').onclick = () => void debug.testTone()
  button('copy').onclick = async () => {
    try {
      if (!navigator.clipboard) throw new Error()
      await navigator.clipboard.writeText(report)
      el('copy-status').textContent = 'Report copied.'
    } catch {
      area.hidden = false; area.value = report; area.focus(); area.select()
      let copied = false
      try { copied = document.execCommand('copy') } catch { /* Manual copy remains available over HTTP. */ }
      el('copy-status').textContent = copied ? 'Report copied.' : 'Select Copy to copy the highlighted report.'
    }
  }
  dialog.onkeydown = event => event.stopPropagation()
  dialog.addEventListener('close', () => { clearInterval(refresh); debug.stop(); if (open.isConnected) open.focus() })
  for (const event of ['loadedmetadata','resize','emptied']) video.addEventListener(event, updateBadge)
  updateBadge()
  return {
    reset() {
      file.reset(); debug.reset(); lastRows = ''; report = ''; area.value = ''; area.hidden = true
      el('copy-status').textContent = ''; render()
    },
    dispose() {
      clearInterval(refresh); file.reset(); debug.dispose()
      for (const event of ['loadedmetadata','resize','emptied']) video.removeEventListener(event, updateBadge)
      if (dialog.open) dialog.close()
      open.remove(); dialog.remove()
    },
  }
}
