/**
 * The dashboard page.
 *
 * The route test proves the page is served; this file proves it is *correct*.
 * Two classes of regression are covered: escaping (every state field reaches
 * the page through `esc`, and a state file is attacker-adjacent input — it is
 * written by the update helper and by whatever the registry returned), and the
 * accessibility contract the page now carries (labelled controls, announced
 * status, a `<time>` element per timestamp, lazy-safe long content).
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { renderDashboard } from '../lib/dashboard.js'

/**
 * A state document shaped like the live one, with every conditional branch off.
 * @param {object} [overrides] - fields to merge in.
 * @returns {object} the status document.
 */
function state(overrides = {}) {
  return {
    package: '@deepseek-ai/dsh',
    runningVersion: '0.3.0',
    installedVersion: '0.3.0',
    channel: 'stable',
    supervisor: 'none',
    restartMode: 'respawn',
    check: { decision: 'up-to-date', reason: 'running the newest stable release', at: 1792256904086, candidate: null },
    deferral: null,
    helper: null,
    desktop: null,
    desktopSync: null,
    history: [],
    ...overrides,
  }
}

test('the page advertises the dark scheme, a theme colour, and a skip link', () => {
  const html = renderDashboard(state())
  assert.match(html, /<html lang="zh-CN">/u)
  assert.match(html, /color-scheme: dark/u)
  assert.match(html, /<meta name="theme-color" content="#0d1117">/u)
  assert.match(html, /<a class="skip" href="#main">/u)
  assert.match(html, /<main id="main">/u)
})

test('every asynchronous result is announced, and the log region is labelled', () => {
  const html = renderDashboard(state())
  assert.match(html, /<span class="toast" id="toast" role="status" aria-live="polite"/u)
  assert.match(html, /<pre id="log" role="log" aria-live="off" tabindex="0">/u)
})

test('the channel selector has a real label and marks the current channel', () => {
  const html = renderDashboard(state({ channel: 'next' }))
  assert.match(html, /<label class="dim" for="channel">频道 \/ Channel<\/label>/u)
  assert.match(html, /<select id="channel"[^>]*aria-describedby="channel-hint"/u)
  assert.match(html, /<option value="next" translate="no" selected>/u)
  assert.doesNotMatch(html, /<option value="stable" translate="no" selected>/u)
})

test('state values are escaped instead of being allowed into the markup', () => {
  const html = renderDashboard(state({
    runningVersion: '<img src=x onerror="alert(1)">',
    check: {
      decision: 'update',
      reason: '</script><script>alert(1)</script>',
      at: 1792256904086,
      candidate: { version: '0.3.1"><b>x</b>', tag: 'next', ageMinutes: 12.4 },
    },
    history: [{ at: 1792256904086, from: '0.2.0', to: '0.3.0', outcome: 'succeeded', detail: '<svg onload=alert(1)>', trigger: 'timer' }],
  }))
  assert.doesNotMatch(html, /<img src=x/u)
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)<\/script>/u)
  assert.doesNotMatch(html, /<svg onload/u)
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/u)
  assert.match(html, /&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/u)
  assert.match(html, /&lt;svg onload=alert\(1\)&gt;/u)
})

test('timestamps become time elements that the browser can re-localise', () => {
  const html = renderDashboard(state({
    history: [{ at: 1792256904086, from: '0.2.0', to: '0.3.0', outcome: 'succeeded', trigger: 'timer' }],
  }))
  assert.match(html, /<time datetime="2026-10-17T17:08:24\.086Z" data-ts>/u)
  assert.match(html, /for \(const node of document\.querySelectorAll\('time\[data-ts\]'\)\)/u)
})

test('numbers go through Intl instead of being pasted in raw', () => {
  const html = renderDashboard(state({
    check: { decision: 'update', reason: '', at: 1792256904086, candidate: { version: '0.3.1', tag: 'next', ageMinutes: 12345.6 } },
    desktop: {
      mode: 'package',
      action: 'up-to-date',
      stale: false,
      reason: '',
      projectVersion: '0.3.0',
      packagedVersion: '0.3.0',
      payload: 'DSH Desktop',
      payloadLayout: 'unpacked',
      drift: [],
      zip: { valid: false, bytes: 162578757 },
    },
  }))
  assert.match(html, /12,346 分钟前/u)
  assert.match(html, /不完整 155\u00A0MB/u)
  assert.doesNotMatch(html, /162578757/u)
})

test('an empty history says so instead of rendering an empty table body', () => {
  const html = renderDashboard(state())
  assert.match(html, /<td colspan="5" class="dim">还没有更新记录/u)
})

test('the compatibility gate, the deferral, the helper verdict and the desktop drift each render when present', () => {
  const html = renderDashboard(state({
    channel: 'next',
    deferral: { reason: 'the harness is busy', detectedAt: 1792256904086, deadline: 1792267704086 },
    check: {
      decision: 'plugin-incompatible',
      reason: 'withheld',
      at: 1792256904086,
      candidate: { version: '0.3.1', tag: 'next', ageMinutes: 5 },
      compatibility: { blocked: true, detail: 'no profile plugin depends on a package this release removes' },
    },
    helper: { phase: 'failed', error: 'no healthy target', supersededBy: '0.3.0' },
    desktop: {
      mode: 'package',
      action: 'package',
      stale: true,
      reason: 'README.md (missing from the packaged build)',
      projectVersion: '0.3.0',
      packagedVersion: '0.2.0',
      payload: 'DSH Desktop',
      payloadLayout: 'unpacked',
      drift: ['README.md (missing from the packaged build)'],
      zip: { valid: false, bytes: 12 },
    },
    desktopSync: { status: 'failed', detail: 'sync failed', error: 'exit code 1' },
  }))
  assert.match(html, /兼容性闸门已拦截/u)
  assert.match(html, /因等待空闲已推迟：the harness is busy/u)
  assert.match(html, /已被取代/u)
  assert.match(html, /打包产物与项目不一致：README\.md \(missing from the packaged build\)/u)
  assert.match(html, /最近一次桌面端同步：<strong>failed<\/strong>/u)
  assert.match(html, /不完整 12\u00A0B/u)
})

test('identifiers are protected from browser auto-translation', () => {
  const html = renderDashboard(state())
  assert.match(html, /<code translate="no">@deepseek-ai\/dsh<\/code>/u)
  assert.match(html, /<strong class="mono" translate="no">0\.3\.0<\/strong>/u)
  assert.match(html, /<option value="next" translate="no">/u)
})

test('the page opens with the three-line summary and folds everything else', () => {
  const html = renderDashboard(state())
  assert.match(html, /<section class="status" aria-labelledby="status-heading">/u)
  assert.match(html, /<span class="chip ok">一切就绪<\/span>/u)
  assert.match(html, /<dt>上次检查<\/dt><dd><time datetime="2026-10-17T17:08:24\.086Z" data-ts>/u)
  assert.match(html, /<dt>结果<\/dt>/u)
  assert.match(html, /<dt>需要你动手<\/dt>/u)
  assert.match(html, /<strong class="ok">不需要<\/strong>/u)
  assert.match(html, /<details class="more">\s*<summary>更多细节 \/ Details<\/summary>/u)
  // The version cards are gone; those figures live in the folded details now.
  assert.doesNotMatch(html, /<div class="cards">/u)
  assert.match(html, /<dt>运行中<\/dt>/u)
  assert.match(html, /<dt>磁盘上<\/dt>/u)
})

test('the last-check timestamp comes from checkedAt, the field the status document really uses', () => {
  const html = renderDashboard(state({
    check: { decision: 'up-to-date', reason: '', checkedAt: 1792256904086, candidate: null },
  }))
  assert.match(html, /<dt>上次检查<\/dt><dd><time datetime="2026-10-17T17:08:24\.086Z" data-ts>/u)
})

test('a stale desktop build becomes a line the reader has to act on', () => {
  const html = renderDashboard(state({
    desktop: { mode: 'package', action: 'package', stale: true, reason: 'drift', drift: ['README.md'], zip: null },
  }))
  assert.match(html, /<strong class="warn">是<\/strong> — 桌面端分发件与项目不一致/u)
})

test('history rows carry the filter keys and everything past the fold starts hidden', () => {
  const rows = Array.from({ length: 13 }, (_, index) => ({
    at: 1792256904086 + index * 1000,
    from: `0.2.${index}`,
    to: `0.3.${index}`,
    outcome: index % 2 === 0 ? 'succeeded' : 'failed',
    trigger: index % 3 === 0 ? 'auto' : 'api',
  }))
  const html = renderDashboard(state({ history: rows }))
  assert.match(html, /<select id="f-outcome"/u)
  assert.match(html, /<select id="f-trigger"/u)
  assert.match(html, /<input id="f-version"[^>]*type="search"/u)
  assert.match(html, /<button id="f-all" type="button" aria-pressed="false">显示全部<\/button>/u)
  assert.match(html, /data-outcome="succeeded" data-trigger="auto" data-versions="0\.2\.0 0\.3\.0"/u)
  const hidden = html.match(/<tr data-outcome="[^"]*" data-trigger="[^"]*" data-versions="[^"]*" hidden>/gu) ?? []
  assert.equal(hidden.length, 3, 'the three rows past the ten-row fold stay hidden until asked for')
})

test('the log region has a level filter and an expand control', () => {
  const html = renderDashboard(state())
  assert.match(html, /<select id="log-filter"[^>]*aria-describedby="log-hint"/u)
  assert.match(html, /<option value="problem">警告与错误<\/option>/u)
  assert.match(html, /<button id="log-more" type="button" aria-pressed="false">展开到 200 行<\/button>/u)
  assert.match(html, /<span class="dim" id="log-count" aria-live="polite"><\/span>/u)
})

test('a failed action has an inline home, not only a toast', () => {
  const html = renderDashboard(state())
  assert.match(html, /<div id="inline-error"[^>]*role="alert"[^>]*hidden><\/div>/u)
  assert.match(html, /const showError = \(message, hint\) => \{/u)
})

test('an update in flight gets a five-step bar that says which step it is on', () => {
  const html = renderDashboard(state({
    helper: { phase: 'installing', target: '0.3.1', from: '0.3.0', startedAt: 1794749258073 },
    operation: { phase: 'installing', target: '0.3.1', startedAt: 1794749258073 },
    check: { decision: 'update', reason: '0.3.1 is available', at: 1794749258073, candidate: { version: '0.3.1', tag: 'latest', ageMinutes: 12 } },
  }))
  assert.match(html, /<section class="progress run" id="progress" data-phase="installing" data-step="2" data-live="true"/u)
  assert.match(html, /<ol class="steps" role="progressbar"[^>]*aria-valuenow="2" aria-valuetext="安装"/u)
  // Step one is behind us, step two is the one running, the rest are still ahead.
  assert.match(html, /<li class="step done"><span class="step-k">1<\/span><span class="step-n">准备<\/span><\/li>/u)
  assert.match(html, /<li class="step active"><span class="step-k">2<\/span><span class="step-n">安装<\/span><\/li>/u)
  assert.match(html, /<li class="step todo"><span class="step-k">5<\/span><span class="step-n">完成<\/span><\/li>/u)
  assert.match(html, /npm 在替换安装目录/u)
  // Phase changes are announced; the per-second clock beside them is not.
  assert.match(html, /<span id="progress-text" aria-live="polite">/u)
})

test('the bar is only as precise as the helper: a failure claims no step', () => {
  const html = renderDashboard(state({
    helper: { phase: 'failed', target: '0.3.1', startedAt: 1794749258073, error: 'EBUSY: resource busy or locked', settled: true },
  }))
  assert.match(html, /<section class="progress bad" id="progress" data-phase="failed" data-step="0"/u)
  // No cell is marked as the one that broke, because the helper does not know.
  assert.doesNotMatch(html, /step failed/u)
  assert.match(html, /升级失败：EBUSY: resource busy or locked/u)
})

test('an idle page has no progress bar, and a settled one keeps it hidden', () => {
  assert.doesNotMatch(renderDashboard(state()), /id="progress"/u)
  const settled = renderDashboard(state({
    helper: { phase: 'succeeded', target: '0.3.0', settled: true },
    operation: { phase: 'succeeded', target: '0.3.0' },
  }))
  assert.doesNotMatch(settled, /id="progress"/u)
})

test('the bar polls itself through the restart instead of reporting it as an error', () => {
  const html = renderDashboard(state({ helper: { phase: 'stopping', target: '0.3.1', startedAt: 1794749258073 } }))
  assert.match(html, /const BOOT = "18552-1794750024375"|const BOOT = null/u)
  assert.match(html, /宿主正在重启，等它回来/u)
  assert.match(html, /location\.reload\(\)/u)
  assert.match(html, /setInterval\(poll, 2500\)/u)
})

test('release notes for a version follow the repository the packument names', () => {
  const html = renderDashboard(state({
    check: {
      decision: 'update',
      reason: '0.3.1 is available',
      checkedAt: 1794749258073,
      candidate: {
        version: '0.3.1',
        tag: 'latest',
        ageMinutes: 12,
        repository: { type: 'git', url: 'git+https://github.com/deepseek-ai/deepseek-harness.git' },
      },
    },
  }))
  assert.match(html, /新版本 <span class="mono" translate="no">0\.3\.1<\/span> 改了什么/u)
  assert.match(html, /href="https:\/\/github\.com\/deepseek-ai\/deepseek-harness\/releases\/tag\/dsh-v0\.3\.1"/u)
  assert.match(html, /target="_blank" rel="noreferrer noopener">看官网发行说明 ↗<\/a>/u)
  // The running version gets its own link inside the details drawer.
  assert.match(html, /发行说明<\/dt>[\s\S]*?releases\/tag\/dsh-v0\.3\.0/u)
  assert.match(html, /全部版本 ↗<\/a>/u)
})

test('a repository the page cannot vouch for falls back instead of becoming a link', () => {
  const html = renderDashboard(state({
    check: {
      decision: 'update',
      reason: '0.3.1 is available',
      checkedAt: 1794749258073,
      candidate: { version: '0.3.1', tag: 'latest', ageMinutes: 12, repository: { url: 'javascript:alert(1)' } },
    },
  }))
  assert.match(html, /href="https:\/\/github\.com\/deepseek-ai\/deepseek-harness\/releases\/tag\/dsh-v0\.3\.1"/u)
  assert.doesNotMatch(html, /javascript:/u)
})

test('an up-to-date page keeps the notes link in the drawer, not on the headline', () => {
  const html = renderDashboard(state())
  assert.doesNotMatch(html, /<p class="notes">/u)
  assert.match(html, /发行说明<\/dt>[\s\S]*?releases\/tag\/dsh-v0\.3\.0/u)
})

test('a desktop sync outcome gets a line that survives the reload it triggers', () => {
  const html = renderDashboard(state())
  assert.match(html, /<p class="sync-result" id="sync-result" role="status" aria-live="polite" hidden><\/p>/u)
  assert.match(html, /const SYNC_KEY = 'dsh-auto-update:sync-result';/u)
  assert.match(html, /rememberSyncResult\(line\.kind, line\.text\)/u)
  // The old handler reloaded 1.5 s after posting, which is what erased the toast.
  assert.doesNotMatch(html, /location\.reload\(\), 1500/u)
  // Only a build that changed the payload reloads; an answered sync stays put.
  assert.match(html, /if \(r\.status === 'packaged' \|\| r\.status === 'version-synced'\) \{/u)
  // A repackage takes minutes: the request must outlive the 20 s default.
  assert.match(html, /await post\('\/api\/v1\/desktop', \{\}, 30 \* 60 \* 1000\)/u)
})

test('a queued desktop sync says it is queued, not that nothing happened', () => {
  const html = renderDashboard(state())
  assert.match(html, /if \(r\.deferred === true\) \{/u)
  assert.match(html, /同步已排队。DSH Desktop 正在运行/u)
  assert.match(html, /桌面端已是最新，不需要同步/u)
})

