import '../../styles/home-signin.css'
import { connectHome, disconnectHome, homeConnection, homeEnabled, homeHosted, homeRequest, homeStatus, homeSync } from './home-client'

export function openHomeSettings(): void {
  if (document.getElementById('lanternfin-home-dialog')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'lanternfin-home-dialog'
  dialog.setAttribute('aria-labelledby', 'lf-home-title')
  dialog.innerHTML = `<small>LANTERNFIN · AT HOME</small><h2 id="lf-home-title">Connect to Lanternfin Home</h2>
  <p>Share your saved accounts and movie / episode progress with your household. Each app can still play on its own.</p>
  <details><summary>Audio and captions on LG TVs</summary><small>Install the Home media tools and keep the computer awake to play unsupported audio and PGS captions on LG TVs.</small></details>
  <div data-form><label for="lf-home-address">Home computer address</label><input id="lf-home-address" value="http://lanternfin.local:47820" autocomplete="off" spellcheck="false"><label for="lf-home-code">Pairing code from your phone or Home launcher</label><input id="lf-home-code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="Enter code"><p><small>Run code.bat or ./code.sh on your Home computer to get a code. Connecting shares this app’s saved Xtream accounts and online M3U playlists with paired household devices. Xtream movie and episode progress syncs across platforms. Local files and downloads stay on this device. Use this HTTP connection on a trusted home network.</small></p><button data-connect>Connect this app</button></div>
  <section data-tv hidden><h3>Pair a TV</h3><p>Choose <b>Sign in with Home</b> on the TV and scan its QR with your phone. For manual pairing, get a code below.</p>
  <button data-tv-code>Get TV pairing code</button><p data-tv-result role="status"></p></section>
  <p data-status role="status"></p><p data-address></p><div data-devices></div>
  <div><button data-sync>Sync now</button><button data-disconnect>Disconnect this device</button><button data-close>Done</button></div>`
  document.body.appendChild(dialog)
  const q = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!
  const previous = document.activeElement as HTMLElement | null
  let busy = false
  function render() {
    q("#lf-home-title").textContent = homeEnabled() ? "Manage home connection" : "Connect to Lanternfin Home"
    q('[data-tv]').hidden = !homeEnabled()
    q('[data-form]').hidden = homeEnabled()
    q('[data-sync]').hidden = q('[data-disconnect]').hidden = !homeEnabled()
    q('[data-address]').textContent = homeHosted() ? location.origin : homeConnection()?.url || ''
    q('[data-status]').textContent = homeStatus()
  }
  async function devices() {
    if (!homeEnabled()) return
    try {
      const data = await homeRequest('devices'), container = q('[data-devices]')
      container.replaceChildren()
      for (const device of data.devices) {
        const button = document.createElement('button'); button.dataset.device = ''
        button.textContent = `${device.name}${device.id === data.current ? ' (this device)' : ''} · Forget`
        button.onclick = () => void run(async () => { await homeRequest('revoke', { id: device.id }); if (device.id === data.current) { await disconnectHome(); location.reload() } else await devices() })
        container.append(button)
      }
    } catch { /* Sync status explains an unavailable home. */ }
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    try { await action(); render() } catch (error) { q('[data-status]').textContent = error instanceof Error ? error.message : 'Could not connect.' }
    finally { busy = false }
  }
  q('[data-connect]').onclick = () => void run(async () => {
    await connectHome(q<HTMLInputElement>('#lf-home-address').value, q<HTMLInputElement>('#lf-home-code').value)
    if (location.pathname.replace(/\/$/, '') === '/tv/login') location.replace('/tv')
    else location.reload()
  })
  q('[data-sync]').onclick = () => void run(async () => { await homeSync(); await devices() })
  q('[data-tv-code]').onclick = () => void run(async () => {
    const info = await homeRequest('tv-code', {})
    q('[data-tv-result]').textContent = `${info.address} · ${info.code.match(/.{3}/g).join(' ')} · Valid for one device for five minutes.`
  })
  q('[data-disconnect]').onclick = () => void run(async () => { await disconnectHome(); location.reload() })
  const close = () => { document.removeEventListener('lf:home-changed', render); dialog.close(); dialog.remove(); previous?.focus() }
  q('[data-close]').onclick = close
  dialog.addEventListener('cancel', event => { event.preventDefault(); close() })
  // Predictable linear remote navigation, including on ports without the Android focus manager.
  dialog.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key === 'Escape' || [10009, 461].includes(event.keyCode)) { event.preventDefault(); close(); return }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button,input')).filter(el => !el.closest('[hidden]'))
    const index = focusable.indexOf(document.activeElement as HTMLElement)
    if (index < 0) return
    event.preventDefault(); event.stopPropagation()
    focusable[Math.max(0, Math.min(focusable.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus()
  })
  document.addEventListener('lf:home-changed', render)
  render(); dialog.showModal(); void devices()
  q<HTMLElement>(homeEnabled() ? '[data-sync]' : '#lf-home-address').focus()
}
