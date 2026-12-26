import { markedAdult } from "../../../shared/content-rating.mjs"

export const hostedLibrary = () => typeof window !== "undefined" && window.__LANTERNFIN_HOME__ === true
export const isLibraryList = kind => ["live", "m3u", "vod", "series"].includes(kind)
let policy = { hideAdult: true, canShowAdult: false }
let initialized = false
let views = new WeakMap()
let preferences = () => undefined
export const viewerPolicy = () => policy
export function applyViewerPolicy(value, viewer) {
  const canShowAdult = viewer !== "household" && value?.canShowAdult === true
  const hideAdult = !canShowAdult || value?.hideAdult !== false
  const changed = policy.hideAdult !== hideAdult || policy.canShowAdult !== canShowAdult
  policy = { hideAdult, canShowAdult }
  if (changed) {
    views = new WeakMap()
    // Rebuild already mounted shelves when a different tab or admin changes access.
    if (initialized && hostedLibrary()) location.reload()
  }
  initialized = true
}
export function registerLibraryFilters(resolve) {
  preferences = resolve
  views = new WeakMap()
}
export function resetLibraryFilters() { views = new WeakMap() }

// Raw provider rows stay in one device cache. Never persist a profile's
// filtered subset over the original or reuse another viewer's projection.
export function visibleList(id, kind, rows, includeHidden = false) {
  if (!hostedLibrary() || !isLibraryList(kind) || !Array.isArray(rows)) return rows
  const key = id + "/" + kind + "/" + includeHidden
  const cached = views.get(rows)
  if (cached?.key === key) return cached.data
  const filter = !includeHidden && preferences(id, kind === "m3u" ? "live" : kind)
  const data = rows.filter(item => {
    if (!item || (policy.hideAdult && markedAdult(item))) return false
    if (!filter || !filter.names.size) return true
    const match = filter.names.has(item.category || "") || item.categories?.some(name => filter.names.has(name))
    return filter.select ? !!match : !match
  })
  views.set(rows, { key, data })
  return data
}
