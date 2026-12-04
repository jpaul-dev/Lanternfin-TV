// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { getSharedAudioContext } from "@/scripts/lib/audio-context"
import { initUiSounds } from "@/scripts/lib/ui-sounds"

vi.mock("@/scripts/lib/audio-context", () => ({ getSharedAudioContext: vi.fn(() => null) }))
vi.mock("@/scripts/lib/app-settings.js", () => ({ getUiSoundsEnabled: () => true }))

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("keeps initial focus silent even if the sign-in form focuses in the first 200 ms", () => {
  vi.spyOn(performance, "now").mockReturnValue(75)
  vi.stubGlobal("requestIdleCallback", () => 0)
  initUiSounds()
  document.dispatchEvent(new FocusEvent("focusin"))
  expect(getSharedAudioContext).not.toHaveBeenCalled()
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }))
  document.dispatchEvent(new FocusEvent("focusin"))
  expect(getSharedAudioContext).toHaveBeenCalledTimes(1)
})
