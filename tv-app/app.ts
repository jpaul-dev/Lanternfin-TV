import { openTVHomeSignin } from "../src/scripts/lib/tv-home-signin"
import { homeEnabled } from "../src/scripts/lib/home-client"
import { syncTVHomeSources } from "./home-sync"
import { homeCompatibilityPlayer } from './home-player'
import './compatibility'
import './app.css'
import './cinema.css'
import { backupUI } from './backup-ui'
import { resetAppData } from './reset'
import { resetUI } from './reset-ui'
import { sourceAccent, clearAccentRoll, type Accent } from './accent'
import { ScreenSaver, bindLifecycle, type AppCommon } from './lifecycle'
import { PlaybackDiagnostics, capabilities, buildInfo, type DiagnosticReport } from './diagnostics'
import { diagnosticsUI } from './diagnostics-ui'
import { choiceDirection, settingsChoices } from './settings-choices'
import { categoryBrowser, playlistCategories } from './category-browser'
import { categoryEditor } from './category-editor'
import { providerGroups, providerResolver } from './provider-browsing'
import { libraryRefresh } from './library-refresh'
import { groupPicker } from './group-picker'
import { libraryUI } from './library-ui'
import { TVDownloads, localDownload, type DownloadPlatform } from './downloads'
import { downloadsUI } from './downloads-ui'
import { updatesUI } from './updates-ui'
import { homeLayoutUI } from './home-layout'
import { homeHero } from './home-hero'
import { TitlePreviews } from './title-previews'
import { findHomeCategories, type HomeCategory } from './source-home'
import { canSeek, scrubOSD } from './playback-osd'
import { subtitleUI, EXTERNAL_SUBTITLE } from './subtitle-ui'
import { mp4SubtitleUI, MP4_SUBTITLE, MKV_SUBTITLE } from './mp4-subtitle-ui'
import { TrackPreferences } from './track-preferences'
import { relatedTitles, type RelatedTitle } from './related-titles'
import { DEFAULT_BROWSE_CHOICE, type BrowseChoice, type BrowseView } from './browse-options'
import { BrowseHistory, browseFocus, resolveBrowseVisit, type BrowseFocus, type BrowseSection, type BrowseVisit } from './browse-history'
import { INTERFACE_LANGUAGES, interfaceLocale, setInterfaceLanguage, staticTranslations, translatedText, tr } from './i18n'
import { contentLanguageChoices, contentLanguageTags } from './content-language'
import { loadCatalog, validateSource, type Source, type Channel, type Catalog } from './catalog'
import { readSource, storeSource } from './storage'
import { guideAddress, readProfiles, rememberProfile, removeProfile, forgetProfiles, saveGuideOffset, saveSourceAccent, sourceId, type SourceProfile } from './profiles'
import { guideOffset, guideOffsetLabel, type GuideCorrection } from './guide-offset'
import { guideMatchUI } from './guide-match-ui'
import { keyAction, moveFocus, atPageEdge, pageEntry, type Direction } from './remote'
import { type AVPlay, type Player, type State, type Aspect } from './player'
import { tvPlayer } from './adaptive-player'
import { channelCard, episodeRow, cardChannel, cardVersions, homeRows, cancelHomeRows } from './presentation'
import { loadCategories, loadCategory, basicDetails, loadTitleDetails, type TitleDetails, type Category, type MediaKind } from './xtream'
import { searchCatalog } from './search'
import { sortCatalog } from './sort'
import { providerLanguage, providerLanguageLabel, watchedFilter } from './browse-filters'
import { groupVariants, type VariantGroup } from './variants'
import { TVLibrary, durationLabel, forgetLibraries, forgetLibrary } from './library'
import { channelId } from './library'
import { ProviderIndex } from './provider-index'
import { CatalogCache, type CatalogSnapshot } from './catalog-cache'
import { TVGuide, nowNext, timeRange, guideDate, type Programme } from './guide'
import { scheduleUI } from './schedule'
import { homeKind } from './source-home'
import { canReplay, replayChannel } from './catchup'
import { navigationIcons } from './icons'
import { LiveQueue, nextEpisode } from './playback-queue'
import { loadAccount } from './account'
import { EpisodeContext, parentSeries } from './episode-context'
import { ACCENTS, LANGUAGES, DEFAULTS, readPreferences, savePreferences, normalizePreferences, applyPreferences } from './preferences'

declare const __TV_TARGET__: 'webos' | 'tizen' | 'browser'
declare global {
  interface Window {
    webapis?: { avplay?: AVPlay; appcommon?: AppCommon }
    tizen?: Partial<DownloadPlatform> & { tvinputdevice?: { registerKey(key: string): void }; application?: { getCurrentApplication(): { exit(): void } } }
  }
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => $<HTMLInputElement>(id)
const select = (id: string) => $<HTMLSelectElement>(id)
const button = (id: string) => $<HTMLButtonElement>(id)
const SCREENS = ['setup', 'catalog', 'schedule', 'playback', 'resume', 'about', 'exit', 'settings', 'detail', 'programme', 'account', 'backup', 'diagnostics', 'manage', 'downloads', 'updates', 'layout', 'visibility', 'guide-match', 'reset'] as const
type Screen = typeof SCREENS[number]
let updatesReturn: 'settings' | 'about' = 'settings'
let downloadsReturn: 'setup' | 'catalog' | 'settings' | 'detail' | 'reset' = 'setup'
let resetReturn: 'setup' | 'settings' = 'settings'
let screen: Screen = 'setup', previousScreen: Screen = 'setup'
let backupReturn: 'settings' | 'setup' | 'manage' | 'reset' = 'settings'
let manageReturn: 'settings' | 'catalog' = 'settings'
let diagnosticsReturn: 'settings' | 'setup' = 'settings'
let channels: Channel[] = [], filtered: Channel[] = [], page = 0, lastChannel = 0
let state: State = 'idle', player: Player | undefined, loading: AbortController | undefined
let controlsTimer: ReturnType<typeof setTimeout> | undefined
let searching: AbortController | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined
let searchResetPending = false
let library: TVLibrary | undefined, activeSource: Source | undefined
let currentChannel: Channel | undefined, pendingChannel: Channel | undefined
let lastTimeline = { position: 0, duration: 0 }, lastSaved = 0
let progressSaveIssue = ''
let libraryView: 'all' | 'favorites' | 'watchlist' | 'recent' = 'all'
let nativeSelectOpen = false
let browseView: 'home' | 'all' | 'search' | MediaKind = 'home'
let refreshReturn: { screen: Screen; view: 'home' | 'all' | 'search' | MediaKind; library: 'all' | 'favorites' | 'watchlist' | 'recent' } | undefined
const refreshDialog = libraryRefresh({ cancel() { cancelLoad(); notice(tr('Refresh cancelled. Your current library is unchanged.')) }, retry() { button('refresh-catalog').click() } })
const browseHistory = new BrowseHistory()
let browseGeneration = 0, enteringBrowse = 0, browseInputRevision = 0, temporaryBrowse = false
let focusedBrowse: BrowseFocus | undefined, pendingBrowseVisit: BrowseVisit | undefined, catalogReturnVisit: BrowseVisit | undefined
let providerCategories: Partial<Record<MediaKind, Category[]>> = {}, providerLoading: AbortController | undefined
let detailInfo: TitleDetails | undefined, detailLoading: AbortController | undefined, episodePage = 0
let detailVariants: Channel[] = [], catalogVariants = new WeakMap<Channel, VariantGroup>()
type DetailVisit = { channel: Channel; variants: Channel[]; season: string; page: number; focus: string; scroll: number }
const detailTrail: DetailVisit[] = []
let detailGeneration = 0, relatedLoading: AbortController | undefined, relatedFor: Channel | undefined, relatedPool: Channel[] | undefined
let relatedItems: RelatedTitle[] = [], relatedTask: Promise<void> = Promise.resolve()
let homeGeneration = 0
let titlePreviews: TitlePreviews | undefined
let playbackReturn: 'catalog' | 'schedule' | 'detail' | 'programme' | 'downloads' = 'catalog'
let programmeReturn: 'catalog' | 'schedule' = 'catalog'
let homeReturn: { node: HTMLElement; scroll: number } | undefined
let providerIndex: ProviderIndex | undefined, indexTimer: ReturnType<typeof setTimeout> | undefined
let browseCategory: (Category & { kind: MediaKind }) | undefined, guide: TVGuide | undefined, guideChannel: Channel | undefined
let guideLoading: AbortController | undefined, guideTimer: ReturnType<typeof setTimeout> | undefined, guideItems: Programme[] = []
let preferences = readPreferences(null), preferenceStorage: Storage | null = null
const trackPreferences = new TrackPreferences()
let trackSnapshot = '', trackMenuDirty = false
let editingSource: Source | undefined, activeGuideUrl: string | undefined, accountLoading: AbortController | undefined
let activeGuideOffset: GuideCorrection = 0
let activeAccent: Accent | undefined
let matching: { guide: TVGuide; library: TVLibrary; channel: Channel } | undefined
const liveQueue = new LiveQueue(), episodeContext = new EpisodeContext()
let zapDigits = '', zapTimer: ReturnType<typeof setTimeout> | undefined, playbackGuideLoading: AbortController | undefined
let playbackProgrammes: Programme[] = []
let guidePreview = false
let contextCard: HTMLElement | undefined, contextChannel: Channel | undefined
let heldCard: HTMLElement | undefined, holdTimer: ReturnType<typeof setTimeout> | undefined, holdOpened = false
let nextTimer: ReturnType<typeof setTimeout> | undefined
let hasPlayed = false, currentAspect: Aspect = 'fit'
let guidePage = 0, selectedProgramme: Programme | undefined, programmeChannel: Channel | undefined, replayLoading: AbortController | undefined
let currentGuideSlot: number | undefined
let guideDayStamp = ''
const catalogCache = new CatalogCache()
const screenSaver = new ScreenSaver(__TV_TARGET__ === 'tizen' ? window.webapis?.appcommon : undefined)
const playbackDiagnostics = new PlaybackDiagnostics()
let suspendedIndex: ProviderIndex | undefined
let away = document.hidden
let keepActiveLibrary = false, cacheSaving: AbortController | undefined, cacheAttempted: ProviderIndex | undefined, forceFresh = false
let activePlaylistCatalog: Catalog | undefined, playlistCachedAt = 0, playlistCachePending = false, playlistCacheMessage = ''
const knownLibraryChannels = new Map<string, Channel>()
let knownLibraryVersion = 0
let pooledLibrary: { index?: ProviderIndex; count: number; channels: Channel[]; known: number; result: Channel[] } | undefined
const PAGE_SIZE = 24
const notice = (message: string) => { $('notice').textContent = message }
const scrub = scrubOSD($('scrub-osd'))
const externalSubtitles = subtitleUI($('track-menu'), $('external-subtitles'), {
  allowed: () => screen === 'playback' && canSeek(player?.timeline(), currentChannel?.mediaKind === 'live', state),
  position: () => player?.timeline().position || 0,
  controlsHeight: () => $('controls').hidden ? 0 : $('controls').getBoundingClientRect().height,
  silence: () => { try { return !!player?.selectTrack?.('subtitle', 'off') } catch { return false } },
  manual: () => { trackPreferences.manual('subtitle'); embeddedSubtitles.cancelAutomatic() },
  changed: () => { embeddedSubtitles.deactivate(); queueTrackRefresh() },
})
const embeddedSubtitles = mp4SubtitleUI($('track-menu'), {
  media: () => currentChannel,
  allowed: () => screen === 'playback' && canSeek(player?.timeline(), currentChannel?.mediaKind === 'live', state),
  position: () => player?.timeline().position || 0,
  activeId: () => externalSubtitles.activeId,
  nativeTracks: () => !!player?.tracks?.().some(track => track.kind === 'subtitle'),
  accept: (id, timeline, update) => { const success = externalSubtitles.embedded(id, timeline, update); if (success && !update) trackPreferences.subtitleApplied(); return success },
  preferredLanguage: () => trackPreferences.subtitleLanguage(preferences, navigator.language),
  changed: () => queueTrackRefresh(),
})
function resetSubtitles() { embeddedSubtitles.reset(); externalSubtitles.reset() }
navigationIcons($('tv-nav'))
function navClock() {
  const stamp = new Date()
  $('nav-clock').textContent = stamp.toLocaleTimeString(interfaceLocale(), { hour: 'numeric', minute: '2-digit' })
}
setInterval(() => { if (!$('tv-nav').hidden && !away) navClock() }, 15000)
const translateStatic = staticTranslations($('app'))
const settingsNote = translatedText($('settings-note')), libraryNote = translatedText($('library-note'))
try { preferenceStorage = localStorage; preferences = readPreferences(localStorage) } catch { /* Session settings still work. */ }
applyPreferences(preferences, document.documentElement, activeAccent)
const hero = homeHero($('home-content'), {
  active: () => screen === 'catalog' && browseView === 'home' && !away && $('card-menu').hidden === true,
  reducedMotion: () => preferences.reducedMotion,
  library: () => library, guide: () => guide, clock: () => preferences.guideClock,
  previews: () => titlePreviews,
  activate: watch, browse: () => openSchedule(),
})

const backups = backupUI($('backup'), () => localStorage, count => { try { sessionStorage.setItem('lanternfin.restored', String(count)) } catch {}; window.location.reload() })
const diagnostics = diagnosticsUI($('diagnostics'), (): DiagnosticReport => ({ schema: 1, app: buildInfo(__TV_TARGET__), capabilities: capabilities(document.querySelector('video') || document.createElement('video')), samsungPlayer: !!window.webapis?.avplay, screenSaver: screenSaver.status, playback: playbackDiagnostics.snapshot() }), () => playbackDiagnostics.clear())
const libraryManager = libraryUI($('manage'), () => { void refreshCards() })
const downloads = new TVDownloads(__TV_TARGET__ === 'tizen' ? window.tizen as DownloadPlatform : undefined)
const downloadView = downloadsUI($('downloads'), downloads, (channel, position) => { playbackReturn = 'downloads'; startWatching(channel, position) })
const resetFlow = resetUI($('reset'), async removeDownloads => {
  const storage = localStorage, session = sessionStorage
  cancelLoad(); cancelBrowseEntry(); cancelProviderLoad(); cancelDetails(); cancelRelated(); cancelGuide()
  searching?.abort(); clearTimeout(searchTimer); clearTimeout(indexTimer); indexTimer = undefined
  providerIndex?.pause(); providerIndex = undefined; suspendedIndex = undefined
  keepActiveLibrary = false; cacheSaving?.abort(); library?.setStorage(null)
  activePlaylistCatalog = undefined; playlistCachePending = false; playlistCachedAt = 0; playlistCacheMessage = ''
  cancelHomeRows(); hero.reset(); titlePreviews?.clear(); titlePreviews = undefined; guide?.clear(); playbackGuideLoading?.abort(); accountLoading?.abort(); replayLoading?.abort()
  clearTimeout(holdTimer); clearTimeout(nextTimer); cancelZap(); episodeContext.clear(); browseHistory.forget()
  resetSubtitles(); player?.stop(); screenSaver.release(); downloads.suspend()
  await resetAppData(storage, session, catalogCache, removeDownloads ? () => downloads.removeAll() : undefined)
  playbackDiagnostics.clear()
}, () => window.location.reload())
const updates = updatesUI($('updates'), __TV_TARGET__, undefined, () => preferences.updateChannel)
const preferenceChoices = settingsChoices($('settings'))
const groups = groupPicker(select('group'))
const categoryList = categoryBrowser($('category-sidebar'), $('category-list'), 'category', () => activeSource?.kind === 'xtream' ? browseCategory?.id : select('group').value)
const schedule = scheduleUI($('schedule'), {
  async channels(category, signal) {
    if (!activeSource) return []
    if (category && library?.categoryVisible('live', category.id) === false) return []
    const categoryChannels = category && activeSource.kind === 'xtream' ? (providerIndex?.cached('live', category) || await loadCategory(activeSource, 'live', category, signal)).channels : undefined
    const pool = categoryChannels || (activeSource.kind === 'xtream' ? libraryPool() : channels), result: Channel[] = []
    for (let index = 0; index < pool.length; index++) {
      const channel = resolveChannel(pool[index])
      if (channel && homeKind(channel) === 'live' && (!category || activeSource.kind === 'xtream' || channel.group === category.name)) result.push(channel)
      if (index % 2048 === 0) { if (signal.aborted) throw new Error('Cancelled'); if (index) await new Promise<void>(resolve => setTimeout(resolve, 0)) }
    }
    return result
  },
  categories: async signal => (await sourceCategories('live', signal)).filter(category => library?.categoryVisible('live', category.id) !== false),
  programmes: (channel, signal, window) => guide?.load(channel, signal, false, window) || Promise.resolve([]),
  clock: () => preferences.guideClock,
  invalidate: () => guide?.refresh(),
  incomplete: () => activeSource?.kind === 'xtream' && !providerIndex?.progress.complete,
  watch(channel, queue) {
    playbackReturn = 'schedule'; liveQueue.reset(queue, channel)
    if (guidePreview && currentChannel && channelId(channel) === channelId(currentChannel)) { returnToPlayback(); return }
    if (guidePreview) releasePlayback()
    startWatching(channel)
  },
  details(channel, programme) { guideChannel = channel; openProgramme(programme, 'schedule') },
  list: () => { void browse('live') }, back: () => guidePreview ? returnToPlayback() : goHome(), sidebar: () => button('nav-live').focus(),
})
function openSchedule() {
  if (!activeSource) return
  browseView = 'live'; libraryView = 'all'; show('schedule'); schedule.open(sourceId(activeSource))
  positionPreview()
}
// Keep the one active decoder attached. Moving a video between DOM parents
// can reload an HLS stream and open a second provider connection.
function positionPreview() {
  if (!guidePreview) return
  const box = $('schedule-preview').getBoundingClientRect(), style = $('player-surface').style
  for (const prop of ['top', 'left', 'width', 'height'] as const) style.setProperty(`--preview-${prop}`, `${box[prop]}px`)
}
window.addEventListener('resize', positionPreview)
function returnToPlayback() {
  guidePreview = false; show('playback'); updatePlaybackContext(); controls()
  button('live-guide').focus()
}
function restoreSchedule() { show('schedule'); if (!away) schedule.resume() }
let categoryDirectory: AbortController | undefined
const guideMatcher = guideMatchUI($('guide-match'), (query, page, signal) => {
  if (!matching || away) throw new Error('Return to the guide and reopen matching to try again.')
  return matching.guide.choices(query, page, signal)
}, id => {
  if (!matching || matching.guide !== guide || matching.library !== library || away) throw new Error('The active source changed. Reopen guide matching.')
  matching.library.setGuideMatch(matching.channel, id); matching.guide.mappingChanged()
}, () => {
  const channel = matching?.channel; show('catalog'); selectGuide(channel); button('guide-match-open').focus()
})
downloads.load()
if (away) downloads.suspend()
function show(next: Screen) {
  if (resetFlow.locked && next !== 'reset') return
  if (guidePreview && next !== 'schedule') releasePlayback()
  if (next !== 'settings') preferenceChoices.close(false)
  if (screen === 'catalog' && browseView === 'home' && next !== 'catalog' && document.activeElement instanceof HTMLElement && $('home-content').contains(document.activeElement)) homeReturn = { node: document.activeElement, scroll: window.scrollY }
  if (next !== 'schedule') schedule.suspend()
  if (next !== 'catalog') { groups.close(false); categoryList.suspend() }
  else if (browseView !== 'home') categoryList.resume()
  // Programme/guide-match screens restore their own guide focus; a later catalog
  // restoration would otherwise move it back to a channel or category.
  const returningToCatalog = next === 'catalog' && !['catalog', 'guide-match', 'programme'].includes(screen) && !enteringBrowse && browseView !== 'home'
  if (screen === 'catalog' && next !== 'catalog') { rememberBrowsePosition(); cancelBrowseEntry(); cancelProviderLoad(); searching?.abort(); clearTimeout(searchTimer); searchTimer = undefined }
  if (screen === 'updates' && next !== 'updates') updates.close()
  if (screen === 'downloads' && next !== 'downloads') downloadView.close()
  if (screen === 'backup' && next !== 'backup') backups.close()
  if (screen === 'reset' && next !== 'reset') resetFlow.close()
  if (screen === 'diagnostics' && next !== 'diagnostics') diagnostics.close()
  if (screen === 'manage' && next !== 'manage') libraryManager.close()
  if (screen === 'layout' && next !== 'layout') layoutEditor.close()
  if (screen === 'visibility' && next !== 'visibility') visibilityEditor.close()
  if (screen === 'guide-match' && next !== 'guide-match') { guideMatcher.close(); matching = undefined }
  if (next !== 'account') { accountLoading?.abort(); accountLoading = undefined }
  if (next !== 'programme') { replayLoading?.abort(); replayLoading = undefined }
  $('card-menu').hidden = true
  if (next !== 'catalog') cancelGuide()
  if (next !== 'catalog') cancelHomeRows()
  if (!['detail', 'playback', 'resume', 'downloads'].includes(next)) { cancelDetails(); detailTrail.length = 0 }
  if (next !== 'detail') cancelRelated()
  screen = next
  $('about-open').hidden = next === 'guide-match' || next === 'reset'
  syncNav()
  document.documentElement.dataset.screen = next
  for (const id of SCREENS) $(id).hidden = id !== next
  $('tv-nav').hidden = !activeSource || !['catalog', 'schedule', 'settings', 'detail', 'account', 'backup', 'diagnostics', 'manage', 'downloads', 'updates', 'layout', 'visibility'].includes(next)
  document.documentElement.classList.toggle('in-library', !$('tv-nav').hidden)
  $('player-surface').hidden = next !== 'playback' && !guidePreview
  $('player-surface').classList.toggle('in-guide', guidePreview)
  $('schedule-playing').hidden = !guidePreview
  $('schedule-playing').textContent = guidePreview ? currentChannel?.name || '' : ''
  if (!$('tv-nav').hidden) navClock()
  document.documentElement.classList.toggle('watching', next === 'playback')
  if (next !== 'playback') { $('track-menu').hidden = true; if (!guidePreview) resetSubtitles() }
  notice('')
  if (next === 'setup') renderProfiles()
  if (next === 'settings') { select('source-guide-offset').value = String(activeGuideOffset); select('source-guide-offset').disabled = !activeSource || activeSource.kind === 'direct'; syncAccent(); syncGuideCorrection() }
  const focus = next === 'setup' ? $('profile-list').querySelector<HTMLElement>('.profile-open') || $('phone-setup') : [...$(next).querySelectorAll<HTMLElement>('button:not(:disabled), input, select')].find(element => !element.closest('[hidden]'))
  focus?.focus()
  if (returningToCatalog && catalogReturnVisit) { pendingBrowseVisit = catalogReturnVisit; void filter(false) }
  if (next === 'detail') void refreshRelated()
  hero.sync()
}
function sourceKind() {
  const kind = select('source-kind').value
  $('cache-options').hidden = !input('remember').checked || kind === 'direct'
  $('login-fields').hidden = kind !== 'xtream'
  $('keep-library-field').hidden = kind === 'direct'
  $('playlist-cache-help').hidden = kind !== 'playlist'
  input('keep-library').disabled = !input('remember').checked
  input('username').required = input('password').required = kind === 'xtream'
  $('url-label').textContent = kind === 'xtream' ? 'Provider server address' : kind === 'direct' ? 'Stream address' : 'Playlist address'
  input('source-url').placeholder = kind === 'xtream' ? 'https://your-provider.example:443' : kind === 'direct' ? 'https://your-provider.example/video.m3u8' : 'https://your-provider.example/playlist.m3u'
  syncChoiceDirections()
}
function currentSource(): Source {
  return validateSource({ kind: select('source-kind').value, url: input('source-url').value, username: input('username').value, password: input('password').value })
}
function setBusy(busy: boolean) {
  for (const id of ['phone-setup', 'connect', 'source-name', 'source-kind', 'source-url', 'username', 'password', 'remember', 'forget', 'profile-new', 'guide-url', 'guide-offset', 'source-advanced-toggle', 'keep-library', 'profile-accent']) ( $(id) as HTMLInputElement).disabled = busy
  for (const item of $('profile-list').querySelectorAll<HTMLButtonElement>('button')) item.disabled = busy
  input('keep-library').disabled = busy || !input('remember').checked
  $('cancel-load').hidden = !busy
  if (busy && screen === 'setup') button('cancel-load').focus()
}
function cancelLoad() { loading?.abort(); loading = undefined; refreshReturn = undefined; refreshDialog.close(); setBusy(false) }

async function connectSource(event: Event) {
  event.preventDefault()
  if (loading) return
  let source: Source, override: string | undefined, offset: GuideCorrection, accent: Accent | undefined
  try { source = currentSource(); override = guideAddress(input('guide-url').value); offset = chosenGuideCorrection('guide-offset'); accent = sourceAccent(select('profile-accent').value) } catch (error) { notice((error as Error).message); return }
  const controller = new AbortController(); loading = controller
  const refreshing = refreshReturn
  const loadingNotice = refreshing ? refreshDialog.progress : notice
  setBusy(true); loadingNotice('Opening your playlist…')
  const fresh = forceFresh; forceFresh = false
  const useCache = input('remember').checked && input('keep-library').checked && source.kind !== 'direct'
  let savedCatalog: CatalogSnapshot | undefined
  let savedPlaylist: (Catalog & { at: number }) | undefined
  let applied = false
  try {
    if (useCache && !fresh) {
      loadingNotice('Checking your saved library…')
      try { if (source.kind === 'playlist') savedPlaylist = await catalogCache.loadPlaylist(source, controller.signal); else savedCatalog = await catalogCache.load(source, controller.signal) } catch { /* Live loading is the fallback for missing/corrupt/unavailable storage. */ }
    }
    if (controller.signal.aborted) return
    const initialCategories = source.kind === 'xtream' ? savedCatalog?.categories.live || await loadCategories(source, 'live', controller.signal) : undefined
    const catalog: Catalog = initialCategories ? { channels: [] as Channel[], skipped: 0 } : savedPlaylist || await loadCatalog(source, controller.signal, progress => {
      if (loading !== controller) return
      const megabytes = (progress.bytes / 1024 / 1024).toFixed(1)
      loadingNotice(`Loading ${megabytes} MB${progress.total ? ` of ${(progress.total / 1024 / 1024).toFixed(1)} MB` : ''} · ${progress.channels.toLocaleString()} streams found. You can cancel at any time.`)
    })
    if (loading !== controller) return
    let nextIndex = source.kind === 'xtream' ? new ProviderIndex(source, initialCategories || []) : undefined
    if (savedCatalog && nextIndex) {
      loadingNotice(`Opening ${savedCatalog.entries.reduce((sum, entry) => sum + entry.channels.length, 0).toLocaleString()} saved titles…`)
      try { await nextIndex.restore(savedCatalog, controller.signal) }
      catch { if (loading !== controller || controller.signal.aborted) return; nextIndex = new ProviderIndex(source, initialCategories || []) }
    }
    if (loading !== controller || controller.signal.aborted) return
    if (refreshing) refreshDialog.applying()
    applied = true
    cancelBrowseEntry(); catalogReturnVisit = undefined; focusedBrowse = undefined; temporaryBrowse = false
    homeGeneration++; cancelHomeRows(); hero.reset(); $('home-rows').replaceChildren()
    channels = catalog.channels; page = 0; input('search').value = ''; libraryView = 'all'; browseView = 'home'
    providerCategories = initialCategories ? { live: initialCategories } : {}; detailInfo = undefined; detailVariants = []; catalogVariants = new WeakMap()
    let storageMessage = '', persisted = false
    try { if (input('remember').checked) { rememberProfile(localStorage, source, input('source-name').value, editingSource, { guideUrl: override, keepLibrary: useCache, guideOffset: offset, accent }); if (editingSource && sourceId(editingSource) !== sourceId(source)) { forgetLibrary(localStorage, editingSource); void catalogCache.forget(editingSource).catch(() => { notice('The previous saved catalog could not be removed. Use Clear saved catalogs in Settings.') }) }; persisted = true }; if (!input('remember').checked) { removeProfile(localStorage, source); forgetLibrary(localStorage, source); storeSource(localStorage, null) }; editingSource = source; renderProfiles() }
    catch (error) { storageMessage = ` ${error instanceof Error && error.message.startsWith('You can save') ? error.message : 'Your TV could not update saved settings. This session will still work.'}` }
    let storage: Storage | null = null
    try { if (persisted) storage = localStorage } catch { /* Session library. */ }
    if (JSON.stringify(activeSource) !== JSON.stringify(source) || !library) {
      knownLibraryChannels.clear()
      knownLibraryVersion++
      library = new TVLibrary(storage, source)
      for (const channel of library.bookmarkedChannels()) knownLibraryChannels.set(channelId(channel), channel)
    } else try { library.setStorage(storage) } catch { storageMessage += ' Library changes could not be saved.' }
    cacheSaving?.abort(); cacheSaving = undefined; cacheAttempted = undefined; keepActiveLibrary = useCache && persisted
    if (!keepActiveLibrary) void catalogCache.forget(source).catch(() => { notice('The saved catalog could not be removed. Use Clear saved catalogs in Settings.') })
    groups.clear(); categoryList.clear()
    activeSource = source; activeGuideUrl = override; activeGuideOffset = offset; episodeContext.clear(); homeReturn = undefined; schedule.reset()
    activePlaylistCatalog = source.kind === 'playlist' ? catalog : undefined
    playlistCachedAt = savedPlaylist?.at || 0; playlistCachePending = !!activePlaylistCatalog && keepActiveLibrary && !playlistCachedAt; playlistCacheMessage = ''
    titlePreviews?.clear(); titlePreviews = source.kind === 'xtream' ? new TitlePreviews(source) : undefined
    activeAccent = accent; applyPreferences(preferences, document.documentElement, activeAccent)
    providerIndex?.pause(); clearTimeout(indexTimer); indexTimer = undefined
    providerIndex = nextIndex; pooledLibrary = undefined
    const sourceLibrary = library
    guide?.clear(); guide = new TVGuide(source, override || catalog.epgUrl, offset, channel => sourceLibrary?.guideMatch(channel)); guideChannel = undefined; browseCategory = undefined
    renderIndexStatus()
    progressSaveIssue = ''
    libraryNote.set(library.persistent ? 'Favorites and recent streams are saved on this TV.' : persisted ? 'Your source is saved, but library changes last for this session. Reopen the source to retry saving them.' : 'Favorites and recent streams last for this session. Enable Remember this source to save them.')
    $('return-catalog').hidden = false
    // Credentials remain only in the form/session unless saving was explicitly chosen.
    await updateGroups(); await filter(); if (loading !== controller || controller.signal.aborted) return
    if (refreshing) {
      refreshReturn = undefined; refreshDialog.close(false)
      if (refreshing.screen === 'settings') { show('settings'); button('settings-refresh').focus() }
      else if (refreshing.view === 'home') goHome()
      else if (refreshing.view === 'all') await browseLibrary(refreshing.library)
      else await browse(refreshing.view)
    } else goHome()
    if (loading !== controller || controller.signal.aborted) return
    startIndex()
    savePlaylistCache()
    notice((catalog.skipped ? `${catalog.skipped} entries with invalid addresses were skipped.` : '') + storageMessage)
    return persisted || !input('remember').checked
  } catch (error) {
    if (loading === controller) {
      if (refreshing && !applied) refreshDialog.failed((error as Error).message)
      else { if (refreshing) { refreshReturn = undefined; refreshDialog.close(false); goHome() }; notice((error as Error).message) }
    }
  }
  finally { if (loading === controller) { loading = undefined; setBusy(false); if (screen === 'setup') button('connect').focus() } }
}
$('source-form').addEventListener('submit', event => { void connectSource(event) })
$('phone-setup').onclick = () => openTVHomeSignin(__TV_TARGET__)
$('cancel-load').onclick = () => { cancelLoad(); notice('Loading cancelled.'); button('connect').focus() }
select('source-kind').onchange = () => { input('keep-library').checked = false; sourceKind() }
input('remember').onchange = async () => {
  $('cache-options').hidden = !input('remember').checked || select('source-kind').value === 'direct'
  input('keep-library').disabled = !input('remember').checked
  if (input('remember').checked) return
  input('keep-library').checked = false
  try {
    if (editingSource) { removeProfile(localStorage, editingSource); forgetLibrary(localStorage, editingSource); if (activeSource && sourceId(activeSource) === sourceId(editingSource)) { library?.setStorage(null); keepActiveLibrary = false; cacheSaving?.abort() }; await catalogCache.forget(editingSource) }
    renderProfiles(); libraryNote.set('Favorites and recent streams last for this session.')
  }
  catch { notice('The TV could not remove saved settings. Try clearing app data in TV settings.') }
}
$('forget').onclick = async () => {
  activeAccent = undefined; select('profile-accent').value = ''; applyPreferences(preferences)
  activeGuideOffset = 0; select('guide-offset').value = '0'; syncChoiceDirections()
  browseHistory.forget(); cancelBrowseEntry(); catalogReturnVisit = undefined
  groups.clear(); categoryList.clear()
  pooledLibrary = undefined; knownLibraryVersion++
  keepActiveLibrary = false; cacheSaving?.abort()
  activePlaylistCatalog = undefined; playlistCachePending = false; playlistCachedAt = 0; playlistCacheMessage = ''
  episodeContext.clear()
  titlePreviews?.clear(); titlePreviews = undefined; hero.reset(); cancelHomeRows(); $('home-rows').replaceChildren()
  cancelGuide(); guide?.clear(); guide = undefined; guideChannel = undefined; guideItems = []
  providerIndex?.pause(); providerIndex = undefined; clearTimeout(indexTimer); indexTimer = undefined; cancelDetails(); detailInfo = undefined
  try { forgetProfiles(localStorage); forgetLibraries(localStorage); library = undefined; activeSource = undefined; editingSource = undefined; activeGuideUrl = undefined; knownLibraryChannels.clear(); providerCategories = {}; channels = []; filtered = []; $('return-catalog').hidden = true; input('remember').checked = false; input('source-name').value = input('source-url').value = input('username').value = input('password').value = input('guide-url').value = ''; renderProfiles(); await catalogCache.forget(); notice('Saved sources, catalogs, favorites, and history removed.'); input('source-url').focus() }
  catch { notice('The TV could not remove its saved settings. Try clearing app data in TV settings.') }
}

async function filter(resetPage = true) {
  searchResetPending ||= resetPage
  resetPage = searchResetPending
  searching?.abort(); clearTimeout(searchTimer); searchTimer = undefined
  if (resetPage) { pendingBrowseVisit = undefined; focusedBrowse = document.activeElement instanceof HTMLElement && $('browse-content').contains(document.activeElement) ? browseFocus(document.activeElement) : undefined }
  const controller = new AbortController(); searching = controller
  $('browse-empty').hidden = true
  $('result-count').textContent = 'Searching your streams…'
  setSearchBusy(true)
  try {
    const tags = new Set<string>(), language = browseView === 'live' ? '' : select('language-filter').value
    const include = (channel: Channel) => {
      if (!visibleChannel(channel)) return false
      const kind = select('media-filter').value
      if (['search', 'all'].includes(browseView) && kind && (kind === 'series' ? !['series', 'episode'].includes(channel.mediaKind || '') : (channel.mediaKind || 'live') !== kind)) return false
      if (browseView !== 'live' && !watchedFilter(select('watched-filter').value, !!library?.isWatched(channel))) return false
      if (libraryView === 'favorites' && !library?.isFavorite(channel)) return false
      if (libraryView === 'watchlist' && !library?.isWatchlisted(channel)) return false
      if (libraryView === 'recent' && !library?.lastPlayed(channel)) return false
      if (['live', 'movie', 'series'].includes(browseView) && !(browseView === 'series' ? ['series', 'episode'].includes(channel.mediaKind || '') : (channel.mediaKind || 'live') === browseView)) return false
      const tag = providerLanguage(channel); tags.add(tag)
      return !language || language === tag
    }
    const pool = activeSource?.kind === 'xtream' && (libraryView !== 'all' || ['search', 'all'].includes(browseView)) ? libraryPool() : channels
    const order = browseView === 'live' ? 'provider' : select('sort-order').value
    const resolve = activeSource?.kind === 'xtream' ? providerResolver(providerIndex, allowedCategory, select('group').value) : undefined
    let matches = await searchCatalog(pool, input('search').value, resolve ? '' : select('group').value, controller.signal, include, resolve)
    if (order !== 'rating') matches = await sortCatalog(matches, order, controller.signal)
    let variants = new WeakMap<Channel, VariantGroup>()
    if (preferences.groupLanguages && libraryView === 'all' && browseView !== 'live') { const grouped = await groupVariants(matches, contentLanguage(), controller.signal); matches = grouped.channels; variants = grouped.groups }
    if (order === 'rating') matches = await sortCatalog(matches, order, controller.signal) // Rank the version actually shown on each card.
    if (searching !== controller) return
    catalogVariants = variants
    const languageSelect = select('language-filter'); languageSelect.replaceChildren(new Option('All languages', ''))
    if (language) tags.add(language)
    for (const tag of [...tags].sort((a, b) => providerLanguageLabel(a).localeCompare(providerLanguageLabel(b)))) languageSelect.add(new Option(providerLanguageLabel(tag), tag))
    languageSelect.value = language
    $('language-field').hidden = !language && ![...tags].some(tag => tag !== 'untagged')
    if (libraryView === 'recent' && select('sort-order').value === 'provider') matches.sort((a, b) => (library?.lastPlayed(b)?.at || 0) - (library?.lastPlayed(a)?.at || 0))
    if (libraryView === 'watchlist' && select('sort-order').value === 'provider') { const order = new Map([...(library?.watchlist || [])].reverse().map((id, index) => [id, index])); matches.sort((a, b) => order.get(channelId(a))! - order.get(channelId(b))!) }
    const complete = !providerIndex || !!browseCategory || providerIndex.progress.complete
    let visit: BrowseVisit | undefined, restored: Awaited<ReturnType<typeof resolveBrowseVisit>> | undefined
    // Resolve the current focus, not the card selected when indexing started.
    // If the user moves during a cooperative scan, reconsider that new anchor.
    while (true) {
      visit = pendingBrowseVisit
      const active = !resetPage && screen === 'catalog' && document.activeElement instanceof HTMLElement && $('channels').contains(document.activeElement) ? document.activeElement : undefined
      const focus = active && browseFocus(active), anchor = visit || (focus?.kind === 'title' ? { page, focus } : undefined)
      restored = anchor ? await resolveBrowseVisit(matches, anchor, PAGE_SIZE, complete, controller.signal) : undefined
      if (searching !== controller || controller.signal.aborted) return
      if (visit ? pendingBrowseVisit !== visit : active && document.activeElement !== active) continue
      break
    }
    searching = undefined; searchResetPending = false
    filtered = matches; page = restored?.page ?? (resetPage ? 0 : Math.min(page, Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1))); render()
    if (visit && restored && pendingBrowseVisit === visit && !restored.pending && screen === 'catalog') {
      // Until indexing finishes, keep the anchor as new sorted titles arrive.
      // Any remote/pointer input or changed query relinquishes this restoration.
      pendingBrowseVisit = complete ? undefined : visit; restoreBrowsePosition(visit, restored.missing || restored.moved)
    } else if (restored?.moved && document.activeElement instanceof HTMLElement && $('channels').contains(document.activeElement)) document.activeElement.scrollIntoView?.({ block: 'nearest' })
  } catch { /* Superseded searches do not replace current results. */ }
  finally { if (searching === controller) { searching = undefined; setSearchBusy(!!searchTimer) } }
}
function setSearchBusy(busy: boolean) {
  $('channels').setAttribute('aria-busy', String(busy))
  const wait = busy && (searchResetPending || !!enteringBrowse)
  button('previous').disabled = wait || page === 0
  button('next').disabled = wait || (page + 1) * PAGE_SIZE >= filtered.length
  button('page-go').disabled = wait || filtered.length <= PAGE_SIZE
}
// Never issue provider detail requests as the user flies through the grid.
// Reuse artwork and metadata from this source's catalog or title cache.
function featureTitle(channel?: Channel) {
  const feature = $('browse-feature'), art = $<HTMLImageElement>('browse-art')
  feature.hidden = !channel || !['movie', 'series'].includes(browseView)
  feature.closest('.heading')?.classList.toggle('features-title', !feature.hidden)
  if (!channel || feature.hidden) { art.hidden = true; art.removeAttribute('src'); return }
  const cached = titlePreviews?.read(channel)
  $('browse-feature-title').textContent = channel.name
  $('browse-feature-meta').textContent = (cached?.metadata || [channel.year, channel.rating ? `${channel.rating.toFixed(1)} / 10` : '', channel.group]).filter(Boolean).join(' · ')
  $('browse-feature-plot').textContent = cached?.description || channel.description || ''
  const image = cached?.backdrop || cached?.poster || channel.logo
  if (image && image !== art.getAttribute('src')) {
    art.hidden = true
    art.onload = () => { art.hidden = false }
    art.onerror = () => { art.hidden = true }
    art.src = image
  } else if (!image) { art.hidden = true; art.removeAttribute('src') }
}
function render() {
  groups.sync()
  const grid = $('channels'), focused = grid.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.channel : undefined
  const focusedIndex = focused ? [...grid.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement) : -1
  grid.textContent = ''
  const live = browseView === 'live' && libraryView === 'all'
  const pageItems = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  featureTitle(pageItems[0])
  grid.classList.toggle('live-rows', live)
  pageItems.forEach((channel, index) => {
    const versions = catalogVariants.get(channel)?.members
    const item = channelCard(channel, () => { lastChannel = index; focusedBrowse = { kind: 'title', id: channelId(channel) }; watch(channel, versions) }, library, versions)
    if (live) { const number = document.createElement('span'); number.className = 'channel-number'; number.textContent = String(page * PAGE_SIZE + index + 1); item.prepend(number); item.onfocus = () => selectGuide(channel) }
    else if (browseView === 'movie' || browseView === 'series') item.onfocus = () => featureTitle(channel)
    grid.append(item)
  })
  if (live && (!guideChannel || !filtered.includes(guideChannel))) selectGuide(filtered[page * PAGE_SIZE])
  if (guideChannel) button('guide-favorite').textContent = library?.isFavorite(guideChannel) ? '★ Favorited' : '☆ Favorite'
  $('result-count').textContent = `${filtered.length.toLocaleString()} ${filtered.length === 1 ? 'title' : 'titles'}${filtered.length ? '' : ' — try a different search or category'}${providerIndex && browseView === 'search' ? providerIndex.progress.complete ? ' · Entire library' : ' · Loaded titles; library is incomplete' : ''}`
  $('sort-note').hidden = browseView === 'live' || !['newest', 'rating'].includes(select('sort-order').value) || !filtered.length
  if (!$('sort-note').hidden) $('sort-note').textContent = tr(select('sort-order').value === 'rating'
    ? filtered.some(channel => channel.rating) ? 'Highest provider ratings first; unrated titles follow. Language groups use the displayed version’s rating.' : 'This source has no ratings for these titles. Provider order is shown.'
    : filtered.some(channel => channel.addedAt || catalogVariants.get(channel)?.members.some(member => member.addedAt))
    ? 'Newest provider additions first. Series may use update dates; titles without dates follow.'
    : 'This source has no added dates for these titles. Provider order is shown.')
  input('page-jump').max = String(Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)))
  if (document.activeElement !== input('page-jump')) input('page-jump').value = String(page + 1)
  $('page-label').textContent = `Page ${page + 1} of ${Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))}`
  $('pagination').hidden = !filtered.length
  setSearchBusy(!!searching || !!searchTimer)
  for (const view of ['all', 'favorites', 'watchlist', 'recent']) button(`view-${view}`).setAttribute('aria-pressed', String(libraryView === view))
  const category = activeSource?.kind === 'xtream' ? browseCategory?.id : select('group').value
  categoryList.mark()
  button('categories-back').setAttribute('aria-pressed', String(!category))
  $('clear-history').hidden = libraryView !== 'recent'
  renderEmpty()
  if (focused) {
    const items = grid.querySelectorAll<HTMLElement>('button')
    const target = grid.querySelector<HTMLElement>(`[data-channel="${focused}"]`) || items[Math.min(Math.max(0, focusedIndex), items.length - 1)]
    target?.focus({ preventScroll: true })
  }
  if (focused && !filtered.length && !$('browse-empty').hidden) ($('browse-empty').querySelector<HTMLElement>('button:not([hidden])'))?.focus()
}
function renderEmpty() {
  $('browse-empty').hidden = !!filtered.length || !!providerLoading || browseView === 'home'
  if ($('browse-empty').hidden) return
  const filters = !!input('search').value.trim() || !!select('group').value || (browseView !== 'live' && (!!select('language-filter').value || select('watched-filter').value !== 'all')) || (['all', 'search'].includes(browseView) && !!select('media-filter').value)
  const incomplete = providerIndex && !providerIndex.progress.complete
  let title = filters ? 'No matching titles' : libraryView === 'favorites' ? 'Your favorites start here' : libraryView === 'watchlist' ? 'Your next watch starts here' : libraryView === 'recent' ? 'Make a little viewing history' : incomplete ? 'Your library is still loading' : 'Nothing in this section yet'
  let description = filters ? 'Try a different name or reset the filters to see more of your library.' : libraryView === 'favorites' ? 'Hold OK on a title and choose Add favorite. Your saved choices will appear here.' : libraryView === 'watchlist' ? 'Save a movie or series for later from its details or Hold OK menu. Your watchlist stays separate from favorites.' : libraryView === 'recent' ? 'Start watching a title and return here to pick up where you left off.' : incomplete ? 'Choose a category to browse now, or continue loading the full library.' : 'Choose another category or refresh your source to check for new titles.'
  if (incomplete && filters) description += ' Search currently covers only loaded titles.'
  if (incomplete && (libraryView === 'favorites' && library?.favorites.size || libraryView === 'watchlist' && library?.watchlist.size)) { title = 'Your saved titles are still loading'; description = 'Saved choices will appear as matching titles become available. You can browse a category while loading continues.' }
  $('empty-title').textContent = tr(title); $('empty-description').textContent = tr(description)
  $('empty-clear').hidden = !filters
  $('empty-load').hidden = !incomplete; button('empty-load').disabled = !!providerIndex?.progress.running
  button('empty-load').textContent = providerIndex?.progress.running ? 'Loading library…' : 'Continue loading'
}
$('empty-clear').onclick = () => button('reset-filters').click()
$('empty-home').onclick = goHome
$('empty-load').onclick = () => { startIndex(); renderEmpty() }
input('search').oninput = () => { pendingBrowseVisit = undefined; focusedBrowse = { kind: 'control', id: 'search' }; searchResetPending = true; searching?.abort(); clearTimeout(searchTimer); searchTimer = setTimeout(filter, 180); setSearchBusy(true); $('result-count').textContent = 'Searching your streams…' }
select('group').onchange = () => { void filter() }
for (const id of ['media-filter', 'sort-order', 'watched-filter', 'language-filter']) $(id).onchange = () => { saveBrowseChoice(); void filter() }
for (const [id, delta] of [['previous', -1], ['next', 1]] as const) $(id).onclick = () => changePage(page + delta)
function changePage(next: number, x?: number) {
  if (searchResetPending || enteringBrowse || searchTimer || next < 0 || next * PAGE_SIZE >= filtered.length || next === page) return
  pendingBrowseVisit = undefined; focusedBrowse = undefined
  const direction = next > page ? 'down' : 'up'; page = next; render()
  const items = [...$('channels').querySelectorAll<HTMLElement>('button')], index = x === undefined ? 0 : pageEntry(items.map(item => item.getBoundingClientRect()), x, direction)
  items[index]?.focus(); items[index]?.scrollIntoView?.({ block: 'nearest' })
}
$('page-go').onclick = () => { const value = Number(input('page-jump').value); if (Number.isInteger(value)) changePage(Math.max(0, Math.min(Math.ceil(filtered.length / PAGE_SIZE) - 1, value - 1))) }
input('page-jump').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); button('page-go').click() } }
$('reset-filters').onclick = () => { input('search').value = ''; groups.value(''); restoreBrowseChoice(true); saveBrowseChoice(); void filter() }
$('change-source').onclick = () => { cancelProviderLoad(); show('setup') }
$('return-catalog').onclick = () => { cancelLoad(); show('catalog') }
for (const view of ['all', 'favorites', 'watchlist', 'recent'] as const) $(`view-${view}`).onclick = () => void browseLibrary(view)
$('clear-history').onclick = () => openLibraryManager('catalog', 'history')
$('refresh-catalog').onclick = () => {
  if (!activeSource || loading) return
  forceFresh = true; rememberBrowsePosition()
  let profile: SourceProfile | undefined
  try { profile = readProfiles(localStorage).find(item => item.id === sourceId(activeSource!)) } catch { /* Session-only refresh. */ }
  select('profile-accent').value = activeAccent || ''; editingSource = activeSource; input('guide-url').value = activeGuideUrl || ''; select('guide-offset').value = String(activeGuideOffset); input('source-name').value = profile?.name || ''; input('remember').checked = !!profile; input('keep-library').checked = !!profile?.keepLibrary
  select('source-kind').value = activeSource.kind; input('source-url').value = activeSource.url
  input('username').value = activeSource.username; input('password').value = activeSource.password; sourceKind()
  if (refreshDialog.open()) refreshReturn = { screen, view: browseView, library: libraryView }
  else show('setup')
  $('source-form').dispatchEvent(new Event('submit', { cancelable: true }))
}

function controls() {
  scrub.hide()
  clearTimeout(controlsTimer); $('controls').hidden = false
  if (state === 'playing' && $('track-menu').hidden) controlsTimer = setTimeout(() => { if (screen === 'playback' && state === 'playing') $('controls').hidden = true }, 6500)
}
function report(next: State, detail?: string) {
  if (guidePreview && ['error', 'ended'].includes(next)) returnToPlayback()
  const keepControlsHidden = $('controls').hidden && hasPlayed && ['playing', 'buffering'].includes(next)
  state = next
  playbackDiagnostics.record(next, detail)
  if (['playing', 'paused', 'buffering'].includes(next)) playbackDiagnostics.sample(player?.diagnostics?.())
  screenSaver.update(!away && !document.hidden && (next === 'playing' || next === 'buffering' && hasPlayed))
  $('player-status').textContent = detail || ({ loading: 'Opening stream…', playing: 'Playing', paused: 'Paused', buffering: 'Buffering…', ended: 'Stream ended', error: 'Playback unavailable', idle: '' })[next]
  $('playback-busy').hidden = next !== 'buffering'
  button('toggle').textContent = tr(next === 'paused' ? 'Resume' : 'Pause')
  button('toggle').disabled = !['playing', 'paused', 'buffering'].includes(next)
  button('forward').disabled = button('rewind').disabled = !canSeek(player?.timeline(), currentChannel?.mediaKind === 'live', next)
  button('hide-controls').disabled = next !== 'playing'
  button('tracks-open').disabled = !['playing', 'paused'].includes(next)
  if (['error', 'ended', 'idle'].includes(next)) { $('track-menu').hidden = true; resetSubtitles() }
  $('retry').hidden = !['error', 'ended'].includes(next)
  if (next === 'playing' && currentChannel) {
    hasPlayed = true
    saveProgress()
    applyTrackPreferences()
  }
  if (next === 'ended' && currentChannel) { lastTimeline = { position: 0, duration: 0 }; saveProgress(true) }
  if (next === 'ended' && preferences.autoNext && nextEpisode(episodeContext.items, currentChannel)) scheduleNextEpisode()
  else if (['error', 'idle'].includes(next)) cancelNextEpisode()
  if (screen === 'playback') { if (!keepControlsHidden) controls(); if (['error', 'ended'].includes(next)) button('stop').focus() }
}
function watch(channel: Channel, versions?: Channel[]) {
  const resolved = resolveChannel(channel)
  if (!resolved) { notice('This category is hidden. Change Categories in Settings to show it.'); return }
  channel = resolved
  if (!versions && document.activeElement instanceof HTMLElement && cardChannel(document.activeElement) === channel) versions = cardVersions(document.activeElement)
  if (channel.mediaKind === 'series' || channel.mediaKind === 'movie') { void openTitle(channel, versions); return }
  playChannel(channel)
}

function fillProfile(profile: SourceProfile) {
  editingSource = profile.source
  select('profile-accent').value = profile.accent || ''
  input('keep-library').checked = !!profile.keepLibrary
  input('guide-url').value = profile.guideUrl || ''; select('guide-offset').value = String(profile.guideOffset || 0); $('source-advanced').hidden = !profile.guideUrl && !profile.guideOffset; button('source-advanced-toggle').setAttribute('aria-expanded', String(!$('source-advanced').hidden))
  select('source-kind').value = profile.source.kind; input('source-name').value = profile.name; input('source-url').value = profile.source.url
  input('username').value = profile.source.username; input('password').value = profile.source.password; input('remember').checked = true; sourceKind()
}
function renderProfiles() {
  let profiles: SourceProfile[] = []
  try { profiles = readProfiles(localStorage) } catch { /* Source entry remains usable without storage. */ }
  $('saved-sources').hidden = $('forget').hidden = !profiles.length
  const list = $('profile-list'); list.replaceChildren()
  for (const profile of profiles) {
    const row = document.createElement('div'); row.className = 'source-profile'
    const open = document.createElement('button'); open.className = 'profile-open'; open.textContent = profile.name
    const info = document.createElement('small'); info.textContent = `${profile.source.kind === 'xtream' ? 'Xtream' : profile.source.kind === 'playlist' ? 'M3U' : 'Stream'}${activeSource && sourceId(activeSource) === profile.id ? ' · Active' : ''}`; open.append(info)
    open.onclick = () => { fillProfile(profile); $('source-form').dispatchEvent(new Event('submit', { cancelable: true })) }
    const edit = document.createElement('button'); edit.textContent = 'Edit'; edit.setAttribute('aria-label', `Edit ${profile.name}`); edit.onclick = () => { fillProfile(profile); expandSource(true); input('source-name').focus() }
    const remove = document.createElement('button'); remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${profile.name}`)
    remove.onclick = async () => {
      browseHistory.forget(profile.id)
      try { removeProfile(localStorage, profile.source); forgetLibrary(localStorage, profile.source); if (activeSource && sourceId(activeSource) === profile.id) { library?.setStorage(null); keepActiveLibrary = false; cacheSaving?.abort() }; if (editingSource && sourceId(editingSource) === profile.id) input('remember').checked = false; renderProfiles(); await catalogCache.forget(profile.source); $('saved-sources').hidden ? select('source-kind').focus() : button('profile-new').focus(); notice('Source removed from TV storage. An already open source stays available for this session.') }
      catch { notice('The TV could not remove this source. Try again or clear app data in TV settings.') }
    }
    row.append(open, edit, remove); list.append(row)
  }
}
$('profile-new').onclick = () => { select('profile-accent').value = ''; input('keep-library').checked = false; editingSource = undefined; select('guide-offset').value = '0'; input('source-name').value = input('source-url').value = input('username').value = input('password').value = input('guide-url').value = ''; input('remember').checked = false; select('source-kind').value = 'playlist'; sourceKind(); expandSource(false); select('source-kind').focus() }
function playChannel(channel: Channel) {
  playbackReturn = screen === 'detail' ? 'detail' : 'catalog'
  const recent = library?.lastPlayed(channel)
  if (recent?.position) {
    pendingChannel = channel; $('resume-title').textContent = channel.name
    $('resume-description').textContent = `Continue from ${durationLabel(recent.position)} of ${durationLabel(recent.duration)}?`
    show('resume'); return
  }
  startWatching(channel)
}
function startWatching(channel: Channel, position = 0) {
  resetSubtitles()
  trackPreferences.reset(); trackSnapshot = ''; trackMenuDirty = false
  cancelNextEpisode()
  playbackDiagnostics.begin(channel, activeSource?.kind || 'unknown')
  if (__TV_TARGET__ === 'tizen' && !window.webapis?.avplay) { notice('Samsung AVPlay is unavailable. Install the signed TV package on a supported Samsung TV.'); return }
  if (!player) {
    const surface = $('player-surface')
    const video = document.createElement('video'); video.setAttribute('playsinline', ''); surface.append(video)
    if (__TV_TARGET__ === 'tizen') {
      const object = document.createElement('object'); object.type = 'application/avplayer'; surface.append(object)
      player = tvPlayer(video, report, { api: window.webapis!.avplay!, surface: object })
    } else player = __TV_TARGET__ === 'webos' ? homeCompatibilityPlayer(video, report, callback => tvPlayer(video, callback), () => preferences) : tvPlayer(video, report)
  }
  if (screen !== 'playback' && screen !== 'schedule' && channel.mediaKind === 'live') liveQueue.reset(browseView === 'live' && filtered.some(item => channelId(item) === channelId(channel)) ? filtered : libraryPool(), channel, visibleChannel, resolveChannel)
  cancelZap(); playbackGuideLoading?.abort(); playbackProgrammes = []
  currentAspect = 'fit'; $('seek-controls').hidden = true; input('seek-position').value = String(position)
  $('playback-time').textContent = $('playback-remaining').textContent = ''
  currentChannel = channel; lastTimeline = { position, duration: library?.lastPlayed(channel)?.duration || 0 }; lastSaved = 0; hasPlayed = false
  if (channel.mediaKind === 'episode' && detailInfo?.channel.mediaKind === 'series' && channel.seriesId === detailInfo.channel.providerId) { select('detail-season').value = channel.group; try { library?.setSeason(detailInfo.channel, channel.group) } catch { /* Session season remains selected. */ } }
  const logo = $<HTMLImageElement>('playing-logo'); logo.hidden = true; logo.removeAttribute('src')
  logo.onload = () => { if (currentChannel === channel) logo.hidden = false }; logo.onerror = () => { logo.hidden = true }
  if (channel.logo) logo.src = channel.logo
  $('playing-title').textContent = channel.name; show('playback'); updateFavorite(); updatePlaybackContext(); controls(); player.play(channel, position); button('stop').focus()
  void loadPlaybackGuide(); void loadEpisodeContext(channel)
}
async function loadEpisodeContext(channel: Channel) {
  $('episode-context-note').textContent = ''
  if (!activeSource || localDownload(channel) || channel.mediaKind !== 'episode') { episodeContext.clear(); return }
  try {
    const pending = episodeContext.load(activeSource, channel, detailInfo?.episodes)
    updatePlaybackContext()
    await pending
    if (currentChannel === channel && screen === 'playback') updatePlaybackContext()
  } catch { if (currentChannel === channel && screen === 'playback') $('episode-context-note').textContent = 'The episode list could not load. Open Series details to retry.' }
}
$('play-series').onclick = () => { const parent = currentChannel && parentSeries(currentChannel); if (parent) { stopWatching(); void openTitle(parent) } }
function updatePlaybackContext() {
  const live = currentChannel?.mediaKind === 'live'
  // AVPlay uses a hardware plane with its own fullscreen display rectangle.
  $('live-guide').hidden = !live || !activeSource || __TV_TARGET__ === 'tizen'
  $('playback-kind').textContent = currentChannel && localDownload(currentChannel) ? 'WATCHING OFFLINE' : live ? `LIVE TV · CHANNEL ${liveQueue.number}` : 'NOW WATCHING'
  button('stop').textContent = playbackReturn === 'schedule' ? 'Back to guide' : playbackReturn === 'downloads' ? 'Back to downloads' : playbackReturn === 'detail' ? 'Back to details' : playbackReturn === 'programme' ? 'Back to programme' : 'Back to streams'
  $('favorite').hidden = !!currentChannel && !!localDownload(currentChannel)
  $('channel-previous').hidden = $('channel-next').hidden = !live || liveQueue.length < 2
  $('rewind').hidden = $('forward').hidden = !!live
  $('play-series').hidden = !currentChannel || !parentSeries(currentChannel)
  const next = nextEpisode(episodeContext.items, currentChannel)
  $('play-next').hidden = !next
  button('play-next').textContent = next ? `Next: ${next.name}` : 'Next episode'
  renderPlaybackGuide()
}
function cancelZap() { clearTimeout(zapTimer); zapDigits = ''; $('zap-number').hidden = true }
function tuneChannel(channel?: Channel) {
  if (!channel || screen !== 'playback') return
  saveProgress(); startWatching(channel)
}
function commitZap() {
  const digits = zapDigits, channel = liveQueue.tune(digits); cancelZap()
  if (channel) tuneChannel(channel)
  else { $('zap-number').textContent = `Channel ${digits} is not in this list`; $('zap-number').hidden = false; zapTimer = setTimeout(cancelZap, 2000) }
}
function stepChannel(delta: number) { if (currentChannel?.mediaKind === 'live') tuneChannel(liveQueue.step(delta)) }
function playNextEpisode() { const next = nextEpisode(episodeContext.items, currentChannel); if (next) tuneChannel(next) }
function cancelNextEpisode() { clearTimeout(nextTimer); nextTimer = undefined; $('cancel-next').hidden = true }
function scheduleNextEpisode() {
  cancelNextEpisode(); const expected = currentChannel, deadline = Date.now() + 10000
  $('cancel-next').hidden = false
  const tick = () => {
    if (screen !== 'playback' || currentChannel !== expected || state !== 'ended') { cancelNextEpisode(); return }
    const seconds = Math.ceil((deadline - Date.now()) / 1000)
    if (seconds <= 0) { cancelNextEpisode(); playNextEpisode(); return }
    $('player-status').textContent = `Next episode starts in ${seconds} seconds`; nextTimer = setTimeout(tick, 1000)
  }
  tick()
}
$('cancel-next').onclick = () => { cancelNextEpisode(); $('player-status').textContent = 'Stream ended. Select Next episode when you are ready.'; button('play-next').focus() }
async function loadPlaybackGuide() {
  playbackGuideLoading?.abort()
  const channel = currentChannel
  if (channel?.mediaKind !== 'live' || !guide) return
  const controller = new AbortController(); playbackGuideLoading = controller
  try { const items = await guide.load(channel, controller.signal); if (playbackGuideLoading === controller && currentChannel === channel) { playbackProgrammes = items; renderPlaybackGuide() } }
  catch { /* Programme data is optional and never replaces a playback error. */ }
  finally { if (playbackGuideLoading === controller) playbackGuideLoading = undefined }
}
function renderPlaybackGuide() {
  const slot = nowNext(playbackProgrammes)
  $('playback-guide').hidden = !slot.current && !slot.next
  $('playing-programme').textContent = slot.current ? `${slot.current.title} · ${timeRange(slot.current, preferences.guideClock)}` : ''
  $('playing-next').textContent = slot.next ? `Up next: ${slot.next.title} · ${timeRange(slot.next, preferences.guideClock)}` : ''
  const progress = $<HTMLProgressElement>('playing-programme-progress'); progress.hidden = !slot.current
  if (slot.current) { progress.max = slot.current.stop - slot.current.start; progress.value = Math.max(0, Date.now() - slot.current.start) }
}
$('channel-previous').onclick = () => stepChannel(-1); $('channel-next').onclick = () => stepChannel(1); $('play-next').onclick = playNextEpisode
setInterval(() => { if (screen === 'playback' && currentChannel?.mediaKind === 'live') { renderPlaybackGuide(); void loadPlaybackGuide() } }, 60000)
function updateFavorite() {
  const favorite = currentChannel && library?.isFavorite(currentChannel)
  button('favorite').textContent = favorite ? '★ Favorited' : '☆ Add favorite'
  button('favorite').setAttribute('aria-pressed', String(!!favorite))
}
function saveProgress(ended = false) {
  if (!currentChannel || !hasPlayed) return
  // Keep the normal retry interval after a failed write as well as a successful one.
  lastSaved = Date.now()
  if (!ended) playbackDiagnostics.sample(player?.diagnostics?.())
  const timeline = player?.timeline()
  if (!ended && timeline && Number.isFinite(timeline.position) && timeline.position > 0) lastTimeline = timeline
  if (localDownload(currentChannel)) { downloads.progress(currentChannel, lastTimeline.position, lastTimeline.duration, ended || state === 'ended'); lastSaved = Date.now(); return }
  try {
    library?.record(currentChannel, lastTimeline.position, lastTimeline.duration, ended || state === 'ended')
    rememberLibraryChannel(currentChannel)
    if (progressSaveIssue && libraryNote.source === progressSaveIssue) libraryNote.set(library?.persistent ? 'Favorites and recent streams are saved on this TV.' : 'Favorites and recent streams last for this session. Enable Remember this source to save them.')
    progressSaveIssue = ''
  } catch (error) {
    rememberLibraryChannel(currentChannel)
    progressSaveIssue = error instanceof Error ? error.message : 'Viewing progress could not be saved. Playback can continue.'
    libraryNote.set(progressSaveIssue)
  }
}
function releasePlayback() {
  guidePreview = false
  resetSubtitles()
  episodeContext.cancel()
  cancelNextEpisode()
  cancelZap(); playbackGuideLoading?.abort(); playbackGuideLoading = undefined
  saveProgress(); currentChannel = undefined
  scrub.hide()
  clearTimeout(controlsTimer); player?.stop()
}
function stopWatching() {
  const stopped = currentChannel
  releasePlayback()
  if (playbackReturn === 'downloads') { downloadView.open(); show('downloads'); return }
  if (playbackReturn === 'schedule') { restoreSchedule(); return }
  if (playbackReturn === 'programme' && selectedProgramme) { show('programme'); button('programme-back').focus(); return }
  if (playbackReturn === 'detail' && detailInfo) {
    const episode = stopped?.mediaKind === 'episode' ? detailInfo.episodes?.find(item => channelId(item) === channelId(stopped)) : undefined
    if (episode) { select('detail-season').value = episode.group; episodePage = Math.floor(detailInfo.episodes!.filter(item => item.group === episode.group).indexOf(episode) / PAGE_SIZE) }
    renderDetails(); show('detail')
    const target = episode ? $('episode-grid').querySelector<HTMLElement>(`[data-channel="${channelId(episode)}"]`) : undefined
    ;(target || button('detail-play')).focus(); target?.scrollIntoView?.({ block: 'nearest' }); return
  }
  show('catalog')
  if (browseView === 'home') restoreHomeFocus()
  else if (!catalogReturnVisit) { render(); ($('channels').querySelectorAll<HTMLElement>('button')[lastChannel] || button('change-source')).focus() }
}
function toggle() { if (state === 'paused') player?.resume(); else if (state === 'playing' || state === 'buffering') player?.pause() }
$('toggle').onclick = toggle; $('stop').onclick = stopWatching
function seekBy(seconds: number) {
  const timeline = player?.timeline()
  if (!canSeek(timeline, currentChannel?.mediaKind === 'live', state)) return
  player?.seek(seconds)
  if ($('controls').hidden) scrub.show(player?.timeline() || timeline, seconds)
  else controls()
}
$('rewind').onclick = () => seekBy(-10); $('forward').onclick = () => seekBy(10)
$('hide-controls').onclick = () => { if (state === 'playing') $('controls').hidden = true }
$('favorite').onclick = () => { if (!currentChannel) return; try { library?.toggleFavorite(currentChannel); rememberLibraryChannel(currentChannel) } catch (error) { $('player-status').textContent = (error as Error).message } updateFavorite(); controls() }
$('retry').onclick = () => { if (currentChannel) startWatching(currentChannel, lastTimeline.position) }
$('resume-continue').onclick = () => { if (pendingChannel) startWatching(pendingChannel, library?.lastPlayed(pendingChannel)?.position || 0); pendingChannel = undefined }
$('resume-start').onclick = () => { if (pendingChannel) startWatching(pendingChannel); pendingChannel = undefined }
$('resume-back').onclick = () => { pendingChannel = undefined; show(playbackReturn) }
setInterval(() => {
  if (screen !== 'playback') return
  applyTrackPreferences()
  // Decoder teardown can retain the previous video's time until the new load
  // completes. Do not display that timeline under the next title.
  const timeline = hasPlayed && ['playing', 'paused', 'buffering'].includes(state) ? player?.timeline() : undefined
  const seekable = canSeek(timeline, currentChannel?.mediaKind === 'live', state)
  button('forward').disabled = button('rewind').disabled = !seekable
  $('seek-controls').hidden = !seekable
  if (seekable) { input('seek-position').max = String(Math.max(0, timeline.duration - 1)); if ($('controls').hidden || document.activeElement !== input('seek-position')) input('seek-position').value = String(timeline.position); input('seek-position').setAttribute('aria-valuetext', durationLabel(Number(input('seek-position').value))); scrub.update(timeline) }
  else if (state === 'buffering' && timeline) scrub.update(timeline)
  else scrub.hide()
  $('playback-time').textContent = timeline && Number.isFinite(timeline.duration) && timeline.duration > 0 ? `${durationLabel(timeline.position)} / ${durationLabel(timeline.duration)}` : currentChannel?.mediaKind === 'live' ? 'Live stream' : state === 'ended' ? 'Finished' : ''
  $('playback-remaining').textContent = seekable ? tr('{time} remaining', { time: durationLabel(Math.max(0, timeline.duration - timeline.position)) }) : ''
  if (['playing', 'paused', 'buffering'].includes(state) && Date.now() - lastSaved > 10000) saveProgress()
}, 1000)
input('seek-position').onfocus = () => { input('seek-position').value = String(player?.timeline().position || 0) }
input('seek-position').oninput = () => { controls(); input('seek-position').setAttribute('aria-valuetext', durationLabel(Number(input('seek-position').value))) }
input('seek-position').onchange = () => { const timeline = player?.timeline(); if (canSeek(timeline, currentChannel?.mediaKind === 'live', state)) seekBy(Number(input('seek-position').value) - timeline.position) }
$('live-guide').onclick = () => {
  if (!activeSource || currentChannel?.mediaKind !== 'live' || __TV_TARGET__ === 'tizen') return
  cancelZap(); scrub.hide(); clearTimeout(controlsTimer)
  guidePreview = true; playbackReturn = 'schedule'; openSchedule()
}
$('player-surface').onclick = () => {
  if (guidePreview) { returnToPlayback(); return }
  controls(); if (!$('track-menu').hidden) button('tracks-close').focus(); else button('stop').focus()
}
$('about-open').onclick = () => { previousScreen = screen; show('about') }
$('about-back').onclick = () => show(previousScreen)
$('stay').onclick = () => show('setup')
$('leave').onclick = () => { if (__TV_TARGET__ === 'tizen') window.tizen?.application?.getCurrentApplication().exit(); else if (__TV_TARGET__ === 'webos') window.close(); else { show('setup'); notice('You can close this browser tab.'); } }
function back() {
  if (!$('card-menu').hidden) closeCardMenu()
  else if (screen === 'playback' && !$('track-menu').hidden) { if (!externalSubtitles.back()) closeTracks() }
  else if (screen === 'playback') stopWatching()
  else if (screen === 'resume') { pendingChannel = undefined; show(playbackReturn) }
  else if (screen === 'detail') returnFromDetails()
  else if (screen === 'programme') returnFromProgramme()
  else if (screen === 'schedule') guidePreview ? returnToPlayback() : goHome()
  else if (screen === 'about') show(previousScreen)
  else if (screen === 'layout') { show('settings'); button('settings-home').focus() }
  else if (screen === 'visibility') { show('settings'); button('settings-categories').focus() }
  else if (screen === 'settings') goHome()
  else if (screen === 'account') show('settings')
  else if (screen === 'backup') returnFromBackup()
  else if (screen === 'diagnostics') show(diagnosticsReturn)
  else if (screen === 'manage') { if (!libraryManager.back()) show(manageReturn) }
  else if (screen === 'downloads') returnFromDownloads()
  else if (screen === 'updates') show(updatesReturn)
  else if (screen === 'guide-match') button('guide-match-back').click()
  else if (screen === 'reset') button('reset-back').click()
  else if (screen === 'catalog' && providerLoading) { cancelBrowseEntry(); cancelProviderLoad(); notice('Loading cancelled.') }
  else if (screen === 'catalog' && browseView !== 'home') goHome()
  else if (screen === 'catalog') show('exit')
  else if (screen === 'exit') activeSource ? goHome() : show('setup')
  else if (loading) { cancelLoad(); notice('Loading cancelled.'); button('connect').focus() }
  else if (screen === 'setup' && !$('setup-tools').hidden) { button('setup-more').click(); button('setup-more').focus() }
  else if (screen === 'setup' && !$('source-advanced').hidden) { expandSource(false); button('source-advanced-toggle').focus() }
  else show('exit')
}
document.addEventListener('keydown', event => {
  if (event.isComposing) return
  const active = document.activeElement
  if (!$('card-menu').hidden) {
    if (holdOpened && (event.key === 'Enter' || event.keyCode === 13)) { event.preventDefault(); return }
    const action = keyAction(event.key, event.keyCode)
    if (action === 'back') { event.preventDefault(); closeCardMenu() }
    else if (['left', 'right', 'up', 'down'].includes(action)) { event.preventDefault(); moveFocus(action as Direction, $('card-menu')) }
    else if (event.key === 'Tab') { const items = [...$('card-menu').querySelectorAll<HTMLElement>('button:not([hidden])')]; event.preventDefault(); items[(items.indexOf(active as HTMLElement) + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus() }
    return
  }
  if (['catalog', 'detail'].includes(screen) && active instanceof HTMLElement && cardChannel(active)) {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10' || keyAction(event.key, event.keyCode) === 'info') { event.preventDefault(); openCardMenu(active); return }
    if (event.key === 'Enter' || event.keyCode === 13) {
      event.preventDefault()
      if (!event.repeat && !heldCard) { heldCard = active; holdOpened = false; holdTimer = setTimeout(() => { if (heldCard === document.activeElement) { holdOpened = true; openCardMenu(heldCard) } }, 600) }
      return
    }
  }
  if (screen === 'playback' && currentChannel?.mediaKind === 'live' && $('track-menu').hidden) {
    const digit = /^\d$/.test(event.key) ? event.key : event.keyCode >= 48 && event.keyCode <= 57 ? String(event.keyCode - 48) : ''
    if (digit && !event.ctrlKey && !event.altKey && !event.metaKey) { event.preventDefault(); zapDigits = (zapDigits + digit).slice(-6); clearTimeout(zapTimer); $('zap-number').textContent = zapDigits; $('zap-number').hidden = false; zapTimer = setTimeout(commitZap, 1000); return }
    if (zapDigits && (event.key === 'Enter' || event.keyCode === 13)) { event.preventDefault(); commitZap(); return }
    if (zapDigits && keyAction(event.key, event.keyCode) === 'back') { event.preventDefault(); cancelZap(); return }
  }
  if (!$('track-menu').hidden && event.key === 'Tab') {
    const items = [...$('track-menu').querySelectorAll<HTMLElement>('select:not(:disabled), input:not(:disabled), button:not(:disabled)')].filter(item => !item.closest('[hidden]'))
    const index = items.indexOf(active as HTMLElement); event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus(); return
  }
  if (screen === 'playback' && $('track-menu').hidden && $('controls').hidden && (event.key === 'Enter' || event.keyCode === 13)) { event.preventDefault(); controls(); (button('toggle').disabled ? button('stop') : button('toggle')).focus(); return }
  if (active instanceof HTMLInputElement && active.type === 'checkbox' && (event.key === 'Enter' || event.keyCode === 13)) { event.preventDefault(); active.click(); return }
  if (active instanceof HTMLSelectElement && (event.key === 'Enter' || event.keyCode === 13)) { nativeSelectOpen = true; return }
  const action = keyAction(event.key, event.keyCode)
  if (navigateGuide(event, action, active)) { event.preventDefault(); return }
  if (!action) return
  if (['detail-description', 'programme-description', 'guide-programmes', 'diagnostics-events'].some(id => active === $(id)) && ['up', 'down'].includes(action)) {
    const description = active as HTMLElement, remaining = description.scrollHeight - description.clientHeight - description.scrollTop
    if ((action === 'down' && remaining > 1) || (action === 'up' && description.scrollTop > 0)) { event.preventDefault(); description.scrollTop += action === 'down' ? 60 : -60; return }
  }
  if (active instanceof HTMLSelectElement && nativeSelectOpen) { if (action === 'back') nativeSelectOpen = false; return }
  if (action === 'back') { event.preventDefault(); back(); return }
  if (action === 'down' && screen === 'schedule' && active?.closest('#tv-nav')) { event.preventDefault(); button('schedule-category').focus(); return }
  if (active === input('subtitle-url') && ['left', 'right'].includes(action)) return
  if (screen === 'catalog' && active?.closest('#channels')) {
    const items = [...$('channels').querySelectorAll<HTMLElement>('button')], index = items.indexOf(active as HTMLElement), boxes = items.map(item => item.getBoundingClientRect())
    const direction = action === 'channel-down' ? 'down' : action === 'channel-up' ? 'up' : action
    if (direction === 'up' || direction === 'down') {
      const next = page + (direction === 'down' ? 1 : -1), explicit = action.startsWith('channel-')
      if ((explicit || atPageEdge(boxes, index, direction)) && next >= 0 && next * PAGE_SIZE < filtered.length) { event.preventDefault(); changePage(next, boxes[index].left + boxes[index].width / 2); return }
    }
  }
  if (screen === 'detail' && active?.closest('#episode-grid')) {
    const direction = action === 'channel-down' ? 'down' : action === 'channel-up' ? 'up' : action
    const items = [...$('episode-grid').querySelectorAll<HTMLElement>('button')], index = items.indexOf(active as HTMLElement)
    if (direction === 'left' || direction === 'right') {
      event.preventDefault()
      const step = (direction === 'right' ? 1 : -1) * (document.documentElement.dir === 'rtl' ? -1 : 1)
      const item = items[index + step]
      if (item) { item.focus({ preventScroll: true }); item.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
      else changeEpisodePage(episodePage + step, step > 0 ? 'down' : 'up')
      return
    }
    if ((direction === 'up' || direction === 'down') && (action.startsWith('channel-') || index === (direction === 'down' ? items.length - 1 : 0))) {
      if (changeEpisodePage(episodePage + (direction === 'down' ? 1 : -1), direction)) { event.preventDefault(); return }
    }
  }
  if (screen === 'playback' && !$('controls').hidden && $('track-menu').hidden && active === input('seek-position') && ['left', 'right'].includes(action)) { event.preventDefault(); controls(); const field = input('seek-position'); field.value = String(Math.max(0, Math.min(Number(field.max), Number(field.value) + (action === 'left' ? -10 : 10)))); field.dispatchEvent(new Event('input')); field.dispatchEvent(new Event('change')); return }
  if (screen === 'playback') {
    if (['channel-up', 'channel-down', 'next-episode'].includes(action)) { if ($('track-menu').hidden) { if (action === 'next-episode') playNextEpisode(); else stepChannel(action === 'channel-up' ? 1 : -1) }; event.preventDefault(); return }
    const wasHidden = $('controls').hidden
    if ($('track-menu').hidden && (['rewind', 'forward'].includes(action) || wasHidden && ['left', 'right'].includes(action) && canSeek(player?.timeline(), currentChannel?.mediaKind === 'live', state))) { seekBy(['rewind', 'left'].includes(action) ? -10 : 10); event.preventDefault(); return }
    controls()
    if (action === 'stop') stopWatching()
    else if (action === 'play') player?.resume()
    else if (action === 'pause') player?.pause()
    else if (action === 'toggle') toggle()
    else if (wasHidden || action === 'info') button('toggle').disabled ? button('stop').focus() : button('toggle').focus()
    else moveFocus(action as Direction, !$('track-menu').hidden ? $('track-menu') : $('playback'))
    event.preventDefault(); return
  }
  if (!['left', 'right', 'up', 'down'].includes(action)) return
  // Preserve cursor editing and native TV select menus / on-screen keyboards.
  if (active instanceof HTMLTextAreaElement && !active.readOnly && (['left', 'right'].includes(action) || action === 'up' && active.selectionStart > 0 || action === 'down' && active.selectionEnd < active.value.length)) return
  if (active instanceof HTMLInputElement && active.type !== 'checkbox' && ['left', 'right'].includes(action)) return
  event.preventDefault(); moveFocus(action as Direction, $('app'))
})
document.addEventListener('keyup', event => {
  if (!heldCard || event.key !== 'Enter' && event.keyCode !== 13) return
  event.preventDefault(); clearTimeout(holdTimer)
  const card = heldCard, activate = !holdOpened && document.activeElement === card; heldCard = undefined; holdOpened = false
  if (activate) card.click()
})
document.addEventListener('contextmenu', event => { const card = (event.target as HTMLElement)?.closest<HTMLElement>('.channel'); if (card && cardChannel(card)) { event.preventDefault(); openCardMenu(card) } })
function openCardMenu(card: HTMLElement) {
  contextChannel = cardChannel(card); if (!contextChannel) return
  contextCard = card; $('card-menu-title').textContent = contextChannel.name
  button('card-menu-play').textContent = ['movie', 'series'].includes(contextChannel.mediaKind || '') ? 'View details' : 'Watch'
  button('card-menu-favorite').textContent = library?.isFavorite(contextChannel) ? 'Remove favorite' : 'Add favorite'
  $('card-menu-watchlist').hidden = !['movie', 'series'].includes(contextChannel.mediaKind || '')
  button('card-menu-watchlist').textContent = tr(library?.isWatchlisted(contextChannel) ? 'Remove from watchlist' : 'Save for later')
  $('card-menu-history').hidden = !library?.lastPlayed(contextChannel)
  $('card-menu-watched').hidden = !['movie', 'episode'].includes(contextChannel.mediaKind || '')
  $('card-menu-download').hidden = !['movie', 'episode'].includes(contextChannel.mediaKind || '')
  button('card-menu-watched').textContent = library?.isWatched(contextChannel) ? 'Mark as unwatched' : 'Mark as watched'
  $('card-menu-note').textContent = ''; $('card-menu').hidden = false; button('card-menu-play').focus()
}
function closeCardMenu() {
  $('card-menu').hidden = true
  const matches = contextChannel ? [...document.querySelectorAll<HTMLElement>(`[data-channel="${channelId(contextChannel)}"]`)] : []
  const restored = contextCard?.isConnected && !contextCard.closest('[hidden]') ? contextCard : matches.find(element => !element.closest('[hidden]'))
  const fallback = [...$(screen).querySelectorAll<HTMLElement>('button:not(:disabled)')].find(element => !element.closest('[hidden]') && element.getClientRects().length)
  ;(restored || fallback)?.focus()
}
async function refreshCards() {
  if (screen === 'detail') renderDetails()
  else if (browseView === 'home') await refreshHomeRows(watch)
  else await filter(false)
}
$('card-menu-close').onclick = closeCardMenu
$('card-menu-play').onclick = () => { const channel = contextChannel; closeCardMenu(); if (channel) { if (contextCard?.closest('#detail-related')) void openTitle(channel, cardVersions(contextCard), 'related'); else watch(channel) } }
$('card-menu-download').onclick = () => { const channel = contextChannel; closeCardMenu(); if (channel) openDownloads(channel) }
for (const [id, action] of [['card-menu-favorite', 'favorite'], ['card-menu-history', 'history'], ['card-menu-watchlist', 'watchlist']] as const) $(id).onclick = async () => {
  if (!contextChannel) return
  try { if (action === 'history') library?.removeRecent(contextChannel); else if (action === 'watchlist') library?.toggleWatchlist(contextChannel); else library?.toggleFavorite(contextChannel); rememberLibraryChannel(contextChannel); await refreshCards(); closeCardMenu() }
  catch (error) { $('card-menu-note').textContent = (error as Error).message }
}
$('card-menu-watched').onclick = async () => {
  if (!contextChannel) return
  try { library?.markWatched(contextChannel, !library.isWatched(contextChannel)); rememberLibraryChannel(contextChannel); await refreshCards(); closeCardMenu() }
  catch { $('card-menu-note').textContent = 'This change could not be saved to TV storage.' }
}
document.addEventListener('change', () => { nativeSelectOpen = false })
document.addEventListener('focusin', () => {
  nativeSelectOpen = false
  if (screen === 'catalog' && browseView !== 'home' && !enteringBrowse && document.activeElement instanceof HTMLElement && $('browse-content').contains(document.activeElement)) focusedBrowse = browseFocus(document.activeElement) || focusedBrowse
  if (heldCard && !holdOpened && heldCard !== document.activeElement) { clearTimeout(holdTimer); heldCard = undefined }
})
for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, () => { browseInputRevision++; pendingBrowseVisit = undefined }, { capture: true })
bindLifecycle(document, window, () => {
  schedule.suspend()
  if (screen === 'visibility') { show('settings'); button('settings-categories').focus(); notice('Category edits were cancelled while the app was away.') }
  preferenceChoices.close(false)
  diagnostics.suspend()
  guideMatcher.close()
  downloads.suspend()
  updates.close()
  away = true; hero.sync(); screenSaver.release()
  if (activePlaylistCatalog && cacheSaving && !cacheSaving.signal.aborted) {
    cacheSaving.abort(); cacheSaving = undefined; playlistCachePending = keepActiveLibrary; playlistCacheMessage = 'Saving paused while the app is away.'
  }
  suspendedIndex = providerIndex?.progress.running ? providerIndex : undefined
  providerIndex?.pause(); renderIndexStatus()
  const interrupted = !!loading || !!providerLoading
  rememberBrowsePosition(); cancelBrowseEntry()
  cancelLoad(); cancelProviderLoad(); cancelGuide(); searching?.abort(); clearTimeout(searchTimer)
  clearTimeout(indexTimer); indexTimer = undefined
  cancelHomeRows(); cancelRelated(); clearTimeout(holdTimer); heldCard = undefined; holdOpened = false
  $('card-menu').hidden = true
  if (detailLoading) { cancelDetails(); $('detail-status').textContent = 'Details loading stopped while the app was away.'; $('detail-retry').hidden = false; renderEpisodes() }
  if (accountLoading) { accountLoading.abort(); accountLoading = undefined; button('account-retry').disabled = false; $('account-status').textContent = 'Account check stopped. Choose Refresh account to try again.' }
  if (replayLoading) { replayLoading.abort(); replayLoading = undefined; button('programme-replay').disabled = false; $('programme-note').textContent = 'Replay preparation stopped. Select Watch replay to try again.' }
  if (screen === 'backup') { backups.close(); notice('Backup fields were cleared while the app was away.') }
  if (screen === 'reset' && !resetFlow.locked) { resetFlow.close(); show(resetReturn) }
  if (screen === 'playback' || guidePreview) { stopWatching(); notice('Playback stopped while the app was away. Select a stream to continue.') }
  else if (interrupted) notice('Loading stopped while the app was away. Select the source or category again to continue.')
}, () => {
  downloads.foreground()
  away = false; screenSaver.release()
  savePlaylistCache()
  hero.sync()
  syncGuideDays()
  const index = suspendedIndex; suspendedIndex = undefined
  if (index && index === providerIndex) startIndex()
  if (screen === 'detail') void refreshRelated()
  if (screen === 'schedule') schedule.resume()
  if (screen === 'catalog') {
    if (browseView === 'home') renderHome()
    else { categoryList.resume(); void updateGroups(); pendingBrowseVisit = catalogReturnVisit; void filter(false); if (browseView === 'live' && guideChannel) selectGuide(guideChannel) }
  }
})
window.addEventListener('offline', () => { if (screen === 'playback' && !(currentChannel && localDownload(currentChannel))) { saveProgress(); player?.stop(); report('error', 'The TV is offline. Reconnect to your network, then choose Retry stream.') } })
for (const key of ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaRewind', 'MediaFastForward', 'MediaTrackNext', 'ChannelUp', 'ChannelDown', 'Info', ...'0123456789']) {
  try { window.tizen?.tvinputdevice?.registerKey(key) } catch { /* not every remote has every key */ }
}
function updateGroups() {
  const pool = providerIndex && ['search', 'all'].includes(browseView) ? libraryPool() : channels
  if (activeSource?.kind === 'xtream') {
    const index = providerIndex, activeLibrary = library
    return groups.refreshDirectory(signal => providerGroups(pool, index, (kind, id) => activeLibrary?.categoryVisible(kind, id) !== false, signal))
  }
  return groups.refresh(pool, visibleChannel)
}
function cancelGuide() { clearTimeout(guideTimer); guideLoading?.abort(); guideLoading = undefined }
function selectGuide(channel?: Channel, refresh = false) {
  cancelGuide(); guideChannel = channel; guideItems = []; guidePage = 0
  $('guide-title').textContent = channel?.name || 'Choose a channel'
  $('guide-programmes').replaceChildren(); $('guide-programmes').tabIndex = 0; $('guide-description').textContent = ''
  button('guide-watch').disabled = button('guide-favorite').disabled = !channel
  button('guide-match-open').hidden = !guide?.canMatch
  button('guide-match-open').disabled = !channel
  button('guide-match-open').textContent = library && channel && library.guideMatch(channel) ? 'Change guide match' : 'Match guide channel'
  button('guide-favorite').textContent = channel && library?.isFavorite(channel) ? '★ Favorited' : '☆ Favorite'
  $('guide-status').textContent = channel ? 'Loading programme guide…' : ''
  if (!channel) return
  guideTimer = setTimeout(async () => {
    const controller = new AbortController(); guideLoading = controller
    try {
      const items = await guide?.load(channel, controller.signal, refresh, selectedGuideWindow()) || []
      if (guideLoading !== controller) return
      guideItems = items; renderGuide()
    } catch (error) { if (guideLoading === controller) $('guide-status').textContent = (error as Error).message }
    finally { if (guideLoading === controller) guideLoading = undefined }
  }, 180)
}
function renderGuide() {
  const slot = nowNext(guideItems), window = selectedGuideWindow()
  currentGuideSlot = slot.current?.start
  const upcoming = guideItems.filter(item => !window ? item.stop > Date.now() : item.stop > window.fromMs && item.start < window.toMs)
  if (slot.current) $('guide-status').textContent = `On now · ${timeRange(slot.current, preferences.guideClock)}`
  else if (window) $('guide-status').textContent = upcoming.length ? `${upcoming.length} programme${upcoming.length === 1 ? '' : 's'} · ${guideDate(window.fromMs, preferences.guideClock)}` : 'No listings for this date.'
  else $('guide-status').textContent = upcoming.length ? 'Coming up' : 'No programme guide for this channel.'
  $('guide-description').textContent = slot.current?.description || ''
  const list = $('guide-programmes'), scroll = list.scrollTop, active = document.activeElement
  const focusedIndex = [...list.querySelectorAll('button')].indexOf(active as HTMLButtonElement), focused = (active as HTMLElement)?.dataset.programme
  list.replaceChildren()
  guidePage = Math.min(guidePage, Math.max(0, Math.ceil(upcoming.length / 24) - 1))
  for (const item of upcoming.slice(guidePage * 24, (guidePage + 1) * 24)) {
    const entry = document.createElement('button'), title = document.createElement('h3'), time = document.createElement('p')
    entry.className = 'programme-entry'; entry.dataset.programme = String(item.start); entry.onclick = () => openProgramme(item)
    title.textContent = item.title; time.textContent = timeRange(item, preferences.guideClock); entry.append(time, title)
    if (item === slot.current) { const progress = document.createElement('progress'); progress.max = item.stop - item.start; progress.value = Math.max(0, Date.now() - item.start); progress.setAttribute('aria-label', 'Programme progress'); entry.append(progress); entry.classList.add('on-now') }
    if (activeSource && guideChannel && canReplay(activeSource, guideChannel, item)) { const badge = document.createElement('small'); badge.textContent = '↶ Replay available'; entry.append(badge) }
    list.append(entry)
  }
  const entries = [...list.querySelectorAll<HTMLButtonElement>('button')]
  // A populated list is navigated through its buttons, not a competing container stop.
  // An empty/loading guide remains focusable for its label and scroll behavior.
  list.tabIndex = entries.length ? -1 : 0; list.scrollTop = scroll
  if (focusedIndex >= 0) (entries.find(entry => entry.dataset.programme === focused) || entries[Math.min(focusedIndex, entries.length - 1)] || list).focus({ preventScroll: true })
  button('guide-previous').disabled = guidePage === 0; button('guide-next').disabled = (guidePage + 1) * 24 >= upcoming.length
  $('guide-page').textContent = upcoming.length ? `${guidePage + 1} / ${Math.ceil(upcoming.length / 24)}` : 'No listings'
  // A delayed response can grow the heading above an already focused guide control.
  // Keep it visible in the enlarged, scrolling panel without moving focus from elsewhere.
  if (screen === 'catalog' && $('guide-panel').contains(document.activeElement)) (document.activeElement as HTMLElement).scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
function syncGuideDays() {
  guideDayStamp = `${preferences.guideClock}:${guideDate(Date.now(), preferences.guideClock)}`
  const selected = select('guide-day').value, picker = select('guide-day'); picker.replaceChildren(new Option('Now & next', 'now'))
  for (let delta = -7; delta <= 2; delta++) {
    const fixed = preferences.guideClock !== 'auto', offset = fixed ? Number(preferences.guideClock) * 60000 : 0, date = new Date(Date.now() + offset)
    if (fixed) { date.setUTCDate(date.getUTCDate() + delta); date.setUTCHours(0, 0, 0, 0) } else { date.setDate(date.getDate() + delta); date.setHours(0, 0, 0, 0) }
    const from = date.getTime() - offset, label = guideDate(from, preferences.guideClock)
    picker.add(new Option(delta === 0 ? `Today · ${label}` : label, String(from)))
  }
  if ([...picker.options].some(option => option.value === selected)) picker.value = selected
}
function selectedGuideWindow() {
  const raw = select('guide-day').value; if (!raw || raw === 'now') return
  const fromMs = Number(raw), end = new Date(fromMs)
  if (preferences.guideClock === 'auto') end.setDate(end.getDate() + 1); else end.setTime(fromMs + 86400000)
  return { fromMs, toMs: end.getTime() }
}
syncGuideDays()
select('guide-day').onchange = () => { guidePage = 0; selectGuide(guideChannel) }
function focusGuideEntry(element: HTMLElement) { element.focus(); element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }
function changeGuidePage(delta: -1 | 1) {
  if (button(delta < 0 ? 'guide-previous' : 'guide-next').disabled) return false
  guidePage += delta; renderGuide()
  const entries = [...$('guide-programmes').querySelectorAll<HTMLButtonElement>('button')]
  focusGuideEntry(entries[delta < 0 ? entries.length - 1 : 0] || $('guide-programmes'))
  return true
}
function navigateGuide(event: KeyboardEvent, action: string, active: Element | null): boolean {
  const list = $('guide-programmes')
  if (screen !== 'catalog' || $('guide-panel').hidden || !active || !list.contains(active)) return false
  const entries = [...list.querySelectorAll<HTMLButtonElement>('button')]
  if (!entries.length) return false
  const activate = event.key === 'Enter' || event.keyCode === 13 || event.key === ' '
  const vertical = ['up', 'down', 'channel-up', 'channel-down'].includes(action)
  // Focus may already be on the loading container when an asynchronous response fills it.
  if (active === list && (activate || vertical)) { focusGuideEntry(entries[action.endsWith('up') ? entries.length - 1 : 0]); return true }
  const index = entries.indexOf(active as HTMLButtonElement)
  if (index < 0 || !vertical) return false
  const delta = action.endsWith('up') ? -1 : 1, next = index + delta
  if (action.startsWith('channel-') || next < 0 || next >= entries.length) {
    if (!changeGuidePage(delta)) {
      if (action === 'up' && index === 0) focusGuideEntry(select('guide-day'))
      else focusGuideEntry(entries[delta < 0 ? 0 : entries.length - 1])
    }
  } else focusGuideEntry(entries[next])
  return true
}
for (const [id, delta] of [['guide-previous', -1], ['guide-next', 1]] as const) $(id).onclick = () => { changeGuidePage(delta) }
function openProgramme(programme: Programme, returnTo: 'catalog' | 'schedule' = 'catalog') {
  if (!guideChannel || !activeSource) return
  selectedProgramme = programme; programmeChannel = guideChannel; programmeReturn = returnTo
  $('programme-title').textContent = programme.title
  $('programme-meta').textContent = `${guideChannel.name} · ${guideDate(programme.start, preferences.guideClock)} · ${timeRange(programme, preferences.guideClock)}`
  $('programme-description').textContent = programme.description || 'Your provider has no description for this programme.'
  const replay = canReplay(activeSource, guideChannel, programme)
  $('programme-replay').hidden = $('replay-options').hidden = !replay
  button('programme-replay').disabled = false; button('programme-replay').textContent = programme.stop > Date.now() ? 'Watch from beginning' : 'Watch replay'
  $('programme-note').textContent = replay ? 'Available within your provider’s archive. Format and playback support depend on this TV.' : programme.start > Date.now() ? 'This programme has not started yet.' : 'Your provider does not advertise a replay for this programme.'
  show('programme')
}
function returnFromProgramme() {
  if (programmeReturn === 'schedule') { restoreSchedule(); return }
  show('catalog'); render(); renderGuide()
  focusGuideEntry(selectedProgramme && $('guide-programmes').querySelector<HTMLElement>(`[data-programme="${selectedProgramme.start}"]`) || $('guide-programmes').querySelector<HTMLElement>('button') || button('guide-watch'))
}
$('programme-back').onclick = returnFromProgramme
$('programme-live').onclick = () => { if (programmeChannel) { playbackReturn = 'programme'; liveQueue.reset(libraryPool(), programmeChannel, visibleChannel, resolveChannel); startWatching(programmeChannel) } }
$('programme-replay').onclick = async () => {
  if (!activeSource || !programmeChannel || !selectedProgramme || replayLoading) return
  const controller = new AbortController(); replayLoading = controller; button('programme-replay').disabled = true; $('programme-note').textContent = 'Opening the provider archive…'
  try {
    const media = await replayChannel(activeSource, programmeChannel, selectedProgramme, controller.signal, { format: select('replay-format').value as 'hls' | 'ts' | 'legacy', ...(select('replay-clock').value !== 'provider' ? { offset: Number(select('replay-clock').value) } : {}) })
    if (replayLoading !== controller) return
    replayLoading = undefined; $('programme-note').textContent = 'Replay uses the selected provider clock and archive format.'; playbackReturn = 'programme'; startWatching(media)
  } catch (error) { if (replayLoading === controller) $('programme-note').textContent = (error as Error).message }
  finally { if (replayLoading === controller) replayLoading = undefined; button('programme-replay').disabled = false }
}
setInterval(() => {
  if (away || screen !== 'catalog' || browseView !== 'live') return
  if (!nativeSelectOpen && guideDayStamp !== `${preferences.guideClock}:${guideDate(Date.now(), preferences.guideClock)}`) {
    const selected = select('guide-day').value; syncGuideDays()
    if (selected !== select('guide-day').value) selectGuide(guideChannel)
  }
  if (!guideItems.length) return
  const current = nowNext(guideItems).current
  if (currentGuideSlot !== current?.start) renderGuide()
  else { const progress = $('guide-programmes').querySelector<HTMLProgressElement>('progress'); if (progress && current) progress.value = Math.max(0, Date.now() - current.start) }
}, 30000)
$('guide-watch').onclick = () => { if (guideChannel) playChannel(guideChannel) }
$('guide-favorite').onclick = () => { if (!guideChannel) return; try { library?.toggleFavorite(guideChannel); rememberLibraryChannel(guideChannel); button('guide-favorite').textContent = library?.isFavorite(guideChannel) ? '★ Favorited' : '☆ Favorite'; render() } catch (error) { $('guide-status').textContent = (error as Error).message } }
$('guide-refresh').onclick = () => selectGuide(guideChannel, true)
$('guide-match-open').onclick = () => {
  if (!guideChannel || !guide?.canMatch || !library) return
  matching = { guide, library, channel: guideChannel }; show('guide-match')
  guideMatcher.open(guideChannel.name, library.guideMatch(guideChannel), library.persistent)
}
function cancelProviderLoad() { providerLoading?.abort(); providerLoading = undefined; $('cancel-category').hidden = true }
function browseSection(): BrowseSection | undefined { return browseView === 'home' ? undefined : browseView === 'all' ? libraryView : browseView }
function browseSignature() { return JSON.stringify([select('sort-order').value, select('watched-filter').value, select('language-filter').value, select('media-filter').value, preferences.groupLanguages, contentLanguage(), preferences.scale, preferences.overscan]) }
function rememberBrowsePosition() {
  const section = browseSection()
  if (!activeSource || screen !== 'catalog' || !section || enteringBrowse) return
  // Background indexing keeps the same query; its visible title is a valid
  // return anchor even while that next result set is still being scanned.
  const busy = searchResetPending
  const visit: BrowseVisit = pendingBrowseVisit || { query: input('search').value, group: select('group').value, categories: categoryList.position, ...(browseCategory && ['live', 'movie', 'series'].includes(browseView) ? { category: { id: browseCategory.id, name: browseCategory.name } } : {}), page: busy ? 0 : page, focus: busy && focusedBrowse?.kind === 'title' ? undefined : focusedBrowse, scroll: window.scrollY, gridScroll: $('channels').scrollTop, categoryScroll: $('category-sidebar').scrollTop, signature: browseSignature() }
  catalogReturnVisit = visit
  if (!temporaryBrowse) browseHistory.remember(sourceId(activeSource), section, visit)
}
function cancelBrowseEntry() { browseGeneration++; enteringBrowse = 0; pendingBrowseVisit = undefined; searchResetPending = false; categoryDirectory?.abort(); categoryList.suspend(); groups.stop() }
function beginBrowse(section: BrowseSection, temporary = false, fresh = false) {
  rememberBrowsePosition(); cancelProviderLoad(); cancelGuide(); searching?.abort(); clearTimeout(searchTimer); searchTimer = undefined
  searchResetPending = false
  categoryDirectory?.abort(); categoryList.clear(); groups.stop()
  const visit = activeSource && !temporary && !fresh ? browseHistory.recall(sourceId(activeSource), section) : undefined
  const generation = ++browseGeneration; enteringBrowse = generation; temporaryBrowse = temporary
  pendingBrowseVisit = undefined; focusedBrowse = undefined; catalogReturnVisit = undefined; page = lastChannel = 0
  $('channels').scrollTop = $('category-sidebar').scrollTop = 0
  return { generation, revision: browseInputRevision, visit }
}
function prepareBrowseVisit(visit?: BrowseVisit) {
  input('search').value = visit?.query || ''; groups.value(visit?.group || '')
  if (visit && visit.signature !== browseSignature()) return { ...visit, page: 0, focus: undefined, scroll: 0, gridScroll: 0, categoryScroll: 0, signature: browseSignature() }
  return visit
}
function restoreBrowsePosition(visit: BrowseVisit, changed = false) {
  const focus = visit.focus
  const target = focus?.kind === 'title' ? $('channels').querySelector<HTMLElement>(`[data-channel="${focus.id}"]`) : focus?.kind === 'category' ? [...$('category-list').querySelectorAll<HTMLElement>('button')].find(item => item.dataset.category === focus.id) : focus?.kind === 'control' ? document.getElementById(focus.id) : undefined
  const fallback = focus?.kind === 'category' ? button('categories-back') : $('channels').querySelector<HTMLElement>('button') || input('search')
  const element = target && !target.closest('[hidden]') && !target.matches(':disabled') ? target : fallback
  focusedBrowse = browseFocus(element); element.focus({ preventScroll: !changed })
  if (changed) element.scrollIntoView?.({ block: 'nearest' })
  else { if (window.scrollY !== visit.scroll) window.scrollTo(0, visit.scroll); $('channels').scrollTop = visit.gridScroll; $('category-sidebar').scrollTop = visit.categoryScroll }
}
function finishBrowse(entry: ReturnType<typeof beginBrowse>, visit?: BrowseVisit) {
  if (browseGeneration !== entry.generation) return
  enteringBrowse = 0
  if (!visit && browseInputRevision === entry.revision && screen === 'catalog') {
    const focus = browseView === 'search' ? input('search') : $('category-sidebar').hidden ? $('channels').querySelector<HTMLElement>('button') || input('search') : $('category-list').querySelector<HTMLElement>('button') || input('search')
    focus.focus(); focusedBrowse = browseFocus(focus)
  }
}
async function browseLibrary(view: typeof libraryView) {
  const entry = beginBrowse(view); libraryView = view; browseView = 'all'; browseCategory = undefined
  restoreBrowseChoice(); const visit = prepareBrowseVisit(entry.visit)
  browseLayout(tr(view === 'all' ? 'All streams' : view === 'favorites' ? 'Favorites' : view === 'watchlist' ? 'Watchlist' : 'Recently watched')); await updateGroups()
  if (browseGeneration !== entry.generation) return
  pendingBrowseVisit = visit
  try { await filter(false) } finally { finishBrowse(entry, visit) }
}
function browseChoiceView(): BrowseView | undefined { return browseView === 'home' || browseView === 'live' ? undefined : browseView === 'all' ? libraryView : browseView }
function restoreBrowseChoice(defaults = false) {
  const view = browseChoiceView(), choice = !defaults && view ? library?.browseChoice(view) || DEFAULT_BROWSE_CHOICE : DEFAULT_BROWSE_CHOICE
  select('sort-order').value = choice.sort; select('watched-filter').value = choice.watched; select('media-filter').value = choice.media
  const languages = select('language-filter')
  if (choice.language && ![...languages.options].some(option => option.value === choice.language)) languages.add(new Option(providerLanguageLabel(choice.language), choice.language))
  languages.value = choice.language
}
function saveBrowseChoice() {
  const view = browseChoiceView(); if (!view) return
  const choice = { sort: select('sort-order').value, watched: select('watched-filter').value, language: select('language-filter').value, media: select('media-filter').value } as BrowseChoice
  try { library?.setBrowseChoice(view, choice) } catch (error) { notice((error as Error).message) }
}
function browseLayout(title: string) {
  featureTitle()
  select('sort-order').options[0].textContent = tr(libraryView === 'watchlist' ? 'Recently saved' : 'Provider order')
  document.documentElement.dataset.browse = browseView
  cancelHomeRows(); hero.sync()
  $('home-content').hidden = true; $('browse-content').hidden = false
  $('category-list').hidden = !['live', 'movie', 'series'].includes(browseView); $('channels').hidden = $('pagination').hidden = false
  $('category-sidebar').hidden = !['live', 'movie', 'series'].includes(browseView)
  $('guide-panel').hidden = browseView !== 'live' || libraryView !== 'all'
  $('open-schedule').hidden = browseView !== 'live'
  $('browse-columns').classList.toggle('has-categories', !$('category-sidebar').hidden)
  $('browse-columns').classList.toggle('has-guide', !$('guide-panel').hidden)
  $('group-field').hidden = !$('category-sidebar').hidden
  $('kind-field').hidden = !['search', 'all'].includes(browseView)
  $('browse-options').hidden = browseView === 'live'
  $('catalog').querySelector<HTMLElement>('.filters')!.hidden = false
  $('section-title').textContent = title; $('section-kicker').textContent = activeSource?.kind === 'xtream' ? 'YOUR PROVIDER LIBRARY' : 'YOUR LIBRARY'
  $('categories-back').hidden = activeSource?.kind !== 'xtream' || !['live', 'movie', 'series'].includes(browseView)
  show('catalog'); syncNav()
}
function syncNav() {
  for (const element of Array.from($('tv-nav').querySelectorAll('button'))) {
    if (element.classList.contains('utility')) {
      element.dataset.label = element.textContent?.trim() || ''
      element.setAttribute('aria-label', element.dataset.label)
    }
    if (element.hasAttribute('aria-pressed')) element.setAttribute('aria-pressed', String(screen === 'catalog' && element.id === `view-${libraryView}`))
    const selected = screen === 'downloads' ? element.id === 'nav-downloads' : ['settings', 'updates', 'layout', 'visibility'].includes(screen) ? element.id === 'nav-settings' : element.id === `nav-${browseView}` && libraryView === 'all'
    if (selected) element.setAttribute('aria-current', 'page'); else element.removeAttribute('aria-current')
  }
}
async function refreshHomeRows(activate: (channel: Channel, versions?: Channel[]) => void) {
  const token = ++homeGeneration
  const layout = library?.homeLayout || { rows: preferences.homeRows, categories: [] }, source = activeSource
  const categories = layout.categories.filter(category => library?.categoryVisible(category.kind, category.categoryId || category.group || '') !== false).map(category => {
    const cached = category.categoryId ? providerIndex?.cached(category.kind, { id: category.categoryId, name: category.title })?.channels : undefined
    const current = browseCategory?.kind === category.kind && browseCategory.id === category.categoryId ? channels : undefined
    return { category, channels: cached || current, open: () => { if (activeSource === source) void openHomeCategory(category) } }
  })
  await homeRows($('home-rows'), source?.kind === 'xtream' ? libraryPool() : channels, library, activate, preferences.groupLanguages ? contentLanguage() : undefined, layout.rows, categories, visibleChannel, resolveChannel)
  if (token === homeGeneration && source === activeSource && screen === 'catalog' && browseView === 'home' && !away) hero.refresh()
}
async function openHomeCategory(category: HomeCategory) {
  await browse(category.kind, { id: category.categoryId || '', name: category.group || category.title })
}
function renderHome() {
  void refreshHomeRows(watch)
  hero.sync()
}
function rememberLibraryChannel(channel: Channel) {
  if (activeSource?.kind !== 'xtream') return
  knownLibraryChannels.set(channelId(channel), channel)
  for (const [id, entry] of knownLibraryChannels) if (!library?.isFavorite(entry) && !library?.isWatchlisted(entry) && !library?.lastPlayed(entry)) knownLibraryChannels.delete(id)
  knownLibraryVersion++
}
function libraryPool(): Channel[] {
  const base = providerIndex?.items.length ? providerIndex.items : channels
  if (base === channels && !knownLibraryChannels.size) return channels
  if (pooledLibrary?.index === providerIndex && pooledLibrary?.count === base.length && pooledLibrary.channels === channels && pooledLibrary.known === knownLibraryVersion) return pooledLibrary.result
  const additions: Channel[] = [], ids = base === channels ? new Set(base.map(channelId)) : new Set<string>()
  const add = (channel: Channel) => { if (base !== channels && providerIndex?.has(channel)) return; const id = channelId(channel); if (!ids.has(id)) { ids.add(id); additions.push(channel) } }
  if (base !== channels) for (const channel of channels) add(channel)
  for (const channel of knownLibraryChannels.values()) add(channel)
  const result = additions.length ? base.concat(additions) : base
  pooledLibrary = { index: providerIndex, count: base.length, channels, known: knownLibraryVersion, result }
  return result
}
function renderIndexStatus() {
  const progress = providerIndex?.progress
  const playlist = activeSource?.kind === 'playlist' && activePlaylistCatalog && keepActiveLibrary
  $('library-loading').hidden = !progress && !playlist
  if (playlist && !progress) {
    $('index-status').textContent = `${activePlaylistCatalog!.channels.length.toLocaleString()} titles · ${playlistCachedAt ? 'Saved playlist · refresh for updates' : 'Playlist ready'}`
    $('index-message').textContent = playlistCacheMessage; button('index-toggle').hidden = true; return
  }
  if (!progress) return
  $('index-status').textContent = progress.complete ? `${progress.titles.toLocaleString()} titles · ${providerIndex?.cachedAt ? 'Saved library · refresh for updates' : 'Library ready'}` : `${progress.running ? 'Loading library' : 'Library paused'} · ${progress.titles.toLocaleString()} titles · ${progress.loaded}/${progress.total} categories${progress.failed ? ` · ${progress.failed} unavailable` : ''}`
  $('index-message').textContent = progress.message
  renderEmpty()
  button('index-toggle').hidden = progress.complete
  button('index-toggle').textContent = progress.running ? 'Pause loading' : 'Continue loading'
}
function savePlaylistCache() {
  if (away || !playlistCachePending || !keepActiveLibrary || !activePlaylistCatalog || activeSource?.kind !== 'playlist') return
  const catalog = activePlaylistCatalog, source = activeSource, controller = new AbortController()
  cacheSaving?.abort(); cacheSaving = controller; playlistCachePending = false; playlistCacheMessage = 'Saving this playlist for faster startup…'; renderIndexStatus()
  const current = () => cacheSaving === controller && !controller.signal.aborted && activePlaylistCatalog === catalog && activeSource === source && keepActiveLibrary
  void catalogCache.savePlaylist(source, catalog, controller.signal).then(() => {
    if (current()) { playlistCachedAt = Date.now(); playlistCacheMessage = 'Playlist saved for faster startup. Refresh checks for new titles and access details.' }
  }).catch(() => {
    if (current()) playlistCacheMessage = 'The TV could not save this playlist. It remains available for this session; an earlier saved copy is retained if present.'
  }).finally(() => { if (cacheSaving === controller) { cacheSaving = undefined; renderIndexStatus() } })
}
function startIndex() {
  const index = providerIndex
  if (!index || away) return
  void index.start(() => {
    if (index !== providerIndex) return
    renderIndexStatus()
    if (keepActiveLibrary && index.progress.complete && !index.cachedAt && cacheAttempted !== index && activeSource) {
      cacheAttempted = index; cacheSaving?.abort(); const controller = new AbortController(); cacheSaving = controller
      const snapshot = index.snapshot()
      if (snapshot) void catalogCache.save(activeSource, snapshot, controller.signal).then(() => { if (providerIndex === index && keepActiveLibrary) $('index-message').textContent = 'Library saved for faster startup. Refresh checks for new titles.' }).catch(() => { if (providerIndex === index && keepActiveLibrary && !controller.signal.aborted) $('index-message').textContent = 'The TV could not save this library. It remains available for this session; an earlier saved copy is retained if present.' })
    }
    if (indexTimer) return
    indexTimer = setTimeout(() => {
      indexTimer = undefined
      if (index !== providerIndex) return
      if (screen === 'detail') { void refreshRelated(); return }
      if (screen === 'schedule') { schedule.refreshChannels(); return }
      if (screen !== 'catalog') return
      if (browseView === 'home') renderHome()
      else if (['search', 'all'].includes(browseView)) { if (!nativeSelectOpen) updateGroups(); void filter(false) }
      else if (['live', 'movie', 'series'].includes(browseView) && !browseCategory) { channels = index.items.filter(channel => channel.mediaKind === browseView); void filter(false) }
    }, 200)
  })
}
$('index-toggle').onclick = () => { if (providerIndex?.progress.running) { providerIndex.pause(); renderIndexStatus() } else startIndex() }
function goHome() {
  rememberBrowsePosition(); cancelBrowseEntry(); catalogReturnVisit = undefined
  cancelProviderLoad(); cancelGuide(); searching?.abort(); clearTimeout(searchTimer); browseView = 'home'; libraryView = 'all'
  document.documentElement.dataset.browse = 'home'
  $('home-content').hidden = false; $('browse-content').hidden = true
  $('section-title').textContent = tr('Home'); $('section-kicker').textContent = 'WELCOME BACK'
  renderHome(); show('catalog'); syncNav(); $('hero-play').focus()
}
async function browse(kind: 'search' | MediaKind, categoryToOpen?: Category, fresh = false) {
  const entry = beginBrowse(kind, !!categoryToOpen, fresh)
  browseCategory = undefined; browseView = kind; libraryView = 'all'
  restoreBrowseChoice(!!categoryToOpen)
  const visit = prepareBrowseVisit(entry.visit)
  const title = { live: 'Live TV', movie: 'Movies', series: 'Series', search: 'Search' }[kind]
  browseLayout(tr(title))
  if (activeSource?.kind !== 'xtream' || kind === 'search') {
    await updateGroups()
    if (browseGeneration !== entry.generation) return
    if (categoryToOpen) {
      // A removed playlist group must show an empty result, never all titles.
      groups.value(categoryToOpen.name)
    }
    if (kind !== 'search') {
      const request = new AbortController(); categoryDirectory = request
      try {
        const categories = await playlistCategories(channels, request.signal, kind, visibleChannel)
        if (browseGeneration !== entry.generation) return
        await categoryList.set(categories, category => { groups.value(category.name); void filter() }, visit?.categories, visit?.focus?.kind === 'category' ? visit.focus.id : categoryToOpen?.name || (!visit?.categories ? visit?.group : undefined))
        if (browseGeneration !== entry.generation) return
      } catch { return } finally { if (categoryDirectory === request) categoryDirectory = undefined }
      $('categories-back').hidden = false
    }
    pendingBrowseVisit = visit
    try { await filter(false) } finally { finishBrowse(entry, visit) }
    return
  }
  const controller = new AbortController(); providerLoading = controller; $('cancel-category').hidden = false
  if (visit?.category) browseCategory = { ...visit.category, kind }
  channels = browseCategory ? [] : providerIndex?.items.filter(channel => channel.mediaKind === kind) || []; await updateGroups()
  if (browseGeneration !== entry.generation || providerLoading !== controller) return
  await filter(false)
  if (browseGeneration !== entry.generation || providerLoading !== controller) return
  $('result-count').textContent = 'Loading categories…'
  try {
    const categories = providerIndex?.categories[kind] || providerCategories[kind] || await loadCategories(activeSource, kind, controller.signal)
    if (providerLoading !== controller) return
    providerCategories[kind] = categories
    $('categories-back').hidden = false
    await categoryList.set(categories.filter(category => library?.categoryVisible(kind, category.id) !== false), category => { void openCategory(kind, category) }, visit?.categories, visit?.focus?.kind === 'category' ? visit.focus.id : categoryToOpen?.id || (!visit?.categories ? visit?.category?.id : undefined))
    if (browseGeneration !== entry.generation || providerLoading !== controller) return
    if (categoryToOpen) { await openCategory(kind, categoryToOpen); return }
    if (visit?.category) {
      const category = categories.find(item => item.id === visit.category!.id)
      if (category) { await openCategory(kind, category, visit, entry.revision); return }
      if (browseInputRevision === entry.revision) pendingBrowseVisit = visit
      await filter(false); if (browseGeneration !== entry.generation) return
      notice('The previous category is no longer available. Choose another category or All categories.'); return
    }
    if (browseInputRevision === entry.revision) pendingBrowseVisit = visit
    await filter(false); if (browseGeneration !== entry.generation) return
    if (!filtered.length) $('result-count').textContent = categories.length ? 'Choose a category, or wait for your library to load.' : 'Your provider returned no categories in this section.'
  } catch (error) { if (providerLoading === controller) { $('result-count').textContent = ''; notice((error as Error).message) } }
  finally { if (providerLoading === controller) { providerLoading = undefined; $('cancel-category').hidden = true; renderEmpty() }; finishBrowse(entry, visit) }
}
async function openCategory(kind: MediaKind, category: Category, visit?: BrowseVisit, revision = browseInputRevision) {
  if (!activeSource) return
  if (library?.categoryVisible(kind, category.id) === false) { notice('This category is hidden. Change Categories in Settings to show it.'); return }
  cancelProviderLoad(); searching?.abort(); pendingBrowseVisit = undefined
  const generation = ++browseGeneration; enteringBrowse = generation; focusedBrowse = undefined
  const controller = new AbortController(); providerLoading = controller
  $('cancel-category').hidden = false; notice('Loading this category…')
  try {
    const result = providerIndex?.cached(kind, category) || await loadCategory(activeSource, kind, category, controller.signal)
    if (providerLoading !== controller) return
    browseCategory = { ...category, kind }; channels = result.channels; await updateGroups()
    if (providerLoading !== controller || browseGeneration !== generation) return
    browseLayout(category.name)
    if (browseInputRevision === revision) pendingBrowseVisit = visit
    await filter(!visit); if (browseGeneration !== generation) return
    if (!visit && browseInputRevision === revision) { const first = $('channels').querySelector<HTMLElement>('button'); first?.focus(); if (first) focusedBrowse = browseFocus(first) }
    if (result.skipped) notice(`${result.skipped} invalid entries were skipped.`)
  } catch (error) { if (providerLoading === controller) notice((error as Error).message) }
  finally { if (providerLoading === controller) { providerLoading = undefined; $('cancel-category').hidden = true; renderEmpty() }; if (browseGeneration === generation) enteringBrowse = 0 }
}
function cancelRelated() { if (relatedLoading) { relatedLoading.abort(); relatedLoading = undefined; relatedPool = undefined }; $('detail-related-rail').setAttribute('aria-busy', 'false') }
function cancelDetails() { detailLoading?.abort(); detailLoading = undefined; cancelRelated() }
async function openTitle(channel: Channel, versions?: Channel[], navigation: 'new' | 'related' | 'replace' | 'back' = 'new') {
  if (!activeSource) return false
  if (navigation === 'new') detailTrail.length = 0
  if (navigation === 'related' && detailInfo) {
    detailTrail.push({ channel: detailInfo.channel, variants: detailVariants, season: select('detail-season').value, page: episodePage, focus: channelId(channel), scroll: window.scrollY })
    if (detailTrail.length > 20) detailTrail.shift()
  }
  const generation = ++detailGeneration
  cancelProviderLoad(); cancelDetails(); searching?.abort()
  relatedItems = []; relatedFor = undefined; relatedPool = undefined; $('detail-related-rail').replaceChildren(); $('detail-related-rail').scrollLeft = 0
  button('detail-back').textContent = tr(detailTrail.length ? '← Back to previous title' : '← Back to library')
  detailVariants = versions?.includes(channel) && versions.length > 1 ? versions : []
  const cached = titlePreviews?.read(channel)
  detailInfo = cached || basicDetails(channel); episodePage = 0; select('detail-season').replaceChildren()
  renderDetails(); show('detail'); button('detail-play').focus()
  const initialRevision = browseInputRevision
  const controller = new AbortController(); detailLoading = controller
  $('detail-status').textContent = 'Loading details…'; $('detail-retry').hidden = true
  try {
    const result = cached && channel.mediaKind === 'movie' ? cached : await loadTitleDetails(activeSource, channel, controller.signal)
    if (detailLoading !== controller) return false
    if (!cached || channel.mediaKind !== 'movie') titlePreviews?.remember(result)
    detailLoading = undefined; detailInfo = result; renderDetails(); $('detail-status').textContent = ''
    // When episodes are fetched asynchronously Play is initially disabled.
    // Only move focus after loading if the viewer hasn't already navigated.
    if (screen === 'detail' && initialRevision === browseInputRevision && document.activeElement === button('detail-back') && !button('detail-play').disabled) button('detail-play').focus()
  } catch (error) { if (detailLoading === controller) { $('detail-status').textContent = (error as Error).message; $('detail-retry').hidden = false } }
  finally { if (detailLoading === controller) { detailLoading = undefined; renderEpisodes() } }
  if (generation !== detailGeneration || screen !== 'detail') return false
  await refreshRelated()
  return generation === detailGeneration && screen === 'detail'
}
function renderRelated() {
  const rail = $('detail-related-rail'), active = document.activeElement as HTMLElement | null
  const focus = active?.closest('#detail-related-rail') ? active.dataset.channel : undefined, scroll = rail.scrollLeft
  const fragment = document.createDocumentFragment()
  for (const { channel, versions } of relatedItems) fragment.append(channelCard(channel, () => { void openTitle(channel, versions, 'related') }, library, versions))
  rail.replaceChildren(fragment); rail.scrollLeft = scroll
  if (focus) (rail.querySelector<HTMLElement>(`[data-channel="${focus}"]`) || rail.querySelector<HTMLElement>('button') || button('detail-related-refresh')).focus()
}
function refreshRelated(force = false): Promise<void> {
  const channel = detailInfo?.channel, source = activeSource
  if (!channel || !source || screen !== 'detail' || away) return Promise.resolve()
  const pool = source.kind === 'xtream' ? providerIndex?.categoryItems(channel) || libraryPool() : channels
  if (!force && relatedFor === channel && relatedPool === pool) return relatedTask
  cancelRelated(); const controller = new AbortController(); relatedLoading = controller; relatedFor = channel; relatedPool = pool
  $('detail-related-note').textContent = tr('Finding titles in this category…'); $('detail-related-rail').setAttribute('aria-busy', 'true')
  relatedTask = relatedTitles(channel, pool, source.kind, preferences.groupLanguages ? contentLanguage() : undefined, controller.signal, visibleChannel).then(items => {
    if (relatedLoading !== controller || controller.signal.aborted || screen !== 'detail') return
    relatedItems = items; renderRelated()
    $('detail-related-note').textContent = tr(items.length ? items.some(item => item.channel.rating) ? 'From the same library category · highest provider ratings first' : 'From the same library category · provider order' : providerIndex && !providerIndex.progress.complete ? 'No matching titles loaded yet. Suggestions update as your library loads.' : 'No other titles in this category are available.')
  }).catch(() => { if (relatedLoading === controller && !controller.signal.aborted) $('detail-related-note').textContent = tr('Suggestions could not load. Try Refresh suggestions.') })
    .finally(() => { if (relatedLoading === controller) { relatedLoading = undefined; $('detail-related-rail').setAttribute('aria-busy', 'false') } })
  return relatedTask
}
$('detail-related-refresh').onclick = () => { void refreshRelated(true) }
function renderDetails() {
  if (!detailInfo) return
  const info = detailInfo, series = info.channel.mediaKind === 'series'
  const versions = select('detail-version'); versions.replaceChildren()
  $('detail-versions').hidden = !detailVariants.length
  for (const [index, variant] of detailVariants.entries()) versions.add(new Option(variant.name, String(index), false, variant === info.channel))
  $('detail-title').textContent = info.channel.name; $('detail-kind').textContent = series ? 'SERIES' : 'MOVIE'
  $('detail-download').hidden = series
  $('detail-meta').textContent = info.metadata.join(' · ')
  $('detail-description').textContent = info.description || 'No description is available for this title.'
  $('detail-credits').textContent = [info.director ? `Director: ${info.director}` : '', info.cast ? `Cast: ${info.cast}` : ''].filter(Boolean).join(' · ')
  for (const [id, url] of [['detail-poster', info.poster], ['detail-backdrop', info.backdrop]] as const) {
    const img = $<HTMLImageElement>(id); img.hidden = !url; img.referrerPolicy = 'no-referrer'
    if (url) { img.src = url; img.onerror = () => { img.hidden = true } } else img.removeAttribute('src')
  }
  const favorite = !!library?.isFavorite(info.channel)
  button('detail-favorite').textContent = favorite ? '★ Favorited' : '☆ Add favorite'
  button('detail-favorite').setAttribute('aria-pressed', String(favorite))
  button('detail-watchlist').textContent = tr(library?.isWatchlisted(detailInfo.channel) ? 'Remove from watchlist' : 'Save for later')
  button('detail-watchlist').setAttribute('aria-pressed', String(!!library?.isWatchlisted(detailInfo.channel)))
  button('detail-play').disabled = series && !info.episodes?.length
  button('detail-play').textContent = series ? '▶ Play first episode' : library?.lastPlayed(info.channel)?.position ? '▶ Continue watching' : '▶ Play movie'
  $('detail-episodes').hidden = !series
  const seasons = select('detail-season'), selected = seasons.value || library?.season(info.channel) || ''; seasons.replaceChildren()
  for (const season of new Set(info.episodes?.map(episode => episode.group))) seasons.add(new Option(season, season))
  if ([...seasons.options].some(option => option.value === selected)) seasons.value = selected
  renderEpisodes()
  renderRelated()
}
function renderEpisodes() {
  const episodes = (detailInfo?.episodes || []).filter(episode => episode.group === select('detail-season').value)
  const grid = $('episode-grid'), focused = grid.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.channel : undefined; grid.replaceChildren()
  episodePage = Math.min(episodePage, Math.max(0, Math.ceil(episodes.length / PAGE_SIZE) - 1))
  for (const episode of episodes.slice(episodePage * PAGE_SIZE, (episodePage + 1) * PAGE_SIZE)) grid.append(episodeRow(episode, () => playChannel(episode), library))
  $('episode-page').textContent = episodes.length ? `Page ${episodePage + 1} of ${Math.ceil(episodes.length / PAGE_SIZE)}` : detailLoading ? 'Loading episodes…' : 'No episodes available'
  button('episode-previous').disabled = episodePage === 0; button('episode-next').disabled = (episodePage + 1) * PAGE_SIZE >= episodes.length
  if (detailInfo?.channel.mediaKind === 'series') { button('detail-play').disabled = !episodes.length; button('detail-play').textContent = episodes.some(episode => library?.lastPlayed(episode)?.position) ? '▶ Continue watching' : `▶ Play ${select('detail-season').value.toLowerCase() || 'series'}` }
  if (focused) grid.querySelector<HTMLElement>(`[data-channel="${focused}"]`)?.focus({ preventScroll: true })
}
function changeEpisodePage(next: number, direction: 'up' | 'down') {
  const count = detailInfo?.episodes?.filter(episode => episode.group === select('detail-season').value).length || 0
  if (next < 0 || next * PAGE_SIZE >= count || next === episodePage) return false
  episodePage = next; renderEpisodes()
  const rows = [...$('episode-grid').querySelectorAll<HTMLElement>('button')], target = rows[direction === 'down' ? 0 : rows.length - 1]
  target?.focus(); target?.scrollIntoView?.({ block: 'nearest' }); return true
}
function returnFromDetails() {
  const previous = detailTrail.pop()
  if (previous) {
    const opened = openTitle(previous.channel, previous.variants, 'back'), generation = detailGeneration
    void opened.then(success => {
      if (!success || generation !== detailGeneration || screen !== 'detail') return
      if ([...select('detail-season').options].some(option => option.value === previous.season)) select('detail-season').value = previous.season
      episodePage = previous.page; renderEpisodes()
      ;($('detail-related-rail').querySelector<HTMLElement>(`[data-channel="${previous.focus}"]`) || button('detail-play')).focus()
      window.scrollTo(0, previous.scroll)
    })
    return
  }
  cancelDetails(); show('catalog')
  if (browseView === 'home') restoreHomeFocus()
  else if (!catalogReturnVisit) { render(); ($('channels').querySelectorAll<HTMLElement>('button')[lastChannel] || button('view-all')).focus() }
}
$('detail-back').onclick = returnFromDetails
$('detail-download').onclick = () => { if (detailInfo) openDownloads(detailInfo.channel) }
$('detail-play').onclick = () => {
  const episodes = detailInfo?.episodes?.filter(episode => episode.group === select('detail-season').value) || []
  const resumable = episodes.filter(episode => library?.lastPlayed(episode)?.position).sort((a, b) => (library?.lastPlayed(b)?.at || 0) - (library?.lastPlayed(a)?.at || 0))
  const channel = detailInfo?.channel.mediaKind === 'series' ? resumable[0] || episodes.find(episode => !library?.isWatched(episode)) || episodes[0] : detailInfo?.channel; if (channel) playChannel(channel)
}
$('detail-watchlist').onclick = () => { if (!detailInfo) return; try { library?.toggleWatchlist(detailInfo.channel); rememberLibraryChannel(detailInfo.channel); renderDetails() } catch (error) { $('detail-status').textContent = (error as Error).message } }
$('detail-favorite').onclick = () => { if (!detailInfo) return; try { library?.toggleFavorite(detailInfo.channel); rememberLibraryChannel(detailInfo.channel); renderDetails() } catch (error) { $('detail-status').textContent = (error as Error).message } }
$('detail-retry').onclick = () => { if (detailInfo) void openTitle(detailInfo.channel, detailVariants, 'replace') }
select('detail-version').onchange = () => { const selected = detailVariants[Number(select('detail-version').value)]; if (selected) void openTitle(selected, detailVariants, 'replace') }
select('detail-season').onchange = () => { episodePage = 0; if (detailInfo) try { library?.setSeason(detailInfo.channel, select('detail-season').value) } catch { $('detail-status').textContent = 'Season selection applies for this session.' }; renderEpisodes() }
for (const [id, delta] of [['episode-previous', -1], ['episode-next', 1]] as const) $(id).onclick = () => { changeEpisodePage(episodePage + delta, delta < 0 ? 'up' : 'down') }
$('nav-home').onclick = goHome
function restoreHomeFocus() {
  const previous = homeReturn
  ;(previous?.node.isConnected ? previous.node : $('hero-play')).focus({ preventScroll: true })
  if (previous) window.scrollTo(0, previous.scroll)
  renderHome()
}
$('open-schedule').onclick = openSchedule
for (const kind of ['live', 'movie', 'series', 'search'] as const) {
  $(`nav-${kind}`).onclick = () => kind === 'live' ? openSchedule() : void browse(kind)
  if (kind !== 'search') $(`home-${kind}`).onclick = () => kind === 'live' ? openSchedule() : void browse(kind)
}
function expandSource(expanded: boolean) {
  $('source-advanced').hidden = !expanded
  button('source-advanced-toggle').setAttribute('aria-expanded', String(expanded))
}
$('source-advanced-toggle').onclick = () => {
  expandSource(!!$('source-advanced').hidden)
  if (!$('source-advanced').hidden) input('source-name').focus()
}
$('setup-more').onclick = () => {
  $('setup-tools').hidden = !$('setup-tools').hidden
  button('setup-more').setAttribute('aria-expanded', String(!$('setup-tools').hidden))
  if (!$('setup-tools').hidden) button('setup-backup').focus()
}
async function showAccount() {
  show('account'); $('account-values').replaceChildren(); $('account-status').textContent = ''
  if (activeSource?.kind !== 'xtream') { $('account-status').textContent = 'Account status is available for Xtream accounts. Playlist and direct-stream access is managed by your provider.'; button('account-retry').hidden = true; return }
  accountLoading?.abort(); const controller = new AbortController(); accountLoading = controller
  button('account-retry').hidden = false; button('account-retry').disabled = true; $('account-status').textContent = 'Checking your provider…'
  try {
    const info = await loadAccount(activeSource, controller.signal)
    if (accountLoading !== controller || screen !== 'account') return
    $('account-status').textContent = info.accepted ? 'Account details reported by your provider.' : 'The provider did not accept this account. Check the saved login.'
    for (const [name, value] of [['Status', info.status], ['Subscription', info.trial === undefined ? 'Not reported' : info.trial ? 'Trial' : 'Standard'], ['Expires', info.expires ? new Date(info.expires).toLocaleString() : 'No date reported'], ['Active connections', info.connections ?? 'Not reported'], ['Connection limit', info.maximum === 0 ? 'No limit reported' : info.maximum ?? 'Not reported'], ['Server time zone', info.timezone || 'Not reported'], ['Stream formats', info.formats.join(', ') || 'Not reported']]) {
      const row = document.createElement('div'); row.className = 'account-row'; const label = document.createElement('dt'), detail = document.createElement('dd'); label.textContent = String(name); detail.textContent = String(value); row.append(label, detail); $('account-values').append(row)
    }
  } catch (error) { if (accountLoading === controller) $('account-status').textContent = (error as Error).message }
  finally { if (accountLoading === controller) { accountLoading = undefined; button('account-retry').disabled = false } }
}
$('settings-account').onclick = showAccount; $('account-retry').onclick = showAccount; $('account-back').onclick = () => show('settings')
$('nav-settings').onclick = () => { cancelProviderLoad(); show('settings'); syncNav() }
$('settings-back').onclick = goHome
function allowedCategory(kind: MediaKind, id: string) { return library?.categoryVisible(kind, id) !== false }
function visibleMembership(channel: Channel) { return allowedCategory(homeKind(channel), channel.categoryId || '') }
function resolveChannel(channel: Channel) {
  if (activeSource?.kind === 'xtream') return providerIndex ? providerIndex.representative(channel, visibleMembership) : visibleMembership(channel) ? channel : undefined
  return library?.isVisible(channel) !== false ? channel : undefined
}
function visibleChannel(channel: Channel) { return !!resolveChannel(channel) }
async function sourceCategories(kind: MediaKind, signal: AbortSignal) {
  if (!activeSource || activeSource.kind === 'direct') return []
  return activeSource.kind === 'xtream' ? providerIndex?.categories[kind] || providerCategories[kind] || await loadCategories(activeSource, kind, signal) : playlistCategories(channels, signal, kind)
}
let visibilityLibrary: TVLibrary | undefined
const visibilityEditor = categoryEditor($('visibility'), {
  load: sourceCategories,
  save(rules) {
    if (!library || library !== visibilityLibrary || away) throw new Error('The active source changed. Reopen Categories to try again.')
    library.setCategoryRules(rules)
    // Old visits/guide queues may point to a newly hidden category.
    browseHistory.forget(); pendingBrowseVisit = catalogReturnVisit = undefined; browseCategory = undefined
    groups.value(''); categoryList.clear(); schedule.reset(); hero.reset(); cancelHomeRows()
    settingsNote.set(library.persistent ? 'Category choices saved for this source.' : 'Category choices apply for this session. Remember the source to keep them.')
  },
  close() { show('settings'); button('settings-categories').focus() },
})
$('settings-categories').onclick = () => {
  if (!library || !activeSource || activeSource.kind === 'direct') { settingsNote.set('Open a playlist or Xtream source first.'); return }
  visibilityLibrary = library; visibilityEditor.open(library.categoryRules); show('visibility')
}
const layoutEditor = homeLayoutUI($('layout'), layout => {
  if (!library) throw new Error('Open a source first.')
  library.setHomeLayout(layout)
  settingsNote.set(library.persistent ? 'Home layout saved for this source.' : 'Home layout applies for this session. Remember the source to keep it.')
}, () => { show('settings'); button('settings-home').focus() }, (kind, query, signal) => {
  if (!activeSource) return Promise.resolve({ choices: [], more: false })
  return findHomeCategories(activeSource, channels, { ...providerCategories, ...providerIndex?.categories }, kind, query, signal)
})
$('settings-home').onclick = () => { layoutEditor.open(library?.homeLayout || preferences.homeRows, activeSource?.kind !== 'direct'); show('layout') }
function openDownloads(channel?: Channel) {
  cancelProviderLoad()
  downloadsReturn = screen === 'setup' ? 'setup' : screen === 'settings' ? 'settings' : screen === 'detail' ? 'detail' : 'catalog'
  downloadView.open(channel); show('downloads')
  if (channel && !$('downloads-review').hidden) $('downloads-cancel').focus()
}
for (const id of ['setup-downloads', 'nav-downloads', 'settings-downloads']) $(id).onclick = () => openDownloads()
function returnFromDownloads() { if (!downloadView.back()) { if (downloadsReturn === 'reset') openReset(resetReturn); else show(downloadsReturn) } }
$('downloads-back').onclick = returnFromDownloads
for (const [id, from] of [['settings-updates', 'settings'], ['about-updates', 'about']] as const) $(id).onclick = () => { updatesReturn = from; updates.open(); show('updates') }
$('updates-back').onclick = () => show(updatesReturn)
for (const [id, from] of [['settings-backup', 'settings'], ['setup-backup', 'setup']] as const) $(id).onclick = () => { backupReturn = from; backups.open(); button('backup-back').textContent = from === 'setup' ? 'Back to sources' : 'Back to settings'; show('backup') }
function returnFromBackup() { if (backupReturn === 'manage') openLibraryManager(manageReturn); else if (backupReturn === 'reset') openReset(resetReturn); else show(backupReturn) }
$('backup-back').onclick = returnFromBackup
function openLibraryManager(from: typeof manageReturn, preset?: 'history') {
  manageReturn = from
  let name = 'Current source'
  try { name = readProfiles(localStorage).find(profile => activeSource && profile.id === sourceId(activeSource))?.name || 'Current session source' } catch {}
  libraryManager.open(library, name); show('manage')
  if (preset) { input(`manage-${preset}`).click(); button('manage-review').click() }
}
$('settings-manage').onclick = () => openLibraryManager('settings')
$('manage-back').onclick = () => show(manageReturn)
$('manage-backup').onclick = () => { backupReturn = 'manage'; backups.open(); button('backup-back').textContent = 'Back to library management'; show('backup') }
for (const from of ['setup', 'settings'] as const) $(`${from}-diagnostics`).onclick = () => { diagnosticsReturn = from; diagnostics.open(); show('diagnostics') }
$('diagnostics-back').onclick = () => show(diagnosticsReturn)
$('settings-source').onclick = () => show('setup')
$('settings-clear-cache').onclick = async () => {
  cacheSaving?.abort(); cacheSaving = undefined; playlistCachePending = false
  try { await catalogCache.forget(); playlistCachedAt = 0; playlistCacheMessage = 'Saved catalog cleared. Refresh to save a new copy.'; renderIndexStatus(); settingsNote.set('Saved catalogs cleared. Sources, favorites and playback progress are retained. The next library refresh can save a new catalog.') }
  catch { settingsNote.set('Saved catalogs could not be cleared. Try clearing app data in TV settings.') }
}
$('settings-refresh').onclick = () => button('refresh-catalog').click()
$('settings-reset').onclick = () => { preferences = { ...DEFAULTS }; syncPreferences(); persistPreferences() }
function openReset(from: typeof resetReturn) { resetReturn = from; resetFlow.open(); show('reset') }
for (const from of ['setup', 'settings'] as const) $(`${from}-reset-app`).onclick = () => openReset(from)
$('reset-back').onclick = () => { if (!resetFlow.locked) { show(resetReturn); button(`${resetReturn}-reset-app`).focus() } }
$('reset-backup').onclick = () => { if (!resetFlow.locked) { backupReturn = 'reset'; backups.open(); button('backup-back').textContent = 'Back to reset review'; show('backup') } }
$('reset-downloads').onclick = () => { if (!resetFlow.locked) { downloadsReturn = 'reset'; downloadView.open(); show('downloads') } }
function syncPreferences() {
  for (const [id, value] of Object.entries({ theme: preferences.theme, accent: preferences.accent, scale: preferences.scale, overscan: preferences.overscan, motion: preferences.reducedMotion, audio: preferences.audio, subtitles: preferences.subtitles, clock: preferences.guideClock, autonext: preferences.autoNext, grouping: preferences.groupLanguages, content: preferences.contentLanguage, language: preferences.interfaceLanguage, 'update-channel': preferences.updateChannel })) select(`pref-${id}`).value = String(value)
}
function persistPreferences() {
  applyPreferences(preferences, document.documentElement, activeAccent); syncAccent()
  void applyInterfaceLanguage()
  syncGuideDays()
  try { savePreferences(preferenceStorage, preferences); settingsNote.set(preferenceStorage ? 'Preferences saved. Language choices apply when the next stream starts.' : 'Preferences apply for this session.') }
  catch { settingsNote.set('TV storage is unavailable. Preferences apply for this session.') }
}
for (const id of ['profile-accent', 'source-accent']) select(id).add(new Option('App default', ''))
for (const accent of Object.keys(ACCENTS)) for (const id of ['pref-accent', 'profile-accent', 'source-accent']) select(id).add(new Option(accent === 'lanternfin' ? 'Lanternfin green' : accent[0].toUpperCase() + accent.slice(1), accent))
select('pref-accent').add(new Option('Random', 'random'))
function syncAccent() {
  select('source-accent').value = activeAccent || ''; select('source-accent').disabled = !activeSource
  $('accent-note').textContent = tr(activeAccent ? 'The current source overrides the app accent color.' : preferences.accent === 'random' ? 'A random color is kept for this app session. Choose another accent and return to Random for a new color.' : 'Sources using App default follow this accent color.')
}
select('source-accent').onchange = () => {
  if (!activeSource) return
  activeAccent = sourceAccent(select('source-accent').value)
  applyPreferences(preferences, document.documentElement, activeAccent); syncAccent()
  if (editingSource && sourceId(editingSource) === sourceId(activeSource)) select('profile-accent').value = activeAccent || ''
  try { const saved = saveSourceAccent(localStorage, activeSource, activeAccent); settingsNote.set(saved ? 'Source color saved.' : 'Source color applies for this session. Remember the source to keep it.'); renderProfiles() }
  catch { settingsNote.set('TV storage is unavailable. Source color applies for this session.') }
}
for (let value = 0; value <= 8; value++) select('pref-overscan').add(new Option(value ? `${value}%` : 'Off', String(value)))
select('pref-subtitles').add(new Option('Off', 'off'))
for (const [code, label] of Object.entries(LANGUAGES)) { select('pref-audio').add(new Option(label, code)); select('pref-subtitles').add(new Option(label, code)) }
function syncContentLanguages() {
  const picker = select('pref-content')
  picker.replaceChildren(new Option(tr('Automatic · interface language'), 'auto'))
  for (const choice of contentLanguageChoices(interfaceLocale())) picker.add(new Option(choice.label, choice.value))
  picker.value = preferences.contentLanguage
}
syncContentLanguages()
for (const [code, label] of Object.entries(INTERFACE_LANGUAGES)) select('pref-language').add(new Option(label, code))
select('pref-clock').add(new Option('Device time zone', 'auto'))
for (let offset = -720; offset <= 840; offset += 30) select('pref-clock').add(new Option(`UTC${offset < 0 ? '−' : '+'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`, String(offset)))
for (const option of select('pref-clock').options) if (option.value !== 'auto') select('replay-clock').add(new Option(option.text, option.value))
for (const element of $('settings').querySelectorAll<HTMLSelectElement>('select[id^="pref-"]')) element.onchange = () => {
  if (element.id === 'pref-accent' && select('pref-accent').value === 'random') clearAccentRoll()
  preferences = normalizePreferences({ ...preferences, theme: select('pref-theme').value, accent: select('pref-accent').value, scale: Number(select('pref-scale').value), overscan: Number(select('pref-overscan').value), reducedMotion: select('pref-motion').value === 'true', audio: select('pref-audio').value, subtitles: select('pref-subtitles').value, guideClock: select('pref-clock').value, autoNext: select('pref-autonext').value === 'true', groupLanguages: select('pref-grouping').value === 'true', contentLanguage: select('pref-content').value, interfaceLanguage: select('pref-language').value, updateChannel: select('pref-update-channel').value })
  persistPreferences()
}
for (const id of ['guide-offset', 'source-guide-offset']) {
  const picker = select(id)
  picker.add(new Option(tr(guideOffsetLabel('auto')), 'auto'))
  for (let offset = -720; offset <= 840; offset += 30) picker.add(new Option(tr(guideOffsetLabel(offset)), String(offset)))
  picker.value = '0'
}
function chosenGuideCorrection(id: string) { const value = select(id).value; return guideOffset(value === 'auto' ? 'auto' : Number(value)) }
function syncChoiceDirections() {
  for (const id of ['pref-scale', 'pref-overscan', 'pref-clock', 'source-guide-offset', 'guide-offset']) {
    const picker = select(id)
    picker.dir = choiceDirection(picker.selectedOptions[0]?.text || '') === 'ltr' ? 'ltr' : document.documentElement.dir || 'ltr'
  }
}
select('guide-offset').addEventListener('change', syncChoiceDirections)
function syncGuideCorrection() {
  syncChoiceDirections()
  const note = $('guide-auto-note'); note.hidden = activeGuideOffset !== 'auto'
  const estimate = guide?.automaticCorrection
  note.textContent = tr(!guide?.canMatch ? 'Automatic correction needs an XMLTV guide. Provider programme timestamps are left unchanged.'
    : !estimate ? 'The automatic estimate will appear here after the guide loads.'
    : estimate.reason === 'explicit' ? 'The guide includes explicit time zones. Automatic correction leaves its times unchanged.'
    : estimate.reason === 'empty' ? 'The guide has too little current schedule evidence for an estimate. No automatic correction is applied.'
    : 'Estimated correction: {offset}. Based on programme coverage across {count} channels; check against a known broadcast.', { offset: tr(guideOffsetLabel(estimate?.minutes || 0)), count: estimate?.channels || 0 })
}
select('source-guide-offset').onchange = () => {
  if (!activeSource || activeSource.kind === 'direct') return
  activeGuideOffset = chosenGuideCorrection('source-guide-offset')
  cancelGuide(); playbackGuideLoading?.abort(); playbackGuideLoading = undefined; playbackProgrammes = []; guideItems = []; guideChannel = undefined; selectedProgramme = undefined
  guide?.setOffset(activeGuideOffset)
  if (editingSource && sourceId(editingSource) === sourceId(activeSource)) select('guide-offset').value = String(activeGuideOffset)
  syncGuideCorrection()
  try {
    const saved = saveGuideOffset(localStorage, activeSource, activeGuideOffset)
    settingsNote.set(saved ? 'Guide correction saved for this source.' : 'Guide correction applies for this session. Remember the source to keep it.')
    renderProfiles()
  } catch { settingsNote.set('TV storage is unavailable. Guide correction applies for this session.') }
}
syncPreferences()
async function applyInterfaceLanguage() {
  const requested = preferences.interfaceLanguage
  try {
    if (!await setInterfaceLanguage(requested)) return
    translateStatic()
    syncNav(); syncSigninCopy()
    syncContentLanguages()
    for (const id of ['pref-accent', 'profile-accent', 'source-accent']) for (const option of select(id).options) option.text = tr(option.value ? option.value[0].toUpperCase() + option.value.slice(1) : 'App default')
    syncAccent()
    syncGuideCorrection(); settingsNote.refresh(); libraryNote.refresh()
    select('pref-overscan').options[0].text = tr('Off')
    select('pref-subtitles').options[0].text = tr('Off')
    for (const id of ['pref-audio', 'pref-subtitles']) select(id).querySelector<HTMLOptionElement>('[value="auto"]')!.text = tr('Automatic')
    select('pref-language').options[0].text = tr('Use device language')
    select('pref-clock').options[0].text = tr('Device time zone')
    for (const id of ['guide-offset', 'source-guide-offset']) for (const option of select(id).options) option.text = tr(guideOffsetLabel(option.value === 'auto' ? 'auto' : Number(option.value)))
    syncChoiceDirections()
    if (screen === 'catalog') { if (browseView === 'home') renderHome(); else void filter(false) }
  } catch { settingsNote.set('This language file could not be loaded. The current interface language is still available; reinstall the complete package to try again.') }
}
void applyInterfaceLanguage()
function contentLanguage() { return contentLanguageTags(preferences.contentLanguage, interfaceLocale()) }
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => applyPreferences(preferences, document.documentElement, activeAccent))
function applyTrackPreferences() {
  if (!player || !currentChannel || screen !== 'playback' || away || !['playing', 'paused'].includes(state)) return
  const tracks = player.tracks?.() || [], snapshot = JSON.stringify(tracks)
  if (snapshot !== trackSnapshot) { trackSnapshot = snapshot; trackMenuDirty = true }
  if (trackPreferences.apply(player, preferences, navigator.language, tracks)) trackMenuDirty = true
  if (trackPreferences.subtitleLanguage(preferences, navigator.language)) embeddedSubtitles.applyPreference()
  else embeddedSubtitles.cancelAutomatic()
  if (trackMenuDirty) queueTrackRefresh()
}
function queueTrackRefresh() { trackMenuDirty = true; if (!$('track-menu').hidden && !nativeSelectOpen) refreshTracks() }
$('settings-about').onclick = () => { previousScreen = 'settings'; show('about') }
$('categories-back').onclick = () => { if (['live', 'movie', 'series'].includes(browseView)) void browse(browseView as MediaKind, undefined, true) }
$('cancel-category').onclick = () => { cancelBrowseEntry(); cancelProviderLoad(); notice('Loading cancelled.') }
function refreshTracks() {
  trackMenuDirty = false
  const tracks = [...player?.tracks?.() || [], ...embeddedSubtitles.tracks()]
  for (const kind of ['audio', 'subtitle'] as const) {
    const list = select(`${kind}-track`), available = tracks.filter(track => track.kind === kind)
    list.replaceChildren()
    if (kind === 'subtitle') list.add(new Option('Off', 'off', false, !externalSubtitles.active && !available.some(track => track.active)))
    else if (!available.some(track => track.active)) { const current = new Option(available.length ? 'Current audio' : 'No alternate audio available', ''); current.disabled = true; current.selected = true; list.add(current) }
    for (const track of available) { const option = new Option(track.label, track.id, false, track.active && (kind !== 'subtitle' || !externalSubtitles.active || externalSubtitles.activeId === track.id)); option.disabled = !!track.disabled; list.add(option) }
    if (kind === 'subtitle' && externalSubtitles.loaded) list.add(new Option(tr('External subtitle file'), EXTERNAL_SUBTITLE, false, externalSubtitles.active))
    list.disabled = !(kind === 'subtitle' && externalSubtitles.loaded) && (!available.length || available.every(track => track.disabled))
  }
  externalSubtitles.refresh()
  refreshPictureOptions()
  $('track-status').textContent = tracks.some(track => track.kind === 'audio' && track.disabled) ? 'Resume playback to change audio on this TV.' : !tracks.length && !externalSubtitles.loaded ? 'This stream or player does not expose alternate tracks.' : ''
}
function refreshPictureOptions() {
  const quality = select('quality-track'), qualities = player?.qualities?.() || []
  quality.replaceChildren(); quality.disabled = !qualities.length
  if (!qualities.length) quality.add(new Option('Managed by this stream / TV', ''))
  for (const item of qualities) quality.add(new Option(item.label, item.id, false, item.active))
  const aspect = select('aspect-mode'); aspect.replaceChildren()
  for (const value of player?.aspects?.() || []) aspect.add(new Option(({ fit: 'Fit · keep entire picture', zoom: 'Zoom · fill and crop', stretch: 'Stretch · fill screen' })[value], value, false, currentAspect === value))
  aspect.disabled = !aspect.options.length
  const speed = select('playback-speed'), speeds = player?.speeds?.() || []; speed.replaceChildren(); speed.disabled = !speeds.length
  if (!speeds.length) speed.add(new Option('Normal · fixed for this stream', '1'))
  for (const rate of speeds) speed.add(new Option(rate === 1 ? 'Normal · 1×' : `${rate}×`, String(rate), false, rate === player?.speed?.()))
  const subtitles = externalSubtitles.presentation() || player?.subtitlePresentation?.(), scale = select('subtitle-size'), delay = select('subtitle-delay')
  scale.replaceChildren(); delay.replaceChildren(); scale.disabled = delay.disabled = !subtitles
  if (!subtitles) { scale.add(new Option(tr('Unavailable on this player'), '')); delay.add(new Option(tr('Unavailable on this player'), '')) }
  else {
    for (const size of [.75, 1, 1.25, 1.5, 2]) scale.add(new Option(`${Math.round(size * 100)}%`, String(size), false, size === subtitles.scale))
    for (let seconds = -5; seconds <= 5; seconds += .5) delay.add(new Option(seconds === 0 ? tr('No adjustment') : seconds < 0 ? tr('{seconds}s earlier', { seconds: Math.abs(seconds) }) : tr('{seconds}s later', { seconds }), String(seconds), false, seconds === subtitles.delay))
  }
}
for (const id of ['subtitle-size', 'subtitle-delay']) select(id).onchange = () => {
  const value = { scale: Number(select('subtitle-size').value), delay: Number(select('subtitle-delay').value) }
  const success = externalSubtitles.active ? externalSubtitles.setPresentation(value) : player?.setSubtitlePresentation?.(value)
  refreshPictureOptions(); $('track-status').textContent = success ? tr('Subtitle settings applied to this stream. Size affects text captions; timing moves them earlier or later.') : tr('Subtitle settings are unavailable for this player or stream.')
}
select('quality-track').onchange = () => { const success = player?.selectQuality?.(select('quality-track').value); $('track-status').textContent = success ? 'Quality selected. The picture will update as the buffer changes.' : 'This quality is no longer available. Try Automatic.'; if (!success) refreshPictureOptions() }
select('aspect-mode').onchange = () => { const aspect = select('aspect-mode').value as Aspect; if (player?.setAspect?.(aspect)) { currentAspect = aspect; $('track-status').textContent = 'Picture size applied.' } else { refreshPictureOptions(); $('track-status').textContent = 'This picture size is unavailable on the current player.' } }
select('playback-speed').onchange = () => { const success = player?.setSpeed?.(Number(select('playback-speed').value)); refreshPictureOptions(); $('track-status').textContent = success ? 'Playback speed applied. Audio behavior depends on the TV and stream.' : 'This speed is unavailable for the current TV or stream.' }
function closeTracks() { embeddedSubtitles.close(); externalSubtitles.close(); $('track-menu').hidden = true; controls(); button('tracks-open').focus() }
$('tracks-open').onclick = () => { $('track-menu').hidden = false; refreshTracks(); embeddedSubtitles.open(); clearTimeout(controlsTimer); ($('track-menu').querySelector<HTMLElement>('select:not(:disabled)') || button('tracks-close')).focus() }
$('tracks-close').onclick = closeTracks
for (const kind of ['audio', 'subtitle'] as const) select(`${kind}-track`).onchange = () => {
  const id = select(`${kind}-track`).value
  trackPreferences.manual(kind)
  if (kind === 'subtitle') embeddedSubtitles.cancelAutomatic()
  if (kind === 'subtitle' && (id.startsWith(MP4_SUBTITLE) || id.startsWith(MKV_SUBTITLE))) { externalSubtitles.close(); const selected = embeddedSubtitles.select(id); refreshTracks(); if (!selected) $('track-status').textContent = tr('This embedded subtitle track could not be selected.'); return }
  const success = kind === 'subtitle' && id === EXTERNAL_SUBTITLE ? externalSubtitles.select() : kind === 'subtitle' && id === 'off' && externalSubtitles.active ? true : player?.selectTrack?.(kind, id)
  if (success && kind === 'subtitle' && id !== EXTERNAL_SUBTITLE) externalSubtitles.deselect()
  if (success && kind === 'subtitle') embeddedSubtitles.deactivate()
  if (!success) { refreshTracks(); $('track-status').textContent = 'This track could not be selected. Resume playback and try again.' }
  else { refreshPictureOptions(); $('track-status').textContent = kind === 'audio' ? 'Audio selection applied.' : select('subtitle-track').value === 'off' ? 'Subtitles off.' : 'Subtitle selection applied.' }
}
$('stay').onclick = () => activeSource ? goHome() : show('setup')
$('platform').textContent = (__TV_TARGET__ === 'webos' ? 'LG webOS' : __TV_TARGET__ === 'tizen' ? 'Samsung Tizen' : 'Browser') + ' · development build'
try {
  const saved = readSource(localStorage)
  if (saved) fillProfile(readProfiles(localStorage).find(profile => profile.id === sourceId(saved)) || { id: sourceId(saved), name: '', source: saved })
} catch { /* session-only mode still works when storage is unavailable */ }
sourceKind(); show('setup')
try { const restored = sessionStorage.getItem('lanternfin.restored'); sessionStorage.removeItem('lanternfin.restored'); if (restored && /^\d{1,2}$/.test(restored)) notice(`Restored ${Number(restored)} sources. Open a source to continue.`) } catch {}
document.documentElement.setAttribute('data-app-ready', 'true')
window.dispatchEvent(new Event('lanternfin-ready'))

$('settings-home-sync').onclick = () => openTVHomeSignin(__TV_TARGET__)
function syncSigninCopy() {
  const connected = homeEnabled()
  $('setup').querySelector<HTMLElement>('.eyebrow')!.hidden = connected
  button('phone-setup').textContent = tr(connected ? 'Connected to Home' : 'Sign in with Home')
  $('setup-title').textContent = tr(connected ? 'Lanternfin Home' : 'Sign in on your TV')
  $('setup-message').textContent = tr(connected ? 'Shared accounts and watch progress' : 'Scan a QR code with your phone to connect to your Home library.')
}
async function refreshSharedHome() {
  syncSigninCopy()
  try { await syncTVHomeSources(); renderProfiles(); library?.syncHomeProgress() } catch { /* Existing sources remain available offline. */ }
}
void refreshSharedHome()
document.addEventListener('lf:home-changed', () => void refreshSharedHome())
