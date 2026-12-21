# 更新记录

这个项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的形状，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。三件事按这个顺序每次发版都要做：

1. 在 `package.json` 里把 `version` 提上去，用 `[dsh-auto-update <版本>] <一句话>` 提交；
2. 在这里**补一节**（`## [<版本>] — YYYY-MM-DD`），写清用户看得见的变化、这一版的验证结论、以及任何降级/回滚需要的信息；
3. 打完 tag 再发 Release —— tag 指到的那份 `CHANGELOG.md` 里必须已经有这一节。

为什么把「更新记录」当成发布契约而不是事后纪要：这个插件的用户在装好之后**不会再关心版本**（这正是它的卖点），所以出问题时唯一能查的线索就是这里 —— 哪个版本改了什么、验证做到哪一步、要退回哪个版本。发布的完整清单见 `README.md` 的「Releases」一节。

> 这个文件是**补写**的：`0.1.5` 发出去的时候还没有「更新记录」这个环节，所以它那一节不是当时的发布说明，而是从提交历史（`57af5f8`）和 `README.md` 的实测记录里**追认**出的基线。
>
> 还有一件事要写清楚：`0.1.5` **从未打过 tag**，所以「`0.1.5`」今天指的是**那个版本号**（`57af5f8` 提交的状态），不是一个标好的发布点 —— 页脚的链接因此指向提交而不是 tag。`0.1.0`–`0.1.4` 连提交都没有留下，也不是本仓库里的发布。**要回退到那一版，退的是提交 `57af5f8`，不是某个 tag。** 从 `0.1.6` 起，每一节都在发版当时写，tag 也在那时才真正打上（`v0.1.6` 与 `v0.1.7` 都已存在）。

## [0.7.0] — 2026-12-21

「同步桌面端」按钮不是没响应，是**响应的痕迹只活了 1.1 秒**：toast 在 1.5 秒后的自动刷新里被一起抹掉，而最该被看见的那句理由（`DSH Desktop is running; close it and sync again`）只在刷完以后折叠的「更多细节」里。更根本的是，在桌面端自己的窗口里点它，桌面端一退出，harness 作为它的子进程一起退，页面也没了 —— 「关掉再点一次」在桌面端里走不通。

### 为什么改

用户 18:17 报「点击同步桌面端无响应」。实测（本机 0.6.5）：

- `POST /auto-update/api/v1/desktop` 89 ms 就回了 200，`{ result: { status: 'up-to-date', detail: 'manifest and packaged build both name 0.3.0-rc.4 …' } }`；
- 用 headless Edge + CDP 真点页面：toast 显示「桌面端同步：up-to-date（…）」，按钮变成「同步中…」并禁用 —— 然后在 1.5 秒后的 `location.reload()` 里被清零：toast 空、按钮恢复、页面和没点过一样。成功分支也不调 `idle()`，按钮恢复原样全靠那次 reload；
- `DSH Desktop.exe` 在跑时同步必然是 `skipped`（`appRunning` 在 `planDesktopSync` 判定为真，`syncDesktop` 直接返回 `DSH Desktop is running; close it and sync again (its files are locked while it runs)`）—— 这条原因刷新后只在折叠的细节里；
- 0.6.5 起桌面端是 `desktop-shell` supervisor（restart `exit-only`）：关掉它，它拉起的 harness 一起退出，面板跟着没了 →
  在桌面端里，「关掉后再点一次」不可能发生；
- 另外 `post()` 的 `AbortSignal.timeout(20000)` 比一次真打包（几十秒到分钟）短：真正开始重打包时浏览器先报超时失败，服务器还在写盘。

### 改了什么

**结果不再一刷新就没了**

- `lib/dashboard.js` 新增一条持久的「上次同步」结果行（`#sync-result`，`role="status"`），内容来自服务端状态里的 `state.desktopSync`（刷新后仍在，也在折叠区）；同一次点击的返回值先写进去，并进 `sessionStorage`（15 分钟内刷新回来还在）。
- 不再无条件 `setTimeout(location.reload, 1500)`：`up-to-date` / `skipped` / `deferred` 不刷新（`idle()` 恢复按钮），只有真的重打包了（`packaged` / `version-synced`）才在 2.5 秒后刷新；失败内联显示。
- 新 `describeDesktop(out)` 把结果说成人话（已是最新 / 已重新打包 / 没有执行 / 已排队 / 失败）。
- `post()` 支持第三个参数 `timeoutMs`；桌面端同步用 30 分钟。

**桌面端里那个死结：把「关掉 → 重建 → 重开」交给一个独立的等待器**

- 新增 `lib/desktop-waiter.mjs`（独立 node 进程）：`runDesktopSync` 收到 `skipped` 且 `appRunning === true` 时，`armDesktopWaiter()` 把这次同步写成 plan（`$DSH_HOME/auto-update/desktop-waiter-plan-*.json`）并 spawn 它（`desktop-waiter.lock` 记 pid 防重）。
  - 轮询 `tasklist` 等 `DSH Desktop.exe` 退出（3 s 一次，最长 120 分钟；等不到就记 `waitedOut: true` 的 `skipped`）；
  - 退出后再睡 3 秒让句柄释放，然后**跑与按钮完全相同的 `syncDesktop`**（沿用 `config.desktop` 的 mode、buildCommand、refreshZip、zipSource、zipName、timeout）；
  - 完成后按 `productName.exe` 找到 payload 里的可执行文件，`spawn(detached)` 重新打开桌面端；
  - 把 `{ waitedOut, launched, result }` 原子写到 `$DSH_HOME/auto-update/desktop-waiter.json`。
- `lib/index.js`：`adoptDesktopWaiter()` 在 boot 与每次 tick 把这份结果读进 `state.desktopSync`（`deferred: true`）并写一行日志，然后删掉文件（只读一次）；boot 时 `state.desktopSync` 也会从 `state.helper.desktop` 收获。
- 面板在 `deferred` 时给出专门的提示：「同步已排队。DSH Desktop 正在运行…退出 DSH Desktop 后会自动重新打包、刷新绿色版并把它重新打开」。
- `lib/desktop.js`：`syncDesktop` 的 `skipped` 结果带 `appRunning: true`，让调用方分得清是「程序在跑」还是「另一个同步在打包/功能关了」。

### 验证

- `test/dashboard.test.mjs` +2：结果行 / 不再 1.5 秒刷新 / 30 分钟超时 / `deferred` 文案的静态契约；`test/desktop.test.mjs` +1：等待器在 app 退出后真跑一次 sync（假 build、断言 manifest 升了、lock 释放了、结果文件 `status: packaged`），并断言 `skipped` 结果带 `appRunning: true`。`node test/run.mjs` → 14/14 test files passed（desktop 29/29）。
- 真机 Click 见上（CDP 实测）；本轮修复**未重启验证**（重启后 0.7.0 才在跑）。

### 降级 / 回滚

- 新文件 `lib/desktop-waiter.mjs` 只被 `lib/index.js` 的 `armDesktopWaiter` spawn；退回 0.6.5：把 `lib/`、`test/`、`package.json` 回退到 `v0.6.5` 并删掉该文件即可。
- 状态里新增可选键 `desktopSync`（`{...result, deferred?}`）；旧版本读到也不影响。

## [0.6.5] — 2026-12-21

`0.3.0-rc.4` 装得上、也在跑，助手却把这次升级记成「无法确认」；桌面端外壳与助手各拉了一份 harness，抢不到端口的那个把桌面端弄成了「启动失败」；安装还留下了一个 583 MB 的 npm 暂存目录。三个都只在真实机器上才露面。

### 为什么改

本地 17:20–17:24 用户手动触发 `0.3.0-rc.2` → `0.3.0-rc.4` 的升级：

- `09:24:16` 助手已经确认 `0.3.0-rc.4 boots on disk (0.3.0-rc.4)`，停机、重启都走完，`09:24:20.336` 新 harness 起来并写下 `reconciled: 0.3.0-rc.4 is running — recording the update as succeeded`；
- 可 `09:24:31` 助手却写 `the service answered, but the auto-update route reported no version — accepting the replacement as up but unverified`，`helper.json` 的 `verified` 停在 `false`；
- `09:24:20.406` 还有第二个 `boot 35580-…`（距第一个只差 70ms），它抢不到 3080，启动日志是 `listen EADDRINUSE 127.0.0.1:3080`，DSH Desktop 记下「插件树启动失败（startup failed）」，界面短暂显示启动失败，之后才切到「另一个已存在的 dsh 服务」；
- 之后在 `…\npm\node_modules\@deepseek-ai\` 里多出一个 `.dsh-L8W43X9e`：npm 替换全局包时把旧树改名到这儿，正常收尾时会删掉；这次 npm 在树一写好就被 salvage 停掉，没来得及删。它没有 `package.json`、没有 `lib`，只有半删的 `node_modules`，占 583 MB —— 没人引用它，但会一直留在那里。

三个根因：

1. **字段名对不上**。`lib/restart.js` 的 `healthCheck()` 读 `body.running`，可插件 `/auto-update/api/v1/status` 文档里叫 `runningVersion` —— 它从来没有 `running`。于是 90 秒窗口里每一枪都是「200，但报不出版本」，`verifyRunning` 只能按「在服务但未验证」放行。测试没抓到，因为 `test/support/sandbox.mjs` 的假 harness 照着同一个错名回 `running`。日志里 `reported no version` 从 0.1.x 时代（2026-10-06）就已有，一直如此。
2. **桌面端没被认成 supervisor**。`detectedSupervisor()` 只看 `DSH_WEB_MODE=desktop`，而 dsh-desktop 0.2.1-rc.2 的 `main.js` 起 harness 时只传 `env: { ...process.env }`，全部代码里没有一处设这个变量；父进程名才是真的信号（它直接 spawn `node … dsh/lib/bin.js web`）。认不出来 → `supervisor: none` → `restartMode: respawn` → 助手自己拉一份，桌面端见自己的子进程退出（`DSH web 服务退出 code=1`）又拉一份，两个撞在 3080 上。
3. **npm 的暂存目录没人扫**。salvage 提前停 npm 会让 `.<name>-<hash>` 的旧树副本留在包里 —— 0.6.5 起在「新树已 boot on disk」之后顺手清掉。

### 改了什么

- `lib/restart.js` 的 `healthCheck()`：先读 `runningVersion`，没有再看旧名 `running`（兼容还没升上来的插件）。
- `lib/restart.js` 的 `detectedSupervisor()`：新增可注入的 `parentName` 参数，Windows 上默认用 `tasklist /FI "PID eq N" /FO CSV /NH` 取父进程映像名，`DSH Desktop.exe` → `desktop-shell` → `restartMode: exit-only`（助手只停宿主，由桌面端把新版本拉回来，不再各拉一份）。取不到名字（非 Windows 等）就回落到原来的环境变量判断。
- `lib/npm.js` 新增 `sweepStaleStaging(packageDir)`：只看 package 的 scope 目录里名字严格匹配 `^\.<包名>-[A-Za-z0-9]{4,}$` 的真实目录（不跟符号链接），用 `rmSync` 清掉并返回 `{names, bytes}`；别的相似名字、兄弟包一律不碰。
- `lib/update-helper.mjs`：`probeInstalledTree` 通过（新树能 `--version`）之后、写 `state({phase:'installed'})` 之前调用一次 `sweepStaleStaging(packageDir)`，清到东西就 `say(... removed N npm staging directory ... (X MB): <名字>)`。清理失败不影响升级结论。
- 测试：`test/support/sandbox.mjs` 假 harness 改回真实形状 `{ runningVersion, bootId }`；`test/helper-e2e.test.mjs` 的 `servingVersion()` 也按真实字段读（`runningVersion ?? running`）；新增 `test/supervisor.test.mjs` 7 例（桌面父进程名 / 旧环境变量 / 终端父进程不误判 / systemd、pm2 归属 / 健康检查读 runningVersion / 旧字段回退 / 无版本字段）；`test/npm.test.mjs` 新增 `sweepStaleStaging` 2 例（只删 `.dsh-<hash>`，兄弟包 / `.dsh` / `.other-*` 不动；目录不存在不抛）；`test/helper-e2e.test.mjs` 新增「装好后把被中断 reify 留下的暂存目录扫掉」1 例。

### 验证

- `node test/run.mjs` → 14/14 test files passed；`test/helper-e2e.test.mjs` 13/13（其中「a newer release is installed … verified」在改后的假 harness 下才真的走到 `verified: true` 分支；`unverified` 与 401 两例仍按原样放行；新加的 sweep 用例断言日志里有 `removed 1 npm staging directory…` 且新树完好）。
- 父进程名读取在本机对真实 `DSH Desktop.exe` 验证过：`tasklist /FI "PID eq 4932" /FO CSV /NH` → `"DSH Desktop.exe","4932",…`。
- 真机那 583 MB 的 `.dsh-L8W43X9e` 已手动删除，删除后 `npm ls -g --depth=0` 仍是 `@deepseek-ai/dsh@0.3.0-rc.4`、状态接口 200；真机判定（`supervisor desktop-shell, restart exit-only`）与自动清理待重启后看 boot 行。

### 已知未做 / 注意

- 这次生效需要一次「由桌面端直接拉起」的重启：先退出 DSH Desktop，确认 3080 上旧的 harness 也已退出（当前是 pid 22216，父进程是一个早已退出的 powershell，桌面端不管它），再重新打开应用。
- 桌面端分发件同步仍被跳过（DSH Desktop 正在运行、文件被锁）：`desktop.stale: true`，drift 是 `main.js.bak-before-cookie-first (not in the project)` 与 `README.md`。0.6.5 不改这一条；要等关掉桌面端后再点一次「同步桌面端」。

## [0.6.4] — 2026-12-15

`0.3.0-rc.2` 的升级验不通过，是因为宿主给所有没声明 `auth` 的路由加了登录墙：助手拿不到版本号，把健康的新版本回滚了。

### 为什么改

本地 18:24–18:45 由用户手动触发 `0.2.2-rc.5` → `0.3.0-rc.2` 的升级：

- `10:34:17` `0.3.0-rc.2 boots on disk (0.3.0-rc.2)`，`10:34:21` 新 harness 起来（`boot 6964-…: plugin 0.6.3, harness 0.3.0-rc.2`）；同时在 `10:34:21.606` 还有一个 `boot 30768`（双启动）。
- `10:34:25` `the replacement exited with code 1`（其中一份抢不到 3080 退出）；`10:35:48` `verification window closed: HTTP 401` → `verification failed: no healthy 0.3.0-rc.2 within 90s (HTTP 401)` → `rolling back to 0.2.2-rc.5`。
- 根因在 `dsh-host-webserver@0.3.0-rc.2`：`authPolicy(auth, request)` 改成 `typeof auth === "function" ? auth(request) : auth ?? "required"`，`authorize()` 对策略 `required` 且没有会话的请求回 401 —— 而 0.2.2-rc.5 的 webserver 根本没有这层。插件 `ctx.webServer.register(...)` 没声明 `auth`，请求在到达插件处理器之前就 401 了。

### 改了什么

- `lib/routes.js`：注册路由时显式声明 `auth: 'anonymous'`。保护仍在插件自己的 `trustedRequest()`（本机回环 + 同源）；不这么做的话面板与助手的健康检查都会被宿主挡死（助手是另一个进程，没有会话 cookie）。
- `lib/update-helper.mjs`：`verifyRunning()` 把 HTTP 401/403 与 404 同等对待 ——「服务在答、我们自己的路由读不到」按 settle 窗口后「在服务但未验证」接受（`verified: false`），这样宿主将来再加一道墙也不会把健康的新版本回滚掉。
- 测试：`test/routes-idle.test.mjs` 断言注册的路由带 `auth: 'anonymous'`；`test/support/sandbox.mjs` 的假 harness 新增 `FAKE_STATUS_AUTH_VERSION`（该版本的状态路由回 401，模拟 0.3.0）与 `FAKE_EXIT_FILE`（被墙住的替换进程由收尾文件退出）；`test/helper-e2e.test.mjs` 新增 `a replacement behind an authentication wall is kept as up, not rolled back`。

### 验证

- `node test/run.mjs` → 13/13 test files passed；`test/helper-e2e.test.mjs` 12/12（含新增那例：假 npm 装上目标版本、替换进程回 401，最终 `phase: succeeded`、`verified: false`、旧版本没有被重装）。
- 从 `dsh-host-webserver@0.3.0-rc.2` 的 tarball 里直接读到 `authPolicy` 与 `authorize`（见上），确认默认策略 `required` 就是 401 的来源。
- 发版后需重启 harness 让 0.6.4 生效；`0.3.0-rc.2` 的再次安装要等它在空闲窗口重试（当前 `attempts["0.3.0-rc.2"].count = 1`，未进冷却）。

### 已知未做

- 双启动（DSH Desktop 外壳与助手的 respawn 撞在一起）没改：抢不到端口的那份会退出，不影响结论，但日志里会多一条 `the replacement exited with code 1`。

## [0.6.3] — 2026-11-27

`0.6.2` 的入口检查把「没写扩展名」当成「文件不在」，于是一次本来成功的安装被判成失败。

### 为什么改

同一天本地 19:43 那次升级（`0.2.2-rc.3` → `0.2.2-rc.5`）装是装上了，过程却很难看：

- `19:47:25` npm 正常结束（`changed 670 packages in 2m`），`19:47:28` 助手却说 `the tree is not complete yet: the entry file(s) are not on disk yet (@eslint-community/regexpp/index, ms/./index, ms/./index, …) — letting npm finish`；
- 于是 npm 又整装了一遍（`19:49:48` 再次 `changed 670 packages in 2m`，白跑两分钟），结论仍然是「不完整」；
- `helper.json` 记成 `phase: failed`，`detail` 写着 `0.2.2-rc.3 is serving again` —— 而那一刻真正在服务的是已经装好的 `rc.5`；
- 助手还多起了一个替换进程（`pid 28792`），它抢不到 3080，退出。

两个原因都在 `0.6.2` 的新代码里：

1. `inspectTree()` 用 `existsSync(join(dir, entry))` 判断入口，但 npm 生态允许省略扩展名 —— `ms` 声明 `"main": "./index"`、`@eslint-community/regexpp` 声明 `"main": "index"`，盘上都是 `index.js`。Node 会补 `.js`，`existsSync` 不会。
2. `restartInstalledVersion()` 拿 `plan.fromVersion` 去做健康检查。安装已经把目标写进盘里时，替换进程报的是**目标版本**，于是「已在服务」被判成「未验证」，`detail` 还把旧版本号写成在服务的那一个。

### 改了什么

- `lib/tree.js` 新增 `resolvesEntry()`：按 Node 的规则找入口 —— 原样、再依次试 `.js` / `.mjs` / `.cjs` / `.json` / `.node`，路径是目录时试 `index.*`；`inspectTree()` 改用它。同时把树根 `resolve()` 一次，避免调用方传进来的正斜杠让后面的路径前缀比较全部失配（混合分隔符会让 470 个嵌套依赖全被判成「没解包」）。
- `lib/update-helper.mjs` 的 `restartInstalledVersion()` 先读盘上实际版本再验证，返回 `version`；两处 `detail` 因此写的是真正在服务的那个版本，而不是 `plan.fromVersion`。
- `lib/npm.js` 的 `stop()` 改用 `killTree()`：Windows 上 `child.kill()` 只打到 `.cmd` 包装层，真正在写树的 npm 会活下来 —— 11-15 那次「npm 装完不退出」和测试里被取消的安装都长出了孤儿进程。现在 `taskkill /T /F /PID` 把包装层和它的子进程一起结束（非 Windows 退回 `SIGKILL`）。这也顺手治了测试收尾：`helper-e2e` 跑完不再留 `fake-npm.mjs` 孤儿。

### 验证

- `test/tree.test.mjs` 10 → 11 例：`"main": "./index"` 与 `"main": "index"` 配 `index.js` 必须算完整；
- 对真机安装树做只读复核：`inspectTree(<全局 dsh>, '@deepseek-ai/dsh', '0.2.2-rc.5')` → `ok=true`，639 个包、91 个直接依赖全部解析；
- `test/helper-e2e.test.mjs` 11/11（64 秒），跑完不再残留 `fake-npm.mjs` 进程（跑前跑后计数都是 0 个新增）；
- 全量 `node test/run.mjs`：13/13 个测试文件通过。

### 回退

退回 `0.6.2` 只需还原 `lib/tree.js` 与 `lib/update-helper.mjs`；那样任何依赖省略扩展名的大版本（`ms`、`regexpp` 这类非常常见）都会在装完之后被判成不完整，白白多跑一遍 npm 并把记录写成失败。

## [0.6.2] — 2026-11-27

「装完了」的判定再往下一层：不只看文件在不在，先让这棵树真的启动一次。

### 为什么改

同一天晚上又失败了两次（本地 18:24 与 19:01）。`0.6.1` 的守卫已经生效，却仍然不够：

- `19:23:34` 它自己写下 `0.2.2-rc.5 is in the manifest but the tree is still being written (14 of 91 dependency package(s) are not unpacked yet …)`；
- 12 秒后又判定 `0.2.2-rc.5 is on disk while npm is still running — not waiting for npm to exit`，中止 npm 并启动替换；
- 替换进程 `exit 1`，那一版留下的 428 KB 启动诊断里全是**嵌套依赖**缺失：`dsh-goal\node_modules\zod\v4\core\util.js` 这种，一个都不在那 91 个直接依赖里；
- 90 秒验证失败，回滚 `rc.3`（又装了 3 分钟）。

两个具体缺陷：`inspectTree()` 只查一层（`manifest.dependencies` 在盘上就算齐），`treeFingerprint()` 只看 `dsh/node_modules` 的条目数和目录 mtime —— npm 往 `dsh-goal/node_modules/zod/...` 写的时候，这两个数都不动，所谓的「连续两轮指纹不变」是假的稳定。

### 改了什么

- `lib/tree.js` 的 `inspectTree()` 改成**递归**：每个已落盘的包，它自己声明的依赖都必须按 Node 的规则可解析（自己的 `node_modules`，再逐级向上直到安装根），它声明的入口（`main` / `bin` / `exports` 里的字符串，通配符跳过）必须在盘上；`optionalDependencies` 仍然不要求。返回的 `fingerprint` 由这次遍历滚出来（最多 4000 个包），嵌套写入也会让它动。
- 新增 `probeInstalledTree()`：用 `node <安装目录>/lib/bin.js --version` **真的把盘上那棵树启动一次** —— 加载的模块图和真实启动相同，但不会占端口。45 秒不应答算失败，错误里带上它自己的 `ERR_MODULE_NOT_FOUND`。
- `watchInstallTree()` 的落地条件变成三段：树完整 → 指纹连续两轮不变 → **能启动**。探不过就继续等 npm，并记一次 `<版本> is on disk but does not boot yet (<原因>) — waiting for npm to finish`。
- `run()` 在停下宿主之前再探一次：探不过就不停宿主，直接 `phase: failed` 与 `the installed tree does not boot: …`。正在服务的那个进程完全不受影响 —— 这是 11-27 两次失败里代价最大的那一步。
- `rollback()` 回滚成功后写回 `installedVersion`，`helper.json` 不再一边说「rc.3 在服务」一边把 `installedVersion` 记成 rc.5。

### 验证

- `test/tree.test.mjs` 6 → 10 例：嵌套依赖缺失、hoist 到安装根的嵌套依赖能解析、嵌套包入口缺失、遍历指纹随嵌套写入变化；
- `test/helper-e2e.test.mjs` 新增 `a tree that installs but cannot boot never gets the harness stopped`（`FAKE_NPM_BROKEN_TREE=1` 让 npm 装出一个 import 指向不存在的 bin）：断言 `phase: failed`、错误里同时有 `does not boot` 与 `ERR_MODULE_NOT_FOUND`、**宿主一次都没被要求停**、旧版本仍在服务；
- 全量 `node test/run.mjs`：13/13 个测试文件通过（新增 5 例），`helper-e2e` 11/11（约 64 秒）。

### 回退

退回 `0.6.1` 只需还原 `lib/tree.js` 与 `lib/update-helper.mjs`；那样在「直接依赖齐了、嵌套依赖还在解包」的窗口里仍会把宿主停掉，`0.2.2-rc.5` 这类大版本尤其容易踩。

## [0.6.1] — 2026-11-27

装没装完，按整棵树算，不按 `package.json` 里那个版本号算。

### 为什么改

2026-11-27 00:24 的自动升级（`0.2.2-rc.3` → `0.2.2-rc.5`）失败了，而且是自己把自己坑掉的：

- npm 先写 manifest、后解依赖，670 个包装了八分钟；
- 助手的看门狗每 4 秒读一次 manifest，第 6 分钟看到 `0.2.2-rc.5` 就判定「装完了」，`abort()` 掉 npm 去重启；
- 替换进程 0.6 秒后死于 `ERR_MODULE_NOT_FOUND … dsh-app-boot\index.js`，因为依赖树只解到一半；
- 健康检查 90 秒等不到服务，回滚到 `rc.3`（回滚又装了 3 分钟）。

版本字段是 npm 写的第一个东西，却是最不该据以收工的那个。

### 改了什么

- 新增 `lib/tree.js`：`treeFingerprint()` 与 `inspectTree()` —— 后者要求版本等于目标、`dependencies` 全部可解析、`main`/`bin` 入口都在盘上（`optionalDependencies` 故意不要求），前者是「这棵树这 4 秒有没有人写」的廉价指纹。
- `watchInstallTree()`：版本号命中之后还要树完整、且指纹连续两轮（约 8 秒）不变才落地；等待期间记一行 `<版本> is in the manifest but the tree is still being written (<原因>) — waiting for npm to finish`。
- `installWithSalvage()`：被取消的 npm 不再伪装成 `code: 0` —— 保留原结局并标 `salvaged: true`，取消与否由调用方按树的完整性决定。
- `run()`：重启宿主之前再核一次树；不齐就让 npm 再跑一次（这一次不提前取消），仍然不齐就记 `phase: failed` 并写清缺什么，绝不带着半棵树启动。
- `verifyRunning()` 的 `acceptUnverified()`：settle 窗口通过后再查一次 route，把迟到的版本号写进日志，`up but unverified` 不再是一个没有后续的死胡同。

### 验证

- 新增 `test/tree.test.mjs`（6 例）：完整树、manifest 命中但依赖未落盘、入口未落盘、版本不符、全局根缺失、指纹随解包变化；
- 新增 e2e 回归 `a manifest that names the target before its dependencies land is not an install`（用 `FAKE_NPM_SLOW_DEPS=1` 复刻 11-27 的写入次序）：断言「先等树、再判装完」，且事务最终 `succeeded`、新版本在服务；
- 全量 `node test/run.mjs`：13/13 个测试文件、132 例全部通过；原有「装完却永不退出」用例仍通过（约 11 秒，等的是 8 秒静默窗口）。

### 回退

退回 `0.6.0` 的判据只需还原 `lib/update-helper.mjs` 并删掉 `lib/tree.js`；那样在慢网络下会重新出现「半棵树就重启」的失败，`0.2.2-rc.5` 这类大版本升级尤其容易踩。

## [0.6.0] — 2026-11-15

升级过程中页面几乎不反馈：只有一句话说「正在安装」，而真正难熬的是宿主被停掉、浏览器连不上那几秒 —— 页面上只留下一个抓取失败。这一版给升级补上了一条会动的进度条，并且把那几秒的断线**当成设计的一部分**讲给读者听。

### 为什么改

`0.2.2-rc.3` 那次手动升级有 11 分钟卡在 npm 上，那段时间面板只有「正在安装」四个字和一个不变的版本号；而等宿主真的重启时，页面连轮询都没有，只能靠人手动刷新 —— 刷早了是一片空白，刷晚了已经结束了。整个「它到底走到哪了」的信息全靠 `helper.json` 的相位，但没有任何地方把它翻译成人能看的东西。

### 改了什么

- 版本行下面新增一条**五格进度**：准备 / 安装 / 重启 / 验证 / 完成。相位映射写在 `lib/dashboard.js` 的 `progressOf()` 里，一格一格跳。
- **不假装知道 npm 内部进度**：安装可能长时间停在第二格，这是真话，好过一条走一半就不动、或者一到 90% 又跳回去的假条。
- **断线有话说**：升级期间每 2.5 秒轮询一次状态；宿主被停掉那几秒轮询必然失败，页面改说「宿主正在重启，等它回来…」，当前那格做呼吸动画（`prefers-reduced-motion` 下关掉）。
- **靠 boot id 自己回来**：拿到新的 `bootId` 就自动刷新，所以回来看到的已经是新版本，不用手动刷。
- **失败不硬指某一步**：整条变红、写明原因，五格都不动 —— 助手也没记下自己死在哪一步，指一格就是一句没把握的断言。
- 附带一个「已进行 x 分 y 秒」的走表，从助手的 `startedAt` 算起。
- 无障碍：`role="progressbar"` 带 `aria-valuenow` / `aria-valuetext`（中文步名），相位文案在 `aria-live="polite"` 里播报；秒表不播报，否则每秒打断一次。
- **直达发行说明**：检测到新版本时，摘要下面多一行「新版本 0.2.2-rc.4 改了什么：看官网发行说明 ↗」，点开就是上游那个 tag 的 GitHub Release 页；详情抽屉里另有「运行中的这一版」和「全部版本」两个链接，装完之后想知道自己刚吃了什么都查得到。地址从 packument 的 `repository` 推出来（`git+https://github.com/…` → `https://github.com/owner/repo`），**只认 GitHub 这一种形状**——其他任何写法（空、git+ssh、`javascript:`）一律退回 `deepseek-ai/deepseek-harness`，宁可能指错页，也不能变成任意 URL 的跳板。tag 前缀按包名决定（本 monorepo 用 `dsh-v<版本>`，独立包用 `v<版本>`）。

### 验证

- `test/dashboard.test.mjs` 从 15 条增到 22 条：在飞时的五格与 `aria`、失败时「不指某一步」、空闲与已完成时不出现、轮询与断线文案、发行说明链接的三个来源（packument 的 repository、恶意的 `javascript:` 退回、up-to-date 时只在抽屉里）。
- `12/12 test files passed`。
- 用真状态渲染后在 Edge 无头里核对：安装中（第二格反白）、宿主重启（第三格呼吸 + 断线文案）、失败（整条红）、520px 窄屏（格子收窄、序号隐去）、以及有候选版本时的发行说明链接。

### 降级

纯展示层改动，回退到 `0.5.2` 只会丢掉这条进度条，升级行为不变。

## [0.5.2] — 2026-11-15

这一版修的是**一次真实的升级把机器和记录同时卡住**之后留下的两个洞：npm 装完了却不肯退出，插件就一直等；记录等不到终态，reconcile 就每 20 秒重播一次「已记录成功」。两处都不改策略，只改「怎么判断事情已经办完」。

### 为什么改

`0.2.2-rc.3` 那次手动升级（面板上的「立即更新」）最后**装成功了**：`@deepseek-ai/dsh` 的目录在 21:14:51 换成了 `0.2.2-rc.3`，`npm ls -g` 也认。但现场是这样的：

- npm 进程 49524 一直活着，CPU 停在 322 秒不再增长，`helper.out.log` / `helper.err.log` 都是 0 字节 —— 它把 reify 写完之后就**不退出**了（既没有报错，也没有成功输出：`--loglevel=error` 让成功路径一声不响）。
- 助手 49808 唯一的成功信号是 npm 的退出码，所以它一直在等，`helper.json` 冻在 `phase: "installing"`。
- 你重新打开桌面端，把 21:20:35 起的 harness 42256 带起来了；它读到的磁盘版本已经是 `0.2.2-rc.3`，于是 `reconcile()` 认领了这条记录 —— 但 `confirmed` 分支当年**没有**「同一条记录只认一次」的守卫（0.1.7 只补过 `settled` 分支），于是从 13:20:43 到 13:26:43，每 20 秒一条 `reconciled: 0.2.2-rc.3 is running — recording the update as succeeded`。

还有一处要更正当晚的判断：`installSeconds: 900` 的超时**没有失效** —— 是我在 707 秒时手动杀了 npm，它根本没到点。真正的问题是「到点也未必有用」：`child.kill()` 在 Windows 上打的是 `.cmd` 包装层，npm 可能活下来，而旧代码只等 `close` 事件，等不到就永远悬着。

### 改了什么

- **装完就按磁盘算数，不再等 npm 开口。** 助手在装的同时每 4 秒看一次安装树；一旦目标版本已经在盘上，就判定这次安装成立，取消 npm 并继续往下走（停宿主、验证、起回来）。日志里会写 `<版本> is on disk while npm is still running — not waiting for npm to exit`。
- **被叫停的 npm 不会把事务拖死。** `spawnCaptured` 新增 `signal`（AbortSignal）与 5 秒硬止损：超时或被取消后先 `kill`，再等 5 秒，等不到就带着 `aborted` / `timedOut` 标记返回。`installGlobal` 把它透传出来，并在日志里注明这次是「树已经有目标版本了」才停的。
- **`confirmed` 分支补上同一条守卫。** `reconcile()` 现在在分支之前算好 `recordId` 与 `alreadyReconciled`，`confirmed` 与 `settled` 两个分支共用；已经记过的记录不再播报、不再重写 `state.operation`。
- 助手 `run()` 用 `globalRoot()` + `versionAt()` 取磁盘版本，顺手把包目录留在手上给上面的轮询用（原先的 `installedGlobalVersion()` 只返回版本号）。

### 验证

- `test/helper-e2e.test.mjs` 新增一例（真实进程、假 npm、假 harness）：假 npm 写完之后**不退出**（`FAKE_NPM_HANG_AFTER_INSTALL=1`），助手必须在几秒内判定成功并把新版本服务起来 —— 实测 7.2 秒走完全流程，`phase: succeeded`。
- `test/plugin.test.mjs` 新增一例：把 `helper.json` 写成「目标就是正在运行的版本、但 phase 还停在 `installing`」，两次 boot 之间只允许播报一次。**用 0.5.1 的 `index.js` 跑这条会失败**（`a later tick does not announce the same frozen record again`），换成本版即通过 —— 反证过。
- `test/support/sandbox.mjs` 的假 npm 多了这个开关，顺带把「install 分支落到底部兜底」的老结构改成 `if (args[0] !== 'install')`，否则不退出时会走到 `unsupported command` 并 exit 2。
- `12/12 test files passed`；helper 端到端 9/9；plugin 10/10。

### 降级

两处都是「更快地判断已经完成」，没有新增对 npm 或 harness 的假设。要退回 `0.5.1` 直接装回即可；`helper.json` 若再被写成 `installing`，`0.5.1` 会重新开始每 20 秒播报一次，但那只是噪音，不影响再次发起升级。

## [0.5.1] — 2026-11-15

这一版只改**一笔失败记录长什么样**，以及失败之后机器被留在什么状态。检测、频道、面板、桌面端同步都没动。

### 为什么改

`0.2.2-rc.3` 那次自动升级连输四次，面板上只写「npm install exited with code 4294963214」——这个数字是 `-4082` 的无符号写法，真正的句子（`EBUSY: resource busy or locked, rename …\@deepseek-ai\dsh\lib -> …\.dsh-L8W43X9e\lib`）只出现在 `update.log` 里，而触发它的原因根本不在 npm 那边：

正在运行的 harness 用目录句柄占着自己的安装目录。插件的顺序是「先装、再请宿主停、最后起回来」，所以只要宿主活着，npm 就没法把那棵要替换的目录挪开——Windows 上四次都是同一个 `EBUSY`，版本一动没动。

### 改了什么

- **装了才发现锁，就先停再重试一次。** `installGlobal` 的失败文本里出现 `EBUSY` / `EPERM` / `errno -4082` 这类形态时，先请求宿主退出、确认端口空了，再重试安装。判定刻意收窄：别的 npm 失败（版本不存在、registry 拒绝）**不会**让用户的 harness 白停一次。
- **重试也失败就把旧版本拉起来。** 停过宿主之后如果安装仍然失败，走原来的启动路径把还在盘上的那个版本起回来，并用状态接口确认它真的在应答，然后才把 `phase: failed` 和「已重启回 X」写进记录。
- **失败原因写成 npm 自己的话。** `describeInstallFailure()` 取最后三行 `npm error`，截断到 400 字，写进 `helper.json` 的 `error`——面板和日志现在能看到 `EBUSY … rename …`，不再是裸退出码。
- `installGlobal` 的返回是 `{code, output, lines}`，**没有** `stderr`：输出被直接流进日志文件了。匹配与摘要统一走 `failureText()`，不回读 `stderr`。

上游报告：<https://github.com/deepseek-ai/deepseek-harness/discussions/13415> —— 起因是 harness 占着自己安装目录的**目录句柄**，而且 Windows 的 Restart Manager 查不出来（它只报没带 FILE_SHARE_DELETE 的文件句柄），所以「谁在占用」这个问题必须用 handle64 才能回答。

### 验证

- `test/helper-e2e.test.mjs` 新增两例（真实进程、假 npm、假 harness）：锁一次 → 先停后装成功；锁一次 + 第二次仍失败 → 旧版本重新服务。断言顺序的方式是让假 npm 在每次安装时记录「此刻宿主管停过没有」：`install attempt 1 host-stopped=no`、`install attempt 2 host-stopped=yes`。
- 既有的「装失败不改任何东西」一例加了两条断言：错误里要出现 npm 的原因（`E404 fake npm refuses`），并且宿主**从未**被请求停机——锁判定收窄的证据。
- `12/12 test files passed`；helper 端到端 8/8。

## [0.5.0] — 2026-10-18

这一版只改**面板长什么样**：检测、安装、重启、桌面端同步的逻辑一行没动，`lib/` 里只有 `lib/dashboard.js` 变了。

### 为什么换掉上一套视觉

`0.4.0` 把信息架构理顺了，但样子还是「深色卡片 + 一排指标」——挪到任何一台服务器面板上都成立，读完记不住这是谁。这一版换一个站得住的主题：**挂在机箱上的检修标签**。这类机器在现实里真的会挂一块牌——修完写清谁修的、什么时候、下次什么时候查、结论合不合格。

- 纸、虚线撕口、打孔的孔与吊线、红章「一切就绪」、检修人签名线，全部用 CSS 画，没有一张图片，页面仍是零构建的单文件。
- 当前版本号成为整页最大的一行：这是这台机器此刻的身份。
- 结论做成**橡皮章**（旋转、压色、与纸面相乘），而不是一枚彩色小胶囊。
- 页面底色仍是 `#0d1117`，`theme-color` 没有变：标签就是放在这张深色桌面上的一张纸。

### 顺手按 Web Interface Guidelines 复查后修的

- 历史记录的筛选写进 URL（`?outcome=failed&trigger=auto&q=0.2`）：筛完能收藏、能发给别人，刷新后还在。
- 控件补了 `name`，版本输入框的占位符以 `…` 结尾。
- 出错时把焦点送到那行错误（`#inline-error` 带 `tabindex="-1"`），不只是弹一个 toast。
- 英文半边改成 Title Case；`<h2>` 加 `text-wrap: balance`；表单控件显式 `color-scheme: light`，Windows 深色模式下的下拉框不再黑底黑字。
- 数字与单位之间用不换行空格（`155 MB` 不再在中间断行）。
- 红章的红色压深到 `#a52a3a`：纸面底色上对比度 5.3:1，小字号也读得清。
- 表格在窄窗口横向滚动时，说明列不再被挤没。
- 顺手修掉 `README.md` 里两个被写坏的字：`0.4.0` 那次编辑把「可以筛选」的「可以」与「判断」的「断」写成了替换字符（U+FFFD），页面上显示成 `两个菱形问号`。这次一并补回。

### 验证

- `node test/run.mjs` → `12/12 test files passed`；`test/dashboard.test.mjs` 仍是 15 条用例，其中几条断言从「属性按这个顺序出现」改成「属性存在」——否则补一个 `name` 就会误报。
- 用真实状态文档渲染、再用无头 Edge 截图核对：1000px 与 520px 两档都看不到横向滚动条（表格在自己的容器里滚），窄屏时红章落到标题下面、字段改成一列。
- 把内联脚本单独取出来跑 `node --check`：语法通过。这一页的交互全在那段脚本里，语法错误会静默毁掉整页行为。

### 降级 / 回滚

退回 `0.4.0` 只是回到旧外观。状态文件形状、配置键、路由、`auto_update` 工具一个都没变，不需要迁移。

## [0.4.0] — 2026-10-18

这一版仍然只动**面板这一张页面**，检测、安装、重启一条链路都没改。上一版（`0.3.1`）解决的是「能不能用」，这一版解决的是「打开之后几秒钟内知不知道自己该做什么」。

### 现象

面板之前是平铺的：六张版本卡片、四个按钮、频道选择器、一大段「当前判断」详情、全部历史、以及 500 行日志一起摊在一屏里。读者打开页面，第一眼看到的是六张数字卡片，而真正的问题——**它现在正常吗、上一步成没成、有没有事等我做**——要自己拼。

### 改动（四条信息架构）

- **一句结论先行**。首屏只有三行：`现在`（一句话结论，带结论标签）、`上次检查`、`需要你动手`。版本、宿主、重启方式、桌面端、插件市场、日志位置这些读数全部收进「更多细节 / Details」折叠区；结论措辞按判定分支（`update` / `plugin-incompatible` / 等待空闲 / 升级中 / 失败 / `registry-unreachable`）分别写，不用枚举值充数。
- **历史可筛选**。结果（全部 / 成功 / 失败 / 推迟 / 已回滚）、触发者（全部 / 手动 / 自动）、版本号模糊匹配三个筛选器，右上角 `显示 x / y`，超过 5 行收在「显示全部」后面。原来只能从头读到尾。
- **日志默认截断且可筛**。默认 50 行、可「展开到 200 行」、可按判定或频道变更过滤；页面写明「过滤只作用于已经取到的那一段」——选「全部」之后显示的仍是最新 50 行，不会假装是全量。
- **动作失败内联**。失败不再只有 6 秒就消失的 toast：错误停在按钮下方（`role="alert"`，可被读屏听到），点下一次动作才清掉。四个动作共用这一块，不各写一套。

### 顺带修掉的缺陷

面板的「上次检查」一直显示 `—`：代码读 `state.check.at`，而状态文档里真正的字段是 **`state.check.checkedAt`**（`lib/index.js` 的检查结果写入）。已在两处取值处补上 `checkedAt ?? at`，并加了一条用真实字段名渲染的回归用例——这个 bug 之前一直在测试盲区里，因为测试的假状态自己用了 `at`。

### 验证

- `test/dashboard.test.mjs` 从 9 个用例涨到 **15 个**：三行摘要与折叠区、结论标签按判定分支、频道不显示内部名 `stable`、历史筛选器带齐 `data-outcome`/`data-trigger`/`data-version`、超出窗口的历史行默认 `hidden`、`显示 x / y`、日志 `只看` 与「展开到 200 行」、失败内联而不是只在 toast 里、3×5 表格不带 `scope` 但带 `caption` 与 `th`、以及 `checkedAt` 这两条时间来源。
- `node test/run.mjs` → `12/12 test files passed`（12 个测试文件、全部通过）。
- 真机渲染核对：用运行中实例的 `/auto-update/api/v1/status` 渲染同一份 `renderDashboard()`，在 Edge 无头里按 1000px 与 430px 两档截图；`window.innerWidth` 504px 时 `document.documentElement.scrollWidth` 也是 504px，没有横向溢出。

### 升级之后你会看到什么

`/auto-update/` 打开就是三行结论，其余按需展开；按钮、频道选择器、`release:check`、`auto_update` 工具的行为都没变。上一版（`0.3.1`）的键盘焦点环、`prefers-reduced-motion`、`aria-live` 也都还在。

### 降级 / 回滚

面板是每次请求渲染的单文件 HTML，退回 `0.3.1` 只是回到旧布局：没有状态文件形状变化、没有新配置键、没有助手协议改动。已经写下的历史记录与日志不受影响。

## [0.3.1] — 2026-10-18

这一版只改**面板这一张页面**，不动检测、安装、重启任何一条链路。改法是拿[Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)（`command.md`，8055 字节）把 `lib/dashboard.js` 逐条过了一遍，把 P0/P1 项全部处理。

页面仍然是零构建的单文件 HTML，颜色和排版基本没变（深色 `#0d1117`）；变的是**能不能用键盘操作、读屏能不能听到结果、窄窗口会不会溢出、看日志会不会被弹走**。

### 修复

- **日志每 10 秒把滚动位置清零**：轮询直接替换 `textContent`，正在往上翻看某一行的人会被弹回底部。现在先记滚动位置，除非读者本来就在底部，否则原地不动。
- **请求悬挂时按钮永久禁用**：`fetch` 没有超时，一个卡住的请求会让按钮一直停在 disabled。现在 POST 20 秒、日志 15 秒超时，失败后按钮恢复原样。
- **页面隐藏时仍在轮询**：切走标签页还每 10 秒打一次日志接口。现在 `document.hidden` 时跳过，切回来立刻补一次。
- **错误只报问题、不给下一步**：`检查失败：fetch failed` 之类改成带上「可稍后重试，或看下方日志」「原因见下方日志」。

### 变更

- **频道选择器有了真正的 `<label for>`**，说明文字用 `aria-describedby` 挂上；`<option>` 的频道名标 `translate="no"`，避免浏览器自动翻译把值改掉。
- **异步结果可被宣布**：toast 变成 `role="status" aria-live="polite" aria-atomic="true"`；日志区是 `role="log"` + `tabindex="0"`（可聚焦、可键盘滚动），但 `aria-live="off"` —— 每 10 秒念一遍日志尾没有意义。
- **时间戳变成 `<time datetime="…">`**：服务端按宿主时区渲染（无 JS 也能读），浏览器加载后按**读者本地时区**重写。以前在别的时区看，时间是宿主的时间。
- **数字走 `Intl`**：zip 字节从 `162578757B` 变成 `155 MB`，候选版本的年龄从 `12346` 变成 `12,346 分钟前`；数字列加 `font-variant-numeric: tabular-nums`。
- **布局不再被长内容撑破**：5 列表格套 `.scroll-x{overflow-x:auto}` 容器；`.row > *{min-width:0}` 让说明文字可以收缩；`pre` 加 `overflow-wrap:anywhere`。
- **键盘可见性**：`:focus-visible` 给 2px `#58a6ff` 焦点环（原先只有浏览器默认环）；加「跳到主要内容」跳过链接；`h1`/`h2` 用 `text-wrap: balance`；按钮/下拉加 `touch-action: manipulation`。
- **显式进行态**：检查/更新/同步三个按钮在请求期间显示「检查中…」「启动中…」「同步中…」，失败时恢复原标签。
- **`<meta name="theme-color" content="#0d1117">`**：桌面端窗口标题栏与页面背景一致。

### 验证

- `node test/run.mjs` → **12/12 test files passed**。
- 新增 `test/dashboard.test.mjs`（9 个用例），盯的是以前完全没人盯的东西：**转义**（把 `<img onerror>`、`</script>`、`<svg onload>` 塞进 reason/candidate/history 断言全部被转成实体）、标签与 `aria` 契约、`<time>` 与服务端时区回退、`Intl` 格式化、空历史文案、兼容性闸门/推迟/助手裁决/桌面端漂移四个条件块、标识符的 `translate="no"`。
- 审计范围的 P0/P1 共 10 条全部落地；P2 里顺带做了 `tabular-nums`、`translate="no"`、跳过链接、toast 预留高度（用 `min-height` 避免出现/消失时抖动）。

### 升级之后你会看到什么

页面观感几乎不变。变化在细节：键盘 Tab 能看见焦点、窄窗口里表格自己横向滚动而不是整页溢出、日志往上翻时不会再被拉回底部、时间按你机器的时区显示、`155 MB` 比 `162578757B` 好读。

### 降级 / 回滚

只动了 `lib/dashboard.js` 与新增的一个测试文件，没有状态迁移、没有配置键、没有协议变更。退回 `0.3.0` 只会回到旧的页面。

## [0.3.0] — 2026-10-18

这一版把**频道**从「只有配置文件能决定」变成「面板上自己选」，并且让这个选择记住。

在此之前想从 `next` 换回 `latest`，唯一的路是改 profile 的 `cordis.patch.yml` 再等热重入 —— 一个「自动更新」插件的发布策略要开编辑器才能改，这是设计上的缺口，不是使用习惯问题。

### 新增

- **面板上的频道选择器**：`latest（只收正式版）/ next（含预发布）/ alpha（含内部版）`，切换即生效，约 20 秒内重新检查一次（下一次 tick 就是重新判定点）。
- **选择会被记住**：写进状态文件的 `channelOverride`，重启后仍然生效，不必重新点。
- **`latest` 作为 `stable` 的同义写法**：面板上写的是 `latest`（用户嘴里的名字），配置里也能直接写 `latest`；状态文档里统一存 `stable`，因为它是「读取 `latest` 这个 dist-tag」的频道名，而不是 tag 本身。
- **`POST /auto-update/api/v1/channel`**（body `{"channel":"next"}`）：与面板同一个入口，`stable`/`latest`、`next`、`alpha` 都认，未知频道返回 400 且不改动任何状态。

### 变更

- **切换频道会作废旧频道留下的判断**：`check` 与 `deferral` 一起清空。不这么做的话，一个已经按 `next` 排队、只因等空闲而推迟的版本，会在用户切回 `latest` 之后照样被安装 —— 那是「用户刚说不想要，插件却照旧执行」。
- **配置文件仍然是基线，且优先级更高**：状态里的 `configuredChannel` 记着 profile 那一行的值；一旦它变了（操作者动了文件），面板上一次点击的覆盖就被退休（`channelOverride` 归 `null`）。规则是「更新的一次决定赢」，而改文件是更新的一次。

### 验证

- **`test/plugin.test.mjs` 新增用例**（走真实路由，不直接调函数）：切到 `next` 后状态文件里 `channel=next`、`channelOverride=next`、`configuredChannel=stable`、`check=null`；再写 `latest` 得到 `stable`（别名）；写 `nightly` 得到 400 且状态不变；重启（同一 `DSH_HOME` 再 `apply` 一次）后仍是 `next`；把 profile 行改成 `alpha` 再启动 → `channel=alpha`、`channelOverride=null`。
- `node test/run.mjs` → `11/11 test files passed`（本机 Windows，node v24）。

### 升级之后你会看到什么

面板上多了一行「频道 / Channel」，默认值就是你 profile 里那一行（本机是 `next`）。切到 `latest` 后，如果当前在跑的是 `0.2.0-rc.2`，判断会回到 `up-to-date`；之前那条为 `0.2.1-rc.2` 挂着的「等空闲」推迟记录会被清掉。状态接口里多了 `channelOverride` 与 `configuredChannel` 两个字段。

### 降级 / 回滚

退回 `0.2.2` 后面板不再有选择器，`channel` 回到「只由配置文件决定」；状态文件里多出来的两个字段会被旧版本忽略，不影响启动，也不需要手工清理。频道本身没有副作用，回滚不会造成已安装版本的变化。

## [0.2.2] — 2026-10-18

这一版修的是**兼容性闸门的误判**：它把一个完全正常的版本判成了会弄坏 GUI 的升级。

现象：`0.2.1` 跑起来之后，检查终于连上 registry、也找到了 `0.2.1-rc.2`，但判定是 `plugin-incompatible` —— 理由写「5 个 profile 插件硬依赖它移除的包」，列出的移除名单里有两百多个名字，从 `cordis-plugin-group`、`cosmokit`、`libreoffice-kit` 一直到 `dsh-client-ui-primitives`。这些包并没有消失。

根因是**两边比的不是同一层**：闸门拿「已安装的 `node_modules/@deepseek-ai/` 目录」（本机 250 个包，含全部传递依赖）去减「目标版本 `package.json` 的 `dependencies`」（86 条直接依赖）。宿主把客户端包传递地装进来，所以在那个减法里，每一个传递依赖都成了「目标版本不再提供」。闸门的真实信号——`@deepseek-ai/dsh-client-runtime` 这类**确实**被移掉的包——恰好是传递依赖，于是这个错误算法当初误打误撞拦对了一次，平时则一路误报；本机 profile 里装着 5 个硬依赖 `dsh-client-ui-primitives` 的客户端插件，于是升级被永久挡住。

### 修复

- **改问 registry「目标版本还发不发这个包」**：`@deepseek-ai/*` 与宿主锁步发版，所以 `@deepseek-ai/<名字>@<目标版本>` 存在就说明它随这次升级进树，不存在才是真的被移除。`missingFromTarget()` 就是这个判定，探针由调用方注入（测试可替身），探针自己出错时**不算移除**（沉默是安全方向）。
- **候选名单只取插件真正提到的包**：`collectClientReferences()` 读每个客户端插件的 `dsh.client.inject` 与 bundle 里**字面量**的 `require("@deepseek-ai/…")`。本机实测 8 个客户端插件共 14 个名字，每个一次轻量请求，不再去猜那 250 个包里的每一个。
- **运行期拼出来的名字不猜**：`["@deepseek-ai/dsh-client", "-store"].join("")` 只取片段会得到 `dsh-client` 这个从未存在的包名，它的「不存在」会被读成「被移除」，所以只认字面量 `require`。
- `check.js` 不再从 packument 的 `dependencies` 推算移除名单（那段逻辑删掉，`removedPackages` 保留为闸门的计算结果）。

### 验证

- **拿本机真实 profile 跑新判定**：8 个客户端插件、14 个引用（`dsh-client-ui-primitives`、`dsh-client-ui-sidebar`、`dsh-api-remotes` …），对 `0.2.1-rc.2` 与 `0.2.0-rc.2` 的结果都是 **removed: none** —— 与事实一致（`@deepseek-ai/dsh-client-ui-primitives@0.2.1-rc.2` 确实存在，而 `@deepseek-ai/dsh-client-runtime` 最高只到 `0.1.x`，仍是可得出的真移除）。
- **`test/compat.test.mjs`（新增 3 个用例）**：引用收集只认 `require` 字面量与 `inject`（运行期拼接不猜）、`missingFromTarget` 只把目标版本不发布的包判成移除、探针抛错时不判移除。
- **`test/check.test.mjs`** 改断言：检查不再从依赖表推算移除名单，`removedPackages` 交给闸门。
- `node test/run.mjs` → `11/11 test files passed`（本机 Windows，node v24）。

### 升级之后你会看到什么

本机 profile 里那 5 个「硬依赖 primitives」的插件不再被当成阻断项，`0.2.1-rc.2` 的判定回到 `update`，按空闲策略自己安装。状态接口的 `check.compatibility.removed` 里应该只剩真正被移除的包（这次是空的）。

### 降级 / 回滚

退回 `0.2.1` 会回到「传递依赖被当成移除、闸门误拦」的行为。状态文件形状、配置键、助手协议都没有变化；被误拦过一次的机器上 `check.decision` 会一直是 `plugin-incompatible` 直到退回。

## [0.2.1] — 2026-10-17

这一版修的是**检测本身**：在能解析到 `undici` 的机器上，更新检查从来没连上过 registry。

现象是面板上「立即检查」永远给不出候选版本 —— 状态接口里只有 `{"ok": false, "error": "fetch failed", "decision": "registry-unreachable"}`，看着像网络断了，而同一台机器上 `Invoke-WebRequest`、`curl`、`node -e 'fetch(…)'` 全都 200。当时 `channel` 指向 `latest`（`0.2.0-rc.2`，正是已装版本），「检查成功但没有新版本」与「检查失败」在界面上一样，于是缺陷一直藏在「你已经是最新的」这句判断背后。

根因是一次**跨实现的代理交接**：插件按代理环境变量构造 `undici` 的 `ProxyAgent`，再塞进 Node 内置 `fetch` 的 `dispatcher` 选项。这个环境里 `undici` 能解析到（`C:\Users\<you>\.dsh\profiles\web\node_modules\undici`，8.10.0，`billion-context` / `dshmarket` / `@liustack/modlens` 的依赖），但它是**另一份实现**：它的 agent 与 Node 内置那份 `fetch` 的 handler 契约不同，请求在发出之前就被拒，抛 `UND_ERR_INVALID_ARG: invalid onRequestStart method`，上层只看见 `fetch failed`。同一份代码在仓库目录下能跑，因为那里解析不到 `undici`，走的是不带 dispatcher 的直连。

### 修复

- **借用 agent 的同时借用它的 `fetch`**：`proxyDispatcher()` 现在把 `undici.fetch` 一起带回来，请求由**同一份实现**的客户端与 agent 完成，handler 契约自然一致。
- **失败后退一步直连**：代理那条路仍然失败时（agent 不兼容、代理宕了、隧道抖了），再用不带 dispatcher 的普通请求试一次；两次都失败才报错，信息里带上两条原因。这样「有代理但直连也能通」的机器不会再被判成 registry 不可达 —— 这台机器正是如此。
- **`fetchTaggedVersion` 同样处理**：它原来也只在代理失败时静默返回 `null`，等于把 `channel: next` 这类 dist-tag 查询一起废掉；现在同样先代理后直连。

### 验证

- **在副本目录里复现并验证修复**（那里才有 `undici`）：修复前 `fetchPackument('@deepseek-ai/dsh')` 抛 `UND_ERR_INVALID_ARG: invalid onRequestStart method`；修复后读到 `{"latest":"0.2.0-rc.2","alpha":"0.2.1-alpha.5","next":"0.2.1-rc.2"}`，`fetchTaggedVersion('next')` → `0.2.1-rc.2`。
- **`test/registry.test.mjs`（新增，6 个用例）**：请求形状（URL 编码、`accept`、`user-agent`、不带 dispatcher）、404 的报错文案带上状态与 URL、非对象 packument 报错而不是静默 `null`、dist-tag 查询的正常/未发布/抛错三条路径、以及 fetch 失败必须冒泡给调用方（不允许再被吞成「没有新版本」）。
- `node test/run.mjs` → `11/11 test files passed`（本机 Windows，node v24）。

### 降级 / 回滚

退回 `0.2.0` 会回到「能解析 `undici` 的机器上检测恒失败」的行为：不影响安装与回滚链路，只是查不到新版本。状态文件形状、配置键、助手协议都没有变化。

## [0.2.0] — 2026-10-17

这一版**加了用户看得见的东西**，也是第一次改动插件在浏览器里的行为：侧边栏底部多了一个「自动更新」按钮，在**设置**与**远程访问**之间独占一行，点它打开面板（`/auto-update/`）—— 桌面端交给**系统默认浏览器**，普通浏览器里是新标签页。

在此之前，面板只存在于一个 URL 上，而面板自己不会告诉任何人它在哪 —— 装了插件的人要用它，得先记住地址。按钮把「有一个面板」变成「看得到入口」。面板本身（当前版本、候选版本、判断理由、日志尾部、立即检查/立即更新/同步桌面端）一个字节没改，所有按钮仍然走同一套 HTTP API。

### 新增

- **浏览器半边 `lib/client.js`**：按宿主给插件包的模块表注册（`window.__ModuleLoader__.load({ id, factory })`），只 require 宿主已经提供的共享模块（`react/jsx-runtime`、`@deepseek-ai/dsh-client-ui-primitives`）。没有构建步骤、没有打包产物 —— 文件装进副本就被宿主取到。
- **侧边栏底部按钮**（槽位 `sidebar.footer.action`）：宽栏显示图标 + 文字，折叠栏只剩图标；36 px 圆角、悬停填充来自主题 token，和宿主自己的底部徽标同一套尺寸。它在**设置**与**远程访问**之间自占一行，点击不会替换当前会话页。
- **桌面端走系统浏览器**：DSH Desktop 的 preload 桥接暴露 `window.dshDesktop.openExternal`，有它就交给系统默认浏览器 —— 桌面端里的 `window.open` 会被窗口打开处理器接住、变成 Electron 子窗口，而面板是只有回环能访问的页面，不该被关在应用窗口里。普通浏览器里仍然用新标签页。
- **双语文案**：`auto-update` 命名空间下中英两份字典，键集合一致。
- **`package.json` 声明**：`exports["./client"]` 指向 bundle，`dsh.client = { platform: "web", inject: [...] }` —— 宿主扫描 `dsh.client` 找到浏览器半边，`platform` 是必填项，缺了或类型不对会在启动时直接报错。

### 变更

- `README.md` 的「观察与控制」一节补上入口说明，并写明按钮要在**重装副本 + 重启 harness** 之后才出现（浏览器半边的清单是宿主启动时扫的）。
- 底部那一列由共享槽位排布：`footerActions` 与槽位锚点都是 `display:contents`，所以每个贡献都是 `footArea` 的直接子项，**只有 `order` 能决定顺序**。`@linxin666/dsh-remote-web-ui` 占用了 1/3/4（其他贡献 / 设置 / 它自己的入口），本插件取 4、把它的入口挤到 5，于是自上而下是「设置 → 自动更新 → 远程访问」。

### 验证

- **`test/client.test.mjs`（新增，6 个用例）把 bundle 真跑一遍**：假的 `window.__ModuleLoader__` + 只含四个 specifier 的模块表，`factory(require)` 走真实代码路径。断言：清单声明的路径在仓库里存在、`lib/` 在 `files` 里、loader id 等于包名、`require` 只碰模块表里的名字、`apply` 注册了字典与按钮、宽/折叠两种渲染、浏览器里点击参数是 `('http://127.0.0.1:3080/auto-update/', '_blank', 'noopener,noreferrer')`、有 `dshDesktop.openExternal` 时改走它且不调 `window.open`、样式表里有排布规则、重复 `apply` 只留一份样式表。
- `node test/run.mjs` → `10/10 test files passed`（本机 Windows，node v24）。

### 升级之后你会看到什么

- 侧边栏底部多出一个按钮，位置在「设置」与「远程访问」之间。**没有按钮 = 副本没重装，或 harness 没重启**：浏览器半边的清单在宿主启动时扫描，`file:` 副本是 import 进来的模块，热重载不会重读。
- 面板、状态接口、`auto_update` 工具、所有配置键、状态文件形状都没有变化。

### 降级 / 回滚

退回 `0.1.7` 只会让按钮消失：宿主不再看到 `dsh.client` 声明，其余行为与 `0.2.0` 完全相同。没有状态迁移，也没有配置迁移。

## [0.1.7] — 2026-10-16

这一版**改了插件在运行时的行为**，也是 `0.1.5` 之后第一次改动 `lib/`。修的是一个安静但很吵的缺陷：一条早就结束的升级记录会被每 20 秒（每次 tick）重新「和解」一次，把同一条 `reconciled: … is superseded` 写进 `update.log` 并重写一次 `state.json` —— 一天约 4300 次。它不改变任何升级决策（该升还是升、该回滚还是回滚），代价是日志被灌满、真正的线索被埋掉，以及无谓的磁盘写入。

发现经过：`0.1.6` 重启后跑发布预检时顺手看日志，发现 `update.log`（324 KB）里那条 `reconciled: 0.2.0-rc.2 is running — the earlier failed verdict for 0.2.0-rc.2 is superseded` 占了约 45%，成对出现、间隔 10–20 秒。触发它的是本机一份 **2026-10-06 就冻结的 `helper.json`**（`phase: "failed"`、`target: "0.2.0-rc.2"`、`restartMode: "exit-only"`），而 `0.2.0-rc.2` 正是当时在跑的版本 —— 即「验证窗口过期」这条既有判定被反复套用在同一份原始记录上。

### 修复

- **`reconcile()` 不再每条 tick 重新判定同一份记录**：判定改成锚定**历史**（`state.history` 里是否已有该记录 id），而不是上一 tick 的内存标记。`helper.json` 是被分离的助手进程在退出时写死的，此后永不改变 —— 它描述的永远是同一次已经结束的运行，所以「已经和解过」这个事实必须来自能跨重启存活的地方。
- **不再在读路径上覆盖已定的结论**：`tick()` 里 `state.helper = readHelper() ?? state.helper` 与 `api.status` 里同样的一行都去掉了。它们把 `reconcile()` 刚写好的 `settled` / `supersededBy` 用原始记录盖回去，于是下一次 tick 又把它当新记录处理；面板轮询 `status` 正好发生在这个空档里。
- **在跑的助手仍然照读**：只有记录**尚未**定论时（`state.helper?.settled !== true`）才从 `helper.json` 读回进度，所以进行中的升级照样能在面板上看到实时状态。
- **跨重启保留已定论的那条记录**：状态初始化从 `previousState.helper` 取回，而不是置 `null`。记录本身不跨越它触发的那次重启，但插件对它做出的结论应该跨越 —— 否则每次开机都会把同一份冻结记录再和解一次。

### 验证

- **真实事故记录回放**：把本机那份真实的 `helper.json`（目标 `0.2.0-rc.2`）在一个报告相同版本号的合成 harness 下回放两次。修复前：两次启动分别写出 2 条、3 条 `is superseded`（每次开机各加一条）。修复后：1 条、1 条（在和解它的那次启动上写一次，下一次静默）。
- **归因实验**：只去掉 `tick()` 那处重读、保留状态接口那处守卫，缺陷就独立复现 —— 证明线上刷屏的主因是 tick 也重读了文件，光靠状态接口的守卫不够。
- **回归测试**（`test/plugin.test.mjs`，新增用例）：`the settled failure is announced once, not on every tick` 与 `the settled verdict survives the restart that follows it`（两个**独立进程**共用一个 `DSH_HOME`，即真实的重启场景）。两条用例都**在未修复的代码上失败、在修复后通过**（用 `git stash push -- lib/index.js` 反证过）。
- 新增测试夹具 `test/support/reconcile-once.mjs`：把插件对着一个合成 harness 启动两次（可配 `DSH_AUTO_UPDATE_HARNESS_VERSION` 以回放真实目标版本），并支持在两次 tick 之间插一次 `status` 读，用来复现「面板轮询清掉结论」这条路径。
- `npm test` → `9/9 test files passed`（Windows 实跑）。

### 升级之后你会看到什么

- 已经灌满的 `update.log` **不会被自动清理** —— 这一版只是不再往上加。要收窄就自己清空该文件，或等日志轮转。
- 不需要改配置、不需要重装 harness：`lib/` 换掉并重启后即生效，`helper.json` 里那条旧记录会在下一次启动时被标记为已和解，且只写一次。

### 降级 / 回滚

- 退回 `0.1.6` 即回到「每 20 秒写一条日志」的行为，升级决策不受影响 —— 这个缺陷只产生噪音与写入，不产生错误的安装或回滚。
- 状态文件形状、配置键、助手协议均未变化；`state.helper` 新增的 `settled` / `supersededBy` 字段在 `0.1.6` 就已经会被写入，只是留不住。

## [0.1.6] — 2026-10-16

这一版**没有改动插件在运行时的行为**（`lib/` 一个字节没动）：它补的是「怎么发布」这件事本身 —— 发布流程、一份能被机器检查的一致性预检、以及更新记录。所以升级它不会改变升级 harness 的任何行为，风险只在文档与工具。

### 新增

- **发布流程（README「Releases」一节）**：版本号规则（只用 `x.y.z`、一次发布一次版本号、`[dsh-auto-update <版本>] <一句话>` 的提交格式、`v` 前缀 tag）、五步发布清单、发布渠道表（GitHub Release 是唯一渠道；npm 刻意不发，理由与代价写在表里）、以及发出去之后发现不对的四条处置路径。
- **`npm run release:check`（`scripts/release-check.mjs`）**：发布前一致性预检，只读不写。查四件事 —— 版本是 `x.y.z`、`git status --porcelain` 为空、profile 里那份 `file:` **副本**的版本与仓库一致、在跑的实例通过 `/auto-update/api/v1/status` 报的 `pluginVersion` 与仓库一致。区分「警告」与「失败」：没装副本是警告（这台机器上本来就没装），装了但版本对不上是失败 —— 那正是「以为发了、其实没跑」。`--json` / `--profile` / `--port` 可选。
- **`CHANGELOG.md`（本文件）**：把「哪个版本改了什么、验证做到哪一步、要退回哪个版本」固定成发布契约。
- **`RELEASE-NOTES-<tag>.md`**：GitHub Release 正文的仓库内留档，粘贴时不必再组织一次语言。

### 变更

- README 把 `file:` 依赖的真实行为写清：`pnpm` 按 `files` 字段**拷一份**进 profile，没有 junction 也没有硬链接（`fsutil hardlink list` 列出的是副本自己的路径，链接数 1），改 `lib/*.js` 只会让副本停留在旧代码且不报错；重装必须两步（先删旧副本再 `add`）且都在仓库根目录执行，之后还得重启 harness（`import` 进来的模块热重载不会重读）；并补上「怎么确认新代码在跑」的两处比对（启动横幅里的版本号、`Get-FileHash` 逐字节）。
- README 的「测试」一节补上一条边界：profile 里那份副本**没有 `test/`**（被 `files` 字段滤掉），`npm test` 只证明**仓库里的代码**是绿的，不代表运行中的插件已经是这份代码。
- README 的发版清单修正了因果顺序：`release:check` 要在**重装副本之后**跑，重启 harness 之前它必然报「在跑的实例」不匹配 —— 那是预期状态，不是失败。

### 修复（修的是仓库与 CI，不是插件行为）

- `2b49f5e` 补全仓库：LICENSE、CI（`tests.yml`）、行尾与编辑器约定。
- `8337943` 修正 CI 在 Linux 上的路径解析，并把 actions 升到 node24 运行时。
- `fd0019c` 让 zip 刷新按平台选归档器，Linux/macOS 上不再必失败。
- `31ea947` 断言归档器时按已解析路径匹配，而不要求裸名字。
- `6c613f7` 文档：写清归档器是按平台选的。

### 验证

- `npm test` → `9/9 test files passed`（本次改动后在 Windows 上实跑）。整套测试只 import `node:` 内置模块与本仓库文件，没有第三方依赖、没有安装步骤。
- `release:check` 的四条路径都实走过：通过（副本 `0.1.5`、运行实例 `0.1.5`）、失败（工作区未提交；`--profile` 指向一个不存在的 profile 时副本版本对不上）、警告（该 profile 下没有安装副本 → `ENOENT`）、跳过（端口无人应答 → `ECONNREFUSED`）。CI 侧的多平台结果以 `tests.yml` 的矩阵（ubuntu / windows × node 20 / 22 / 24）为准。
- 这一版**没有**重跑 README 里那份 2026-10-15 的真机审计，也没有重新打包桌面端；那些结论属于 `0.1.5` 那一条时间线，原样保留。

### 降级 / 回滚

- 无需降级：`lib/` 未改动，配置键、状态文件形状、助手协议（`lib/protocol.js`）都没有变化。要退回上一版就是 `0.1.5`，行为完全一致（差别只在文档与 `scripts/release-check.mjs`）。
- 依赖面没有变化：仍然没有第三方依赖，也不涉及 npm 上的发布。

## [0.1.5] — 2026-10-16

### 新增

- 插件领域：让 DSH harness 自己升级自己（提交 `57af5f8`，仓库的第一个提交，`0.1.5` 的基线）。
- 桌面端同步（`dsh-desktop` 那部分）的验收策略：**不看退出码，看产物** —— 产物版本必须等于目标版本，且产物的每个文件都要和项目逐字节对得上（asar 里的条目按 header 记的 offset 取字节比 hash），`build.files` 声明了、产物里却没有的文件同样算不一致。

### 修复

- **回滚判定**：只看「端口是否一直有应答」，不看「能否报出版本」。一次启动窗口里读不到版本时把一个健康的 `0.2.0-rc.2` 重新装回了旧版 —— 这是本项目最贵的一次教训，现在的策略是「起着但无法确认」（`verified: false`）**不回滚**。

### 已知限制（当时就存在的，写在这里免得被当成新发现）

- 升级 harness 需要重启，重启会中断正在进行的对话，所以默认策略是等空闲窗口，最长推迟 3 小时后强制执行。
- 端口被别的进程占用时无法做重启验证，此时结论是 `deferred`（已安装、下次重启生效），不会被误判为失败。

### 验证

- `npm test`：9 个文件全绿（`9/9 test files passed`），只依赖 `node:` 内置模块，没有第三方依赖、没有安装步骤。
- 真机实测记录（2026-10-15，插件 `0.1.3` 与 `0.1.5`，harness `0.2.0-rc.2`）：见 `README.md` 的「已验证的事实（本机实测）」—— 组合树包含插件行、状态接口 `globalInstall=true`、桌面端巡检与真机打包（`electron-builder 26.15.3 --win dir` exit 0）、以及两个真机撞出来的坑（产物 `package.json` 带 UTF-8 BOM 被 `JSON.parse` 拒绝；`DSH Desktop.exe` 正在运行时打包被跳过）。**这一节本身没有重新跑过那条真机审计**，记录的是这次审计当时的结论，原样保留在 README 里。

[未发布]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.6.5...v0.7.0
[0.6.5]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.6.4...v0.6.5
[0.6.4]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.6.0...v0.6.2
[0.6.1]: https://github.com/Devoid-aspirations/dsh-auto-update/commit/2dbe5a5
[0.6.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.1.7...v0.2.0
[0.1.7]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/57af5f8...v0.1.6
[0.1.5]: https://github.com/Devoid-aspirations/dsh-auto-update/compare/57af5f8...57af5f8
