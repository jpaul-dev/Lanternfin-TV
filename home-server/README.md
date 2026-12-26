# Lanternfin Home setup

Lanternfin Home runs the existing Lanternfin interface on a computer in your home. Paired browsers and updated Android, LG and Samsung apps share saved Xtream accounts, online M3U sources, and Xtream movie and episode progress. The computer must stay awake while you use the web app or sync. Installed apps retain their local accounts and playback when the computer is off.

## Graphical setup

Open **setup.bat** on Windows or run **sh setup.sh** on macOS or Linux after installing Node.js 24 or newer. Choose **Set up Lanternfin Home** and click **Install Home tools** if prompted. The wizard runs on this computer, checks whether Home is running, and can start it and copy a sign-in link. Send the complete link privately to a household member. They can open it from a phone and add a source under Accounts. LG and Samsung developer installation is a separate walkthrough in the same window.

On Android TV, LG or Samsung, select **Sign in with Home** and scan the QR with your phone camera. In your signed-in browser choose **Yes, sign in** or **No**. If you use the installed phone app, choose **Open in Lanternfin** to confirm using its existing Home connection. The TV must reach the Home computer on your network. If it cannot find `lanternfin.local`, choose **Change Home address** and enter the local IP and port from the Home launcher. When a public portal is configured, the QR opens that portal by default. Choose **Use local Home address** for a phone signed in on the LAN. A QR lasts five minutes. The TV joins as a household device and existing profile PINs still apply inside Home.

For older clients, a signed-in phone can still issue a nine-digit code under **Settings → Manage home connection → Get TV pairing code**. Choose **Use pairing code** on the TV.

| Tool | Use |
| --- | --- |
| setup.bat / setup.sh | Guided household setup and TV installation |
| start.bat / start.sh | Start Home and open the local portal |
| code.bat / code.sh | Issue a fresh ten-minute browser invite and local pairing code |
| admin.bat / admin.sh | Issue the owner a one-use profile administration code |
| skipdb.bat / skipdb.sh | Install or update [optional local intro timings](SKIPDB.md) |
| stop.bat / stop.sh | Stop Home and keep the library on disk |
| pnpm home:media:install | Install the optional conversion tools for unsupported audio and captions |
| pnpm metadata:start | Run the [optional TheTVDB relay](../proxy/README.md) with your own key |

A fresh installation serves a pairing screen on the home network. The household database holds shared source credentials on the host computer. Enrolled devices can receive these credentials to play directly. Profile PINs protect profile access inside the household. Set up public access only if you intend to issue remote browser invites.

## Home web library controls

In a Home browser choose **Settings → Library → Parental controls**. Household and profiles without a PIN always hide provider-marked adult items. Existing and newly created private profiles start with filtering on.

1. Set a PIN on the private profile. Run **admin.bat** or **./admin.sh** on the Home computer.
2. Go to **Manage profiles → Admin access**, enter the one-use code, edit the PIN-protected profile and select **Allow this profile to turn off the adult filter**. Save the change.
3. Unlock that profile. The viewer can now clear or reselect **Hide adult content** under **Settings → Library**. This choice follows the profile across Home browsers. Changing the PIN resets filtering to on. Removing the PIN removes permission.

Under **Settings → Library → Categories**, select Live TV, Movies or Series. Search the active playlist and choose **Hide** or **Show**. These choices are local to this profile and browser. Older lists refresh once so Home can use provider flags.

This filters what the web interface shows. Providers may leave items unmarked. Enrolled clients receive the shared source credentials and may retain the raw catalog. For enforced restrictions use a provider account with the restricted packages removed. Installed clients have their own controls.

## Catalog coverage and suggestions

In a signed-in Home browser, open **Settings → Catalog coverage** and choose a shared source. The setup wizard also links to the report after checking Home status. The report shows counts and percentages for synopsis, explicit genre, cast, director and release year. The report identifies years read from explicit title labels such as `(2019)`. An online M3U playlist contributes identifiable movies and episode entries. Unclassified entries and live channels are excluded.

Home reads the configured provider’s catalog on demand, checks for updates after a day, and keeps the last complete index on the Home computer if a refresh fails. Opening an Xtream movie or series detail page in Home can fill missing metadata. **Refresh catalog** requests an earlier update. The local index contains descriptive fields, and uses no TMDB key or external recommendation service.

The **Because you watched** row on the Home dashboard uses the selected viewer’s progress for the active Xtream source. Completed titles and substantial partial views can seed it. It groups episode progress by series, skips started titles and hidden categories, and explains each pick using shared credits, genres, synopsis terms or provider categories. A profile with insufficient history or matches gets an empty-state message. Standalone apps keep their existing browsing experience.

### Weekly Wikidata updates

Home downloads a film and television reference catalog when it has a shared source, then checks hourly whether its copy is seven days old. It requests the same public exports for every household. The download runs in the background and stores a compact SQLite copy in the Home data directory. Set `LANTERNFIN_HOME_WIKIDATA=0` before starting Home to pause downloads and keep using the last copy. An interrupted or failed refresh keeps the last complete snapshot available.

The export follows instances and subclasses of [film](https://www.wikidata.org/wiki/Q11424) and [television series](https://www.wikidata.org/wiki/Q5398426). It uses English labels and original titles, the earliest listed publication year (also the start year for series), and English labels for genres, directors and cast. Titles and credits come from the [QLever Wikidata mirror](https://qlever.dev/wikidata). A separate fixed export from the [Wikidata Query Service](https://query.wikidata.org/) adds available [series IMDb IDs](https://www.wikidata.org/wiki/Property:P345) for [local intro matching](SKIPDB.md). Neither query includes your library or viewing activity. Wikidata's structured data is [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing).

Matching takes place on the Home computer. A title needs a normalized name, a release year and exactly one matching work of the same type. Home keeps provider-supplied fields and fills missing ones from the match. A later correction can remove a match and its imported credits. The coverage report shows the last successful download, how many entries matched, and how many gained metadata. Each provider edition counts as one catalog entry. Individual episodes are excluded from matching.

## Start and stop

Install Node.js 24 and pnpm, then run `pnpm install` in the repository once. On Windows, double-click `start.bat`. On macOS or Linux, run `./start.sh` (or `sh start.sh`). The first start builds the web app. The launcher opens the local portal with a sign-in link and prints the link and an eight-digit code.

To share access, run **`code.bat`** or **`./code.sh`**. It starts Home if needed and prints a fresh **Sign-in link**. In an interactive terminal it also copies the link when the system clipboard is available. Send the entire link to someone on your home network. Opening it signs their browser in and lets them choose a viewer. If you configured an HTTPS tunnel, the primary link uses that address and the launcher also prints a local link.

Anyone with the link can join the household for ten minutes. Running either launcher again replaces the previous link and pairing code. Joined browsers stay signed in across tabs and server restarts. Bookmark the ordinary portal address after joining and use that same hostname each time. Browsers keep separate cookies for `localhost`, `lanternfin.local`, an IP address and your tunnel domain. Private browsing uses its own session.

A new home initially has no provider accounts. Add one in the app or connect an installed app that already has your account.

Use `stop.bat` or `./stop.sh` to stop the service. These scripts contact this server's private local control endpoint; they do not terminate unrelated Node processes. The database and paired devices survive a stop or restart.

After updating the checkout, stop the server and run `start.bat --rebuild` or `./start.sh --rebuild` to rebuild the web interface. `pnpm home:status` shows the current address without issuing a new pairing code. `--no-open` suppresses the browser launch.

## Connect installed apps

Install a build containing Lanternfin Home, then open **Settings → Lanternfin Home** (or **Manage home connection** in the phone interface). Enter the computer address and the code from the launcher. Connecting shares that app's saved online sources and imports the household's sources. Your provider credentials do not need to be typed again on each screen.

Every connected device keeps its selected source and interface preferences. Progress sync runs approximately every five seconds while the app is active. Android queues native-player events while its library WebView is detached; those events can reach home sync when the library resumes. Movie and episode IDs are matched within the same Xtream server and username. Different providers or accounts are separate libraries, even if a movie has the same name.

Use **Sync now** to check the connection. **Disconnect this device** retains its local library and stops sharing. **Forget** revokes a paired device's future server access; it cannot erase accounts already downloaded onto that device. Pair again to reconnect it.

After pairing a browser, choose a viewer on **Who’s watching?** Use **Switch profile** on Home to add or switch viewers. Provider accounts are shared. Xtream movie and episode progress syncs between browsers using the same viewer. Favorites, watchlists, recents and per-playlist preferences are saved per viewer on that browser. Theme, interface language and default player apply to the whole browser. **Household** stays open to everyone paired with this Home and holds progress from the current installed TV and mobile builds.

Use **Manage profiles** on the viewer picker to rename your profile or add a 4–8 digit PIN. Until you add a PIN, use the browser that created the profile to edit it. Once locked, enter the PIN to open or edit it on a paired browser. To rename an existing ownerless profile or reset a forgotten PIN, run **`admin.bat`** or **`./admin.sh`** on the Home computer. In **Manage profiles → Admin access**, enter the single-use code within five minutes. Admin access lasts ten minutes.

Offline changes are queued on the device. The server merges records per title and viewer. If another device changed the same title after the offline device last synced, the newer shared record is kept and the status reports the conflict. Deliberate removal of a resume point is synchronized as a deletion. Downloads and local playlist files stay on the device. M3U sources are shared, but M3U progress is not mapped across the different app catalogs.

On PC, iPhone, iPad or Mac, open the portal in a browser and play a title from Movies, Series or Live TV. Tap or hover over the picture to show the controls. The translucent top bar shows the title and resolution. Select **Audio tracks**, **Subtitles**, or the speed indicator to change that setting. The **Playback tools** button (three dots) opens quality settings and audio diagnostics. Adaptive streams offer manual quality when the playback engine exposes multiple renditions.

The bottom bar holds play/pause, volume and screen controls. For movies and episodes, drag the timeline, skip back ten seconds or ahead thirty, or choose the **Go to time** clock and enter a timestamp such as `12:34`.

If a movie only shows **Browser default**, choose **Inspect file tracks**. Home uses ffprobe to read the audio formats, channel layouts, sample rates and subtitle formats. For progressive MP4s with byte-range support, Home can also serve the chosen audio track to a browser that lacks a track selector. This preserves the video and playback position without transcoding. File inspection opens a separate read from the provider.

Home checks Matroska movies and episodes before starting playback. For DTS, TrueHD, or an unsupported Dolby audio track, the Home computer converts the selected track to AAC stereo. Choose another language or turn on PGS captions in **Playback tools → Tracks & quality**. Selecting a track or seeking can take a few seconds while Home prepares the new position. Compatible playback uses normal speed. For other inspected movies, **Use compatible audio** starts conversion manually. **Use original file** returns to direct playback.

This uses the same FFmpeg installation and two-stream conversion limit as the LG app. The browser needs native HLS or Media Source Extensions. Rendering PGS captions or seeking through the conversion can require video encoding. The current encoder supports SDR for those operations.

For silent playback, open **Audio diagnostics**. **Sample stream audio** observes three seconds of playback and reports the signal level and decoded audio bytes where the browser exposes them. **Play test tone** checks the browser output separately. **Copy report** includes playback settings, file formats, buffer state and recent events. Provider addresses and sign-in details are omitted.

## Network address

The server advertises `lanternfin.local` with multicast DNS, including name-conflict detection. If another device owns that name, the launcher prints the alternative name it acquired. No hosts-file edits or router changes are made. The launcher selects the computer's home-network interface instead of common virtual-machine interfaces.

Multicast discovery must reach the other device. Guest Wi-Fi isolation, VPN routing and some TV/browser resolvers can prevent it. Use the **IP fallback** printed by the launcher in that case. If Windows prompts, allow Node.js on the private home network. Home uses a fixed port, **47820**, at **http://lanternfin.local:47820/**. If the port is occupied, the launcher reports a startup failure so the tunnel continues pointing to a predictable endpoint. Update older bookmarks and saved TV or mobile Home addresses to include the port.

Optional environment variables:

| Variable | Purpose |
| --- | --- |
| `LANTERNFIN_HOME_PORT` | Use a specific available port. |
| `LANTERNFIN_HOME_ADDRESS` | Advertise a specific local IPv4 address when the computer has multiple networks. |
| `LANTERNFIN_HOME_DATA` | Store the database, runtime state and server log in a chosen directory. |
| `LANTERNFIN_HOME_ACCESS_ORIGIN` | Optional exact HTTPS origin, such as `https://watch.example.com`, for a locally running tunnel connector. Omit the trailing slash. |

For invite-only remote access, add a **Published application** route to a Cloudflare Tunnel running on the Home computer. Choose the public hostname and set the service to `http://127.0.0.1:47820`. Set **HTTP Host Header** to that public hostname. Keep origin cache controls enabled. Set `LANTERNFIN_HOME_ACCESS_ORIGIN` to the exact HTTPS origin, or save the origin on a single line in `public-origin.txt` in the Home data directory. Restart Home after changing it. [Cloudflare Tunnel routing](https://developers.cloudflare.com/tunnel/concepts/routing/) · [Origin settings](https://developers.cloudflare.com/tunnel/reference/origin-parameters/)

Run `code.bat` or `./code.sh` and send the complete **Sign-in link**. On the public domain, a new browser receives an empty 404 at the homepage, sign-in form, API and media addresses. The full invitation works for ten minutes. Its random path opens a minimal page that presents the secret after the `#` to Home and removes the invite from the address bar. Opening that path without the secret cannot enroll a browser. Numeric codes and local links work on the LAN only. Cloudflare Access is optional.

Once invited, the browser can bookmark the bare HTTPS domain. Home requests a 400-day secure cookie and renews it on portal visits. Browser privacy settings can shorten its lifetime. Clearing cookies, signing out or using **Forget** ends that browser’s access. A session created with the older public pairing flow needs a fresh public invite once.

## Storage and playback

The default data directory is `~/.lanternfin/home` (`C:\Users\<user>\.lanternfin\home` on Windows). Stop the server before backing up the directory. It contains provider credentials and should remain private. Paired devices also retain credentials for standalone playback. The local HTTP connection is intended for a trusted home network; it is not an Internet-facing service. Pairing restricts access but does not encrypt LAN traffic. Do not forward its port through your router.

Browser provider requests and supported media pass through an authenticated local relay, allowing provider APIs without CORS and supporting byte-range seeking, HLS playlists, DASH manifests, and configured User-Agent headers. Redirect destinations are checked before connecting. Authorization headers are kept on their provider origin. The relay does not transcode video or bypass DRM. Browser codec support still applies; browser DRM needs a [secure context and supported key system](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMediaKeySystemAccess). Plain HTTP over the LAN is not a secure context. Android's native player retains its existing playback capabilities.

## LG audio and PGS compatibility

Updated LG builds can use Home for movies and episodes containing DTS/TrueHD audio or PGS bitmap subtitles. This requires both the updated TV package and the updated Home server. Start Home, pair the TV under **Settings → Lanternfin Home**, and keep the computer awake during playback.

Install FFmpeg and ffprobe once. On Windows x64, run `pnpm home:media:install`: it downloads a checksum-pinned Gyan FFmpeg release into the private Home data directory, including its license and source reference. Other systems can install both tools through their package manager. `LANTERNFIN_HOME_FFMPEG` and `LANTERNFIN_HOME_FFPROBE` can specify existing executables. Restart Home after installation. Downloads never happen automatically during playback.

The LG checks eligible movies and episodes with Home, then keeps ordinary supported files on the existing player. Files requiring compatibility receive AAC stereo audio. PGS languages appear under the player's **Audio & subtitles** menu; choose a language there, or set **Preferred subtitles** in Settings. **Off** remains off. PGS captions are rendered into the picture and cannot be resized in the TV menu. NVIDIA H.264 encoding is tried first, with CPU fallback; compatible video at the beginning passes through unchanged when PGS is off. Accurate seeking/resume and PGS rendering re-encode video to at most 1080p SDR. HDR conversion is explicitly rejected rather than silently changing colors.

Seek, resume, pause and track changes retain the episode's original timeline and watch-progress identity. Seeking and changing captions briefly rebuild the buffer. Pausing stops conversion; resuming prepares a new stream at the paused position. Home uses a bounded rolling HLS cache, deletes session files on Stop, and expires abandoned sessions after 90 seconds. Two simultaneous compatibility sessions are allowed. Scoped stream URLs stop working when their paired device is revoked. Input URLs and credentials stay in memory and are not passed to FFmpeg's command line.

This feature currently targets LG. Live TV, DRM streams, Android native playback and Samsung's existing playback path are unchanged. It does not bypass DRM. If Home is unavailable during the initial check, the LG tries its ordinary player; an already-converting stream requires Home to remain available.

## Development checks

Run `pnpm home:test`, `pnpm test`, `pnpm home:build`, `pnpm tv:check`, and `pnpm tv:build`. The server tests cover pairing, revocation, persistence, stale writes, deletion, request guards and manifest rewriting. The shared-client tests cover Android/browser ID mapping, queued changes and LG/Samsung resume interoperability.

`node home-server/browser-smoke.mjs` exercises two isolated browser sessions against a temporary household and a local fixture provider. It defaults to installed Microsoft Edge; set `LANTERNFIN_TEST_BROWSER` to another installed Playwright browser channel if needed. Set `LANTERNFIN_TEST_MEDIA` to a local MP4 test fixture to include byte-range playback checks. The temporary account data is removed when the test finishes; screenshots are written under the ignored `artifacts/home-smoke` directory.

Lanternfin remains an independent GPL-3.0-or-later fork of Extreme InfiniTV by Ludovico Ferrara / infinitel8p and contributors. Existing attribution and licenses are retained. The server also uses the MIT-licensed Homebridge Ciao and xmldom packages; their license files are included in the installed dependencies.
