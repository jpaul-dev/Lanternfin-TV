import qrcode from 'qrcode-generator'
import { homeAddress, homeEnabled, homeRequest, saveHomeSession } from './home-client'
import { openHomeSettings } from './home-ui'

type Request = {id:string;key:string;url:string;local:string;expires:number}
type Discovery = { start(): void; drain(): string; stop(): void }
const defaultAddress = 'http://lanternfin.local:47820'

export function openTVHomeSignin(platform:string) {
  if (homeEnabled()) { openHomeSettings(); return }
  if (document.getElementById('lf-tv-signin')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'lf-tv-signin'
  dialog.setAttribute('aria-labelledby','lf-tv-signin-title')
  dialog.innerHTML = `<h2 id="lf-tv-signin-title">Sign in with Home</h2><p data-message role="status"></p>
  <div data-qr role="img" aria-label="Scan with your phone camera" hidden></div>
  <button data-local hidden>Use local Home address</button><button data-retry hidden>Get a new QR code</button>
  <div data-choices hidden></div>
  <div data-address-form hidden><label>Home address<input data-address autocomplete="off" spellcheck="false"></label><button data-go>Connect to Home</button></div>
  <div><button data-change>Change Home address</button><button data-manual>Use pairing code</button><button data-close>Close</button></div>`
  const q = <T extends HTMLElement>(name:string) => dialog.querySelector<T>('[data-'+name+']')!
  const previous = document.activeElement as HTMLElement | null
  document.body.appendChild(dialog)
  let generation = 0, timer:ReturnType<typeof setTimeout> | undefined, current:Request | undefined, url = '', local = false
  const send = (base:string,path:string,data:unknown) => homeRequest('tv-signin/'+path,data,{url:base,token:'',homeId:''},6000)
  const release = (base:string,entry:Request,action:string) => send(base,action,{id:entry.id,key:entry.key}).catch(()=>{})
  const discovery = (window as Window & { AndroidHomeDiscovery?: Discovery }).AndroidHomeDiscovery
  let browsing = false
  function stopDiscovery() {
    if (browsing) {
      browsing = false
      try { discovery?.stop() } catch {}
    }
  }
  async function findHomes(ticket: number): Promise<string[]> {
    if (!discovery) return []
    const homes = new Set<string>()
    try {
      discovery.start()
      browsing = true
      for (let i = 0; i < 8 && ticket === generation; i++) {
        await new Promise(resolve => setTimeout(resolve, 250))
        if (ticket !== generation) break
        const results = JSON.parse(discovery.drain())
        for (const item of results) {
          if (typeof item.host !== 'string' || !/^\d+\.\d+\.\d+\.\d+$/.test(item.host) || !Number.isInteger(item.port)) continue
          try { homes.add(homeAddress('http://' + item.host + ':' + item.port)) } catch {}
        }
      }
    } catch {} finally { if (ticket === generation) stopDiscovery() }
    return [...homes]
  }
  function reset() {
    stopDiscovery()
    q('choices').hidden = true
    q('choices').replaceChildren()
    generation++; clearTimeout(timer)
    if (current) void release(url,current,'cancel')
    current = undefined; q('qr').hidden = q('local').hidden = true
  }
  function close() { if (dialog.open) dialog.close(); reset(); dialog.remove(); previous?.focus() }
  dialog.addEventListener('close',()=>{ if (dialog.isConnected) close() })
  function showQR() {
    if (!current) return
    const code = qrcode(0,'M')
    code.addData(local ? current.local : current.url); code.make()
    q('qr').innerHTML = code.createSvgTag({cellSize:5,margin:20,scalable:false})
    q('qr').hidden = false
    q('local').hidden = current.local === current.url
    q('local').textContent = local ? 'Use public Home address' : 'Use local Home address'
    q('message').textContent = 'Scan with your phone camera, then choose Yes or No. This QR code lasts five minutes.'
  }
  function terminal(message:string) {
    reset(); q('message').textContent = message; q('retry').hidden = false; q('retry').focus()
  }
  async function start(discover = false) {
    reset()
    const ticket = generation
    q('retry').hidden = q('address-form').hidden = true
    q('message').textContent = 'Looking for Lanternfin Home…'
    try {
      url = homeAddress(q<HTMLInputElement>('address').value)
      if (discover && url === defaultAddress) {
        const addresses = await findHomes(ticket)
        if (ticket !== generation) return
        if (addresses.length > 1) {
          q('message').textContent = 'Choose the Home computer you want to sign in to.'
          for (const address of addresses) {
            const button = document.createElement('button')
            button.textContent = new URL(address).host
            button.onclick = () => { q<HTMLInputElement>('address').value = address; void start() }
            q('choices').appendChild(button)
          }
          q('choices').hidden = false
          q('choices').querySelector('button')?.focus()
          return
        }
        if (addresses.length) url = addresses[0]
      }
      const base = url
      const entry:Request = await send(base,'start',{platform})
      if (!/^[\w-]{43}$/.test(entry.id) || !/^[\w-]{43}$/.test(entry.key) || !Number.isFinite(entry.expires)) throw Error()
      if (generation !== ticket) {void release(base,entry,'cancel'); return}
      current = entry; local = false; showQR()
      // Use elapsed time locally. A TV with an inaccurate wall clock can still pair.
      const deadline = Date.now()+300000
      async function poll() {
        if (generation !== ticket) return
        if (Date.now() >= deadline) {terminal('This QR code expired. Get a new one to try again.'); return}
        try {
          const result = await send(base,'poll',{id:entry.id,key:entry.key})
          if (generation !== ticket) return
          if (result.state === 'approved') {
            const saved = saveHomeSession(base,result)
            if (homeEnabled()) current = undefined
            await saved
            current = undefined
            await release(base,entry,'finish')
            if (generation !== ticket) return
            if (location.pathname.replace(/\/$/,'') === '/tv/login') location.replace('/tv')
            else location.reload()
            return
          }
          if (result.state !== 'pending') {terminal(result.state === 'denied' ? 'Sign-in declined on the phone.' : 'This request closed. Get a new QR code to try again.'); return}
          q('message').textContent = 'Scan with your phone camera, then choose Yes or No. This QR code lasts five minutes.'
        } catch { if (generation === ticket) q('message').textContent = 'Waiting for Home to reconnect…' }
        if (generation === ticket) timer = setTimeout(poll,2000)
      }
      timer = setTimeout(poll,1000)
    } catch {
      if (generation !== ticket) return
      q('message').textContent = 'Home could not start QR sign-in. Check that Home is running on the same network, or enter its local IP address and port.'
      q('address-form').hidden = false; q<HTMLInputElement>('address').focus()
    }
  }
  q<HTMLInputElement>('address').value = defaultAddress
  q('change').onclick = () => {reset(); q('retry').hidden = true; q('message').textContent = 'Enter the address shown by your Home launcher.'; q('address-form').hidden = false; q('address').focus()}
  q('go').onclick = () => void start()
  q('retry').onclick = () => void start(true)
  q('local').onclick = () => {local = !local; showQR()}
  q('manual').onclick = () => {close(); openHomeSettings()}
  q('close').onclick = close
  dialog.addEventListener('cancel',e=>{e.preventDefault();close()})
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation()
    if (e.key === 'Escape' || [461,10009].includes(e.keyCode)) {e.preventDefault();close();return}
    const direction = ['ArrowDown','ArrowRight'].includes(e.key) ? 1 : ['ArrowUp','ArrowLeft'].includes(e.key) ? -1 : 0
    if (!direction || (document.activeElement === q('address') && ['ArrowRight','ArrowLeft'].includes(e.key))) return
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('input,button')).filter(el=>!el.closest('[hidden]'))
    e.preventDefault(); controls[Math.min(controls.length-1,Math.max(0,controls.indexOf(document.activeElement as HTMLElement)+direction))]?.focus()
  })
  dialog.showModal(); q('close').focus(); void start(true)
}
