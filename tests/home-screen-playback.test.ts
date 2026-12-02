// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { homeScreenPlayback } from '../src/scripts/lib/home-screen-playback'
import type { HomePlayback } from '../src/scripts/lib/home-playback-tools'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren() })

it('opens the Safari picker on the button gesture and hands a movie back at its TV position', async () => {
  const surface = document.createElement('section')
  surface.innerHTML = '<div class="lf-options"><button data-tools></button></div><video></video>'
  document.body.append(surface)
  const local = surface.querySelector('video')!
  Object.defineProperty(local,'webkitShowPlaybackTargetPicker',{value:vi.fn()})
  local.currentTime = 42
  const play = vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue()
  const pause = vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(() => {})
  const fetcher = vi.fn().mockResolvedValue({ok:true,json:async()=>({id:'receiver',url:'https://home.test/_home/screen/movie.mp4'})})
  vi.stubGlobal('fetch',fetcher)
  const player = { live:()=>false, screenSource:()=> 'https://home.test/_home/play/' + 'a'.repeat(48) + '/movie.mp4' } as HomePlayback
  const casting = homeScreenPlayback(surface,local,player)!
  const dialog = surface.querySelector('dialog')!
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')) }
  expect(surface.querySelectorAll('video')).toHaveLength(1)
  surface.querySelector<HTMLButtonElement>('[aria-label="AirPlay"]')!.click()
  await vi.waitFor(()=>expect(dialog.querySelector('video')?.src).toMatch(/\/_home\/screen\//))
  const output = dialog.querySelector('video')!
  const picker = vi.fn()
  Object.defineProperty(output,'webkitShowPlaybackTargetPicker',{value:picker})
  dialog.querySelector<HTMLButtonElement>('[data-pick]')!.click()
  expect(picker).toHaveBeenCalledOnce()
  expect(pause.mock.contexts).not.toContain(local)
  Object.defineProperty(output,'webkitCurrentPlaybackTargetIsWireless',{value:true})
  output.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))
  expect(pause.mock.contexts).toContain(local)
  expect(output.currentTime).toBe(42)
  output.currentTime = 68
  dialog.querySelector<HTMLButtonElement>('[data-here]')!.click()
  expect(local.currentTime).toBe(68)
  expect(play.mock.contexts).toContain(local)
  expect(fetcher).toHaveBeenLastCalledWith('/_home/media-ticket',expect.objectContaining({body:JSON.stringify({release:'receiver'})}))
  casting.dispose()
})
