#!/usr/bin/env node
/**
 * dsh-auto-update — the deferred desktop sync.
 *
 * "同步桌面端" cannot replace a payload while DSH Desktop is running: Windows
 * locks the running program's own files. And in desktop-shell mode the harness
 * is a child of that app — closing the app takes the panel away, so there is
 * no second click to make. This detached waiter is that second click: it waits
 * for the app to exit, runs the same syncDesktop the button would have run,
 * reopens the app it closed, and leaves the outcome where the next boot can
 * show it (desktop-waiter.json, adopted by index.js).
 *
 * The plan is written by the plugin and names every input the sync needs, so
 * the waiter does not have to reconstruct config from a profile that may have
 * been edited in the meantime.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { choosePayload, desktopAppRunning, findDesktopProject, listPayloads, syncDesktop } from './desktop.js'
import { appendLog } from './paths.js'

const WAITER_SCHEMA = 'dsh-auto-update/desktop-waiter/v1'
const planFile = process.argv[2]
if (typeof planFile !== 'string' || planFile === '') {
  process.stderr.write('usage: desktop-waiter.mjs <plan.json>\n')
  process.exit(2)
}

const plan = JSON.parse(readFileSync(planFile, 'utf8'))
const log = (line) => {
  try {
    appendLog(plan.logFile, `desktop: ${line}`)
  } catch {
    /* the log is best effort; the result file is the record that matters */
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Write the outcome where the next boot reads it (atomic replace). */
const record = (value) => {
  const temp = `${plan.resultFile}.tmp`
  writeFileSync(temp, `${JSON.stringify({ schema: WAITER_SCHEMA, at: Date.now(), ...value }, null, 2)}\n`, 'utf8')
  renameSync(temp, plan.resultFile)
}

/**
 * The executable a packaged payload ships, when it is on disk.
 * The payload folder is the one the sync judges (`zipSource` first), and the
 * executable is named after the manifest's productName.
 */
const executableOf = (appName) => {
  try {
    const project = findDesktopProject(plan.projectDir, plan.pluginDir, plan.sourceDir ?? null)
    if (project === null) return null
    const { payloads } = listPayloads(project.dir, project.manifest)
    const payload = choosePayload(payloads, plan.zipSource ?? null)
    if (payload === null) return null
    const exe = join(payload.root, `${appName}.exe`)
    return existsSync(exe) ? exe : null
  } catch {
    return null
  }
}

const main = async () => {
  const appName = String(plan.appName ?? 'DSH Desktop')
  const waitMinutes = Number.isFinite(plan.waitMinutes) ? plan.waitMinutes : 120
  const pollMs = Math.max(1, Number(plan.pollSeconds ?? 3)) * 1000
  const deadline = Date.now() + waitMinutes * 60 * 1000
  log(`deferred sync queued: waiting up to ${waitMinutes} min for ${appName} to close`)
  while (Date.now() < deadline) {
    if (desktopAppRunning(appName) !== true) break
    await sleep(pollMs)
  }
  if (desktopAppRunning(appName) === true) {
    record({
      waitedOut: true,
      launched: false,
      result: { status: 'skipped', detail: `waited ${waitMinutes} min for ${appName} to close; the queued sync was dropped`, finishedAt: Date.now() },
    })
    log('deferred sync dropped: the app never closed')
    return
  }
  // The exit returns before the last handles are released; give the shell a
  // moment to let go of the executable and its folder.
  await sleep(3000)
  let result
  try {
    result = await syncDesktop({
      projectDir: plan.projectDir,
      pluginDir: plan.pluginDir ?? '',
      sourceDir: plan.sourceDir ?? null,
      mode: plan.mode ?? 'package',
      harnessVersion: plan.harnessVersion,
      logFile: plan.logFile,
      buildCommand: plan.buildCommand ?? null,
      refreshZipArtifact: plan.refreshZipArtifact !== false,
      zipName: plan.zipName ?? 'DSH-Desktop-绿色版.zip',
      zipSource: plan.zipSource ?? null,
      timeoutMs: plan.timeoutMs ?? 30 * 60 * 1000,
    })
  } catch (error) {
    result = { status: 'failed', detail: 'the deferred desktop sync threw', error: String(error?.stack ?? error), finishedAt: Date.now() }
  }
  const exe = executableOf(appName)
  const launched = exe !== null
  record({ waitedOut: false, launched, result })
  log(`deferred sync finished: ${result.status} (${result.detail ?? ''})${launched ? `; reopening ${exe}` : ''}`)
  if (launched) {
    try {
      const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: dirname(exe) })
      child.unref()
    } catch (error) {
      log(`could not reopen ${appName}: ${String(error?.message ?? error)}`)
    }
  }
}

try {
  await main()
} catch (error) {
  try {
    record({ waitedOut: false, launched: false, result: { status: 'failed', detail: 'the deferred desktop sync failed', error: String(error?.stack ?? error), finishedAt: Date.now() } })
  } catch {
    /* nothing left to do */
  }
  log(`deferred sync failed: ${String(error?.stack ?? error)}`)
} finally {
  try {
    rmSync(plan.lockFile, { force: true })
  } catch {
    /* the lock is advisory: a dead waiter must not block the next click */
  }
}
