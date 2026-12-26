import { homePlayerMenu } from './home-player-menu'
import { liveReplayWindow } from './home-live-replay'
import { ICON_CLOCK_EDIT, ICON_PLAYER_PAUSE, ICON_PLAYER_PLAY, ICON_REWIND_BACKWARD_10, ICON_REWIND_FORWARD_30 } from './icons'
import type { HomePlayback } from './home-playback-tools'
import '../../styles/home-player.css'

function clock(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds || 0))
  const hours = Math.floor(value / 3600)
  const minutes = String(Math.floor(value / 60) % 60)
  return (hours ? hours + ':' + minutes.padStart(2, '0') : minutes) + ':' + String(value % 60).padStart(2, '0')
}

function parseTime(value: string): number | undefined {
  const parts = value.trim().split(':')
  if (parts.length > 3 || !parts.every((part, index) => index === 0 ? /^\d{1,6}$/.test(part) : /^[0-5]\d$/.test(part))) return
  return parts.reduce((seconds, part) => seconds * 60 + Number(part), 0)
}

/** A touch and keyboard transport inside Artplayer's fullscreen surface.
 * Artplayer owns picture-in-picture, volume and fullscreen. */
export function homePlayerControls(root: HTMLElement, video: HTMLVideoElement, player: HomePlayback) {
  const bottom = root.querySelector<HTMLElement>('.art-bottom')
  if (!bottom) return
  const panel = document.createElement('div')
  panel.className = 'lf-transport'
  panel.innerHTML = `<div class="lf-time-row"><span data-elapsed>0:00</span><input type="range" step="1" value="0" aria-label="Playback position"><span data-duration>0:00</span></div>
    <div class="lf-actions"><button type="button" data-play aria-label="Play">${ICON_PLAYER_PLAY}</button><button type="button" data-back aria-label="Back 10 seconds" title="Back 10 seconds">${ICON_REWIND_BACKWARD_10}</button><button type="button" data-forward aria-label="Forward 30 seconds" title="Forward 30 seconds">${ICON_REWIND_FORWARD_30}</button><button type="button" data-jump aria-label="Go to time" title="Go to time">${ICON_CLOCK_EDIT}<span>Go to time</span></button><button type="button" data-live-indicator hidden>Live</button></div>`
  bottom.insertBefore(panel, bottom.firstChild)
  const actions = panel.querySelector<HTMLElement>('.lf-actions')!
  bottom.querySelector('.art-controls-left')?.prepend(actions)
  const slider = panel.querySelector('input')!
  const text = (selector: string) => bottom.querySelector<HTMLElement>(selector)!
  const play = text('[data-play]')
  const back = bottom.querySelector<HTMLButtonElement>('[data-back]')!
  const liveButton = bottom.querySelector<HTMLButtonElement>('[data-live-indicator]')!
  const dialog = document.createElement('dialog')
  dialog.className = 'lf-time-dialog'
  dialog.setAttribute('aria-label','Go to playback time')
  dialog.innerHTML = `<form><label>Go to time<input placeholder="12:34" aria-describedby="lf-time-help" autocomplete="off" required></label><p id="lf-time-help">Enter seconds, minutes:seconds, or hours:minutes:seconds.</p>
    <div><button type="button">Cancel</button><button type="submit">Seek</button></div></form>`
  const surface = root.querySelector('.art-video-player') ?? root
  // Artplayer moves the player itself under body for web fullscreen.
  // Keep the skin on that node even when the original mount stays behind.
  surface.classList.add('lf-cinema')
  surface.appendChild(dialog)
  const field = dialog.querySelector('input')!
  const conversion = player.conversion
  const time = () => conversion?.active ? conversion.position() : video.currentTime
  const duration = () => conversion?.active ? conversion.duration() : video.duration
  const paused = () => conversion?.active ? conversion.paused : video.paused
  let joinedAt = NaN
  const replay = () => liveReplayWindow(video, player.engine(), joinedAt)
  function seek(target: number) {
    if (conversion?.active) { conversion.seek(target); return }
    if (player.live()) {
      const window = replay()
      if (window && window.end > window.start) video.currentTime = Math.max(window.start, Math.min(window.end, target))
      return
    }
    if (!Number.isFinite(video.duration)) return
    video.currentTime = Math.min(video.duration, Math.max(0, target))
  }
  let dragging = false
  function render() {
    const live = player.live(), finite = !live && Number.isFinite(duration()) && duration() > 0
    const window = live ? replay() : undefined
    const hasReplay = !!window && window.end > window.start
    panel.dataset.live = String(live)
    panel.dataset.replay = String(hasReplay)
    actions.dataset.live = String(live)
    liveButton.hidden = !live
    const behind = window ? Math.max(0, window.edge - time()) : 0
    liveButton.disabled = !window || behind < 3 && !paused()
    liveButton.textContent = liveButton.disabled ? 'Live' : 'Back to live'
    back.hidden = live && !hasReplay
    back.disabled = live ? !hasReplay || time() - window!.start < 1 : !finite
    back.title = live ? 'Replay 10 seconds' : 'Back 10 seconds'
    back.setAttribute('aria-label', back.title)
    const label = paused() ? 'Play' : 'Pause'
    if (play.title !== label) {
      play.innerHTML = paused() ? ICON_PLAYER_PLAY : ICON_PLAYER_PAUSE
      play.title = label; play.setAttribute('aria-label', label)
    }
    for (const button of actions.querySelectorAll<HTMLButtonElement>('[data-forward],[data-jump]')) button.disabled = !finite
    slider.disabled = !(finite || hasReplay)
    slider.setAttribute('aria-label', live ? 'Live replay position' : 'Playback position')
    slider.min = String(hasReplay ? Math.ceil(window!.start) : 0)
    slider.max = String(hasReplay ? Math.floor(window!.end) : finite ? Math.floor(duration()) : 0)
    if (!dragging) slider.value = String(time() || 0)
    const lag = Math.max(0, (window?.edge || 0) - Number(slider.value))
    text('[data-elapsed]').textContent = live ? '−' + clock(lag) : clock(Number(slider.value))
    text('[data-duration]').textContent = live ? 'Live' : finite ? clock(duration()) : '–:––'
    slider.setAttribute('aria-valuetext', live ? clock(lag) + ' behind live' : clock(Number(slider.value)))
    const span = Number(slider.max) - Number(slider.min)
    slider.style.setProperty('--watched', (span > 0 ? 100 * (Number(slider.value) - Number(slider.min)) / span : 0) + '%')
  }
  liveButton.onclick = () => {
    const window = replay()
    if (!window) return
    video.currentTime = window.edge
    void video.play().catch(() => {})
  }
  play.onclick = () => { if (conversion?.active) { if (paused()) conversion.play(); else conversion.pause(); render(); return }; if (paused()) void video.play().catch(() => {}); else video.pause() }
  text('[data-back]').onclick = () => seek(time() - 10)
  text('[data-forward]').onclick = () => seek(time() + 30)
  text('[data-jump]').onclick = () => { field.setCustomValidity(''); field.value = clock(time()); dialog.showModal(); field.select() }
  dialog.querySelector('button')!.onclick = () => dialog.close()
  field.oninput = () => field.setCustomValidity('')
  dialog.querySelector('form')!.onsubmit = event => {
    event.preventDefault()
    const position = parseTime(field.value)
    if (position === undefined || position > duration()) { field.setCustomValidity('Enter a time from 0:00 to ' + clock(duration()) + '.'); field.reportValidity(); return }
    seek(position); dialog.close()
  }
  dialog.onkeydown = event => event.stopPropagation()
  panel.onkeydown = event => event.stopPropagation()
  actions.onkeydown = event => event.stopPropagation()
  slider.oninput = () => { dragging = true; render() }
  slider.onchange = () => { const position = Number(slider.value); dragging = false; seek(position); render() }
  slider.onblur = slider.onpointercancel = () => { dragging = false; render() }
  const startWatching = () => { if (!Number.isFinite(joinedAt) && player.live()) joinedAt = video.currentTime }
  const resetReplay = () => { joinedAt = NaN; dragging = false }
  video.addEventListener('playing', startWatching)
  video.addEventListener('emptied', resetReplay)
  const events = ['timeupdate','progress','durationchange','emptied','playing','pause','seeked','loadedmetadata','lf-timeline']
  for (const event of events) video.addEventListener(event, render)
  render()
  const tools = homePlayerMenu(root, video, player)
  return { reset(title?: string) { resetReplay(); tools.reset(title); render() }, dispose() {
    tools.dispose()
    video.removeEventListener('playing', startWatching)
    video.removeEventListener('emptied', resetReplay)
    for (const event of events) video.removeEventListener(event, render)
    if (dialog.open) dialog.close()
    dialog.remove(); actions.remove(); panel.remove(); surface.classList.remove('lf-cinema')
  } }
}
