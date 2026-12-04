import { ICON_BADGE_CC, ICON_CHECK, ICON_DOTS, ICON_LANGUAGE } from './icons'
import { qualityLabel } from './quality-badge'
import type { Menu } from './home-playback-tools'

export type QuickControl = 'audio' | 'captions' | 'speed'
const labels = { audio: 'Audio tracks', captions: 'Subtitles', speed: 'Playback speed' }

export function homePlayerToolbar(surface: Element, video: HTMLVideoElement, menu: (control: QuickControl) => Menu,
  live: () => boolean, showTools: () => void) {
  const bar = document.createElement('div')
  bar.className = 'lf-topbar'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', 'Player options')
  bar.innerHTML = `<div class="lf-playing"><strong></strong><span data-resolution hidden></span></div>
    <div class="lf-options"><button type="button" data-quick="speed" aria-label="Playback speed" title="Playback speed">1×</button>
    <button type="button" data-quick="audio" aria-label="Audio tracks" title="Audio tracks">${ICON_LANGUAGE}</button>
    <button type="button" data-quick="captions" aria-label="Subtitles" title="Subtitles">${ICON_BADGE_CC}</button>
    <button type="button" data-tools aria-label="Playback tools" title="Playback tools" aria-haspopup="dialog">${ICON_DOTS}</button></div>
    <section class="lf-quick-panel" aria-label="Track options" hidden><h2></h2><div data-choices></div><button type="button" data-all>Playback tools</button></section>`
  surface.appendChild(bar)
  const panel = bar.querySelector<HTMLElement>('section')!
  const choices = panel.querySelector<HTMLElement>('[data-choices]')!
  const title = bar.querySelector('strong')!
  const badge = bar.querySelector<HTMLElement>('[data-resolution]')!
  const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>('button[data-quick]'))
  let active: HTMLButtonElement | undefined, signature = '', timer: number | undefined
  function close(focus = false) {
    active?.setAttribute('aria-expanded', 'false')
    if (focus) active?.focus()
    active = undefined
    window.clearInterval(timer)
    panel.hidden = true
    signature = ''
  }
  function refresh() {
    const resolution = qualityLabel(video.videoWidth, video.videoHeight)
    badge.textContent = resolution || ''
    badge.hidden = !resolution
    const speed = buttons[0]
    speed.hidden = live()
    speed.textContent = video.playbackRate + '×'
    if (!active) return
    const control = active.dataset.quick as QuickControl
    const current = menu(control)
    const key = JSON.stringify([control, current.choices])
    if (key === signature) return
    signature = key
    panel.querySelector('h2')!.textContent = labels[control]
    const options = current.choices.map(option => {
      const item = document.createElement('button')
      item.type = 'button'
      item.textContent = option.label
      item.setAttribute('aria-pressed', String(option.active))
      if (option.active) item.insertAdjacentHTML('beforeend', ICON_CHECK)
      item.onclick = () => { current.select(option.id); close(true); refresh() }
      return item
    })
    if (options.length) choices.replaceChildren(...options)
    else {
      const message = document.createElement('p')
      message.textContent = control === 'audio' ? 'Playing the default audio track.' : control === 'captions' ? 'No selectable subtitles for this stream.' : 'Home audio conversion plays at 1×.'
      choices.replaceChildren(message)
    }
  }
  for (const trigger of buttons) {
    trigger.setAttribute('aria-expanded', 'false')
    trigger.onclick = () => {
      if (active === trigger) { close(true); return }
      close(); active = trigger
      trigger.setAttribute('aria-expanded', 'true'); panel.hidden = false; refresh()
      const first = choices.querySelector<HTMLButtonElement>('[aria-pressed=true]') || panel.querySelector<HTMLButtonElement>('button')
      first?.focus()
      timer = window.setInterval(refresh, 500)
    }
  }
  const toolsButton = bar.querySelector<HTMLButtonElement>('[data-tools]')!
  toolsButton.onclick = () => { close(); showTools() }
  bar.querySelector<HTMLButtonElement>('[data-all]')!.onclick = () => toolsButton.click()
  bar.onkeydown = event => {
    event.stopPropagation()
    if (event.key === 'Escape' && active) { event.preventDefault(); close(true) }
    if (!active || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    const list = Array.from(panel.querySelectorAll<HTMLButtonElement>('button'))
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    list[(i + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus()
  }
  bar.onfocusout = event => { if (event.relatedTarget && !bar.contains(event.relatedTarget as Node)) close() }
  const outside = (event: Event) => { if (!bar.contains(event.target as Node)) close() }
  document.addEventListener('pointerdown', outside, true)
  const events = ['resize','loadedmetadata','emptied','ratechange','lf-timeline']
  for (const event of events) video.addEventListener(event, refresh)
  refresh()
  return {
    refresh, focus: () => toolsButton.focus(),
    reset(name?: string) { close(); title.textContent = name || ''; title.title = name || ''; refresh() },
    dispose() {
      window.clearInterval(timer)
      document.removeEventListener('pointerdown', outside, true)
      for (const event of events) video.removeEventListener(event, refresh)
      bar.remove()
    },
  }
}
