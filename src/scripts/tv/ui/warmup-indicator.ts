// Compact header status for lib/catalog.js's background warmup progress on TV.

import { t, LOCALE_EVENT } from "@/scripts/lib/i18n"
import { KIND_ORDER } from "@/scripts/lib/kinds"

const HOLD_AFTER_DONE_MS = 900

let pillEl: HTMLDivElement | null = null
let dotEl: HTMLSpanElement | null = null
let textEl: HTMLSpanElement | null = null
const doneKinds = new Set<string>()
let hideTimer: ReturnType<typeof setTimeout> | null = null
let mounted = false

function ensurePill(): HTMLDivElement {
  if (pillEl?.isConnected) return pillEl
  const pill = document.createElement("div")
  pill.id = "tv-warmup-indicator"
  pill.setAttribute("role", "status")
  pill.setAttribute("aria-live", "polite")
  pill.className = "hidden min-w-0 items-center gap-2 text-fg-2 pointer-events-none"

  const dot = document.createElement("span")
  dot.className = "tv-warmup-dot size-2 shrink-0 rounded-full bg-accent"
  dot.setAttribute("aria-hidden", "true")

  const text = document.createElement("span")

  text.className = "min-w-0 truncate"
  pill.append(dot, text)
  document.querySelector("#tv-nav .tv-brand")?.appendChild(pill)
  pillEl = pill
  dotEl = dot
  textEl = text
  return pill
}

function updateText(): void {
  if (!textEl) return
  textEl.textContent = `${t("catalog.warming")}… ${doneKinds.size}/${KIND_ORDER.length}`
}

function show(): void {
  const pill = ensurePill()
  const clock = document.getElementById("tv-clock")
  if (clock) clock.hidden = true
  pill.classList.remove("hidden")
  pill.classList.add("flex")
  if (dotEl) dotEl.dataset.state = "pending"
}

function scheduleHide(): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideTimer = null
    const clock = document.getElementById("tv-clock")
    if (clock) clock.hidden = false
    pillEl?.classList.add("hidden")
    pillEl?.classList.remove("flex")
  }, HOLD_AFTER_DONE_MS)
}

function onWarmingStart(): void {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  doneKinds.clear()
  updateText()
  show()
}

function onWarmingProgress(event: Event): void {
  const detail = (event as CustomEvent).detail
  if (!detail?.kind) return
  if (detail.status === "done" || detail.status === "error") doneKinds.add(detail.kind)
  updateText()
}

function onWarmed(): void {
  if (dotEl) dotEl.dataset.state = "done"
  scheduleHide()
}

export function mountTvWarmupIndicator(): void {
  if (mounted) return
  mounted = true
  document.addEventListener("xt:catalog-warming-start", onWarmingStart)
  document.addEventListener("xt:catalog-warming-progress", onWarmingProgress)
  document.addEventListener("xt:catalog-warmed", onWarmed)
  document.addEventListener(LOCALE_EVENT, updateText)
}
