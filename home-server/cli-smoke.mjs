import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, writeFile, stat, rm } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const dataDir = await mkdtemp(resolve(tmpdir(), 'lanternfin-launcher-test-'))
const env = { ...process.env, LANTERNFIN_HOME_DATA: dataDir, LANTERNFIN_HOME_PORT: '0', LANTERNFIN_HOME_MDNS: '0' }
delete env.LANTERNFIN_HOME_ACCESS_ORIGIN
const run = (action, ...options) => promisify(execFile)(process.execPath, ['home-server/cli.mjs', action, '--no-open', ...options], { windowsHide: true, timeout: 30000, env })
try {
  assert.deepEqual(JSON.parse((await run('status', '--setup-json')).stdout), { running: false })
  const wizard = JSON.parse((await run('start', '--setup-json')).stdout)
  assert.ok(wizard.running)
  assert.match(new URL(wizard.link).hash, /^#[\w-]{43}$/)
  assert.equal(JSON.parse((await run('status', '--setup-json')).stdout).link, undefined)
  const started = await run('code')
  const link = output => new URL(/Sign-in link: (\S+)/.exec(output.stdout)[1])
  const invitation = link(started)
  assert.equal(invitation.pathname, '/_home/join')
  assert.match(invitation.hash, /^#[\w-]{43}$/)
  assert.equal(invitation.search, '')
  const first = JSON.parse(await readFile(resolve(dataDir, 'running.json'), 'utf8'))
  const next = link(await run('start'))
  assert.equal(next.origin, invitation.origin)
  assert.notEqual(next.hash, invitation.hash)
  assert.doesNotMatch((await run('status')).stdout, /Sign-in link|Pairing code/)
  const second = JSON.parse(await readFile(resolve(dataDir, 'running.json'), 'utf8'))
  assert.equal(first.pid, second.pid)
  assert.equal(first.instance, second.instance)
  await run('stop')
  assert.equal(await stat(resolve(dataDir, 'running.json')).catch(() => null), null)
  assert.ok(await stat(resolve(dataDir, 'home.sqlite')))
  await run('stop')
  await writeFile(resolve(dataDir,'public-origin.txt'),'https://watch.example')
  const publicStart = await run('code')
  const publicLink = link(publicStart)
  const localLink = new URL(/Home network link: (\S+)/.exec(publicStart.stdout)[1])
  assert.equal(publicLink.origin,'https://watch.example')
  assert.match(publicLink.pathname,/^\/_home\/join\/[a-f0-9]{32}$/)
  assert.match(publicLink.hash,/^#[\w-]{43}$/)
  assert.notEqual(publicLink.hash,localLink.hash)
  assert.equal(localLink.pathname,'/_home/join')
  const rotated = link(await run('code'))
  assert.notEqual(rotated.pathname,publicLink.pathname)
  assert.notEqual(rotated.hash,publicLink.hash)
  assert.doesNotMatch((await run('status')).stdout,/\/_home\/join|Pairing code/)
  console.log('PASS: launcher lifecycle, persistent library, separate and rotating local/public invites.')
} finally {
  await run('stop').catch(() => {})
  assert.equal(dirname(dataDir), resolve(tmpdir()))
  await rm(dataDir, { recursive: true })
}
