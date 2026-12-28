# 决策：插件重载不杀 CPA，子进程句柄跨重载接管（2026-12-28）

状态：生效

## 问题

DSH 的设置写入（含会话里**切换模型**：`selectModel` 会把选择存成默认模型）会重写
profile 的 `cordis.patch.yml`，触发插件树重算/重载；本插件被 dispose 后重建。
旧实现在插件 effect cleanup 里调用 `cpaProcess.stopIfOwned()` —— 等于**切一次模型
就杀掉并重启一次 CPA**。

2026-12-28 实测：21:41:33、22:00:07/09 切到 `cpa-loomy` 后 4~6 秒 CPA 换新进程
（21:41:37.5、22:00:13.3），消息分别在启动后 1.2 秒 / 2 秒到达。Loomy 插件要
约 20 秒才把模型注册进 CPA（路由清单 21:42:02、22:00:32 才落盘），窗口内请求统一
报 `400 unknown provider for model lm/deepseek-v4.1-flash-1214`；在途请求也被切断。
同时刻 remote-station 的 `apply.log` 有整树重载记录。仅往 `cordis.patch.yml` 加一行
注释也能复现 CPA 换进程（pid 9084 → 19932，23:08:48）。

## 决策

- **插件 effect cleanup 不再停 CPA**；宿主进程 `exit` 时由 `process.once('exit')`
  钩子 kill 本插件拉起的那一个（`taskkill /F` 不触发 `exit`，仍走已有的
  `cpa-panel-run.json` 跨进程记忆）。
- 子进程句柄放进**宿主进程级共享槽**（`Symbol.for` 键）：插件重载（含模块被 HMR
  重新 import）后的新 `CpaProcess` 接管它，`#owned` 跨重载保持，不重复 spawn。
- 显式 `runtime.stop()`（更新渠道插件 dll 前）仍保留，走 `owned` 判定。

## 替代方案（强制）

- **保留 cleanup 里的 `stopIfOwned()`，只让调用方「等 20 秒再发」**：治标；重载
  仍打断在途请求，且任何一次热重载/设置写入都会复现。
- **改 DSH 的 `selectModel` 不保存默认模型 / 不重载插件**：不在本仓范围，也覆盖不了
  热重载与其它设置写入。
- **重载后只靠 `rememberedPidAlive()` 认领（不共享句柄）**：端口归属能对上，但新实例
  `owned=false`，`runtime.stop()` 会以 `not-owned` 拒绝，插件更新换 dll 的路径失效。
- **把子进程句柄/pid 写进状态文件跨进程共享**：pid 会被复用；跨进程归属已有
  `cpa-panel-run.json`，本需求只在同一宿主进程内、模块可能被重新 import，进程级槽即可。

## 影响

- 切模型/设置写入/热重载不再重启 CPA：Loomy 模型注册不丢、在途请求不被打断。
- 宿主进程真正退出时仍会停掉自己启的 CPA；被强杀后下次启动复用仍由
  `rememberedPidAlive()` 负责（不误报外部实例）。
- 判据：`tests/process.test.ts` 的「CpaProcess 跨插件重载接管 CPA」两条
  （接管后 owned 保持、不重复 spawn、stop 仍可用；死句柄清槽）。
- 真机复验（2026-12-28 23:25~23:27）：热重载后 CPA pid 30808 不变、2 秒后
  `lm/deepseek-v4.1-flash-1214` 直接调用返回 200、`/api/v1/cpa/status` 报
  `running:true owned:true foreign:false`；改 `lib/index.js` + 往 `cordis.patch.yml`
  加注释触发自动重载（23:27:31 cpa-switch 重新 boot），CPA pid 仍为 30808、
  Loomy 调用 200。
- 残留（未纳入本次）：CPA **冷启动**（非重载）后 Loomy 仍有 ~20 秒注册窗口。
