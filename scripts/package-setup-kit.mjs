import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectLgPackage, LG_ID } from '../tv-setup/package.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [packagePath, outputPath] = process.argv.slice(2)
if (!packagePath || !outputPath) throw new Error('Usage: node scripts/package-setup-kit.mjs <verified LG ipk> <output.zip>')
const ipk = resolve(packagePath)
const output = resolve(outputPath)
if (basename(ipk) !== LG_ID + '_0.1.0_all.ipk') throw new Error('Use the original LG package filename.')
const info = inspectLgPackage(await readFile(ipk))
if (info.build.modified) throw new Error('Use an LG package built from a clean checkout.')
execFileSync('git', ['merge-base', '--is-ancestor', info.build.commit, 'HEAD'], { cwd: root })

// Only committed setup and application sources plus the inspected LG package enter the kit.
const files = [
  'setup.bat', 'setup.sh', 'start.bat', 'start.sh', 'stop.bat', 'stop.sh', 'admin.bat', 'admin.sh', 'code.bat', 'code.sh',
  'Open TV Setup.vbs', 'Open TV Setup (console).cmd', 'LICENSE', 'readme.md', 'privacy_policy.md', 'terms_of_service.md',
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'astro.config.mjs', 'svelte.config.js', 'tsconfig.json',
  'branding', 'src', 'public', 'home-server', 'onboarding', 'proxy', 'shared', 'tv-app', 'tv-setup', 'patches', 'packaging/tv-tools',
  'scripts/archive-revision.txt', 'scripts/build-tv.mjs', 'scripts/check-tv-runtime.mjs', 'scripts/package-tv.mjs',
  'scripts/tv-translations.mjs', 'scripts/build-metadata.mjs',
]
await mkdir(dirname(output), { recursive: true })
execFileSync('git', ['archive', '--format=zip', '--output=' + output,
  '--prefix=Lanternfin-Setup/artifacts/tv-preview-0.1.0/', '--add-file=' + ipk,
  '--prefix=Lanternfin-Setup/', 'HEAD', ...files], { cwd: root, stdio: 'inherit' })
console.log('Created ' + output)
