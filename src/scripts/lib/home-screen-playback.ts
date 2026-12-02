import type { HomePlayback } from './home-playback-tools'

type ScreenVideo = HTMLVideoElement & {
  webkitShowPlaybackTargetPicker?: () => void
  webkitCurrentPlaybackTargetIsWireless?: boolean
}

// The system picker needs a receiver-readable media URL. Give it a separate
// element so choosing or cancelling a TV never replaces Shaka's local buffer.
export function homeScreenPlayback(surface: Element, local: HTMLVideoElement, player: HomePlayback) {
  const airplay = typeof (local as ScreenVideo).webkitShowPlaybackTargetPicker === 'function'
  if (!airplay && !local.remote?.prompt) return
  const name = airplay ? 'AirPlay' : 'Cast'
  const button = document.createElement('button')
  button.type = 'button'
  button.title = name
  button.setAttribute('aria-label', name)
  button.setAttribute('aria-haspopup', 'dialog')
  const glyph = airplay ? '<path d="M7 16H3V4h18v12h-4M12 14l6 7H6z"/>' :
    '<path d="M3 8V5h18v14h-7M3 12a7 7 0 0 1 7 7M3 16a3 3 0 0 1 3 3"/><circle cx="3" cy="19" r=".7" fill="currentColor"/>'
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + glyph + '</svg>'
  surface.querySelector('.lf-options [data-tools]')?.before(button)
  const dialog = document.createElement('dialog')
  dialog.className = 'lf-playback-dialog lf-screen-dialog'
  dialog.setAttribute('aria-label', name)
  dialog.innerHTML = `<header><h2></h2><button type="button" data-close aria-label="Close">×</button></header>
    <p role="status"></p><div class="lf-tool-actions"><button type="button" data-pick>Choose TV</button><button type="button" data-play hidden>Pause</button><button type="button" data-here hidden>Play here</button></div>`
  dialog.querySelector('h2')!.textContent = name
  const status = dialog.querySelector('p')!
  const choose = dialog.querySelector<HTMLButtonElement>('[data-pick]')!
  const transport = dialog.querySelector<HTMLButtonElement>('[data-play]')!
  const here = dialog.querySelector<HTMLButtonElement>('[data-here]')!
  let output: ScreenVideo | undefined
  surface.append(dialog)
  let epoch = 0, grant = '', connected = false, title = ''
  function release(id: string) {
    if (id) void fetch('/_home/media-ticket', { method:'POST', keepalive:true,
      headers:{'Content-Type':'application/json','X-Lanternfin-Home':'1'}, body:JSON.stringify({release:id}) }).catch(() => {})
  }
  function cleanup() {
    epoch++
    connected = false
    button.removeAttribute('aria-pressed')
    transport.hidden = here.hidden = true
    choose.textContent = 'Choose TV'
    choose.disabled = true
    if (output) {
      output.remote?.removeEventListener('connect', onConnect)
      output.remote?.removeEventListener('disconnect', onDisconnect)
      output.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', wireless)
      output.pause(); output.removeAttribute('src'); output.load(); output.remove()
      output = undefined
    }
    release(grant); grant = ''
  }
  function localResume(resume: boolean) {
    const at = output?.currentTime || 0
    cleanup()
    if (!player.live() && Number.isFinite(at) && at > 0) local.currentTime = at
    if (resume) void local.play().catch(() => {})
    if (dialog.open) dialog.close()
  }
  function onConnect() {
    if (connected || !grant || !output) return
    connected = true
    const startAt = local.currentTime
    local.pause()
    button.setAttribute('aria-pressed','true')
    status.textContent = title ? 'On your TV · ' + title : 'Connected to your TV.'
    choose.textContent = 'Change or disconnect TV'
    transport.hidden = here.hidden = false
    if (!player.live() && startAt > 0) output.currentTime = startAt
    void output.play().catch(() => { if (connected) status.textContent = 'Connected. Press Play to start on the TV.' })
  }
  function onDisconnect() { if (connected && output) localResume(!output.paused) }
  function wireless() { if (output?.webkitCurrentPlaybackTargetIsWireless) onConnect(); else onDisconnect() }
  function updatePlay() { transport.textContent = output?.paused ? 'Play' : 'Pause' }
  function localPlay() {
    if (connected) { local.pause(); if (!dialog.open) dialog.showModal() }
  }
  function receiverVideo() {
    const receiver = document.createElement('video') as ScreenVideo
    receiver.playsInline = true
    receiver.preload = 'none'
    receiver.setAttribute('x-webkit-airplay', 'allow')
    receiver.disableRemotePlayback = false
    receiver.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', wireless)
    receiver.remote?.addEventListener('connect', onConnect)
    receiver.remote?.addEventListener('disconnect', onDisconnect)
    receiver.addEventListener('play', updatePlay)
    receiver.addEventListener('pause', updatePlay)
    receiver.addEventListener('error', () => {
      if (output === receiver) status.textContent = 'This TV could not play the stream. Check the TV’s format support and connection to Home.'
    })
    return receiver
  }
  local.addEventListener('play', localPlay)
  transport.onclick = () => {
    if (!output) return
    if (output.paused) void output.play().catch(() => { status.textContent = 'Playback could not start on the TV.' })
    else output.pause()
  }
  here.onclick = () => localResume(true)
  button.onclick = async () => {
    if (!dialog.open) dialog.showModal()
    if (connected) return
    cleanup()
    const source = player.screenSource?.()
    const match = source && /^\/_home\/play\/([a-f0-9]{48})\//.exec(new URL(source, location.href).pathname)
    if (!match) {
      status.textContent = 'Casting is available for direct Home video and HLS streams. This title is using a different playback mode.'
      return
    }
    status.textContent = 'Preparing this title for your TV…'
    const current = epoch
    try {
      const audio = /\.a(\d+)\.mp4$/i.exec(local.currentSrc)
      const response = await fetch('/_home/screen-ticket', {method:'POST', headers:{'Content-Type':'application/json','X-Lanternfin-Home':'1'},
        body:JSON.stringify({id:match[1], track:audio ? Number(audio[1]) : undefined})})
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (current !== epoch) { release(result.id); return }
      grant = result.id
      output = receiverVideo()
      dialog.append(output)
      output.src = result.url
      choose.disabled = false
      status.textContent = 'Choose a TV on the same Wi-Fi.'
      choose.focus()
    } catch { if (current === epoch) status.textContent = 'Home could not prepare this stream for your TV.' }
  }
  choose.onclick = async () => {
    if (!output) return
    // Keep the picker call inside the button gesture on both engines.
    try {
      if (airplay) output.webkitShowPlaybackTargetPicker!()
      else await output.remote.prompt()
    } catch (error) {
      if ((error as Error).name === 'NotAllowedError') return
      status.textContent = 'No TV is available. Check the same Wi-Fi network and open Home over HTTPS for Cast.'
    }
  }
  dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dialog.close()
  dialog.onkeydown = event => event.stopPropagation()
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    if (!connected) cleanup()
    if (dialog.isConnected) button.focus()
  })
  return {
    reset(nextTitle?: string) { title = nextTitle || ''; cleanup(); if (dialog.open) dialog.close() },
    dispose() {
      cleanup()
      local.removeEventListener('play', localPlay)
      dialog.remove(); button.remove()
    },
  }
}
