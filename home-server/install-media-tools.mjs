import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'

// Explicit one-time installation, never downloaded by the media server itself.
// Pinned Gyan Windows release, linked by ffmpeg.org/download.html.
const version = '9.0.2'
const sha256 = '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba'
const url = `https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-${version}-essentials_build.zip`
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Install FFmpeg and ffprobe with your system package manager, or set LANTERNFIN_HOME_FFMPEG and LANTERNFIN_HOME_FFPROBE.')
const directory = resolve(process.env.LANTERNFIN_HOME_DATA || resolve(homedir(), '.lanternfin/home'), 'tools')
console.log(`Installing FFmpeg ${version} and ffprobe for Lanternfin Home…`)
const response = await fetch(url, { signal: AbortSignal.timeout(180000) })
if (!response.ok) throw new Error('Could not download the pinned FFmpeg release.')
const chunks = []; let bytes = 0
for await (const chunk of response.body) { bytes += chunk.length; if (bytes > 160 * 1024 * 1024) throw new Error('Unexpected download size.'); chunks.push(chunk) }
const archive = Buffer.concat(chunks)
if (createHash('sha256').update(archive).digest('hex') !== sha256) throw new Error('FFmpeg checksum mismatch. Nothing was installed.')
const files = unzipSync(archive, { filter: entry => /\/(bin\/(ffmpeg|ffprobe)\.exe|LICENSE|README\.txt)$/.test(entry.name) })
await mkdir(directory, { recursive: true })
for (const name of ['ffmpeg.exe', 'ffprobe.exe', 'LICENSE', 'README.txt']) {
  const entry = Object.entries(files).find(([path]) => path.endsWith('/' + name))
  if (!entry) throw new Error(`Missing ${name} in FFmpeg package.`)
  await writeFile(resolve(directory, name), entry[1])
}
await writeFile(resolve(directory, 'source.json'), JSON.stringify({ version, url, sha256, source: 'https://github.com/FFmpeg/FFmpeg/tree/n9.0.2' }, null, 2))
console.log(`Installed in ${directory}. Restart Lanternfin Home to enable compatibility playback.`)
