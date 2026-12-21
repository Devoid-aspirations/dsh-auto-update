/**
 * The status dashboard, rendered as one self-contained HTML document.
 *
 * Deliberately build-free: a plugin that can only be looked at after a
 * bundler run is a plugin nobody looks at, and this page's whole job is to
 * answer "what version am I on, what is available, and what happened last
 * time" without a toolchain in the loop. It talks to the same JSON endpoints
 * the agent tool reads.
 *
 * The information architecture is deliberately shallow: the page opens with
 * three lines — when it last looked, what it found, and whether anything is
 * waiting on the reader — and everything else (version numbers, the helper's
 * verdict, desktop drift, the compatibility scan) folds into "more details".
 * History and the log are filterable rather than dumped in full.
 *
 * Accessibility and interaction rules follow the Vercel Web Interface
 * Guidelines: every control is labelled, asynchronous results are announced,
 * focus is visible, numbers and dates go through `Intl`, and long content is
 * allowed to shrink instead of pushing the layout open.
 * @module dsh-auto-update/dashboard
 */

import { BASE_PATH } from './protocol.js'

const numberFormat = new Intl.NumberFormat('zh-CN')
const byteFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const stampFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })

/** How many history rows and log lines the page shows before folding. */
const HISTORY_FOLD = 10
const LOG_LINES = 50
const LOG_LINES_EXPANDED = 200

/**
 * Escape text for HTML interpolation.
 * @param {unknown} value - the value.
 * @returns {string} the escaped text.
 */
function esc(value) {
  return String(value ?? '')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}

/**
 * Render a byte count the way a human reads it.
 * @param {unknown} value - bytes.
 * @returns {string} a grouped, unit-suffixed figure, or an em dash.
 */
function fmtBytes(value) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${numberFormat.format(bytes)}\u00A0B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes
  let unit = -1
  do {
    size /= 1024
    unit += 1
  } while (size >= 1024 && unit < units.length - 1)
  return `${byteFormat.format(size)}\u00A0${units[unit]}`
}

/**
 * Render a timestamp as a `<time>` element the browser can re-localise.
 *
 * The server renders its own zone so the page reads correctly without
 * JavaScript; the client rewrites every `time[data-ts]` into the viewer's
 * locale, which is the only zone that is actually correct for the reader.
 * @param {unknown} value - epoch milliseconds.
 * @returns {string} the inline markup, or an em dash.
 */
function timeTag(value) {
  const at = Number(value)
  if (!Number.isFinite(at) || at <= 0) return '—'
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return '—'
  return `<time datetime="${date.toISOString()}" data-ts>${esc(stampFormat.format(date))}</time>`
}

/**
 * Render one definition-list entry.
 * @param {string} term - the label.
 * @param {string} value - already-escaped markup for the value.
 * @returns {string} the entry.
 */
function fact(term, value) {
  return `<div><dt>${esc(term)}</dt><dd>${value}</dd></div>`
}

/**
 * Decide the three-line summary the page opens with.
 * @param {object} state - the status document.
 * @returns {{tone: string, label: string, sentence: string, needs: string[][]}} the summary.
 */
function summarise(state) {
  const decision = state?.check?.decision ?? 'unknown'
  const reason = state?.check?.reason ?? ''
  const candidate = state?.check?.candidate ?? null
  const candidateVersion = candidate?.version ?? null
  const helper = state?.helper ?? null
  const desktop = state?.desktop ?? null
  const blocked = state?.check?.compatibility?.blocked === true
  const autoApply = state?.config?.autoApply !== false
  const live = new Set(['pending', 'starting', 'installing', 'verifying', 'restarting'])
  const helperLive = helper !== null && helper.settled !== true && live.has(helper.phase ?? '')
  const age = candidate?.ageMinutes === null || candidate?.ageMinutes === undefined
    ? ''
    : ` · 发布 ${numberFormat.format(Math.round(candidate.ageMinutes))} 分钟前`
  const channel = state?.channel === 'stable' || state?.channel === undefined ? 'latest' : state.channel

  /** @type {{tone: string, label: string, sentence: string, needs: string[][]}} */
  const out = { tone: 'dim', label: decision, sentence: esc(reason), needs: [['不需要', '暂时没有要你处理的事。', 'ok']] }

  if (blocked) {
    out.tone = 'bad'
    out.label = '被闸门拦下'
    out.sentence = `<strong translate="no">${esc(candidateVersion ?? '')}</strong> 已发布，但兼容性预检判定装上会坏，所以没有装。`
    out.needs = [['是', '把依赖「目标版本已不再提供」的客户端插件更新到兼容版本；确实要装，可在 profile 里临时设 <code>compatibilityGate: warn</code>。', 'bad']]
  } else if (helperLive) {
    out.tone = 'warn'
    out.label = '正在安装'
    out.sentence = `正在装 <strong translate="no">${esc(helper.target ?? '')}</strong>，装完会重启 harness —— 那一刻本页会断开。`
    out.needs = [['不需要', '等它跑完，重启后刷新本页就能看到结果。', 'warn']]
  } else if (decision === 'update') {
    out.tone = 'warn'
    out.label = '有新版本'
    out.sentence = `<strong translate="no">${esc(candidateVersion ?? '')}</strong> 可用（${esc(channel)} 通道${esc(age)}）。`
    out.needs = autoApply
      ? [['不需要', '空闲 90 秒后会自己装、自己重启；想马上动手就点「立即更新」。', 'warn']]
      : [['是', '自动安装已关闭：点「立即更新」，或在 profile 里打开 <code>autoApply</code>。', 'warn']]
  } else if (decision === 'up-to-date') {
    out.tone = 'ok'
    out.label = '一切就绪'
    out.sentence = `正在运行 <strong class="mono" translate="no">${esc(state?.runningVersion ?? 'unknown')}</strong>，已经是 ${esc(channel)} 通道的最新版。`
    out.needs = [['不需要', '空闲时它会自己查、自己装；想不等这 30 分钟就点「立即检查」。', 'ok']]
  } else if (decision === 'registry-unreachable') {
    out.tone = 'warn'
    out.label = '连不上 registry'
    out.sentence = '这一次没有拿到判定结果，下一次检查会自动重试。'
    out.needs = [['暂时不需要', '连续失败再去看日志里的 registry 行。', 'warn']]
  } else if (decision === 'held') {
    out.tone = 'dim'
    out.label = '已锁定版本'
    out.sentence = `<code class="mono" translate="no">holdVersion</code> 把目标版本钉住了，符合条件的更新会被跳过。`
    out.needs = [['不需要', '要解除就在 profile 里去掉 <code>holdVersion</code>。', 'dim']]
  } else if (decision === 'too-fresh') {
    out.tone = 'dim'
    out.label = '版本太新，先等等'
    out.sentence = `新版本还没过最小发布年龄（<code class="mono" translate="no">minReleaseAgeMinutes</code>），到点后才会装。`
    out.needs = [['不需要', '等一会儿它会自己重试。', 'dim']]
  } else if (decision === 'unknown' || decision === 'busy') {
    out.tone = 'dim'
    out.label = '还没有判定'
    out.sentence = '已经排好检查，结果出来前这里保持这个样子。'
    out.needs = [['不需要', '等一次检查跑完，或点「立即检查」。', 'dim']]
  }

  if (desktop !== null && desktop.mode !== 'off' && desktop.stale === true) {
    out.needs.push(['是', '桌面端分发件与项目不一致：先退出 DSH Desktop，再点「同步桌面端」重新打包。', 'warn'])
  }

  return out
}

/**
 * Which of the five steps an update is on.
 *
 * The helper's phases are the truth; the five steps are only a reading of them.
 * A phase can be several steps at once (installing and installed are the same
 * step), so the map is explicit rather than a calculation.
 */
const PROGRESS_STEPS = ['准备', '安装', '重启', '验证', '完成']

const PROGRESS_BY_PHASE = {
  starting: 1,
  installing: 2,
  installed: 2,
  stopping: 3,
  verifying: 4,
  'desktop-syncing': 5,
  'rolling-back': 2,
  succeeded: 5,
  deferred: 3,
  failed: 0,
  'rolled-back': 0,
}

/**
 * Describe the progress bar for the current (or last) update.
 *
 * Returns null when there is nothing worth a bar: no helper record at all, or a
 * record that succeeded and has since settled into the ordinary idle state.
 *
 * @param {object} state - the status document.
 * @returns {{step: number, tone: string, live: boolean, target: string|null, startedAt: number|null, note: string, phase: string}|null} the bar.
 */
export function progressOf(state) {
  const helper = state?.helper ?? null
  const operation = state?.operation ?? null
  const phase = helper?.phase ?? operation?.phase ?? null
  if (phase === null || phase === undefined) return null

  const step = PROGRESS_BY_PHASE[phase]
  if (step === undefined) return null

  const live = ['starting', 'installing', 'installed', 'stopping', 'verifying', 'desktop-syncing', 'rolling-back'].includes(phase)
  const tone = phase === 'failed' || phase === 'rolled-back'
    ? 'bad'
    : phase === 'deferred'
      ? 'warn'
      : live
        ? 'run'
        : 'ok'
  // A settled success is the ordinary page; the history table already records it.
  if (!live && tone === 'ok') return null

  const target = helper?.target ?? operation?.target ?? null
  const startedAt = helper?.startedAt ?? operation?.startedAt ?? null
  const detail = helper?.error ?? helper?.detail ?? operation?.detail ?? null

  const note = phase === 'starting'
    ? `正在准备安装 <strong translate="no">${esc(target ?? '')}</strong>，更新助手已启动。`
    : phase === 'installing'
      ? `正在安装 <strong translate="no">${esc(target ?? '')}</strong>：npm 在替换安装目录，通常 1–3 分钟。`
      : phase === 'installed'
        ? '安装完成，正准备重启宿主。'
        : phase === 'stopping'
          ? '宿主正在退出，本页马上会断开几秒，然后自己回来。'
          : phase === 'rolling-back'
            ? '新版本没能通过验证，正在装回旧版本。'
            : phase === 'verifying'
              ? '新版本已启动，正在验证它能正常应答。'
              : phase === 'desktop-syncing'
                ? '升级成功，正在同步桌面端分发件。'
                : phase === 'deferred'
                  ? `已经装好，但要等下一次重启才生效${detail === null ? '。' : `：${esc(detail)}`}`
                  : phase === 'succeeded'
                    ? '完成。'
                    : `升级失败${detail === null ? '。' : `：${esc(detail)}`}`

  return { step, tone, live, target, startedAt, note, phase }
}

/**
 * Render the progress bar.
 *
 * The current step is the only thing that moves; the bar never pretends to know
 * how far npm has got inside a step, so the block fills up in five discrete
 * jumps and the word beside it says which one it is on.
 *
 * @param {ReturnType<typeof progressOf>} progress - the bar, or null.
 * @returns {string} the markup, or an empty string.
 */
function progressHtml(progress) {
  if (progress === null) return ''
  const current = Math.max(progress.step, 1)
  const label = progress.step === 0 ? '中断' : PROGRESS_STEPS[current - 1]
  const steps = PROGRESS_STEPS.map((name, index) => {
    const position = index + 1
    // A failure does not get to claim a step: the helper does not know which one
    // it was on, and colouring "准备" red would be a confident lie about a run
    // that died in npm. The bar turns red, the note says why, and no cell moves.
    const state = progress.step === 0
      ? 'todo'
      : position < progress.step
        ? 'done'
        : position === progress.step
          ? (progress.tone === 'bad' ? 'failed' : 'active')
          : 'todo'
    return `<li class="step ${state}"><span class="step-k">${position}</span><span class="step-n">${esc(name)}</span></li>`
  }).join('')

  return `<section class="progress ${esc(progress.tone)}" id="progress" data-phase="${esc(progress.phase)}" data-step="${progress.step}" data-live="${progress.live ? 'true' : 'false'}" data-started-at="${progress.startedAt === null ? '' : esc(progress.startedAt)}">
      <ol class="steps" role="progressbar" aria-label="升级进度" aria-valuemin="1" aria-valuemax="5" aria-valuenow="${current}" aria-valuetext="${esc(label)}">${steps}</ol>
      <p class="progress-note"><span id="progress-text" aria-live="polite">${progress.note}</span><span class="progress-elapsed dim" id="progress-elapsed"></span></p>
    </section>`
}

/**
 * Where the release notes for a version live.
 *
 * The packument names the repository, so the link follows the data rather than a
 * constant — but only its GitHub form is understood, and anything else (an empty
 * field, a git+ssh URL, a `javascript:` string a packument could smuggle in)
 * falls back to the harness monorepo. A link to the wrong page is a small lie; a
 * link to an arbitrary URL is a hole.
 *
 * @param {string | null} version - the version whose notes are wanted.
 * @param {object | string | null} repository - `repository` from the packument.
 * @param {string} packageName - the package the version belongs to.
 * @returns {string} an absolute https URL.
 */
export function releaseUrl(version, repository, packageName) {
  const repo = releaseRepo(repository)
  if (typeof version !== 'string' || version === '') return `https://github.com/${repo}/releases`
  // This monorepo tags releases per package (`dsh-v0.2.2-rc.3`); a standalone
  // package would tag `v0.2.2`. Both redirect nowhere if the guess is wrong only
  // when the repository is wrong, which is why the repository is what we parse.
  const prefix = packageName === '@deepseek-ai/dsh' ? 'dsh-v' : 'v'
  return `https://github.com/${repo}/releases/tag/${prefix}${version}`
}

function releaseRepo(repository) {
  const raw = typeof repository === 'string' ? repository : repository?.url
  const fallback = 'deepseek-ai/deepseek-harness'
  if (typeof raw !== 'string') return fallback
  const match = raw.match(/github\.com[:/]+([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/u)
  if (match === null) return fallback
  return `${match[1]}/${match[2].replace(/\.git$/u, '')}`
}

/**
 * Render one release-notes anchor.
 * @param {string} url - absolute https URL.
 * @param {string} label - HTML for the link text (already escaped by the caller).
 * @returns {string} the anchor markup.
 */
function notesLink(url, label) {
  return `<a class="notes-link" href="${esc(url)}" target="_blank" rel="noreferrer noopener">${label} ↗</a>`
}

/**
 * Render the dashboard.
 * @param {object} state - the status document served by the JSON endpoint.
 * @returns {string} the complete HTML document.
 */
export function renderDashboard(state) {
  const summary = summarise(state)
  const progress = progressOf(state)
  const decision = state?.check?.decision ?? 'unknown'
  const reason = state?.check?.reason ?? ''
  const candidate = state?.check?.candidate ?? null
  const helper = state?.helper ?? null
  const history = Array.isArray(state?.history) ? state.history : []
  const deferral = state?.deferral ?? null
  const desktop = state?.desktop ?? null
  const desktopSync = state?.desktopSync ?? null
  const probe = state?.check?.compatibility ?? null
  const zip = desktop === null || desktop.mode === 'off' || desktop.zip === null || desktop.zip === undefined
    ? ''
    : ` · 分发 zip ${desktop.zip.valid === true ? '完整' : (desktop.zip.bytes === null ? '缺失' : `不完整 ${fmtBytes(desktop.zip.bytes)}`)}`

  const needsHtml = summary.needs
    .map(([verb, detail, tone]) => `<li><strong class="${esc(tone)}">${esc(verb)}</strong> — ${detail}</li>`)
    .join('')

  const packageName = state?.package ?? '@deepseek-ai/dsh'
  const repository = state?.check?.candidate?.repository ?? null
  const releasesBase = `https://github.com/${releaseRepo(repository)}/releases`
  // Only worth a line of its own while there is a decision to make: "what does
  // the new one change?" is the question that precedes pressing 更新.
  const candidateNotes = decision === 'update' && candidate !== null && typeof candidate.version === 'string'
    ? `<p class="notes">新版本 <span class="mono" translate="no">${esc(candidate.version)}</span> 改了什么：${notesLink(releaseUrl(candidate.version, repository, packageName), '看官网发行说明')}</p>`
    : ''

  const details = [
    fact('运行中', `<span class="mono" translate="no">${esc(state?.runningVersion ?? 'unknown')}</span>`),
    fact('磁盘上', `<span class="mono" translate="no">${esc(state?.installedVersion ?? 'unknown')}</span>`),
    fact('频道', `<span class="mono" translate="no">${esc(state?.channel ?? 'stable')}</span>${state?.channelOverride === null || state?.channelOverride === undefined ? '（配置里的值）' : '（面板里选过）'}`),
    fact('宿主', `<span class="mono" translate="no">${esc(state?.supervisor ?? 'unsupervised')}</span> · 重启方式 <span class="mono" translate="no">${esc(state?.restartMode ?? 'auto')}</span>`),
    fact('候选', candidate === null
      ? '—'
      : `<span class="mono" translate="no">${esc(candidate.version)}</span>${candidate.tag === null || candidate.tag === undefined ? '' : `（<span class="mono" translate="no">${esc(candidate.tag)}</span>）`}${candidate.ageMinutes === null || candidate.ageMinutes === undefined ? '' : ` · 发布 ${esc(numberFormat.format(Math.round(candidate.ageMinutes)))} 分钟前`}`),
    fact('上次检查', `${timeTag(state?.check?.checkedAt ?? state?.check?.at)} · <span class="mono" translate="no">${esc(decision)}</span>`),
    fact('发行说明', `${notesLink(releaseUrl(state?.runningVersion, repository, packageName), '运行中的这一版')} · ${notesLink(releasesBase, '全部版本')}`),
  ].join('')

  const historyRows = history.length === 0
    ? '<tr><td colspan="5" class="dim">还没有更新记录 / no updates recorded yet</td></tr>'
    : history
      .slice()
      .reverse()
      .map((row, index) => {
        const from = esc(row.from)
        const to = esc(row.to)
        const outcome = esc(row.outcome ?? '')
        const trigger = esc(row.trigger ?? '')
        return `<tr data-outcome="${outcome}" data-trigger="${trigger}" data-versions="${from} ${to}"${index >= HISTORY_FOLD ? ' hidden' : ''}><td class="num">${timeTag(row.at)}</td><td translate="no">${from} → ${to}</td><td>${outcome}</td><td>${esc(row.detail ?? '')}</td><td class="dim">${trigger}</td></tr>`
      })
      .join('')
  const historyOutcomes = [...new Set(history.map((row) => String(row.outcome ?? '')).filter((value) => value !== ''))].sort()
  const historyTriggers = [...new Set(history.map((row) => String(row.trigger ?? '')).filter((value) => value !== ''))].sort()
  const lastSuccess = history.slice().reverse().find((row) => row.outcome === 'succeeded') ?? null
  const lastSuccessSuffix = lastSuccess === null ? '' : ` · 上次成功 ${timeTag(lastSuccess.at)}`

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0d1117">
<title>DSH 自动更新 / Auto update</title>
<style>
  :root {
    color-scheme: dark;
    --paper: #e8e1cb; --paper-deep: #ddd3b6; --ink: #1c2428; --ink-soft: #333c3a;
    --rule: #b9af95; --mute: #5c5a4a; --red: #a52a3a;
    --serif: Georgia, "Songti SC", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif;
    --sans: -apple-system, "Segoe UI", "Microsoft YaHei", Roboto, sans-serif;
    --mono: ui-monospace, SFMono-Regular, "Cascadia Mono", Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 56px 20px 72px; background: #0d1117; color: var(--ink);
         font: 14px/1.6 var(--sans); }
  main { max-width: 820px; margin: 0 auto; scroll-margin-top: 16px; }
  .mono { font-family: var(--mono); }
  .skip { position: absolute; left: -9999px; }
  .skip:focus { left: 12px; top: 12px; z-index: 10; background: var(--paper); color: var(--ink);
                padding: 8px 12px; text-decoration: none; border: 1px solid var(--ink); }

  /* The sheet: a kraft maintenance tag hung on a wire. The wire and the punched
     hole are drawn, not images, so the page stays a single self-contained file. */
  .status { position: relative; color: var(--ink); border-radius: 3px;
            padding: 34px 30px 30px;
            background:
              radial-gradient(120% 90% at 18% 0%, rgba(255, 255, 255, .5), rgba(255, 255, 255, 0) 62%),
              repeating-linear-gradient(0deg, rgba(0, 0, 0, .022) 0 1px, transparent 1px 3px),
              var(--paper);
            box-shadow: 0 26px 44px -26px rgba(0, 0, 0, .8), 0 0 0 1px rgba(0, 0, 0, .18),
                        0 1px 0 rgba(255, 255, 255, .55) inset; }
  .status::before { content: ""; position: absolute; left: 50%; top: -34px; width: 1px; height: 34px;
                    background: #3a4046; transform: translateX(-50%); }
  .status::after { content: ""; position: absolute; left: 50%; top: -14px; width: 24px; height: 24px;
                   transform: translateX(-50%); border-radius: 50%;
                   background: radial-gradient(circle at 50% 50%, #0d1117 0 7px, rgba(0, 0, 0, .35) 7px 9px, var(--paper) 9px 100%);
                   box-shadow: 0 1px 2px rgba(0, 0, 0, .55); }
  .tag-title { margin: 0 0 6px; padding-right: 96px; font: 600 25px/1.25 var(--serif);
               letter-spacing: .01em; text-wrap: balance; }
  .tag-note { margin: 0; font: 11.5px/1.5 var(--mono); color: var(--mute); overflow-wrap: anywhere; }

  /* The verdict is rubber-stamped on, and it reads as a stamp: rotated, inked,
     slightly translucent, multiplied into the paper. */
  .chip { position: absolute; top: 22px; right: 26px; display: inline-block;
          padding: 5px 13px; border: 2.5px solid var(--red); border-radius: 3px;
          color: var(--red); font: 800 16px/1.2 var(--sans); letter-spacing: .1em;
          transform: rotate(-7deg); mix-blend-mode: multiply; opacity: .9; }
  .chip.ok, .chip.warn, .chip.bad { color: var(--red); border-color: var(--red); }

  .perf { border: 0; border-top: 1px dashed var(--rule); margin: 22px 0 18px; }
  .ver-k { margin: 0; font: 11.5px/1.4 var(--sans); letter-spacing: .14em; color: var(--mute); }
  .ver { margin: 2px 0 14px; font: 600 44px/1.05 var(--serif); font-variant-numeric: tabular-nums;
         letter-spacing: -.01em; overflow-wrap: anywhere; }
  .headline { margin: 0 0 20px; max-width: 62ch; font-size: 15px; line-height: 1.75; }

  .facts { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
  .facts > div { padding: 12px 18px 12px 0; border-bottom: 1px dotted var(--rule); min-width: 0; }
  .facts > div:nth-child(2n) { padding-left: 18px; border-left: 1px dotted var(--rule); }
  .facts dt { margin-bottom: 5px; font-size: 11.5px; letter-spacing: .1em; color: var(--mute); }
  .facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: 14px; }
  .facts > .span2 { grid-column: 1 / -1; padding-left: 0; border-left: 0; }
  .needs { margin: 0; padding: 0; list-style: none; }
  .needs li { margin: 2px 0; }
  .notes { margin: 14px 0 0; font-size: 13.5px; }
  .notes-link { color: var(--ink); text-decoration: underline; text-decoration-thickness: 1px;
                text-underline-offset: 3px; text-decoration-color: var(--rule); }
  .notes-link:hover { text-decoration-color: var(--red); }
  .notes-link:focus-visible { outline: 2px solid var(--red); outline-offset: 2px; }

  .more { margin-top: 18px; border-top: 1px dashed var(--rule); padding-top: 12px; }
  .more summary { cursor: pointer; font: 11.5px/1.6 var(--mono); letter-spacing: .04em; color: var(--mute); }
  .more summary:hover { color: var(--ink); }
  .more .facts { margin-top: 14px; }

  .ok { color: #1f6b4a; } .warn { color: #7a5500; } .bad { color: #a3252f; } .dim { color: var(--mute); }

  /* Signature line: who did the work, and when it last succeeded. */
  .who { margin: 20px 0 0; padding-top: 14px; border-top: 1px dotted var(--rule);
         font-size: 12.5px; color: var(--mute); }
  .who .sig { color: var(--ink-soft); border-bottom: 1px solid var(--rule); padding: 0 6px 1px; }

  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 16px 0; }
  .row > * { min-width: 0; }
  button { background: transparent; color: var(--ink); border: 1px solid var(--ink); border-radius: 2px;
           padding: 8px 14px; cursor: pointer; font-size: 13px;
           touch-action: manipulation; -webkit-tap-highlight-color: rgba(178, 58, 72, .14); }
  button:hover { background: rgba(28, 36, 40, .09); }
  button.primary { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  button.primary:hover { background: var(--ink-soft); }
  button:disabled { opacity: .45; cursor: not-allowed; }
  select, input[type="search"] { color-scheme: light; background: rgba(255, 255, 255, .5); color: var(--ink);
           border: 1px solid var(--rule); border-radius: 2px; padding: 7px 11px; font-size: 13px;
           touch-action: manipulation; -webkit-tap-highlight-color: rgba(178, 58, 72, .14); }
  select { cursor: pointer; }
  select:hover, input[type="search"]:hover { background: rgba(255, 255, 255, .72); }
  input[type="search"] { min-width: 120px; font-family: var(--mono); }
  button:focus-visible, select:focus-visible, input:focus-visible, .skip:focus-visible,
  summary:focus-visible, #log:focus-visible { outline: 2px solid var(--red); outline-offset: 2px; }
  .hint { flex: 1 1 240px; overflow-wrap: anywhere; font-size: 12.5px; }

  h2 { margin: 26px 0 12px; text-wrap: balance; font: 600 11.5px/1.4 var(--mono); letter-spacing: .18em;
       color: var(--mute); text-transform: uppercase; }
  .panel { padding: 0; }
  .filters { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; font-size: 13px; }
  .filters label { color: var(--mute); }
  .scroll-x { overflow-x: auto; }
  .scroll-x table { min-width: 620px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px 8px 0; vertical-align: top; }
  th { font-size: 11.5px; letter-spacing: .1em; color: var(--mute); font-weight: 600;
       border-bottom: 1px solid var(--rule); }
  td { border-bottom: 1px dotted var(--rule); }
  td.num { font-family: var(--mono); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }

  .alert { margin: 12px 0 0; padding: 10px 12px; font-size: 13px; color: #7d2a35;
           background: rgba(178, 58, 72, .1); border: 1px solid rgba(178, 58, 72, .55); }
  .alert[hidden] { display: none; }
  pre { margin: 0; padding: 12px; max-height: 320px; overflow: auto; overscroll-behavior: contain;
        overflow-wrap: anywhere; font: 12px/1.7 var(--mono); color: var(--ink);
        background: #dfd7bd; border: 1px solid var(--rule); }
  .toast { display: inline-flex; align-items: center; min-height: 20px; margin-left: 4px; font-size: 12.5px; }
  /* The toast lives 8 s and the old reload cut it to 1.1 s; the outcome of a
     sync that can take minutes gets a line of its own that outlives the
     reload the page performs to show the new build. */
  .sync-result { margin: 0 0 14px; padding: 9px 12px; font-size: 13px; line-height: 1.65;
                 border: 1px solid var(--rule); background: #efe9d6; }
  .sync-result[hidden] { display: none; }
  .sync-result.ok { border-color: rgba(31, 122, 92, .55); background: rgba(31, 122, 92, .08); }
  .sync-result.warn { border-color: rgba(150, 105, 20, .6); background: rgba(190, 140, 30, .1); }
  .sync-result.bad { border-color: rgba(178, 58, 72, .55); background: rgba(178, 58, 72, .08); }
  code { padding: 1px 5px; font: 12px/1.5 var(--mono); background: rgba(28, 36, 40, .09); }

  /* The bar fills one step at a time and never pretends to know npm's insides. */
  .progress { margin: 14px 0 0; padding: 12px 14px 11px; border: 1px solid var(--rule);
              background: #efe9d6; }
  .progress .steps { display: flex; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .step { flex: 1 1 0; display: flex; align-items: center; gap: 6px; min-width: 0;
          padding: 5px 7px; border: 1px solid var(--rule); color: var(--mute);
          font-size: 12px; letter-spacing: .02em; white-space: nowrap; overflow: hidden; }
  .step-k { font: 11px/1 var(--mono); opacity: .7; }
  .step-n { overflow: hidden; text-overflow: ellipsis; }
  .step.done { border-color: var(--ink); color: var(--ink); background: rgba(28, 36, 40, .06); }
  .step.active { border-color: var(--ink); color: #f3eede; background: var(--ink); }
  .step.active .step-k { opacity: .95; }
  .step.failed { border-color: var(--bad); color: var(--bad); background: rgba(178, 58, 72, .1); }
  .progress.bad .step { border-color: rgba(178, 58, 72, .45); color: rgba(178, 58, 72, .85); }
  .progress.bad .step-k { opacity: .55; }
  .progress-note { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline;
                   margin: 9px 0 0; font-size: 13px; line-height: 1.55; }
  .progress-elapsed { font-family: var(--mono); font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .progress-elapsed:empty { display: none; }
  .progress.bad { border-color: rgba(178, 58, 72, .55); background: rgba(178, 58, 72, .07); }
  .progress.warn { border-color: rgba(150, 105, 20, .5); }
  .progress.waiting .step.active { animation: waiting 1.4s ease-in-out infinite; }
  @keyframes waiting { 50% { opacity: .62; } }
  @media (prefers-reduced-motion: reduce) { .progress.waiting .step.active { animation: none; } }

  @media (max-width: 640px) {
    body { padding: 40px 12px 56px; }
    .status { padding: 28px 18px 24px; }
    .tag-title { padding-right: 0; font-size: 21px; }
    .chip { position: static; display: inline-block; margin: 0 0 12px; transform: rotate(-5deg);
           font-size: 14px; }
    .ver { font-size: 34px; }
    .facts { grid-template-columns: 1fr; }
    .facts > div:nth-child(2n) { padding-left: 0; border-left: 0; }
    .step { padding: 4px 5px; font-size: 11.5px; }
    .step-k { display: none; }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
</head>
<body>
<a class="skip" href="#main">跳到主要内容 / Skip to content</a>
<main id="main">
  <section class="status" aria-labelledby="status-heading">
    <h1 class="tag-title" id="status-heading">设备检修标签</h1>
    <p class="tag-note"><code translate="no">${esc(state?.package ?? '@deepseek-ai/dsh')}</code> 的自动更新 · 只读本机状态文件与 npm registry</p>
    <span class="chip ${esc(summary.tone)}">${esc(summary.label)}</span>

    <hr class="perf">
    <p class="ver-k">当前装载版本</p>
    <p class="ver" translate="no">${esc(state?.runningVersion ?? 'unknown')}</p>
    <p class="headline">${summary.sentence}</p>
    ${progressHtml(progress)}

    <dl class="facts">
      ${fact('上次检查', `${timeTag(state?.check?.checkedAt ?? state?.check?.at)} · <span class="mono" translate="no">${esc(decision)}</span> · 触发 <span class="mono" translate="no">${esc(state?.check?.trigger ?? '—')}</span>`)}
      ${fact('结果', esc(reason) || '—')}
      <div class="span2"><dt>需要你动手</dt><dd><ul class="needs">${needsHtml}</ul></dd></div>
    </dl>
    ${candidateNotes}
    <details class="more">
      <summary>更多细节 / Details</summary>
      <dl class="facts">${details}</dl>
      ${deferral ? `<div class="warn" style="margin-top:10px">因等待空闲已推迟：${esc(deferral.reason ?? '')}（自 ${timeTag(deferral.detectedAt)} 起，最迟 ${timeTag(deferral.deadline)} 执行）</div>` : ''}
      ${probe?.blocked === true
        ? `<div class="bad" style="margin-top:10px"><strong>兼容性闸门已拦截</strong>：${esc(probe.detail)}<br><span class="dim">这些插件依赖目标版本已移除的包，装上就会加载失败。先把它们更新到兼容版本；确实要强行升级，可在 profile 里设 <code>compatibilityGate: warn</code>。</span></div>`
        : probe?.detail
          ? `<div class="dim" style="margin-top:10px">兼容性预检：${esc(probe.detail)}</div>`
          : ''}
      ${helper
        ? helper.supersededBy === undefined || helper.supersededBy === null
          ? `<div style="margin-top:10px">更新助手：<strong>${esc(helper.phase)}</strong> ${esc(helper.detail ?? helper.error ?? '')}</div>`
          : `<div class="dim" style="margin-top:10px">更新助手：上一次 <strong>${esc(helper.phase)}</strong> 已被取代 —— <strong translate="no">${esc(helper.supersededBy)}</strong> 正在运行（原始记录：${esc(helper.error ?? helper.detail ?? '')}）<br>这条只是历史：目标版本已经跑起来了，失败的是当时那段等待接管的验证窗口。</div>`
        : ''}
      ${desktop === null || desktop.mode === 'off'
        ? ''
        : `<div class="${desktop.stale === true ? 'warn' : 'dim'}" style="margin-top:10px">桌面端（dsh-desktop）：项目 ${esc(desktop.projectVersion ?? '—')} · 打包产物 ${esc(desktop.packagedVersion ?? '未打包')}${desktop.payload === null || desktop.payload === undefined ? '' : `（${esc(desktop.payload)} / ${esc(desktop.payloadLayout ?? '?')}）`}${zip} · 判定 <strong>${esc(desktop.action)}</strong>（${esc(desktop.reason ?? '')}）</div>${desktop === null || !Array.isArray(desktop.drift) || desktop.drift.length === 0 ? '' : `<div class="bad" style="margin-top:4px">打包产物与项目不一致：${esc(desktop.drift.join('、'))}</div>`}`}
      ${desktopSync === null
        ? ''
        : `<div class="${desktopSync.status === 'failed' || desktopSync.status === 'packaged-no-zip' ? 'bad' : 'dim'}" style="margin-top:4px">最近一次桌面端同步：<strong>${esc(desktopSync.status)}</strong> ${esc(desktopSync.detail ?? '')}${desktopSync.error === null || desktopSync.error === undefined ? '' : ` — ${esc(desktopSync.error)}`}</div>`}
      ${state?.profilePlugins && state.profilePlugins.updatable > 0
        ? `<div class="dim" style="margin-top:10px">插件市场报告：${esc(state.profilePlugins.updatable)} / ${esc(state.profilePlugins.checked)} 个已装插件有更新（本插件不代为安装）</div>`
        : ''}
    </details>
    <p class="who">检修人 <span class="sig">auto-update 自动执行</span>${lastSuccessSuffix}</p>

    <div class="row">
    <button id="check" type="button">立即检查 / Check Now</button>
    <button id="apply" class="primary" type="button">立即更新 / Update Now</button>
    <button id="desktop" type="button">同步桌面端 / Sync Desktop</button>
    <button id="reload" type="button">刷新 / Refresh</button>
    <span class="toast" id="toast" role="status" aria-live="polite" aria-atomic="true"></span>
  </div>
  <div id="inline-error" class="alert bad" role="alert" tabindex="-1" hidden></div>
  <p class="sync-result" id="sync-result" role="status" aria-live="polite" hidden></p>

  <div class="row">
    <label class="dim" for="channel">频道 / Channel</label>
    <select id="channel" name="channel" aria-describedby="channel-hint" title="选择接受哪条发布线：latest 只收正式版，next 也收预发布">
      ${[['stable', 'latest（只收正式版）'], ['next', 'next（含预发布）'], ['alpha', 'alpha（含内部版）']]
        .map(([value, label]) => `<option value="${esc(value)}" translate="no"${state?.channel === value ? ' selected' : ''}>${esc(label)}</option>`)
        .join('')}
    </select>
    <span class="dim hint" id="channel-hint">切换后约 20 秒内重新检查；这个选择会记住，重启后仍然生效（除非 profile 里的 <code translate="no">channel</code> 被改过）。</span>
  </div>

  <hr class="perf">
    <h2 id="history-heading">升级记录 / History</h2>
  <div class="panel">
    <div class="filters" role="group" aria-label="筛选升级记录">
      <label for="f-outcome">结果</label>
      <select id="f-outcome" name="outcome"><option value="">全部</option>${historyOutcomes.map((value) => `<option value="${esc(value)}" translate="no">${esc(value)}</option>`).join('')}</select>
      <label for="f-trigger">触发</label>
      <select id="f-trigger" name="trigger"><option value="">全部</option>${historyTriggers.map((value) => `<option value="${esc(value)}" translate="no">${esc(value)}</option>`).join('')}</select>
      <label for="f-version">版本</label>
      <input id="f-version" name="version" type="search" placeholder="0.2.1…" autocomplete="off" spellcheck="false">
      <button id="f-all" type="button" aria-pressed="false">显示全部</button>
      <span class="dim" id="f-count" aria-live="polite"></span>
    </div>
    <div class="scroll-x">
      <table>
        <thead><tr><th scope="col">时间</th><th scope="col">版本</th><th scope="col">结果</th><th scope="col">说明</th><th scope="col">触发</th></tr></thead>
        <tbody id="history-body">${historyRows}</tbody>
      </table>
    </div>
  </div>

  <h2 id="log-heading">日志 / Log</h2>
  <div class="panel">
    <div class="row" style="margin-top:0">
      <label class="dim" for="log-filter">只看</label>
      <select id="log-filter" name="log" aria-describedby="log-hint">
        <option value="">全部</option>
        <option value="check">检查</option>
        <option value="update">更新</option>
        <option value="desktop">桌面端</option>
        <option value="problem">警告与错误</option>
      </select>
      <button id="log-more" type="button" aria-pressed="false">展开到 ${LOG_LINES_EXPANDED} 行</button>
      <span class="dim" id="log-count" aria-live="polite"></span>
    </div>
    <span class="dim" id="log-hint" style="display:block;margin-bottom:8px;font-size:12.5px">默认只显示最近 ${LOG_LINES} 行；过滤只作用于已经取到的那一段。</span>
    <pre id="log" role="log" aria-live="off" tabindex="0">加载中…</pre>
  </div>
  </section>
</main>
<script>
const base = ${JSON.stringify(BASE_PATH)};
const BOOT = ${JSON.stringify(state?.bootId ?? null)};
const FOLD = ${HISTORY_FOLD};
const LOG_DEFAULT = ${LOG_LINES};
const LOG_EXPANDED = ${LOG_LINES_EXPANDED};
const toast = (text, kind) => {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = 'toast ' + (kind || 'dim');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.textContent = ''; }, 8000);
};
const showError = (message, hint) => {
  const el = document.getElementById('inline-error');
  el.textContent = message + (hint ? ' — ' + hint : '');
  el.hidden = false;
  el.focus();
};
const clearError = () => {
  const el = document.getElementById('inline-error');
  el.hidden = true;
  el.textContent = '';
};
const busy = (button, text) => {
  button.dataset.idle = button.textContent;
  button.textContent = text;
  button.disabled = true;
};
const idle = (button) => {
  if (button.dataset.idle) button.textContent = button.dataset.idle;
  button.disabled = false;
};
const post = async (path, payload, timeoutMs = 20000) => {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
  return body;
};
// A desktop sync can legitimately take minutes (a repackage writes hundreds
// of MB). Its outcome used to be a toast that a 1.5 s reload erased, which is
// exactly what "clicked and nothing happened" looked like. Keep the line on
// screen and carry it across that reload.
const SYNC_KEY = 'dsh-auto-update:sync-result';
const showSyncResult = (kind, text) => {
  const el = document.getElementById('sync-result');
  if (!el) return;
  el.className = 'sync-result ' + kind;
  el.textContent = text;
  el.hidden = false;
};
const rememberSyncResult = (kind, text) => {
  showSyncResult(kind, text);
  try { sessionStorage.setItem(SYNC_KEY, JSON.stringify({ kind, text, at: Date.now() })); } catch (error) { /* private mode */ }
};
const forgetSyncResult = () => {
  const el = document.getElementById('sync-result');
  if (el) { el.hidden = true; el.textContent = ''; }
  try { sessionStorage.removeItem(SYNC_KEY); } catch (error) { /* private mode */ }
};
(() => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SYNC_KEY) || 'null');
    if (saved && typeof saved.text === 'string' && Date.now() - Number(saved.at) < 15 * 60 * 1000) {
      showSyncResult(saved.kind || 'dim', saved.text);
    }
  } catch (error) { /* nothing stored */ }
})();
const describeDesktop = (out) => {
  const r = out.result || {};
  const status = r.status || 'unknown';
  const detail = r.detail ? '：' + r.detail : '';
  if (r.deferred === true) {
    return {
      kind: 'warn',
      short: '已排队：退出 DSH Desktop 后会自动重新打包并重新打开',
      text: '同步已排队。DSH Desktop 正在运行，它的文件被锁住了：退出 DSH Desktop 后会自动重新打包、刷新绿色版并把它重新打开，新开的面板里能看到这次同步的结果。',
    };
  }
  if (status === 'up-to-date') return { kind: 'ok', short: '桌面端已是最新', text: '桌面端已是最新，不需要同步' + detail };
  if (status === 'packaged' || status === 'version-synced' || status === 'packaged-no-zip') {
    return { kind: status === 'packaged-no-zip' ? 'warn' : 'ok', short: '桌面端已重新打包', text: '桌面端已重新打包' + detail };
  }
  if (status === 'skipped') return { kind: 'warn', short: '同步没有执行', text: '同步没有执行' + detail };
  return { kind: 'bad', short: '桌面端同步失败', text: '桌面端同步失败' + detail + (r.error ? ' — ' + r.error : '') };
};
const fail = (button, error, hint) => {
  showError(error.message, hint);
  toast('失败：' + error.message, 'bad');
  if (button) idle(button);
};
document.getElementById('check').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  clearError();
  busy(button, '检查中…');
  try {
    const out = await post('/api/v1/check');
    toast('检查完成：' + (out.check?.decision ?? ''), 'ok');
    setTimeout(() => location.reload(), 800);
  } catch (error) {
    fail(button, error, '稍后重试，或看下方日志');
  }
});
document.getElementById('apply').addEventListener('click', async (event) => {
  if (!confirm('立即安装新版本并重启 DSH？正在进行的对话会被中断。')) return;
  const button = event.currentTarget;
  clearError();
  busy(button, '启动中…');
  try {
    const out = await post('/api/v1/apply');
    toast('已开始更新：' + (out.target ?? ''), 'ok');
    setTimeout(() => location.reload(), 1200);
  } catch (error) {
    fail(button, error, '原因见下方日志');
  }
});
document.getElementById('reload').addEventListener('click', () => location.reload());
document.getElementById('channel').addEventListener('change', async (event) => {
  const select = event.currentTarget;
  const choice = select.value;
  clearError();
  select.disabled = true;
  try {
    const out = await post('/api/v1/channel', { channel: choice });
    toast('频道已切到 ' + out.channel + '，正在重新检查…', 'ok');
    setTimeout(() => location.reload(), 1200);
  } catch (error) {
    showError('切换失败：' + error.message, '稍后重试');
    toast('切换失败：' + error.message, 'bad');
    select.disabled = false;
  }
});
document.getElementById('desktop').addEventListener('click', async (event) => {
  if (!confirm('把打包的桌面端同步到当前 harness 版本？mode=package 时会重新打包（约 1-2 分钟，几百 MB 写盘）。')) return;
  const button = event.currentTarget;
  clearError();
  forgetSyncResult();
  busy(button, '同步中…');
  rememberSyncResult('warn', '正在同步桌面端… 需要重新打包时要 1–3 分钟，请不要关这个页面。');
  try {
    // A repackage is the slow path; the 20 s default would abort the request
    // while the server is still writing the new payload.
    const out = await post('/api/v1/desktop', {}, 30 * 60 * 1000);
    const r = out.result || {};
    idle(button);
    const line = describeDesktop(out);
    rememberSyncResult(line.kind, line.text);
    toast(line.short, line.kind === 'bad' ? 'bad' : 'ok');
    if (r.status === 'packaged' || r.status === 'version-synced') {
      setTimeout(() => location.reload(), 2500);
    }
  } catch (error) {
    fail(button, error, '同步可能仍在后台进行：稍后刷新看下方日志');
    rememberSyncResult('bad', '没等到同步的结果：' + error.message + '。长时间打包可能仍在后台进行，稍后刷新看日志。');
  }
});

// History: filter first, then fold — the reader narrows, the fold follows.
const rows = Array.from(document.querySelectorAll('#history-body tr[data-outcome]'));
const outcomeInput = document.getElementById('f-outcome');
const triggerInput = document.getElementById('f-trigger');
const versionInput = document.getElementById('f-version');
const allButton = document.getElementById('f-all');
const countLabel = document.getElementById('f-count');
let showAll = false;
const applyFilters = () => {
  const outcome = outcomeInput.value;
  const trigger = triggerInput.value;
  const needle = versionInput.value.trim().toLowerCase();
  let matched = 0;
  let shown = 0;
  for (const row of rows) {
    const hit = (outcome === '' || row.dataset.outcome === outcome)
      && (trigger === '' || row.dataset.trigger === trigger)
      && (needle === '' || String(row.dataset.versions || '').toLowerCase().includes(needle));
    if (!hit) { row.hidden = true; continue; }
    matched += 1;
    if (showAll || matched <= FOLD) { row.hidden = false; shown += 1 } else { row.hidden = true }
  }
  if (rows.length === 0) { countLabel.textContent = ''; return }
  countLabel.textContent = matched === 0
    ? '没有匹配的记录'
    : '显示 ' + shown + ' / ' + matched + (showAll || matched <= FOLD ? '' : '（点「显示全部」展开）');
};
// The narrowed view lives in the URL as well, so a filtered history can be
// bookmarked or sent to someone else as-is.
const params = new URLSearchParams(location.search);
const seed = (control, key) => {
  const value = params.get(key);
  if (value === null) return;
  if (control instanceof HTMLInputElement) { control.value = value; return }
  if (Array.from(control.options).some((option) => option.value === value)) control.value = value;
};
seed(outcomeInput, 'outcome');
seed(triggerInput, 'trigger');
seed(versionInput, 'q');
const syncUrl = () => {
  const next = new URLSearchParams();
  if (outcomeInput.value !== '') next.set('outcome', outcomeInput.value);
  if (triggerInput.value !== '') next.set('trigger', triggerInput.value);
  if (versionInput.value.trim() !== '') next.set('q', versionInput.value.trim());
  const query = next.toString();
  history.replaceState(null, '', query === '' ? location.pathname : location.pathname + '?' + query);
};
for (const control of [outcomeInput, triggerInput, versionInput]) {
  control.addEventListener(control === versionInput ? 'input' : 'change', () => {
    applyFilters();
    syncUrl();
  });
}
allButton.addEventListener('click', () => {
  showAll = !showAll;
  allButton.setAttribute('aria-pressed', showAll ? 'true' : 'false');
  allButton.textContent = showAll ? '只看最近 ' + FOLD + ' 条' : '显示全部';
  applyFilters();
});
applyFilters();
if (params.toString() !== '') syncUrl();

// Log: keep one fetch of text, filter it client-side so the filter is instant.
const log = document.getElementById('log');
const logFilter = document.getElementById('log-filter');
const logMore = document.getElementById('log-more');
const logCount = document.getElementById('log-count');
const PATTERNS = {
  check: /check|decision|registry|up-to-date|withheld/i,
  update: /update|apply|install|helper|rollback|restart|deferr/i,
  desktop: /desktop/i,
  problem: /fail|error|unreachable|aborted|rollback|timed out|denied|invalid/i,
};
let logRaw = '';
let logLines = LOG_DEFAULT;
const renderLog = () => {
  const pattern = PATTERNS[logFilter.value] || null;
  const all = logRaw === '' ? [] : logRaw.split('\\n');
  const kept = pattern === null ? all : all.filter((line) => pattern.test(line));
  log.textContent = kept.length === 0
    ? (all.length === 0 ? '（日志还是空的）' : '（这一段里没有符合条件的行，换一个筛选试试）')
    : kept.join('\\n');
  logCount.textContent = all.length === 0 ? '' : '显示 ' + kept.length + ' / ' + all.length + ' 行';
};
const fetchLog = async () => {
  if (document.hidden) return;
  const wasAtBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
  const previous = log.scrollTop;
  try {
    const res = await fetch(base + '/api/v1/log?lines=' + logLines + '&format=text', { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    logRaw = await res.text();
    renderLog();
    log.scrollTop = wasAtBottom ? log.scrollHeight : previous;
  } catch (error) {
    log.textContent = '日志不可用：' + error.message + '（每 10 秒重试）';
    logCount.textContent = '';
  }
};
logFilter.addEventListener('change', renderLog);
logMore.addEventListener('click', () => {
  const expanded = logLines === LOG_EXPANDED;
  logLines = expanded ? LOG_DEFAULT : LOG_EXPANDED;
  logMore.setAttribute('aria-pressed', expanded ? 'false' : 'true');
  logMore.textContent = expanded ? '展开到 ' + LOG_EXPANDED + ' 行' : '只看最近 ' + LOG_DEFAULT + ' 行';
  fetchLog();
});
fetchLog();
setInterval(fetchLog, 10000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchLog(); });

// Timestamps are rendered server-side in the host's zone; rewrite them in the
// reader's own zone, which is the only one that is right for that person.
for (const node of document.querySelectorAll('time[data-ts]')) {
  const at = new Date(node.getAttribute('datetime'));
  if (!Number.isNaN(at.getTime())) node.textContent = at.toLocaleString();
}

// An update tears down the very process serving this page, so the interesting
// feedback is the *gap*: the poll fails, the bar says the host is restarting,
// and the page puts itself back together on the first poll that answers with a
// new boot id. Treating that gap as an error would report the design as a fault.
const progressEl = document.getElementById('progress');
if (progressEl !== null) {
  const STEPS = ['准备', '安装', '重启', '验证', '完成'];
  const STEP_OF = {
    starting: 1, installing: 2, installed: 2, stopping: 3, verifying: 4,
    'desktop-syncing': 5, 'rolling-back': 2, succeeded: 5, deferred: 3, failed: 0, 'rolled-back': 0,
  };
  const textEl = document.getElementById('progress-text');
  const elapsedEl = document.getElementById('progress-elapsed');
  const startedAt = Number(progressEl.dataset.startedAt || '');
  const steps = Array.from(progressEl.querySelectorAll('.step'));
  const bar = progressEl.querySelector('.steps');
  let timer = null;

  const paint = (step, tone) => {
    for (const [index, item] of steps.entries()) {
      const position = index + 1;
      const state = step === 0
        ? 'todo'
        : position < step ? 'done' : position === step ? (tone === 'bad' ? 'failed' : 'active') : 'todo';
      item.className = 'step ' + state;
    }
    progressEl.className = 'progress ' + tone;
    progressEl.dataset.step = String(step);
    if (bar !== null) {
      bar.setAttribute('aria-valuenow', String(Math.max(step, 1)));
      bar.setAttribute('aria-valuetext', step === 0 ? '中断' : STEPS[step - 1]);
    }
  };
  const tick = () => {
    if (!Number.isFinite(startedAt) || startedAt <= 0) return;
    const secs = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    elapsedEl.textContent = secs < 60 ? '已进行 ' + secs + ' 秒' : '已进行 ' + Math.floor(secs / 60) + ' 分 ' + (secs % 60) + ' 秒';
  };
  const settle = () => { if (timer !== null) { clearInterval(timer); timer = null } };

  const PHASE_NOTE = {
    starting: '正在准备安装，更新助手已启动。',
    installing: 'npm 正在替换安装目录，通常 1–3 分钟。',
    installed: '安装完成，正准备重启宿主。',
    stopping: '宿主正在退出，本页马上会断开几秒。',
    'rolling-back': '新版本没能通过验证，正在装回旧版本。',
    verifying: '新版本已启动，正在验证它能正常应答。',
    'desktop-syncing': '升级成功，正在同步桌面端分发件。',
  };

  const poll = async () => {
    let next;
    try {
      const res = await fetch(base + '/api/v1/status', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      next = await res.json();
    } catch {
      progressEl.classList.add('waiting');
      textEl.textContent = '宿主正在重启，等它回来…它会自己接上，不用刷新。';
      return;
    }
    if (BOOT !== null && next.bootId !== undefined && next.bootId !== null && next.bootId !== BOOT) {
      settle();
      location.reload();
      return;
    }
    const phase = next.helper?.phase ?? next.operation?.phase ?? '';
    const step = STEP_OF[phase];
    if (step === undefined) return;
    const tone = phase === 'failed' || phase === 'rolled-back' ? 'bad' : phase === 'deferred' ? 'warn' : 'run';
    paint(step, tone);
    if (step >= 5 || tone !== 'run') {
      settle();
      textEl.textContent = step >= 5 ? '完成，正在刷新…' : (next.helper?.error ?? next.helper?.detail ?? '已停下，详情见下方记录。');
      if (step >= 5) setTimeout(() => location.reload(), 900);
      return;
    }
    textEl.textContent = PHASE_NOTE[phase] ?? '正在升级…';
  };

  if (progressEl.dataset.live === 'true') {
    tick();
    timer = setInterval(tick, 1000);
    setInterval(poll, 2500);
    poll();
  }
}

</script>
</body>
</html>
`
}
