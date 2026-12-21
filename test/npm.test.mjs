/**
 * The npm invocation, against a package manager that records what it was asked
 * to do.
 *
 * `installArgs` existed in the configuration and in the plan but never reached
 * the command line, so this case pins the exact argv — including that an
 * operator's extras stay separate arguments and stay in front of the explicit
 * registry, which has to keep winning.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { HARNESS_PACKAGE, installGlobal, sweepStaleStaging } from '../lib/npm.js'
import { clean, writeFakeNpm } from './support/sandbox.mjs'

/**
 * Read a file, tolerating one that was never written.
 * @param {string} file - the path.
 * @returns {string} the content.
 */
function readOrEmpty(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

test('extra install arguments reach npm as separate argv entries, before the registry', async () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-npm-'))
  const root = join(base, 'npmroot')
  const capture = join(base, 'install.log')
  const npmLog = join(base, 'npm.log')
  const npm = writeFakeNpm(join(base, 'bin'), root)

  const result = await installGlobal(npm, `${HARNESS_PACKAGE}@0.2.0-rc.2`, {
    registry: 'https://registry.example.test',
    installArgs: ['--foreground-scripts', '--omit=optional'],
    logFile: capture,
    timeoutMs: 60_000,
    env: { ...process.env, FAKE_NPM_ROOT: root, FAKE_NPM_LOG: npmLog },
  })
  assert.equal(result.code, 0, `the fake npm should succeed (log: ${readOrEmpty(capture).slice(-500)})`)

  assert.match(
    readOrEmpty(npmLog),
    /install -g @deepseek-ai\/dsh@0\.2\.0-rc\.2 --no-audit --no-fund --loglevel=error --foreground-scripts --omit=optional --registry=https:\/\/registry\.example\.test/u,
    'the extras ride along as their own arguments, ahead of the registry',
  )
  clean(base)
})

test('an empty extra is dropped instead of becoming an empty argument', async () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-npm-blank-'))
  const root = join(base, 'npmroot')
  const capture = join(base, 'install.log')
  const npmLog = join(base, 'npm.log')
  const npm = writeFakeNpm(join(base, 'bin'), root)

  const result = await installGlobal(npm, `${HARNESS_PACKAGE}@0.2.0-rc.2`, {
    // The config layer trims and drops blanks; this asserts the last line of
    // defence, so an entry that arrives empty never reaches the command line.
    installArgs: ['', '--ignore-scripts'],
    logFile: capture,
    timeoutMs: 60_000,
    env: { ...process.env, FAKE_NPM_ROOT: root, FAKE_NPM_LOG: npmLog },
  })
  assert.equal(result.code, 0)
  const lines = readOrEmpty(npmLog).trim().split(/\r?\n/u)
  assert.equal(
    lines[0],
    `npm install -g ${HARNESS_PACKAGE}@0.2.0-rc.2 --no-audit --no-fund --loglevel=error --ignore-scripts`,
    'the empty entry contributes nothing and the real one keeps its place',
  )
  assert.equal(lines[1], `installed ${HARNESS_PACKAGE}@0.2.0-rc.2`, 'and the install itself happened')
  clean(base)
})

test('a staging directory an interrupted reify left beside the package is swept, nothing else is touched', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-sweep-'))
  const scope = join(base, 'node_modules', '@deepseek-ai')
  const packageDir = join(scope, 'dsh')
  mkdirSync(join(packageDir, 'lib'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: HARNESS_PACKAGE, version: '0.3.0-rc.4' }))
  writeFileSync(join(packageDir, 'lib', 'bin.js'), '// the new tree\n')

  // npm renames the old tree to `.<name>-<hash>` before extracting the new one.
  const stale = join(scope, '.dsh-L8W43X9e', 'node_modules', 'old')
  mkdirSync(stale, { recursive: true })
  writeFileSync(join(stale, 'index.js'), 'old'.repeat(1000))
  mkdirSync(join(scope, '.dsh-abc12345'), { recursive: true })
  // These only look similar, or are real siblings: none of them is ours to delete.
  mkdirSync(join(scope, 'dsh-desktop'), { recursive: true })
  mkdirSync(join(scope, 'other'), { recursive: true })
  mkdirSync(join(scope, '.dsh'), { recursive: true })
  mkdirSync(join(scope, '.other-abc12345'), { recursive: true })

  const swept = sweepStaleStaging(packageDir)
  assert.deepEqual(swept.names.sort(), ['.dsh-L8W43X9e', '.dsh-abc12345'])
  assert.ok(swept.bytes >= 3000, `the freed bytes are reported (got ${swept.bytes})`)
  assert.equal(existsSync(join(scope, '.dsh-L8W43X9e')), false, 'the leftover tree is gone')
  assert.equal(existsSync(join(scope, '.dsh-abc12345')), false)
  assert.equal(existsSync(join(packageDir, 'package.json')), true, 'the installed package is untouched')
  assert.equal(existsSync(join(packageDir, 'lib', 'bin.js')), true)
  assert.equal(existsSync(join(scope, 'dsh-desktop')), true, 'a sibling package survives')
  assert.equal(existsSync(join(scope, 'other')), true)
  assert.equal(existsSync(join(scope, '.dsh')), true, 'a name that is not the npm staging shape survives')
  assert.equal(existsSync(join(scope, '.other-abc12345')), true, 'another package staging prefix survives')
  clean(base)
})

test('sweeping a package directory that does not exist changes nothing and does not throw', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-sweep-missing-'))
  const result = sweepStaleStaging(join(base, 'nope', 'dsh'))
  assert.deepEqual(result, { names: [], bytes: 0 })
  clean(base)
})
