## 一句话

`0.3.0-rc.4` 装上了、也在跑，但助手把这次升级记成了「无法确认」；同时桌面端外壳与助手各拉了一份 harness，撞在 3080 上；安装还留下了一个 583 MB 的 npm 暂存目录。这一版让健康检查读到真正的字段名、学会按父进程认出 DSH Desktop，并在装好之后顺手把暂存目录清掉。

## 这次修的是什么

本地 17:20–17:24 触发 `0.3.0-rc.2` → `0.3.0-rc.4` 的升级：

```
09:24:16  0.3.0-rc.4 boots on disk (0.3.0-rc.4)
09:24:20  boot 22216-…: plugin 0.6.4, harness 0.3.0-rc.4   ← 新 harness 起来了
09:24:20  boot 35580-…: plugin 0.6.4, harness 0.3.0-rc.4   ← 70ms 后又起了一份，抢不到 3080
09:24:28  listen EADDRINUSE 127.0.0.1:3080                 ← 第二份的启动日志
09:24:31  the service answered, but the auto-update route reported no version
          — accepting the replacement as up but unverified
```

三个根因：

1. **字段名对不上**：`lib/restart.js` 的 `healthCheck()` 读 `body.running`，而插件 `/auto-update/api/v1/status` 里叫 `runningVersion`。90 秒窗口里每一枪都是「200，但报不出版本」，只能按「在服务但未验证」放行（`verified: false`）。测试没抓到，因为假 harness 照着同一个错名回 `running`。
2. **桌面端没被认成 supervisor**：`detectedSupervisor()` 只看 `DSH_WEB_MODE=desktop`，而 dsh-desktop 的 `main.js` 起 harness 时只传 `env: { ...process.env }`，从没设过这个变量。认不出来 → `respawn` → 助手自己拉一份，桌面端见自己的子进程退出又拉一份，两个撞在 3080 上；抢不到端口的那份退出，桌面端随即显示「插件树启动失败」。
3. **npm 的暂存目录没人扫**：npm 替换全局包时先把旧树改名成 `.<name>-<hash>` 放在旁边，正常收尾才删。salvage 在树一写好就停掉 npm，于是 `…\@deepseek-ai\.dsh-L8W43X9e` 留了下来（583 MB，没有 `package.json` 与 `lib`，只是半删的旧 `node_modules`）。

## 现在的判定

- `healthCheck()` 先读 `runningVersion`，没有再看旧名 `running`（兼容还没升上来的插件）；
- `detectedSupervisor()` 多了可注入的 `parentName`：Windows 上用 `tasklist` 取父进程映像名，`DSH Desktop.exe` → `desktop-shell` → `restartMode: exit-only`（助手只停宿主，由桌面端把新版本拉回来）；
- 新树通过 `probeInstalledTree`（`node lib/bin.js --version`）之后，`sweepStaleStaging(packageDir)` 只扫 scope 目录里严格匹配 `^\.<包名>-[A-Za-z0-9]{4,}$` 的真实目录，删掉并回报 `removed N npm staging directory left by an interrupted install (X MB): …`；兄弟包、名字不像的和符号链接一律不碰。

## 验证

- 新增 `test/supervisor.test.mjs` 7 例：桌面父进程名 / 旧环境变量 / 终端父进程不误判 / systemd、pm2 归属 / 健康检查读 `runningVersion` / 旧字段回退 / 无版本字段；
- `test/support/sandbox.mjs` 假 harness 改回真实形状 `{ runningVersion, bootId }`，`test/helper-e2e.test.mjs` 的 `servingVersion()` 同步；「a newer release is installed … verified」在改后才真的走到 `verified: true` 分支；
- `test/npm.test.mjs` 新增 `sweepStaleStaging` 2 例（只删 `.dsh-<hash>`；兄弟包 / `.dsh` / `.other-*` 不动；不存在的目录不抛）；
- `test/helper-e2e.test.mjs` 新增「装好后把被中断 reify 留下的暂存目录扫掉」1 例：日志里有 `removed 1 npm staging directory…`、残留没了、新树完好；
- 全量 `node test/run.mjs`：14/14 个测试文件通过；`helper-e2e` 13/13；
- 父进程名读取对真实 `DSH Desktop.exe` 验证过：`tasklist` 输出 `"DSH Desktop.exe","4932",…`；真机那个 583 MB 残留已手动删掉，`npm ls -g --depth=0` 仍是 `@deepseek-ai/dsh@0.3.0-rc.4`、状态接口 200。

## 已知未做

- 桌面端分发件同步仍被跳过（DSH Desktop 正在运行、文件被锁）：`desktop.stale: true`，drift 是 `main.js.bak-before-cookie-first (not in the project)` 与 `README.md`。要等关掉桌面端后再点一次「同步桌面端」。
- 这次生效需要一次「由桌面端直接拉起」的重启：退出 DSH Desktop，确认 3080 上旧的 harness 也退出，再重新打开应用。

## 升级方式

```powershell
dsh plugin --profile web add "file:D:\其他\deepseekharness\programone\dsh-auto-update"
```

然后重启一次 harness（新代码只在进程启动时加载）。
