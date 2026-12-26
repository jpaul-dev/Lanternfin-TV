import type { TvView } from "@/scripts/tv/router"
import { openTVHomeSignin } from "@/scripts/lib/tv-home-signin"

const welcome: TvView = {
  mount(root) {
    root.innerHTML = `
      <div class="tv-welcome">
        <div class="tv-welcome-copy">
          <div class="tv-welcome-brand"><img src="/favicon.svg" alt=""> Lanternfin TV</div>
          <h1>Sign in on your TV</h1>
          <p>Bring your playlists and watch progress from Lanternfin Home. Have your signed-in phone nearby to scan the QR code.</p>
          <div class="tv-welcome-actions">
            <button type="button" data-tv-autofocus>Sign in with Home</button>
            <a href="/tv/login">Add a playlist instead</a>
          </div>
        </div>
        <div class="tv-welcome-art" aria-hidden="true">
          <div class="tv-welcome-screen">
            <img src="/favicon.svg" alt="">
            <div><i></i><i></i><i></i><i></i></div>
          </div>
          <div class="tv-welcome-phone">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12l4 4L19 6" />
            </svg>
          </div>
        </div>
      </div>`
    root.querySelector("button")!.onclick = () => openTVHomeSignin("android")
    return () => root.replaceChildren()
  },
}

export default welcome
