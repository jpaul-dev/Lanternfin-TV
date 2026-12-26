// Playback-engine selection + fallback, shared by the receiver page and (eventually) TV browse.
import { isRtspSrc, type CastDescriptorV1 } from "@/scripts/lib/tv-cast-descriptor"
import type { ReceiverEngine, ReceiverPlayOptions } from "./engines"

export type ReceiverEnginePreference = "auto" | "embedded" | "native"

// Engines are looked up by name, never by position.
export interface EngineRegistry {
  embedded: ReceiverEngine
  native?: ReceiverEngine | null
}

export function selectEngine(
  registry: EngineRegistry,
  descriptor: CastDescriptorV1,
  preference: ReceiverEnginePreference,
): ReceiverEngine {
  if (!registry.native) return registry.embedded
  // The WebView has no RTSP at all - only the native engine can try these, whatever the preference says.
  if (isRtspSrc(descriptor.src)) return registry.native
  if (preference === "embedded") return registry.embedded
  if (preference === "native") return registry.native
  // The native ExoPlayer engine ignores timelineOffsetSeconds; catch-up needs the embedded engine to land on the right offset.
  const hasTimelineOffset = typeof descriptor.timelineOffsetSeconds === "number" && descriptor.timelineOffsetSeconds > 0
  if (descriptor.drm || hasTimelineOffset) return registry.embedded
  if (descriptor.headers?.userAgent || descriptor.headers?.referer || descriptor.preferNativeHls) return registry.native
  // Android's native activity also handles file subtitles, episode markers
  // and raw transports. The embedded player handles adaptive channels.
  const path = new URL(descriptor.src).pathname
  const adaptive = /\.(m3u8|mpd)$/i.test(path) || (!/\.[a-z\d]+$/i.test(path) && /mpegurl|dash\+xml/i.test(descriptor.mime))
  return adaptive ? registry.embedded : registry.native
}

export function fallbackEngineFor(
  registry: EngineRegistry,
  engine: ReceiverEngine,
  descriptor: CastDescriptorV1,
): ReceiverEngine | null {
  if (!registry.native) return null
  if (isRtspSrc(descriptor.src)) return null
  if (engine === registry.native) return registry.embedded
  return descriptor.drm || descriptor.timelineOffsetSeconds ? null : registry.native
}

export interface PlayWithFallbackOptions {
  preference: ReceiverEnginePreference
  start: (engine: ReceiverEngine, descriptor: CastDescriptorV1, playOptions?: ReceiverPlayOptions) => Promise<boolean>
  playOptions?: ReceiverPlayOptions
  onFallback?: (from: ReceiverEngine, to: ReceiverEngine) => void
}

export async function playWithFallback(
  registry: EngineRegistry,
  descriptor: CastDescriptorV1,
  options: PlayWithFallbackOptions,
): Promise<{ engine: ReceiverEngine | null; started: boolean }> {
  const engine = selectEngine(registry, descriptor, options.preference)
  try {
    if (await options.start(engine, descriptor, options.playOptions)) return { engine, started: true }
  } catch (err) {
    if (!fallbackEngineFor(registry, engine, descriptor)) throw err
  }

  const fallback = fallbackEngineFor(registry, engine, descriptor)
  if (fallback && !(options.preference === "embedded" && engine === registry.embedded)) {
    options.onFallback?.(engine, fallback)
    if (await options.start(fallback, descriptor, options.playOptions)) return { engine: fallback, started: true }
  }

  return { engine: null, started: false }
}
