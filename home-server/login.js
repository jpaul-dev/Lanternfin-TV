const form = document.getElementById('pair')
const button = form.querySelector('button')
const status = document.getElementById('status')
const joinPage = location.pathname === '/_home/join'
const invite = joinPage ? location.hash.slice(1) : ''
if (joinPage && location.hash) history.replaceState(null, '', location.pathname)

async function signIn(path, credential) {
  button.disabled = true
  status.textContent = 'Joining your home…'
  try {
    const name = /Android|iPhone|iPad/.test(navigator.userAgent) ? 'Phone / tablet browser' : 'Web browser'
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lanternfin-Home': '1' },
      body: JSON.stringify({ ...credential, name }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Could not join this home.')
    if (!(await fetch('/_home/viewers')).ok) throw new Error('Allow cookies for this address to stay signed in.')
    location.replace(result.alreadyPaired ? '/' : '/viewers/')
  } catch (error) {
    status.textContent = error.message
    button.disabled = false
  }
}

form.addEventListener('submit', event => {
  event.preventDefault()
  if (!button.disabled) void signIn('/_home/pair', { code: document.getElementById('code').value })
})

if (invite) {
  void signIn('/_home/join', { invite })
} else {
  // An external link's initial request can omit the browser's SameSite=Strict cookie.
  // The same-origin check can recover that session before asking for another code.
  void fetch('/_home/viewers').then(response => {
    if (response.ok) location.replace(joinPage ? '/' : location.href)
    else if (joinPage) status.textContent = 'Open the entire sign-in link or enter your pairing code.'
  }).catch(() => { status.textContent = 'Could not reach Lanternfin Home. Check your connection and try again.' })
}
