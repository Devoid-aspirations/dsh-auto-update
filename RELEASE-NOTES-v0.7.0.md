## 一句话

「同步桌面端」不是没响应，是**响应的痕迹只活了 1.1 秒**：toast 在 1.5 秒后的自动刷新里被抹掉，真正的原因（桌面端在运行，文件被锁）藏在折叠的细节里；而且在桌面端窗口里，关掉桌面端 = 关掉面板，根本没有第二次点击的机会。这一版让结果留下来，并把「关掉 → 重建 → 重开」交给一个独立的等待器。

## 这次修的是什么

用户 18:17 报「点击同步桌面端无响应」。实测（0.6.5）：

```
POST /auto-update/api/v1/desktop  →  200，89 ms，{status:'up-to-date', detail:'manifest and packaged build both name 0.3.0-rc.4 …'}
CDP 真点页面：toast「桌面端同步：up-to-date（…）」 → 1.5 秒后 location.reload() 把它清零
DSH Desktop.exe 在跑 → skipped: DSH Desktop is running; close it and sync again (its files are locked while it runs)
```

三个层面：

1. **反馈只活 1.1 秒**：成功分支不调 `idle()`，按钮恢复原样全靠那次 reload；toast 被 refresh 一起清掉，页面和没点过一样。`post()` 还有 20 秒的 `AbortSignal.timeout`——真开始打包（几十秒到分钟）时浏览器先报失败，服务器还在写盘。
2. **`skipped` 的理由看不见**：它只写在折叠的「更多细节」与 toast 里，刷新后就没了。
3. **桌面端里的死结**：0.6.5 起桌面端是 harness 的 supervisor（restart `exit-only`）。关掉它去点按钮 → harness 跟着退 → 面板也没了。所以「关掉后再点一次」在桌面端里走不通。

## 现在的行为

- **结果行**（`#sync-result`，`role="status"`）：内容来自 `state.desktopSync`（服务端状态，刷新后仍在，也在折叠区），同一次点击的返回先写进去并进 `sessionStorage`（15 分钟内刷新回来还在）。
- **不再无条件刷新**：`up-to-date` / `skipped` / `deferred` 不 reload，按钮 `idle()` 恢复；只有 `packaged` / `version-synced` 才 2.5 秒后刷新。`describeDesktop()` 把结果说成人话。
- **桌面端在跑时**：`runDesktopSync` 收到 `skipped` 且 `appRunning === true` → `armDesktopWaiter()` 起一个独立的 `lib/desktop-waiter.mjs`：
  - 每 3 秒 `tasklist` 等 `DSH Desktop.exe` 退出，最多 120 分钟（等不到记 `waitedOut: true`）；
  - 退出后再睡 3 秒释放句柄，跑**与按钮同一份** `syncDesktop`（同 mode / buildCommand / refreshZip / zipSource / zipName / timeout）；
  - 按 `productName.exe` 找到新产物并 detached 重新打开桌面端；
  - 结果原子写到 `$DSH_HOME/auto-update/desktop-waiter.json`；下次 boot（或 tick）的 `adoptDesktopWaiter()` 读进 `state.desktopSync`（`deferred: true`）并写一行日志，然后删掉文件（只读一次）。
- `lib/desktop.js`：`syncDesktop` 的 `skipped` 结果带 `appRunning: true`，调用方分得清「程序在跑」还是「另一个同步在打包 / 功能关了」。
- `post()` 支持 `timeoutMs`，桌面端同步用 30 分钟。

## 验证

- `test/dashboard.test.mjs` +2：结果行、不再 1.5 秒 reload、30 分钟超时、`deferred` 文案的静态契约；
- `test/desktop.test.mjs` +1：等待器在 app 退出后真跑一次 sync（假 build，断言 manifest 升了、lock 释放了、结果文件 `status: packaged`），并断言 `skipped` 带 `appRunning: true`；
- `node test/run.mjs` → **14/14 test files passed**（desktop 29/29）；
- 真机点击见上（CDP 实测）；本轮修复**未重启验证**（重启后 0.7.0 才在跑）。

## 已知未做

- 等待器只在「点了按钮、桌面端在跑」时排队；自动升级路径里的桌面端同步仍照旧（升级完成后由 helper 调 `syncDesktop`，那时桌面端可能退出）。
- 排队失败（spawn 起不来）时只是不加 `deferred` 标记，没有额外提示。

## 升级方式

```powershell
dsh plugin --profile web add "file:D:\其他\deepseekharness\programone\dsh-auto-update"
```

然后重启一次 harness（新代码只在进程启动时加载）。
