import { spawn, spawnSync } from 'node:child_process'
import { readFile, mkdir, open, stat } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = resolve(process.env.LANTERNFIN_HOME_DATA || resolve(homedir(), '.lanternfin', 'home'))
const setupJSON = process.argv.includes('--setup-json')
const command = process.argv[2] || 'start'
const delay = ms => new Promise(done => setTimeout(done, ms))
async function running() { try { return JSON.parse(await readFile(resolve(dataDir, 'running.json'), 'utf8')) } catch { return null } }
async function control(state, action) {
  const response = await fetch(`http://127.0.0.1:${state.port}/_home/control`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Home-Control': state.control }, body: JSON.stringify({ action }), signal: AbortSignal.timeout(1500) })
  if (!response.ok) throw new Error('The running service did not recognize this launcher.')
  const result = await response.json()
  if (result.instance && result.instance !== state.instance) throw new Error('The running service has changed.')
  return result
}
function build() {
  console.log('Building the full Lanternfin web app. The first build can take a few minutes…')
  // Execute a fixed package-manager command, never shell-interpolate paths or input.
  const result = spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'pnpm', process.platform === 'win32' ? ['/d', '/s', '/c', 'pnpm exec astro build --outDir dist/home'] : ['exec', 'astro', 'build', '--outDir', 'dist/home'], { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, PUBLIC_APP_MODE: 'standalone', XTREAM_TV_BUILD: '0' } })
  if (result.error || result.status !== 0) throw new Error('Build failed. Install Node.js 24 and pnpm, then run pnpm install in this folder.')
}
try {
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Lanternfin Home needs Node.js 24 or later.')
  if (!['start', 'code', 'admin', 'stop', 'status'].includes(command)) throw new Error('Usage: node home-server/cli.mjs start|code|admin|stop|status [--rebuild] [--no-open]')
  let state = await running(), live
  if (state) try { live = await control(state, 'status') } catch { /* Stale runtime files are checked by the server lock. */ }
  if (command === 'stop') {
    if (!live) { console.log('Lanternfin Home is already stopped. Your saved library is kept.'); process.exit(0) }
    await control(state, 'stop')
    for (let i = 0; i < 40; i++) { await delay(200); try { await control(state, 'status') } catch { console.log('Lanternfin Home stopped. Your saved library is kept.'); process.exit(0) } }
    throw new Error('The server is still shutting down. Run stop again to check; no unrelated processes were stopped.')
  }
  if (command === 'status' && !live) { console.log(setupJSON ? '{"running":false}' : 'Lanternfin Home is stopped.'); process.exit(0) }
  if (!live) {
    if (process.argv.includes('--rebuild') || !await stat(resolve(root, 'dist/home/index.html')).catch(() => null)) build()
    await mkdir(dataDir, { recursive: true, mode: 0o700 })
    const log = await open(resolve(dataDir, 'server.log'), 'a', 0o600)
    const child = spawn(process.execPath, [resolve(root, 'home-server/server.mjs')], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd], env: process.env })
    child.unref(); await log.close()
    for (let i = 0; i < 100; i++) {
      await delay(200); state = await running()
      if (state) try { live = await control(state, 'status'); break } catch { /* The child may still be starting. */ }
    }
    if (!live) throw new Error(`The home server could not start. Check ${resolve(dataDir, 'server.log')}`)
    // Give mDNS probing a moment to choose a unique name before printing it.
    for (let i = 0; i < 20 && live.discovery === 'Starting'; i++) { await delay(250); live = await control(state, 'status') }
  } else if (live && process.argv.includes('--rebuild')) throw new Error('Run stop first, then start --rebuild, so the running app is not replaced during playback.')
  if (command === 'admin') {
    const {code} = await control(state, 'admin-code')
    if (!code) throw new Error('Restart Home to enable profile administration.')
    console.log(`On the profile picker, open Manage profiles, then Admin access.\n\n  Admin code: ${code}\n\nThis code works once within five minutes. Enter it only in your own paired browser.`)
    process.exit(0)
  }
  const info = command === 'status' ? live : await control(state, 'code')
  if (command !== 'status' && !info.invite) throw new Error('Restart Lanternfin Home with stop and start to enable sign-in links.')
  const suffix = info.port === 80 ? '' : `:${info.port}`
  const localHost = info.discovery === 'Ready' ? info.hostname : info.addresses[0] || 'localhost'
  const localOrigin = `http://${localHost}${suffix}`
  if (setupJSON) {
    console.log(JSON.stringify({ running: true, address: localOrigin,
      link: info.invite ? info.publicLink || localOrigin + '/_home/join#' + info.invite : undefined,
      expires: info.invite ? info.codeExpires : undefined }))
    process.exit(0)
  }
  console.log(`\nLanternfin Home\n  Address: ${localOrigin}/`)
  for (const ip of info.addresses) console.log(`  IP fallback: http://${ip}${suffix}/`)
  console.log(`  Discovery: ${info.discovery}\n  Library: ${dataDir}`)
  const joinPath = `/_home/join#${info.invite}`
  if (info.invite) {
    if (info.accessOrigin && !info.publicLink) throw new Error('Restart Home to enable invite-only public links.')
    const shareLink = info.publicLink || localOrigin + joinPath
    console.log(`\n  Sign-in link: ${shareLink}`)
    if (info.accessOrigin) console.log(`  Home network link: ${localOrigin}${joinPath}`)
    for (const ip of info.addresses) if (ip !== localHost) console.log(`  IP sign-in link: http://${ip}${suffix}${joinPath}`)
    console.log(`  Pairing code: ${info.code.slice(0, 4)} ${info.code.slice(4)}\n\n  Anyone with the link can join for 10 minutes. Run code.bat or ./code.sh for a fresh link.\n  Once signed in, bookmark the portal address on that device.`)
    if (command === 'code' && process.stdout.isTTY) {
      const commands = process.platform === 'win32' ? ['clip.exe'] : process.platform === 'darwin' ? ['pbcopy'] : ['wl-copy', 'xclip']
      for (const program of commands) {
        const clipboard = spawnSync(program, program === 'xclip' ? ['-selection', 'clipboard'] : [], { input: shareLink, stdio: ['pipe', 'ignore', 'ignore'], timeout: 2000, windowsHide: true })
        if (clipboard.status === 0) { console.log('  Sign-in link copied to the clipboard.'); break }
      }
    }
  }
  if (info.accessOrigin) console.log(`\n  Public portal: ${info.accessOrigin}/ (invite required)`)
  console.log('\nKeep this computer awake. If Windows asks, allow Node.js on your private home network.\nUse stop.bat or ./stop.sh to stop the server.\n')
  if (command === 'start' && !process.argv.includes('--no-open')) {
    const address = localOrigin + joinPath
    const args = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', address]] : process.platform === 'darwin' ? ['open', [address]] : ['xdg-open', [address]]
    const opener = spawn(args[0], args[1], { detached: true, stdio: 'ignore', windowsHide: true }); opener.on('error', () => {}); opener.unref()
  }
} catch (error) { console.error(error.message); process.exitCode = 1 }
