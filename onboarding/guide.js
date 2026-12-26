// Plain links and complete instructions also work without JavaScript.
const panels = new Map(Array.from(document.querySelectorAll('.device'), panel => [panel.id, panel]))
const choices = Array.from(document.querySelectorAll('.choices a'))
const select = document.querySelector('#device-select')
function showDevice(id) {
  for (const [key, panel] of panels) panel.hidden = key !== id
  for (const link of choices) {
    if (link.hash === '#' + id) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
  select.value = id
}

function route() {
  const id = location.hash.slice(1)
  if (panels.has(id)) {
    showDevice(id)
    panels.get(id).scrollIntoView({ block: 'start' })
  } else if (!id || id === 'devices') showDevice('home')
}
function choose(id) {
  if (!panels.has(id)) return
  if (location.hash !== '#' + id) history.pushState(null, '', '#' + id)
  showDevice(id)
}

document.documentElement.classList.add('enhanced')
select.parentElement.hidden = false
showDevice('home')
route()
for (const link of choices) link.addEventListener('click', event => {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  choose(link.hash.slice(1))
})
select.addEventListener('change', () => choose(select.value))
window.addEventListener('hashchange', route)

// Without JavaScript the form submits the model and architecture terms through Google Advanced Search.
document.querySelector('.model-lookup').addEventListener('formdata', event => {
  const data = event.formData
  const model = data.get('as_q').trim()
  data.delete('as_q')
  data.delete('as_oq')
  data.set('q', model + ' Android TV supported app ABI 32-bit or 64-bit')
})
