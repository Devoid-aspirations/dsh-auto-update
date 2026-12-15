## 一句话

`0.3.0-rc.2` 的升级验不通过，是因为宿主给所有没声明 `auth` 的路由加了登录墙：助手拿不到版本号，把健康的新版本回滚了。这一版把我们的路由声明成 `anonymous`，并把「路由读不到但端口在答」当成健康。

## 这次修的是什么

本地 18:24–18:45 触发 `0.2.2-rc.5` → `0.3.0-rc.2` 的升级：

```
10:34:17  0.3.0-rc.2 boots on disk (0.3.0-rc.2)
10:34:21  boot 6964-…: plugin 0.6.3, harness 0.3.0-rc.2      ← 新 harness 起来了
10:34:25  the replacement exited with code 1                  ← 另一份抢不到 3080
10:35:48  verification window closed: HTTP 401
10:35:48  verification failed: no healthy 0.3.0-rc.2 within 90s (HTTP 401)
10:35:48  rolling back to 0.2.2-rc.5
```

根因在 Host 侧：`dsh-host-webserver@0.3.0-rc.2` 把 `authPolicy(auth, request)` 改成了 `typeof auth === "function" ? auth(request) : auth ?? "required"`，`authorize()` 对策略 `required` 且没有会话的请求回 401。旧版 0.2.2 的 webserver 里根本没有这层。插件 `ctx.webServer.register(...)` 没声明 `auth`，请求在到达插件处理器之前就 401 了。

后果是两层的：面板打不开；更致命的是更新助手是另一个进程、没有会话 cookie，永远读不到新版本，于是每次升级都回滚。

## 现在的判定

- `lib/routes.js` 注册路由时显式声明 `auth: 'anonymous'`；真正的保护仍是插件自己的 `trustedRequest()`（本机回环 + 同源）；
- `lib/update-helper.mjs` 的 `verifyRunning()` 把 HTTP 401/403 与 404 同等对待 ——「服务在答、我们自己的路由读不到」按 settle 窗口后「在服务但未验证」接受（`verified: false`），这样宿主将来再加一道墙也不会把健康的新版本回滚掉。

## 验证

- `test/routes-idle.test.mjs` 新增：注册的路由必须带 `auth: 'anonymous'`；
- `test/helper-e2e.test.mjs` 新增 `a replacement behind an authentication wall is kept as up, not rolled back`（假 harness 对目标版本的状态路由回 401）：`phase: succeeded`、`verified: false`、旧版本没有被重装；
- `test/support/sandbox.mjs` 的假 harness 新增 `FAKE_STATUS_AUTH_VERSION` 与 `FAKE_EXIT_FILE`；
- 全量 `node test/run.mjs`：13/13 个测试文件通过；`helper-e2e` 12/12。

## 已知未做

- 双启动（DSH Desktop 外壳与助手的 respawn 撞在一起）没改：抢不到端口的那份会退出，不影响结论，但日志里会多一条 `the replacement exited with code 1`。

## 升级方式

```powershell
dsh plugin --profile web add "file:D:\其他\deepseekharness\programone\dsh-auto-update"
```

然后重启一次 harness（新代码只在进程启动时加载）。
