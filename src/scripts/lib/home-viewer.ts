type HomeWindow = Window & { __LANTERNFIN_HOME_ID__?: string }
const homeId = typeof window === 'undefined' ? undefined : (window as HomeWindow).__LANTERNFIN_HOME_ID__
const selectionKey = 'lf_viewer_' + homeId
const valid = (id: unknown): id is string => typeof id === 'string' && (id === 'household' || /^[a-f0-9]{24}$/.test(id))

function initialViewer(): string {
  if (!homeId) return 'household'
  try {
    const id = sessionStorage.getItem(selectionKey) || localStorage.getItem(selectionKey)
    if (valid(id)) {
      sessionStorage.setItem(selectionKey, id)
      return id
    }
    sessionStorage.setItem(selectionKey, 'household')
  } catch { /* A browser with temporary storage can still use the household profile. */ }
  return 'household'
}

// Capture once per document so a second tab can watch as a different viewer.
export const activeViewer = initialViewer()
export function viewerStorageKey(key: string): string {
  return activeViewer === 'household' ? key : `${key}.${homeId}.${activeViewer}`
}
export function viewerProof(): string | null { return sessionStorage.getItem(selectionKey + '_proof') }
export function clearViewerProof() { sessionStorage.removeItem(selectionKey + '_proof') }
export function selectViewer(id: string, proof?: string) {
  if (!homeId || !valid(id)) throw new Error('Choose an available Home profile.')
  sessionStorage.setItem(selectionKey, id)
  if (proof) sessionStorage.setItem(selectionKey + '_proof', proof)
  else clearViewerProof()
  localStorage.setItem(selectionKey, id)
  location.replace('/')
}
