/**
 * Supervisor detection and the health probe's reading of the status document.
 *
 * Two silent failures live here, both found in the 2026-12-21 review:
 *
 *  - `detectedSupervisor` only knew `DSH_WEB_MODE=desktop`, a variable the
 *    packaged DSH Desktop never sets. The harness therefore reported itself
 *    unsupervised under the desktop, the helper respawned a replacement, and
 *    the desktop — which restarts its own child on exit — started a second
 *    one. The loser died on EADDRINUSE and the desktop briefly showed a
 *    startup failure. The parent image name is the signal that does fire.
 *
 *  - `healthCheck` read `running`, but the real status document names the
 *    version `runningVersion` (the fake harness in the suite was written
 *    against the same wrong name). Every real upgrade ended "up but
 *    unverified"; the old name is still accepted for pre-fix plugins.
 * @module dsh-auto-update/test/supervisor
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { detectedSupervisor, healthCheck } from '../lib/restart.js'

const noComm = () => null

test('DSH_WEB_MODE=desktop still names the desktop shell', () => {
  assert.equal(detectedSupervisor({ DSH_WEB_MODE: 'desktop' }, 4242, noComm, () => null), 'desktop-shell')
})

test('a harness whose parent is DSH Desktop.exe is owned by the desktop shell', () => {
  // The packaged desktop spawns `node ... dsh/lib/bin.js web` directly and
  // passes only the user's environment — no DSH_WEB_MODE to read.
  assert.equal(detectedSupervisor({}, 4242, noComm, () => 'DSH Desktop.exe'), 'desktop-shell')
  assert.equal(detectedSupervisor({}, 4242, noComm, () => 'dsh desktop.exe'), 'desktop-shell')
})

test('a powershell parent with no desktop marker is not a supervisor', () => {
  // A helper respawn goes powershell -> node; naming the parent is not enough
  // to call the shell a supervisor.
  assert.equal(detectedSupervisor({}, 4242, noComm, () => 'powershell.exe'), null)
  assert.equal(detectedSupervisor({}, 4242, noComm, () => null), null)
})

test('systemd and pm2 markers still need ownership', () => {
  assert.equal(detectedSupervisor({ INVOCATION_ID: 'abc' }, 1, noComm, () => null), 'systemd')
  assert.equal(detectedSupervisor({ INVOCATION_ID: 'abc' }, 4242, () => 'node', () => 'node.exe'), null)
  assert.equal(detectedSupervisor({ pm_id: '7' }, 4242, noComm, () => 'node.exe'), 'pm2')
})

const answer = (body) => async () => ({
  ok: true,
  status: 200,
  json: async () => body,
})

test('healthCheck reads the version the real status document carries', async () => {
  const health = await healthCheck({
    url: 'http://127.0.0.1:3080',
    path: '/auto-update/api/v1/status',
    fetchImpl: answer({ schema: 'dsh-auto-update/status/v1', runningVersion: '0.3.0-rc.4', bootId: '22216-1797845060334' }),
  })
  assert.equal(health.ok, true)
  assert.equal(health.running, '0.3.0-rc.4', 'the document names it runningVersion')
  assert.equal(health.bootId, '22216-1797845060334')
})

test('healthCheck still accepts the legacy running field from an older plugin build', async () => {
  const health = await healthCheck({
    url: 'http://127.0.0.1:3080',
    path: '/auto-update/api/v1/status',
    fetchImpl: answer({ running: '0.3.0-rc.2', bootId: 'b1' }),
  })
  assert.equal(health.running, '0.3.0-rc.2')
})

test('a status document that names no version reads as unverified, not as a version', async () => {
  const health = await healthCheck({
    url: 'http://127.0.0.1:3080',
    path: '/auto-update/api/v1/status',
    fetchImpl: answer({ ok: true, bootId: 'b1' }),
  })
  assert.equal(health.ok, true)
  assert.equal(health.running, null)
})
