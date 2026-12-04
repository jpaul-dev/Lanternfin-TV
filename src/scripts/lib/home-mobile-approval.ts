import { homeConnection, homeRequest } from './home-client'

export function initMobileTVApproval() {
  const bridge = (window as any).AndroidDeviceInfo
  if (!bridge?.takeTVSignIn) return
  async function receive() {
    const id = bridge.takeTVSignIn()
    if (!/^[\w-]{43}$/.test(id)) return
    document.querySelector('#lf-phone-approval')?.remove()
    const dialog = document.createElement('dialog')
    dialog.id = 'lf-phone-approval'
    dialog.className = 'm-auto max-w-sm rounded-2xl border border-line bg-surface p-6 text-fg'
    dialog.innerHTML = '<h2 class="text-xl font-semibold">TV sign-in</h2><p class="my-4" role="status"></p><div hidden><button class="btn" data-yes>Yes, sign in</button> <button class="btn" data-no>No</button></div><button class="btn" data-close>Close</button>'
    const title = dialog.querySelector('h2')!, status = dialog.querySelector('p')!, actions = dialog.querySelector('div')!
    const connection = homeConnection()
    async function update(allow?:boolean) {
      actions.hidden = true
      try {
        if (!connection) throw Error('Connect this phone app to Lanternfin Home first, or scan in your signed-in browser.')
        const result = await homeRequest('tv-signin/'+(allow === undefined ? 'inspect' : 'decide'),{id,allow},connection)
        if (result.state === 'pending') {
          title.textContent = 'Sign in on this '+result.name+'?'
          status.textContent = 'The TV will be able to use your household’s shared sources and sync watch progress.'
          actions.hidden = false
        } else status.textContent = result.state === 'approved' ? 'Approved. Return to your TV.' : result.state === 'denied' ? 'Sign-in declined.' : 'This request expired or belongs to a different Home.'
      } catch (e) { status.textContent = e instanceof Error ? e.message : 'Home is unavailable.'; actions.hidden = allow === undefined }
    }
    dialog.querySelector<HTMLButtonElement>('[data-yes]')!.onclick = () => void update(true)
    dialog.querySelector<HTMLButtonElement>('[data-no]')!.onclick = () => void update(false)
    dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dialog.close()
    dialog.onclose = () => dialog.remove()
    document.body.append(dialog); dialog.showModal(); await update()
  }
  window.addEventListener('lf:tv-signin',()=>void receive())
  void receive()
}
