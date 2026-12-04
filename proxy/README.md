# Optional TheTVDB metadata

Lanternfin can use your own TheTVDB project key for episode descriptions, artwork and title matching. Playback, household pairing and watch progress work independently of this service.

1. Install the project dependencies in the Lanternfin repository with Node.js 24 and pnpm.
2. Set the **TVDB_API_KEY** environment variable in your server session to your own project key. Keep the key on the server.
3. Run **pnpm metadata:start** from the repository root. The relay listens on **127.0.0.1:47821**. Set **LANTERNFIN_METADATA_PORT** to choose another port. Open **http://127.0.0.1:47821/healthz** on the host to check it.
4. To use the relay on other devices, configure a private HTTPS reverse proxy reachable by those devices. Keep access within your household. This optional relay has rate limiting and no household sign-in of its own.
5. Set **PUBLIC_TVDB_PROXY_URL** to that HTTPS origin when building your clients, then enable TheTVDB metadata in the app. The endpoint you configure receives title searches and IDs and fetches metadata from TheTVDB.

Press Ctrl+C in the relay terminal to stop. Cached answers and the provider login token live in process memory. Follow TheTVDB's terms for your own key and deployment.
