// @vitest-environment jsdom
import { needsHomeAudio } from '../src/scripts/lib/home-movie-conversion'
import { describe, expect, it, vi } from 'vitest'
import { audioMenu, captionsMenu, qualityMenu, type HomePlayback } from '../src/scripts/lib/home-playback-tools'

const video = () => document.createElement('video')
const player = (values: Partial<HomePlayback>): HomePlayback => ({
  audio: () => null, hlsCaptions: () => null, engine: () => null,
  ...values,
} as HomePlayback)

describe('Home playback track choices', () => {
  it('enables only the chosen native audio track when the engine has no list', () => {
    const el = video()
    const native = [{ enabled: true, language: 'en' }, { enabled: false, language: 'es' }]
    Object.defineProperty(el,'audioTracks',{ value:native })
    const choices = () => audioMenu(el,player({}))
    choices().select(choices().choices[1]!.id)
    expect(native.map(t => t.enabled)).toEqual([false,true])
    expect(choices().choices[1]!.active).toBe(true)
  })
  it('uses the HLS subtitle engine for On and Off, even when the DOM has no in-band tracks', () => {
    const select = vi.fn()
    const source = { list: () => [{ id:'7', label:'French', active:false }], select, dispose:vi.fn(), subscribe:() => () => {} }
    const menu = captionsMenu(video(), player({ hlsCaptions:() => source }))
    expect(menu.choices[0]).toEqual({ id:'off', label:'Off', active:true })
    menu.select('7'); menu.select('off')
    expect(select.mock.calls).toEqual([['7'],[null]])
  })
  it('changes the HLS level and returns control to automatic adaptation', () => {
    const instance = { levels:[{height:480, bitrate:1200000},{height:720, bitrate:2200000}], autoLevelEnabled:true, nextLevel:-1 }
    const menu = qualityMenu(player({ engine:() => ({kind:'hls',instance}) }))
    expect(menu.choices.map(l => l.label)).toEqual(['Auto','480p · 1.2 Mb/s','720p · 2.2 Mb/s'])
    menu.select('1'); expect(instance.nextLevel).toBe(1)
    menu.select('auto'); expect(instance.nextLevel).toBe(-1)
  })
  it('changes DASH picture quality independently of the chosen audio and subtitle tracks', () => {
    const tracks = [{height:480,bandwidth:1200000,active:true},{height:720,bandwidth:2200000,active:false}]
    const text = { id:42, label:'English', active:false }
    const instance = { getVideoTracks:() => tracks, getTextTracks:() => [text], getConfiguration:() => ({abr:{enabled:true}}),
      configure:vi.fn(() => true), selectVideoTrack:vi.fn(), selectTextTrack:vi.fn() }
    const p = player({ engine:() => ({kind:'shaka',instance}) })
    qualityMenu(p).select('1'); qualityMenu(p).select('auto')
    expect(instance.configure.mock.calls).toEqual([[{abr:{enabled:false}}],[{abr:{enabled:true}}]])
    expect(instance.selectVideoTrack).toHaveBeenCalledExactlyOnceWith(tracks[1],true,4)
    const menu = captionsMenu(video(),p)
    menu.select('42'); menu.select('off')
    expect(instance.selectTextTrack.mock.calls).toEqual([[text],[null]])
  })
})

describe('Home audio conversion routing', () => {
  const file = (codec: string) => ({ container:'matroska', audio:[], subtitles:[], conversion:{
    duration:180, video:{codec:'h264',hdr:false}, audio:[{index:1,codec,language:'eng',default:true}], subtitles:[],
  } })
  it('converts DTS even on browsers that claim generic MP4 DTS support', () => {
    const el = video()
    vi.spyOn(el,'canPlayType').mockReturnValue('probably')
    expect(needsHomeAudio(file('dts'),el)).toBe(true)
    expect(needsHomeAudio(file('aac'),el)).toBe(false)
  })
  it('uses the browser codec check for a default Dolby track', () => {
    const el = video()
    vi.spyOn(el,'canPlayType').mockImplementation(type => type.includes('ac-3') ? '' : 'probably')
    expect(needsHomeAudio(file('ac3'),el)).toBe(true)
  })
})
