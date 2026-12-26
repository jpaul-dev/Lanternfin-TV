const id = document.querySelector('main').dataset.request
const el = key => document.getElementById(key)
async function update(allow) {
  const deciding = typeof allow === 'boolean'
  el('yes').disabled = el('no').disabled = true
  try {
    const response = await fetch('/_home/tv-signin/' + (deciding ? 'decide' : 'inspect'),{
      method:'POST',headers:{'Content-Type':'application/json','X-Lanternfin-Home':'1'},
      body:JSON.stringify({id,allow})
    })
    if (!response.ok) throw Error()
    const {name,state} = await response.json()
    el('title').textContent = state === 'pending' ? 'Sign in on this ' + name + '?' : 'TV sign-in'
    el('status').textContent = {pending:'This TV will be able to use your household’s shared sources and sync watch progress.',
      approved:'Approved. You can return to your TV.',denied:'Declined. The TV stays signed out.',expired:'This request expired. Ask the TV for a new QR code.'}[state]
    el('actions').hidden = state !== 'pending'
    el('app').hidden = true
  } catch { el('status').textContent = 'Home could not confirm this request. Reopen the QR in your signed-in browser or phone app.' }
  finally { el('yes').disabled = el('no').disabled = false }
}
el('yes').onclick = () => update(true)
el('no').onclick = () => update(false)
void update()
