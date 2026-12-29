# src/ — 宿主半端手册

宿主半端的模块索引。每个文件：职责 / 关键导出 / 被谁依赖 / 改后必测。
设计理由见 [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)，不在本文件重复。

## 契约层

- **`contracts/`** —— 两半共享的**纯类型**：渠道能力、额度、签到、账号、批量动作结果。
  - 只有类型、零运行时依赖；宿主与浏览器都 `import type`（[决策记录](../.agents/notes/2026-10-05-contract-type-sharing.md)）
  - 被谁依赖：`channels/normalize.ts`（生产方）、`ops/**`、`src/client/**`
  - 模块手册 → [contracts/README.md](contracts/README.md)；越界由 `pnpm check:layering` 拦

## 装配层

- **`index.ts`** —— 唯一的出口，只做**装配**（约 190 行）。
  - 导出：`ENTRY_ID` / `name` / `inject` / `Config`（再导出）/ `apply`
  - `apply` 的内容：造 `AdminKeyStore` / `CpaProcess` / **`CpaRuntime`** / **`CpaGateway`** /
    `Operations` / `SetupSession`，挂生命周期 effect（转手给 [`boot.ts`](boot.ts)）
    与 HTTP 路由（转手给 [`route-table.ts`](route-table.ts)）—— **流程与表都不在这里**
  - ⚠️ 装配层只交出「端口从哪来、密钥从哪来」；`CpaOptions` 由 [gateway.ts](gateway.ts) 自己拼
  - 改动理由见[决策记录](../.agents/notes/2026-10-05-assembly-layer.md)
  - 被谁依赖：宿主 loader 按 `package.json` 的 `.` 导出加载
  - 改后必测：`pnpm build` 后确认 `lib/index.js` 的导出面未变
- **`boot.ts`** —— 生命周期流程：备凭据 → 补环境 → 拉起 CPA → 恢复账号选择 → 开机补签 → 推模型路由。
  - 导出：`runBoot` / 类型 `BootDeps`
  - ⚠️ 每一步都要看 `isCancelled()`：宿主可能在任何一步之间重建 fiber
  - ⚠️ 补装失败**只记日志**：网络抖动的异常放任冒出去会拖死整个 DSH 宿主（见 F17）
  - ⚠️ CPA 未运行时的三段托管配置补齐（`server.host` 安全默认 / `access.api-keys`
    鉴权收口 / `workbuddy.stream_head_timeout` 状态码保真）都挂在这里的
    `!portBusy` 块内 —— 顺序在 `runtime.ensure()` 之前；各有独立 try/warn，互不阻断。
    为什么必须在停止态改：CPA 运行中持有配置且保存时回写，竞态
  - 探活与拉起都经 [`runtime.ts`](runtime.ts)，这里不直接碰 `CpaProcess`
- **`route-table.ts`** —— 路由表（声明式数据，16 条）。
  - 导出：`buildRoutes` / 类型 `RouteDeps`
  - ⚠️ handler 只做三件事：解码请求 → 调用例 → `json()`；业务规则在 [ops/](ops/README.md)
  - ⚠️ **同一 path 只能注册一次**、方法只有 `GET`/`HEAD`/`POST`；判据在 `tests/route-table.test.ts`
    （含 README 那张表与代码的一致性）
  - `/status` 用 `runtime.status()`（只读）、`/start` 用 `runtime.ensure()`——
    **别在「只是想知道」的地方用 `ensure`**，那会悄悄拉起进程

## 基础模块（无业务依赖，可独立测）

- **`ids.ts`** —— 宿主半边的入口标识（包名 = loader 条目 id = slot key = 设置命名空间）。
  - 导出：`PLUGIN_ID`
  - ⚠️ 必须与 `package.json` 的 `name` 逐字一致；喂错 slot key 的后果是**静默不渲染**
  - 判据：`scripts/verify-artifacts.cjs` 直读 `package.json` 对照
  - 浏览器那半的同名登记在 [client/ids.ts](client/ids.ts)（那里的标识不止一个）
- **`paths.ts`** —— DSH 家目录与插件目录的**唯一解析入口**。
  - 导出：`DSH_HOME_ENV` / `dshHome` / `storagesDir` / `pluginRuntimeDir`
  - ⚠️ **不许自己拼 `homedir()/.dsh`** —— `DSH_HOME` 覆盖会被静默忽略，
    状态与运行时写到别处而没有任何报错
  - 优先级与宿主 `dsh-home-paths` 一致：非空白 `DSH_HOME` > `~/.dsh`；空白按未设置
  - 改后必测：`tests/paths.test.ts`
- **`state.ts`** —— 状态文件读写，**纯 IO、无网络**。
  - 读：`localDay` / `readExeMemory` / `readRunPid` / `readStamp` / `readCheckinLedger` /
    `readAccountIntent` / `readCachedRoutes` / 类型 `AccountIntent`、`CheckinStamp`、`CachedRoutes`
  - 写：**只有读改写单入口** —— `writeExeMemory`（单字段，普通写）/
    `writeRunPid`（单字段，普通写）/ `updateStamp` / `updateCheckinLedger` /
    `updateAccountIntent`。
    ⚠️ **传的是「改法」不是「算好的值」**：值只能来自更早的某次读，而 `await` 之后的旧快照
    会盖掉别人刚写的东西（实踩，见[决策记录](../.agents/notes/2026-10-06-state-single-entry.md)）
  - 五份状态分开存：exe 记忆（长期）、**运行 pid 记忆**（跟着一次启动）、
    签到 stamp + **今日签到账本**（按天，同一文件）、账号意图（长期，仅面板写）、
    **路由清单缓存**（长期，仅读全时写）
  - ⚠️ **运行 pid 记忆**（`readRunPid` / `writeRunPid`）解决的是**跨进程**的归属问题：
    `CpaProcess.owned` 只活在本进程里，而 DSH 被 `taskkill /F` 杀掉时 CPA 子进程会活下来 ——
    没有这个记忆，重启后的插件会把**自己的** CPA 认成外部实例并报警。
    **非法值（0 / 负数 / 非整数）一律不写也不认**：`process.kill(0, 0)` 会打到整个进程组
  - ⚠️ **路由清单缓存**（`readCachedRoutes` / `writeCachedRoutes`）是**唯一会写盘的
    「上次成功清单」**：启动时立刻用它、不必等读 CPA（凭据加载是秒级的）。
    三条约束：**不设硬过期**（过期后又会走回「等读 → 半成品 → `CPA ·`」）、
    **只有完整快照才写**（半成品进缓存 = 下次启动又看到坏的）、
    **`port` 变了作废**（`baseURL` 里焊着端口）。
    写入口**自己再校验一遍形状**，不指望调用方自觉
    ⚠️ **形状必须保住推送清单的全部声明字段**（2026-10-08 实踩）：瘦身过的缓存 = 启动窗口
    静默丢声明（`maxTokens` → 上限回退 32768、`input` → 图片被拒、`reasoningEfforts` →
    档位行消失），而那一刻后台读还没回来、没有东西能纠正它。推送侧新增字段时同批加这里；
    判据 `tests/state.test.ts` 的往返用例
    ⚠️ **v2 起存的是「按渠道分组的一组」**（`providers: [{ id, profile }]`，v1 是单份
    `profile`）：v1 会被误读成**某一个渠道**的清单，所以版本号已 bump、老缓存一律不认
    （退回正常读一轮，自愈）。分组 id 必须唯一 —— 重复的组会让**一个渠道整组消失**
    且不报错，写盘前就挡掉
  - 改后必测：账号意图的 `source !== 'panel'` 拒绝、`ignored` 剥离（读与写**两头**都要）、
    并发写的丢更新（`tests/state-lost-update.test.ts`）、缓存的四条约束（`tests/state.test.ts`）
- **`intent-drift.ts`** —— 「用户禁用被撤销」的**判定**（纯函数，不碰 IO）。
  - 导出：`disabledDriftOf` / 类型 `DriftAccount`
  - 为什么需要：渠道插件自带的额度生命周期（`lifecycle_auto`，默认开）会把
    「CN 号 + 被禁用 + 额度未耗尽」的号写回 `disabled: false` —— 它**分不清**这个
    禁用是用户点的还是它自己因耗尽禁的（上游 `lifecycle.go` 的 `reconcileOneAccount`）
  - ⚠️ **单向**：只认「意图写着禁用、实际却启用」。反方向很可能是上游因额度耗尽
    禁的，重新启用会把请求送到耗尽的号上 —— 那是上游的判断，不许覆盖
  - ⚠️ 两侧判据都是**严格比较**：意图侧 `=== false`（坏文件不算用户的选择）、
    实际侧 `=== false`（上游没给字段 = 不知道，不动手）
  - 判据在 `tests/intent-drift.test.ts`，决策见
    [决策记录](../.agents/notes/2026-10-15-user-disabled-intent-is-authoritative.md)
- **`drift-guard.ts`** —— **漂移守卫**：宿主侧常驻，每 5 分钟逐渠道问一次，
  有漂移就改回用户的选择。
  - 导出：`startDriftGuard` / `driftGuardPass` / `DRIFT_GUARD_MS`
  - 为什么需要：判定与写回早就有（`intent-drift.ts` + `ops/enable.ts` 的
    `restoreDisabled`），缺的是**发现时机** —— 原来只有面板打开时才修，
    面板没开的那段时间请求真的会被调度到不该用的号上（2026-11-14 真机）
  - ⚠️ **只恢复、不重判**：判据仍只在 `intent-drift.ts` 一处；**不抛**（抛了会断链，
    而断链是静默的）；有改动才记日志
  - 判据 `tests/drift-guard.test.ts`，决策见
    [决策记录](../.agents/notes/2026-11-14-disable-ownership-and-stale-readout.md)
- **`select-plan.ts`** —— 「设为唯一」的**目标状态计算 + 回读验证**（纯函数，不碰 IO）。
  - 导出：`planSelect` / `verifySelect` / 类型 `SelectableFile` / `SelectChange` / `SelectPlan`
  - 为什么需要：`accountSelect` 要改同渠道**多个**账号，而上游
    `PATCH /auth-files/status` **一次只改一个文件、没有批量接口**，且写没有事务
  - `planSelect`：先算出「要改哪些 + 改完应该是什么样」，**不做 IO**
  - `verifySelect`：拿**回读值**当权威，得出「到底改成了什么」
  - ⚠️ 修的是「设为唯一**间歇性失灵**」（2026-10-05）：原来 `try` 包在循环外 →
    半成品既不回滚也不报告；且不回读 → `ok` 只表示「没抛异常」
  - 实测与替代方案见[决策记录](../.agents/notes/2026-10-05-account-status-readback.md)，
    判据在 `tests/select-plan.test.ts`
- **`checkin-ledger.ts`** —— **今日签到账本**（纯函数，不碰 IO）。
  - 导出：`applyLedger` / `recordToday` / `isRecordedToday` / `CHANNEL_WIDE` / 类型 `CheckinLedger`
  - 为什么需要：上游 CPA **自己缓存** `credits`（签到态随它回来），实测 `fetched_at`
    冻结 ≥3 分钟，只有写操作才推动刷新 → 「今天签过了却显示没签到，非得再点一次」
  - ⚠️ **只补不覆盖**：上游明确说 `false` 时不许翻成 `true`（上游能撤销签到）
  - ⚠️ 判定看「**任一键是今天**」，不是「优先哪个键」：开机补签只写渠道级，
    而某个号的账号级键可能还留着昨天 —— 按优先级判会让昨天那条挡掉今天那条
  - ⚠️ 存**日期**不存布尔：跨天自动失效，不需要清理逻辑
  - 实测与替代方案见[决策记录](../.agents/notes/2026-10-05-checkin-ledger.md)，判据在
    `tests/checkin-ledger.test.ts`
- **`action-outcome.ts`** —— 写操作返回的**归一**（纯判据，零 IO、只依赖契约）。
  - 导出：`normalizeActionOutcome`
  - ⚠️ **实测过的才映射**：`summary` 只在部分渠道出现（workbuddy 实测没有，trae 有），
    缺失时从 `results` 累加；`skipped` 优先于 `success`；Trae 0.12.82 只回
    `already_checked_in === true` 时也计入 already（不落进失败分支）
  - ⚠️ 上游形状只在这一处翻译；界面不许自己猜字段（F34）
  - 改后必测：`tests/action-outcome.test.ts`
- **`cpa.ts`** —— CPA 管理接口 HTTP 客户端（**只负责发包与错误形状**）。
  - 导出：`cpaFetch` / `json` / `CpaHttpError` / 类型 `CpaOptions` / `CpaRequestInit`
  - ⚠️ **调用点一律经 [gateway.ts](gateway.ts)**，不要自己拼 `cpaFetch(options(), …)` ——
    拼错一次就是「改了配置不生效」，且不报错
  - 密钥只在这一侧（宿主半边）流动，永不进缓存、永不下发浏览器
- **`gateway.ts`** —— 对 CPA 的**唯一通道**：就绪前置 + 读写 + 读缓存 + 失效。
  - 导出：`CpaGateway`（类）/ `cacheKeys` / 类型 `GatewayDeps` / `GateRefusal` / `CpaFetchLike`
  - `requireRunning()`（读前置）/ `requireReady()`（写前置，多一条密钥检查）——
    前者是**确保**在跑，必要时会按配置拉起 CPA（`manageLifecycle` 关着时不会）
  - ⚠️ 缓存键**必须**用 `cacheKeys` 构造器产出，`invalidateChannel` 用的就是它 ——
    手写字符串与失效前缀分开写时漏一个尾冒号就静默失效（实踩）
  - ⚠️ 新增一个读 key 就要在 `invalidateChannel` 加一行；判据在
    `tests/gateway.test.ts`（会遍历 `cacheKeys` 的产出）与 `tests/cache.test.ts`
- **`config.ts`** —— 配置 schema 与读取。
  - 导出：`Config` / `makeReadConfig` / 类型 `ConfigRefs` / `PluginConfig`
  - ⚠️ 全字段 `.volatile()`；值一律现读
- **`routes.ts`** —— 路由归一化与注册。
  - 导出：`normalizeRoutes` / `registerRoutes` / 类型 `RouteSpec` / `RoutesContext`
  - 兜住宿主路由契约（同 path 只注册一次、方法只有 GET/HEAD/POST）
  - 改后必测：同 path 多条目合并、非法方法被剔除、单条失败不拖垮其余
- **`cache.ts`** —— 读缓存与端口探活记忆（**机制**，不含策略）。
  - 导出：`CpaCache`（类）/ `ProbeCache`（类）/ 类型 `CacheStats`
  - 折叠面板一次点击里的并发读；失效由调用方按前缀发起 ——
    **清哪个前缀是 [gateway.ts](gateway.ts) 的事**，这里只提供能力
  - ⚠️ 两条缓存都**不抛错**，失效坏了只会静默变慢或显示旧值
  - 改后必测：`tests/cache.test.ts`（并发合并、写后失效、失败不留缓存）

## 能力模块（有副作用）

- **`credentials.ts`** —— 管理密钥与调用密钥。
  - 导出：`AdminKeyStore`（类）/ `ensureApiKey` / `CPA_API_KEY_REF` / 类型 `CredentialsService` / `LoggerLike`
  - `AdminKeyStore` 持有解析缓存；`ensureForAutoInstall` 是「沿用优先」的三步取值
  - 改后必测：只有明文能用（bcrypt 哈希必须被挡掉），判据 `tests/credentials.test.ts`
    —— 三步取值的顺序、解析优先级、`persist` / `ensureApiKey` 的静默失败面都在那里
- **`process.ts`** —— CPA 子进程托管。
  - 导出：`CpaProcess`（类）/ `resolveExe` / `probePort` / `waitForPort` / `defaultExeCandidates` / `DEFAULT_PORT`
  - 类型：`ProcessDeps` / `ChildProcessLike` / `PortState` / `EnsureResult`
  - `CpaProcess` 只关自己启的进程；`resolveExe` 的优先级见架构
  - ⚠️ **插件重载不杀 CPA**：`src/index.ts` 的 effect cleanup 不调用 `stopIfOwned()`；
    子进程句柄经进程级 `SharedChildStore`（`Symbol.for` 键，跨 HMR 重新 import）被新实例
    接管，`owned` 跨重载保持；只在宿主进程 `exit` 时 kill（显式 `runtime.stop()` 仍用于更新 dll）。
    判据 `tests/process.test.ts`「跨插件重载接管 CPA」→
    [决策记录](../.agents/notes/2026-12-28-cpa-survives-plugin-reload.md)
  - ⚠️ `isListening`（只读）与 `ensure`（可拉起）**语义不同**，别混用 ——
    调用方请走 [runtime.ts](runtime.ts) 的两个显式名字；`portState` 是第三个只读名字，
    它比 `isListening` 多回答「端口上的是不是自己人」
  - ⚠️ **启动输出落到文件，不用 pipe**：从前是 `stdio: 'ignore'`，于是上游自己说的
    失败原因（代际被拒 / 端口被占）全丢，`ensure()` 只剩一句 `start-timeout`。
    现在重定向到 `managedStartupLogPath()`，失败时读回尾部交给
    [startup-log.ts](startup-log.ts) 辨认。**pipe 是错的**：CPA 在文件日志关闭时
    （默认）把每条请求日志写 stdout，pipe 必须持续排空，排空一停就**阻塞 CPA 主进程**
    —— 详见[决策记录](../.agents/notes/2026-10-06-startup-output-file-redirect.md)
  - ⚠️ **超时 ≠ 失败**：`startTimeoutSeconds` 只是**一次等待预算**，用尽时子进程
    往往还在跑（实测 CPA 比 DSH 晚起 54 秒，默认预算 30 秒）。所以超时后
    **不丢弃「正在起」的记忆**，下次 `ensure()` 继续等那个 child 而**不重新 spawn**
    —— 等待因此跟着**用户动作**（面板每次请求都经 `requireRunning` → `ensure`）
    变成重试机会，**不需要任何轮询**。反向：child 已退出（`exitCode !== null`）
    必须能重新拉起，对着死进程空等比原 bug 更糟
  - ⚠️ **归属只在 `manageLifecycle` 为真时才判「外部占用」**：关掉生命周期 =
    用户明说「CPA 我自己管」，那时端口上有别人的实例是预期内的，报警只是噪音
  - `ProcessDeps` 的 `probe` / `spawn` / `resolveExe` / `pollIntervalMs` / `probeTtlMs` /
    `readStartupLog` / `pidAlive` / `sharedChild` 都**可选**，不传时生产行为逐字不变 ——
    存在的理由是这些路径**只能确定性测**（判据在 `tests/process.test.ts`，毫秒级跑完）
  - 改后必测：清空代理变量、带 `-no-browser`、只关 owned、
    **超时后不重复 spawn / 死进程可重 spawn / 失败原因认得对 / 归属反映此刻**
- **`startup-log.ts`** —— 从子进程输出里认出**启动失败的具体原因**。**纯函数**。
  - 导出：`classifyStartupIssue` / `expectedConfigVersionInLog` / 类型 `StartupIssue`（在 [contracts/](contracts/README.md)）
  - ⚠️ **规则顺序即优先级**：`config-version-rejected` 必须排在 `config-load-failed` 之前
    —— 上游把代际错误包在宽的那条里一起打（`failed to load config: unsupported config-version (expected 8)`），
    先匹到宽的就只剩「配置加载失败」，而真正可操作的是代际不符
  - ⚠️ **认不出就返回 `undefined`，不猜**：给一个错的原因比不给更糟 ——
    用户会照着它去修一个不存在的问题
  - ⚠️ 辨认靠**匹配上游文案**，上游改措辞即失效；失效只降级成「只知道超时」，不会给错原因
  - 改后必测：`tests/startup-log.test.ts`
- **`runtime.ts`** —— 「CPA 在不在跑」的唯一回答者。
  - 导出：`CpaRuntime`（类）/ 类型 `RuntimeDeps` / `RuntimeStatus`
  - `status()` 只读探活、**绝不起进程**（面板 `/status` 与路由注册表的判据用它）；
    `ensure()` 才可能按配置拉起（面板 `/start`、启动流程、读前置用它）
  - `status()` 另外回答两件面板必须知道的事：`foreign`（端口在监听但**不是自己人**，
    面板据此把绿点改成琥珀）与 `issue`（上次启动失败的具体原因）。两者都**原样透传**，
    在这一层被覆盖掉就没有第二次机会
  - ⚠️ 两者共用 `CpaProcess` 的探活记忆 —— **别再自己 `probePort`**，
    否则两条路径会给出相反的答案（状态条说「运行中」、列表报 `cpa-unavailable`）
  - 改后必测：`tests/runtime.test.ts`（含「`status` 一次都不许调 `ensure`」）
- **`ops/`** —— **业务层**：一域一个文件 + 组合根。
  - 导出：`createOperations` / 类型 `Operations` / `OpsDeps` / `OpsResult` / `OpsFailure`
  - 域：`accounts`（读账号 / 余额 / 模型目录 / 开学季券码）、`actions`（签到 / 任务 / 补签）、
    `enable`（启用态 / 设为唯一 / 优先级 / 意图）、`oauth`（标准 OAuth 起 / 查 / 取消）、
    `login`（Loomy 原生短信 / 密码登录）、
    `scheduling`（路由策略 / 调度模式 / 自动签到开关）、
    `pluginUpdate`（旧合集包查版本 / 更新 + 按渠道检查上游 release、停 CPA 后只替换有更新的 DLL；来源表 `channel-plugin-updates.ts`）、
    `modelVisibility`（哪些模型进**选择器** —— 只改界面清单，账号一个字节不动）、
    `modelHealth`（模型健康探测）、`prefs`（侧栏显示偏好）、`remove`（删除账号凭据）
  - **渠道差异只抄指针**：各渠道的账号 / 额度 / 模型 / 自动签到路径，以及 WorkBuddy 新旧
    插件路径并存的现状 → [channels/README.md](channels/README.md)；MiniMax 的
    `modelsFromCredentials` 逐凭据模型读取由本级 `accounts.models` 承担。
  - ⚠️ **自动签到开关**：读 / 写路径、字段名与写方法由 `ChannelSpec.autoCheckin` 决定
    （缺省 PATCH，Loomy 用 POST）；`ops/accounts.loadAccounts` 对 `readFrom !== accountsPath`
    的渠道额外读取并回传 `autoCheckin`，`ops/scheduling.setAutoCheckin` 写后回读并作废缓存。
    判据 `tests/auto-checkin.test.ts`。
  - ⚠️ 域的划分依据是**语义**：`actions` 作用于全部号含已禁用的（F35），
    `enable` 只动调度面 —— 这两件混在一起就会被「顺手跳过禁用号」改坏语义。
    同理 `modelVisibility` 与 `enable` **必须分开**：前者只让模型不进选择器
    （号、额度、调度全不受影响），后者真的把号从调度里拿掉 ——
    混一起最危险的后果是用户以为「不显示 = 不用了」
  - ⚠️ 每个改变 CPA 状态的写操作成功后要调 `gateway.invalidateChannel(plugin)`，
    否则用户看到旧值 —— 清哪些 key 由 [gateway.ts](gateway.ts) 决定
  - 被谁依赖：`route-table.ts` 的 `buildRoutes`、`boot.ts` 的启动流程
  - 模块手册 → [ops/README.md](ops/README.md)；越界由 `pnpm check:layering` 的
    `ops-no-outer` 拦（业务域不许引传输层与装配层）
  - 改后必测：`tests/ops-write-paths.test.ts`（写必失效 / 读不失效 / 记账本 / 回读说了算）

## 渠道与网络

- **`channels/`** —— 渠道知识的**唯一来源**（每个渠道一个 spec + 注册表）。
  - 上层只看统一形状；新增渠道 = 加一个 spec + 在注册表挂上，别处（面板 / 路由 / 别名 / 生成配置）全部派生
  - 模块手册 → [channels/README.md](channels/README.md)；越界由 `pnpm check:layering` 的 `channels-pure` 拦
  - ⚠️ **`CreditEntry` 只有 `remain` 必有**，`used` / `size` / `packages` 上游不给
    就是 `undefined` —— **绝不用 0 冒充**（trae 实测不给 used/size）。
    见[架构说明](../docs/ARCHITECTURE.md) F40 与
    [决策记录](../.agents/notes/2026-10-05-credit-shape-per-channel.md)
  - ⚠️ **`credits_pool_known` 与 `remain_known` 是两条轴**，别合并成一个字段
  - 改后必测：`normalizeAccounts` 对嵌套 credits 与 trae `credits_pool` 两套结构的解析、缺失字段是 `undefined`
- **`net.ts`** —— 带代理支持的 HTTP（下载用）→ **已归入 [`setup/`](setup/README.md)**
  （2026-10-05 纯物理迁移，见[决策记录](../.agents/notes/2026-10-05-p7-physical-relocation.md)）

## 模型路由

- **`route-registry.ts`** —— **保证 CPA 路由可用的唯一入口**。
  - 导出：`attachRouteRegistry` / `readStableCatalog` / `shrunkRows` / 类型 `RouteRegistryHost` / `RouteRegistryDeps` / `RouteRefresher` / `Clock` / `SyncResult` / `systemClock`
  - 一条链：**查 CPA 目录 → 算别名 → 补写配置 → 推 models**
  - 骨架在 `cordis.patch.yml`（随包发布），清单走 volatile —— **两层缺一不可**
  - ⚠️ **但骨架会被「同 id 的用户行」整行吃掉**（2026-10-19 实机）：profile 的
    `cordis.patch.yml` 若也写了 `- id: llm-pi-ai`，后层**整行替换、不深合并** ⇒
    随包发布的那些 `cpa-*` 行 **每次启动都不生效**，provider 只能靠运行时推；
    而推有三个空窗（装配时条目未出现、`boot` 链要等 CPA、设置写入重建 fiber），
    窗口里发消息就报 `no adapter registered for provider`。
    所以**覆盖了这个 id 的用户 patch 必须自己声明全部 `cpa-*` 骨架行**（`models` 省略即可 ——
    启动走 deferred 校验，空清单合法；只有运行时 update 是 strict）。
    本仓为此加了**幂等自愈**（见下方 `ensureProviders`），但自愈只能补「推晚」，
    补不了「一启动就没有适配器」——那一半只能靠 patch 层声明。
  - **一个渠道一个 provider 键**（`cpa-<渠道>`，2026-10-12）：模型选择器按 provider 分组，
    键名与组名从渠道注册表派生（`providerIdOf` / `providerLabelOf`，见
    [channels/README.md](channels/README.md)）；推送时**只动我们自己的键**
    （前缀命中的 + 历史键 `cpa`）并清掉本轮没有模型的组，别人的 provider 原样保留。
    ⚠️ 分组键是**已保存选择的一部分**（行键 `providerId/modelId`），改名 = 用户需重选一次，
    所以它是稳定契约；判据在 `tests/route-registry.test.ts` 的「按渠道分组」与
    「骨架与推送的分组一致」
  - **重载前后可见状态必须连续**：收到 `app-boot/config-reload` 先用**零 CPA 读**推回上一份成功清单
    （此刻基线只有骨架、没有 models，选择器会退化成显示 `provider/model` 并**停用 composer**），
    再读目录核对；读失败或读不全回推上一份，**无历史则保持空**；
    渠道读不全**不推清单也不写别名段**（别名段整段替换，半截等于删别名），
    别名与清单**共用同一次渠道读**。判据在 `tests/route-registry.test.ts`，
    见[决策记录](../.agents/notes/2026-10-05-route-reload-blank-window.md)
  - 同名模型按渠道拆行：每渠道一项，id 用该渠道别名、展示名是**模型裸名**
    （`glm-5.3`，渠道只由分组标题承载 —— 2026-10-17 根修去掉了 `WorkBuddy · ` 前缀；
    `name` 是纯展示载荷，路由身份全线是 `providerId/modelId`）
  - ⚠️ **清单只收「托管渠道的可用凭据」，认不出归属就不产出**（2026-10-07）：
    清单 = `(目录 id) ∩ (托管渠道可用凭据供给面的并集)`，标签只来自凭据所属渠道。
    三道闸：**未托管渠道连问都不问**（判据是「有没有 spec」，CPA 以后加渠道不改本仓代码）、
    **不可用凭据不供给**（读 `auth-files` 的 `disabled`/`status`/`unavailable` ——
    实测 `status=error`+`unavailable=true` 的号照样报模型）、**认不出归属不产出行**。
    `CPA · xxx` 兜底已删除 —— 它在**谎称** CPA 自有，且与「这轮读丢了归属」同形。
    变更新增健康度字段**一律当可用**（「过滤过头」比多列几个调不通的模型严重）；
    判据在 `tests/route-registry.test.ts`「供给面只收托管渠道的可用凭据」，
    见[决策记录](../.agents/notes/2026-10-07-model-routes-managed-healthy-only.md)。
    ⚠️ 被挡掉的号要**记进 `ReadySnapshot.dropped`**（不能只是 `return`）：
    那是目录护栏的**逃生口信号** —— 不记的话，用户一禁用账号，
    那份少了模型的清单就会被护栏判成「读残」而**永久卡在旧值上**
  - ⚠️ **算「同名」前必须剥掉渠道前缀**：`auth-files/models` 返回的是**别名形态**
    （`wb/glm-4.6`），原样收键会让同模型的两条别名变成两个键 → `overlaps` 恒为空 →
    别名不再生成（**静默**退回跨渠道轮询）。剥前缀只认已知渠道前缀，
    第三方自带的 `vendor/xxx` 不参与同名判定；
    判据在 `tests/route-registry.test.ts`（「同名的识别要剥掉前缀」两组）
  - 目录稳定检测用**指数退避**（250ms 起、翻倍、4s 封顶），不许固定间隔 ——
    冷启动等凭据分批加载，已稳定场景两次快读即收敛；
    判据在 `tests/route-registry.test.ts`
  - ⚠️ **「稳定」看内容，不看条数**（2026-10-06，第 2 层的根）：
    旧判据是「连续两次**计数**一致」，但计数相等**不等于**目录没变 ——
    CPA 换凭据 / 刚加完号时，内容变了而条数恰好没变 ⇒ 陈旧目录被当成新事实推出去，
    与渠道供给面对不上（与 `CPA · xxx` **同源**，方向相反）。
    判据改为「**排序后的 id 集合**连续两次相同」；指纹排序后比较，
    免得上游重排被误判成「还在变」而白等满预算
  - ⚠️ **「就绪」是一个统一判据，不是「每个读各自成功」**（2026-10-06）：
    模型目录（`/v1/models`）与渠道供给面（`auth-files/models`）**分开读、无同步**，
    各自判断自己的成败 —— 于是「目录齐了、归属没齐」时**两边都算成功**，
    推出去的清单里独供模型落进 `CPA · xxx` 兜底名（实机两次症状同根）。
    现在读收在 **`readReadySnapshot`** 一处，由 **`agreeOnOwnership`** 裁决：
    供给面为空 = **还没读到**（继续等）；供给面有内容而某 id 仍无归属 = **确属无归属**
    （是事实，可以推）。**本函数不读 CPA**（`buildProfileFrom` 纯计算）——
    读全在一处，判断才可能一致
  - ⚠️ **暂时 vs 永远必须分开**（否则一个坏渠道把门永久卡死 → **所有**模型消失）：
    404/401/403/410 = **永久** → **跳过**该渠道、推其余，且**不写别名段**
    （别名整段替换，少一个渠道等于删别名）；其余（超时/5xx/连接被拒）= **暂时** → 等。
    判据 `failureKindOf`，边界见 `tests/route-registry.test.ts` 的
    「跳过永久坏渠道」与「暂时读不到时要等」两条配对
  - ⚠️ **启动不等读，直接用磁盘缓存**（2026-10-06，实机第三例的修法）：
    实测把「进程启动」与「凭据加载」分开了 —— DSH→CPA 进程差 **7.6 秒**，
    `/v1/models` 只要 **2–4ms**（读的是内存注册表，**与凭据无关**），
    而**凭据注册是秒级的**。于是端口一通目录就有内容、供给面还空着 →
    归属算不出 → `CPA · xxx`（用户「点一下两秒就好」正是那个窗口）。
    **修法不是「判断供给面好了没」**（「还在长」与「永远长不出来」在时间上不可区分），
    而是**启动就不等**：推上次完整成功过的那份（`readCachedRoutes`），
    再后台读新的。
  - **快路径与慢路径都在 `refresh` 里，一个时机共用一个实现**：
    快 = 零读推回 `lastGood`（启动来自磁盘缓存、重载来自本进程上次成功）；
    慢 = `readReadySnapshot` → 完整则 `pushProfile` + 写缓存。
    ⚠️ `lastGood` **同时是磁盘缓存的运行时镜像**，且**只在完整快照时更新** ——
    一处赋值管住「重载回推什么」与「下次启动用什么」两件事，半成品进不来。
    **写缓存只在「读全 + 没跳过任何渠道」时**（跳过意味着清单少一块，缓存下来
    下次启动会未经任何读推给用户）
  - **「等多久」只有一处入口：注入的 `Clock`**（`deps.clock`，默认 `systemClock` = 真实计时器）。
    ⚠️ 别在等待路径上直接写 `setTimeout` / `Date.now`：那会让「间隔序列」和
    「等到上限就收场」变得只能拿真时间测（10 秒级），退化了也未必红 ——
    见[决策记录](../.agents/notes/2026-10-06-route-clock-injection.md)
  - ⚠️ **写盘与推送前必过「目录护栏」**（2026-10-07，`shrunkRows`）：
    问的不是「齐了吗」（答不了 ——「还在长」与「永远长不出来」在时间上不可区分，
    前五轮都卡在这个阈值上），而是「**比上一份差吗**」（答得了：CPA 的目录只会因加号增长）。
    ⚠️ **比较单位是「渠道 + 模型裸名」，不是行 id** —— 一个渠道消失后别名不再生成、
    **别的渠道**的行会从 `wb/glm-5.3` 改回裸名，拿行 id 比会把这次**合法改名**
    当成缩水拦下，于是「跳过坏渠道」的逃生口根本走不通。
    ⚠️ **放行按渠道、不整体放行**：整体放行的话，用户只要有一个长期禁用的号，
    护栏就永久失效 —— 那正好把本批要治的病放回来。
    被挡住时走 `degrade` 回推上一份，**不写盘、不写别名段、不推**。
    判据在 `tests/route-registry.test.ts` 的「目录护栏与有限重读」，
    见[决策记录](../.agents/notes/2026-10-07-catalog-shrink-guard.md)
  - **有限重读**（`RETRY_DELAYS_MS` = `2/5/15/30s`，**四次封顶**）：
    只在**会改 CPA 注册表**的时机排 —— `boot` / `setup` / `oauth`；
    ⚠️ `config-reload` **不排**（它每次设置写入都到，挂上就是无脑轮询）。
    三条硬约束缺一不可：**由迹象触发**（本轮读到残缺）、**次数有上限**、
    **不叠加两条链**（`chainPromise`）。收场两种：重读拿到更好的 → 立刻收场；
    四次都没更好 → **放行**（否则一次真的缩水会让**已删除的模型**永远留在选择器里）。
    ⚠️ 放行时**不写别名段**：那一份按定义可疑，而别名段是整段替换
  - `attachRouteRegistry` 交出的是**可调用对象** `RouteRefresher`：
    调用它照旧（`ensureRoutesFresh(trigger)` 逐字不变），另多一个 `settled()`
    给判据与收尾等后台重读链 —— 链是后台跑的（不许把调用方卡在 52 秒上），
    没有它判据只能靠 `tick()` 猜时间
  - ⚠️ 行归属表（模型 id → 渠道）随缓存落盘（`state.ts` 的 `channels`）却
    **不 bump 缓存版本**：老文件缺它 ⇒ 解析成空表 ⇒ 护栏走**保守路径**，
    语义仍正确；bump 反而作废一份完好缓存、把「首次启动什么都没有」请回来
  - ⚠️ 目录与 `baseURL` 都经 [gateway.ts](gateway.ts)、探活经 [runtime.ts](runtime.ts) ——
    **别自己 `probePort`**：那会另开一条探活路径，与面板的 `/status` 给出相反答案
  - ⚠️ **必须订阅 `app-boot/config-reload`**：宿主每次重建 profile 都 emit 它，
    而重建会抹掉运行时注入的 volatile 值（`app-boot/src/index.ts:289` → `:300`）。
    不订阅 = 路由在第一次设置写入后永久消失，2026-10-04 实测（[issue #9](https://github.com/cslkkl/dsh-cpa-switch/issues/9)）
  - ⚠️ **输出上限逐行声明**（2026-10-08）：每行按配置 `maxOutputTokens`（`0` = 不声明）
    与校准表的 `ModelCaps.maxOutputTokens` 落出 `maxTokens`；**只写正整数** —— 写 0 / 非法值
    会让**整个 provider 注册失败**。声明**只对会把值送进上游的渠道生效**（2026-10-08 实测 workbuddy；
    当时 qoder / trae 到不了上游，qoder 已退役），判据在 `tests/route-registry.test.ts` 的「输出上限声明」，
    出处见[实测报告](../docs/audits/2026-10-08-cpa-stream-probe.md)附录
  - 恢复挂在「配置可能变」这个**语义**上，不是挂在 boot / setup / oauth 这些**时机**上
  - ⚠️ **缓存里的 `baseURL` 只是旧值**：每次推送（含启动缓存快路径与降级回推）都按当前
    `DSH_CPA_SWITCH_ROUTE_BASE_URL` 重算（见[架构说明](../docs/ARCHITECTURE.md) §8.3）
  - ⚠️ **恢复缓存时按当前注册表过滤退役渠道**：只保留 `providerIdOf` 仍在役的组与行归属，
    否则退役 provider 会被推回选择器（见[架构说明](../docs/ARCHITECTURE.md) §8.5）
- **`model-alias.ts`** —— 同名模型的「渠道 / 模型」唯一别名。
  - 导出：`buildAliasTable` / `aliasFor` / `channelPrefix` / `bareModelNameOf` /
    `renderAliasYaml` / 类型 `AliasTable`
  - 不拆的话 CPA 会在所有供给该模型的渠道之间轮询，面板选了哪个渠道都名不副实
  - ⚠️ 别名表**必须用实时目录现算**：渠道目录随账号增减变动，抄死的清单必然过期，
    而过期意味着「该拆的没拆」—— 静默失效
  - ⚠️ **「识别别名」与「生成别名」是两条判据**：识别看**拼形**（`<渠道前缀>/…`，
    别名是写进配置的持久状态），生成看**当前重名**（不重名的不配别名）。
    混在一起会让插件认不出自己写过的别名 → 展示名出现 `wb/xxx`：
    [决策记录](../.agents/notes/2026-10-06-alias-identity-vs-generation.md)
  - ⚠️ **`bareModelNameOf` 是「渠道报的 id → 裸名」的唯一实现**（2026-10-13）：
    路由侧的行身份（`row.bare`）与「隐藏模型」的键都从它派生 —— 两边口径漂开是
    **静默的**（用户勾了隐藏，清单里那一行照样在）
  - 改后必测：`tests/model-alias.test.ts`、`tests/route-registry.test.ts`
- **`model-caps-audit.ts`** —— 校准表体检的**纯判据**：渠道目录 vs 表差在哪。
  - 导出：`diffModelCaps` / `capsAuditIsClean` / `capsSuggestionOf` / 类型 `CapsAuditReport` / `MissingModel` / `WindowMismatch` / `StaleModel`
  - 四类差异：`actionable`（表里没有、渠道侧**有**出处）/ `noSource`（没出处，走兜底，**不算待办**）/
    `mismatch`（数值不同）/ `stale`（表里有、目录里没有，**不自动删**）
  - ⚠️ **零 IO**：读渠道与落盘在 `caps-overrides.ts`，报告排版在 `scripts/audit-model-caps.mjs`
    —— 判据要能被单独测，同一份逻辑抄两遍必然漂开
  - 判据 `tests/model-caps-audit.test.ts`
- **`caps-overrides.ts`** —— 校准表的**运行时修正**：新模型出现时自动补上窗口。
  - 导出：`readCapsOverrides` / `capsOverrideOf` / `capsWithOverrides` / `workbuddySourcesFrom` /
    `readWindowSources` / `syncCapsFromCatalog` / 类型 `CapsOverride` / `CapsSyncOutcome`
  - 落地文件 `storages/cpa-model-caps-overrides.json`；由 `route-registry` 在**读全**目录那一轮
    调用（与写路由缓存同一个判据 —— 渠道读不全时比不上）
  - ⚠️ **三条硬口径**：① 只在代码表**没有该模型**时补（表是人写的有出处值，不许被运行时覆盖）；
    ② **没有出处就什么都不写**（不编数字，宁可走明确的兜底 262144）；③ 补过的值落盘
    （下次目录读不全时它自己就是出处）
  - ⚠️ 窗口出处今天只有 WorkBuddy 一个（桥的 `.workbuddy-catalog.json`）；其余托管渠道的
    模型目录只给模型名、不给窗口字段，所以**只报告、不补** —— 渠道侧证据不足
  - 判据 `tests/model-caps-audit.test.ts`；流程见 [../docs/MODEL-CAPS.md](../docs/MODEL-CAPS.md)
- **`model-caps.ts`** —— 模型能力（上下文窗口 + 图像输入 + 思考档位）校准表。
  - 导出：`capsOf` / `calibratedChannels` / `calibratedTable` / `capSources` /
    `reasoningEffortsOf` / `offSpellingOf` / 类型 `ModelCaps` / `ReasoningLevel` / `CapSources`
  - ⚠️ **路由级 `reasoning`（默认档位）是禁区**：曾为去掉选择器 `Default` 行而声明，
    2026-10-27 因「摘掉档位的模型整轮崩」删除 —— 选择器里那行 `Default` 由宿主补，
    就是「由上游决定」的兜底；理由见
    [决策记录](../.agents/notes/2026-10-06-reasoning-default-row-removed.md)
  - ⚠️ **262144 是宿主 `dsh-llm-pi-ai` 的兜底值，不是模型真实能力**；
    CPA 的 `/v1/models` 实测只给 `id` / `object` / `owned_by`
  - ⚠️ **但「不报容量」的原因不是 CPA 不支持透出** —— 上游 `openai` handler 会在
    registry 里该模型 `ContextLength > 0` 时输出 `context_length`，
    插件总线（`sdk/pluginapi/types.go`）也带这些字段；**是渠道插件没填值**。
    所以人工表是在**等渠道插件**，不是等 CPA 加功能：
    [决策记录](../.agents/notes/2026-10-06-why-manual-table-remains.md)
  - 校准值按**渠道**存 —— 同一模型名在不同渠道上限可能不同；查不到就留兜底
  - **出处分三档**（官方 / 第三方 / 无来源），第三方档的值**未官方确认**：
    分档由 `capSources()` 现查，理由见[决策记录](../.agents/notes/2026-10-06-model-caps-source-tiers.md)
  - ⚠️ **`supportsImages` 只在确认支持时写 `true`，没有 `false`** ——
    判定方向与窗口**相反**（不写＝保守），理由见
    [决策记录](../.agents/notes/2026-10-06-model-ownership-and-image-capability.md)
  - ⚠️ **`contextWindow` 可以缺**（2026-10-12 起）：档位与窗口是**两条独立的证据轴**，
    Trae 平台模型按渠道口径窗口不填（走宿主兜底 262144）却可能需要档位标记 ——
    缺省时推送侧**一个字段都不写**，所以「只有档位标记」与「压根没条目」行为逐字相同
  - **档位声明（逐模型）**（`false` / `swapped` 只在**多次重复实测**后写，单次会翻类）：
    - 不写 = **默认两档**（`off` / `high`，按渠道换「关」词）
    - `reasoningEfforts: false` —— **摘掉档位**（关那一档照样思考的「关不掉」且上游没给
      可选档位、两档都 0 思考的「真·假 high」）。省略后宿主不显示该模型的 Effort 行
    - `reasoningEfforts: readonly ReasoningLevel[]` —— **上游逐模型声明的档位**
      （2026-12-29 起：WorkBuddy 23 条照凭据快照、Loomy 5 条照 `/loomy/models`、MiniMax 3 条
      照上游目录 `effort_options`、Trae 24 条照原始 `reasoning_effort_config`；`none` 归一为
      `off`；Trae 目录原生 `light` / `extra_high` 归一成 low / xhigh，发送宿主键（实测 CPA
      只收 low/high/xhigh，拒 light/extra_high）。写错档位名会让整个 provider 注册失败；依据见
      [全渠道决策记录](../.agents/notes/2026-12-29-reasoning-efforts-all-channels.md)）
    - `NO_EFFORT_CHANNELS`（当前仅 `raccoon`）—— **整渠道暂不声明档位**（上游要顶层
      `raccoon_thinking_level`，CPA freetier 插件不翻译）→ `reasoningEffortsOf` 一律返回 undefined
    - `reasoningEffortsSwapped: true` —— **对调两个档位的值**（方向相反的模型：
      关比开想得多）。界面仍是关/开两个键，只把发出去的词换过来。
      ⚠️ 它**只修方向**，不保证「关 = 0 思考」
    - `false` / 数组与 `swapped` **互斥**；默认两档里「测不准」（两档区间重叠）的**一律不标**
  - 判据 `tests/model-caps.test.ts`（含全表不变量：互斥、只认 `true`、窗口写成正整数、
    显式档位只用宿主键、四渠道逐模型表）；`tests/model-reasoning.test.ts` 另钉 Trae 拼写与
    Raccoon 整渠道隐藏；
    分类口径与清单见[决策记录](../.agents/notes/2026-10-12-reasoning-effort-retriage.md)
  - 改后必测：`tests/model-caps.test.ts` + `tests/model-reasoning.test.ts`

## 运行时状态文件：**谁写的**、能推出什么

> ⚠️ 先分清属性：`~/.dsh/**` 全是**个人运行时数据**（不在本仓、不入库、不属文档网络）。
> 仓库里只有代码与文档。**排查时看的是产出，别把它当成代码的一部分去改。**

这些文件**不是同一种东西**，混着看就会把「用户的选择」误读成「bug」：

| 文件（`$DSH_HOME/storages/`）  | 谁写的       | 它是                                           | 看到它说明                      | ⚠️ 不能据此推断                     |
| ------------------------------ | ------------ | ---------------------------------------------- | ------------------------------- | ----------------------------------- |
| `cpa-panel-accounts.json`      | **只有面板** | **用户意图**：谁该启用（`source: panel` 才算） | 用户点过的开关 / 设为唯一的结果 | 上游此刻的实际启用态（会漂移，F51） |
| `cpa-panel-hidden-models.json` | **只有面板** | **用户意图**：哪些模型被勾掉不显示             | 用户主动隐藏了这些模型          | 「这些模型不可用」——它们照常能调    |
| `cpa-panel-routes.json`        | 插件（派生） | **上一次成功的输出**：推给宿主的模型路由清单   | 上次真的读全并推成功过          | 「系统当前就该是这样」              |
| `cpa-panel-checkin.json`       | 插件（派生） | 签到 stamp + 今日账本                          | 今天签过哪些、哪一轮补过        | 「CPA 侧一定生效了」——以回读为准    |
| `cpa-panel-run.json`           | 插件         | 跨进程的 CPA pid 归属记忆                      | 上一次是**我们**起的 CPA        | 「CPA 现在在跑」（进程可能已死）    |
| `cpa-panel-exe.json`           | 插件         | CPA 可执行文件的下载记忆                       | 装过哪个 exe、从哪来            | 「文件还在、还能跑」                |
| `cpa-panel-install.json`       | 插件         | 渠道插件的安装记录（tag / 来源）               | 装过哪个版本                    | 「现在装着的就是它」（可能被换过）  |

**照这张表的顺序排查**（省下的是一次误判）：

1. 现象在**派生**文件里（少一组、少一行、数字旧）⇒ 先去看**意图**文件是不是用户自己关的，
   再去读 CPA。**派生文件 = 上一次成功的输出，不是系统的真相**；
2. 现象在**意图**文件里（不该有的记录、缺 `source: panel`）⇒ 那是**写入口**的问题，
   查面板的写路径与 `tests/state-lost-update.test.ts`；
3. 两边都对不上 ⇒ 才轮到「上游/运行时」这一层（F51 的漂移、CPA 没起来）。

⚠️ **2026-10-19 实踩（就是这张表要防的那件事；当时 Qoder / ZCode 还在役，现均已移除）**：`cpa-panel-routes.json` 里只有
`cpa-workbuddy` / `cpa-trae` / `cpa-qoder` 三组，没有 `cpa-zcode`。当时的判断是
「少了一组 = 推送有 bug」，而真相是**维护者自己把 zcode 的模型全勾掉了**（因为他现在
用选择器挑模型，不需要那组）。**派生文件缺一项，第一嫌疑永远是用户意图，不是代码。**

同一个文件里还有一处**看起来乱、其实是设计**的东西，一并记下，免得再误判：

| 字段                    | 例                                 | 为什么是这样                                                       |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------ |
| `profile.models[].id`   | `wb/deepseek-v4.1-flash`、`trae/…` | **路由身份**：同名模型两个渠道都供时，带前缀才分得出走哪个渠道的号 |
| `profile.models[].name` | `deepseek-v4.1-flash`              | **显示名**：一律裸名，渠道由分组标题承载（2026-10-17 定案）        |
| `profile.models[].id`   | `glm-5.3-flash`、`kimi-k2.7`       | 上游目录**本来就是这些名字**，我们不猜、不改名                     |

## 子目录

- `ops/` —— 业务层（一域一文件）→ [ops/README.md](ops/README.md)
- `setup/` —— 环境准备（下载 / 校验 / 解压 / 写配置）→ [setup/README.md](setup/README.md)
- `client/` —— 浏览器半边 → [client/README.md](client/README.md)

## 内部 HTTP 路由

浏览器半边只调这些路由，**不带任何密钥**。宿主半边是唯一持有密钥的一侧。

| 路由                                 | 方法     | 作用                                                                                                                                                                                              |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/v1/cpa/setup`                  | GET/POST | 环境状态 / 一键下载 CPA 与渠道插件                                                                                                                                                                |
| `/api/v1/cpa/plugins-update`         | GET/POST | 渠道插件查版本（`?key=`）/ 更新（停 CPA → 覆盖替换）                                                                                                                                              |
| `/api/v1/cpa/channel-plugins-update` | GET/POST | 按渠道检查 / 更新上游插件（GET 只读 CPA 插件元数据；POST 停 CPA → 逐个替换有更新的 DLL，并为新装插件补 enabled；POST `{action:"repair"}` 走渠道自愈：补缺件 / enabled / 换旧 DLL 后重新启动 CPA） |
| `/api/v1/cpa/status`                 | GET      | CPA 运行状态、端口、是否已配密钥                                                                                                                                                                  |
| `/api/v1/cpa/admin-key/reveal`       | POST     | 显式取回本机管理密钥（面板「密钥」按钮点击才发；不缓存、不写日志）                                                                                                                                |
| `/api/v1/cpa/plugins`                | GET      | 已装渠道列表与能力（每项带派生字段 `providerId`）                                                                                                                                                 |
| `/api/v1/cpa/accounts?plugin=`       | GET      | 账号 + 余额（`&fresh=1` 跳过缓存）                                                                                                                                                                |
| `/api/v1/cpa/models?plugin=`         | GET      | 该渠道可选模型                                                                                                                                                                                    |
| `/api/v1/cpa/school`                 | GET      | 成长中心（任务 / 奖励）信息                                                                                                                                                                       |
| `/api/v1/cpa/action`                 | POST     | `{plugin, kind, authIndex}` → 签到 / 任务                                                                                                                                                         |
| `/api/v1/cpa/account-select`         | POST     | `{plugin, authIndex}` → **选择账号**（启用它，同渠道其余自动禁用）                                                                                                                                |
| `/api/v1/cpa/account-enabled`        | POST     | `{plugin, authIndex, enabled}` → 单个启用 / 禁用                                                                                                                                                  |
| `/api/v1/cpa/account-remove`         | POST     | `{plugin, authIndex}` → **删除**该号的凭据文件（不可逆，拿回来必须重新授权）                                                                                                                      |
| `/api/v1/cpa/account-intent`         | GET/POST | 读 / 恢复「用户上次的账号选择」                                                                                                                                                                   |
| `/api/v1/cpa/account-drift`          | GET/POST | GET 只探不写（`?plugin=`，**便宜探针**）；POST `{plugin}` → 把**被上游重新启用**的用户禁用号禁回去（只此一个方向）                                                                                |
| `/api/v1/cpa/auth`                   | GET/POST | 起登录（`?plugin=`）/ 查进度（`?state=`）/ 取消（POST + `{state}`）                                                                                                                               |
| `/api/v1/cpa/auto-checkin`           | GET/POST | 自动签到开关                                                                                                                                                                                      |
| `/api/v1/cpa/channel-switch`         | GET/POST | 渠道级布尔开关（如 Loomy 的「用完每日积分即停」）：值随 `/accounts` 回来，这条是写与独立诊断                                                                                                      |
| `/api/v1/cpa/model-rows`             | GET      | 某渠道**会被推送的候选行**（面板勾选清单的来源，键与推送侧同一份）                                                                                                                                |
| `/api/v1/cpa/model-visibility`       | GET/POST | 哪些模型进**选择器**（`{channel, names}` 是**要隐藏**的那批）                                                                                                                                     |
| `/api/v1/cpa/model-health`           | GET/POST | 模型健康探测：`GET ?plugin=` 只列能探哪些；`POST {plugin}` **真跑一轮**（会烧额度）→ 每行 `healthy`/`empty`/`failed`；⚠️ 401/403 时整轮 `ok:false`（钥匙不对不是「模型全坏」）                    |
| `/api/v1/cpa/panel-prefs`            | GET/POST | 显示偏好：`{sidebarEntry}` 有没有侧栏入口，**默认关**（**唯一不碰 CPA 的写**）；打开后入口就是侧栏栏上那一行                                                                                      |
| `/api/v1/cpa/routing`                | GET/POST | 路由策略（读写）                                                                                                                                                                                  |
| `/api/v1/cpa/scheduler-mode`         | POST     | 把各渠道 `scheduler_mode` 归一到 `off`                                                                                                                                                            |
| `/api/v1/cpa/priority`               | GET/POST | 账号使用顺序（面板已无 UI，脚本用）                                                                                                                                                               |
| `/api/v1/cpa/start`                  | POST     | 手动拉起 CPA                                                                                                                                                                                      |

> 上表是**可读索引**；权威事实源是 [route-table.ts](route-table.ts) 的 `buildRoutes()`。

**改路由前必读**：同一 `path` 只能注册一次（多方法合并在一个条目里）、
方法只有 `GET`/`HEAD`/`POST`。违反任一条会让**所有**路由失效。
[routes.ts](routes.ts) 会归一化兜底，但新增路由仍要走 `RouteSpec`。
契约边界见 [架构说明](../docs/ARCHITECTURE.md)。

**为什么 `routing` 不读各渠道 `scheduler_mode`**：它曾顺带循环读各渠道的 `/config`，
而界面从不消费那份数据 —— 每次打开面板白付 4 次 CPA 往返。
要归一化它请用显式的 `POST /scheduler-mode`，别混进读路径。

## 变更影响路由

**本目录（`src/`）的每一行**；跨模块的（`package.json`、`.github/**`、`scripts/**`）在
根 [../AGENTS.md](../AGENTS.md) 的同一节。浏览器半边的行在
[client/README.md](client/README.md) 的同一节。

| 改了                                                        | 必须同步                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 路由表（[route-table.ts](route-table.ts)）                  | 同步本文件的路由表；**同 path 只能注册一次、方法只有 `GET`/`HEAD`/`POST`**（违反任一条让**所有**路由失效）；表与本文件的索引由 `tests/route-table.test.ts` 钉成一致                                                                                                                                                                                                                                                                                |
| [index.ts](index.ts) 装配                                   | 只挂线：造对象、挂 effect、注册路由；**流程与表都不在这里**（[决策记录](../.agents/notes/2026-10-05-assembly-layer.md)）                                                                                                                                                                                                                                                                                                                           |
| [boot.ts](boot.ts) 启动流程                                 | 顺序「先补环境再启动」不许反（否则环境不全被掩盖）；每步都要看 `isCancelled()`；补装异常必须就地吞掉（F17）；⚠️ **推模型路由不许挂在「CPA 此刻在不在跑」上**（F50）—— 无条件推并记下结果，判据 `tests/boot.test.ts`                                                                                                                                                                                                                                |
| [setup/**](setup/README.md) 环境准备层                      | 能力层：**不许**反向依赖装配层、业务层与对 CPA 的通道（`setup-no-outer` 拦）；手册见 [setup/README.md](setup/README.md)                                                                                                                                                                                                                                                                                                                            |
| [route-registry.ts](route-registry.ts)                      | 模型路由唯一入口：目录与 `baseURL` 经 `gateway`、探活经 `runtime`，**别自己 `probePort`**；等待一律走注入的 `Clock`，**别裸写 `setTimeout` / `Date.now`**；**装配即把缓存清单推出去**（零读，F50）、**写盘与推送前必过目录护栏**（F49）。见[决策记录](../.agents/notes/2026-10-06-route-clock-injection.md)、[装配即推](../.agents/notes/2026-10-07-stamp-model-list-at-mount.md)、[目录护栏](../.agents/notes/2026-10-07-catalog-shrink-guard.md) |
| [gateway.ts](gateway.ts) 对 CPA 的通道                      | 读写一律 `gateway.fetch()`、前置用 `requireRunning` / `requireReady`；**缓存键必须用 `cacheKeys` 构造器**（键即失效前缀），新增读 key 要同步 `invalidateChannel`；判据 `tests/gateway.test.ts`                                                                                                                                                                                                                                                     |
| [runtime.ts](runtime.ts) 运行态门面                         | `status()` **绝不起进程**、`ensure()` 才可能拉起；两者共用同一份探活记忆，**不许再开第三条探活路径**（判据 `tests/runtime.test.ts`）                                                                                                                                                                                                                                                                                                               |
| [process.ts](process.ts) / [startup-log.ts](startup-log.ts) | **CPA 起不来的原因必须可观测**：子进程输出**落文件不落 pipe**；端口归属是**推断**且只在 `manageLifecycle` 为真时报；**认不出就不报原因**（给错的原因比不给更糟）。同步 [架构说明](../docs/ARCHITECTURE.md) F46 + `tests/startup-log.test.ts` / `tests/process.test.ts`                                                                                                                                                                             |
| [ops/**](ops/README.md) 业务层                              | **一域一文件，域按语义分**：`actions` 作用于全部号含已禁用的（F35）、`enable` 只动调度面；域之间不许互相 import，共享的下沉到 `ops/result.ts`；越界由 `check:layering` 的 `ops-no-outer` 拦。（[决策记录](../.agents/notes/2026-10-05-ops-domains.md)）                                                                                                                                                                                            |
| 写操作（`ops/**` 里改 CPA 状态的那些）                      | 成功后必须 `gateway.invalidateChannel(plugin)`（跨渠道用空串）；**界面值取回读**（F33）；改启用态要回读确认 + 逐个容错（F43）；判据 `tests/ops-write-paths.test.ts`                                                                                                                                                                                                                                                                                |
| [select-plan.ts](select-plan.ts)                            | 「设为唯一」的目标状态计算与回读验证（纯函数）；同步[决策记录](../.agents/notes/2026-10-05-account-status-readback.md) + `tests/select-plan.test.ts`                                                                                                                                                                                                                                                                                               |
| [intent-drift.ts](intent-drift.ts)                          | 「用户禁用被上游撤销」的判定（纯函数，**只往禁用方向**）；改它要同步 [ops/README.md](ops/README.md) 与 [client/README.md](client/README.md)（两侧共用这一份判据）+ `tests/intent-drift.test.ts`                                                                                                                                                                                                                                                    |
| [drift-guard.ts](drift-guard.ts)                            | 漂移守卫（宿主常驻，每 5 分钟一轮）：**只恢复、不重判**、**不抛**（抛了会静默断链）、有改动才记日志。判据 `tests/drift-guard.test.ts`                                                                                                                                                                                                                                                                                                              |
| [channels/**](channels/README.md)                           | 渠道知识**唯一来源**：新增渠道 = 加一个 spec + 在注册表挂上，面板 / 路由 / 别名 / 生成配置全部派生（[手册](channels/README.md)）                                                                                                                                                                                                                                                                                                                   |
| [contracts/**](contracts/README.md)                         | 两半共享的**纯类型**：只有 `import type`、零运行时依赖；改字段同批改两半，`pnpm check:layering` 与两半 typecheck 会红                                                                                                                                                                                                                                                                                                                              |
| [ids.ts](ids.ts) / [paths.ts](paths.ts)                     | 标识与路径的**唯一登记处**：包名必须与 `package.json` 一致（`verify-artifacts` 对照）、家目录必须认 `DSH_HOME`（`tests/paths.test.ts`）                                                                                                                                                                                                                                                                                                            |
| [state.ts](state.ts) 状态写入                               | **只有读改写单入口**（`updateXxx(改法)`，传函数不传值）：整段同步、没有 `await`。⚠️ 加「整份覆盖」的写函数、或把读提前到 `await` 之前，都会**无声**吞掉中间别人的写入（[决策记录](../.agents/notes/2026-10-06-state-single-entry.md)、`tests/state-lost-update.test.ts`）                                                                                                                                                                          |
| [checkin-ledger.ts](checkin-ledger.ts)                      | 今日签到账本：**只补上游没说的那一格，不覆盖上游的 `false`**；判定看「**任一键是今天**」而非「优先哪个键」；同步[决策记录](../.agents/notes/2026-10-05-checkin-ledger.md) + `tests/checkin-ledger.test.ts`                                                                                                                                                                                                                                         |
| [model-caps.ts](model-caps.ts)                              | 能力校准表 + 思考档位契约（三条不报错的坑见 [AGENTS.md](AGENTS.md)）；⚠️ **路由级 `reasoning` 是禁区**（曾用来去掉 `Default` 行，会让摘掉档位的模型整轮崩，已删）；⚠️ 声明形状写错是**整个 provider 注册失败、所有模型一起消失**。判据 `tests/model-reasoning.test.ts` + `tests/model-caps.test.ts`；**新模型怎么查窗口与档位** → [../docs/MODEL-CAPS.md](../docs/MODEL-CAPS.md)                                                                   |
| 新增模型（渠道目录里多了一条）                              | **先查两样**：① 上下文窗口 ② **有没有看图能力** —— 少一样就**零报错**地给用户一个假数字/假能力（图像漏标还会让「加图」看起来不存在）。运行时自动补窗口（[caps-overrides.ts](caps-overrides.ts)），**看图能力不自动补**（标错会让会话卡死）。步骤 → [../docs/MODEL-CAPS.md](../docs/MODEL-CAPS.md)                                                                                                                                                  |
| [tsdown.config.ts](../tsdown.config.ts) 的 externals        | 漏一项会把 React 内联进浏览器产物                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 改对外契约                                                  | 同步 [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 与 `package.json` 版本                                                                                                                                                                                                                                                                                                                                                                     |
| 改渠道差异 / 配置项                                         | 同步根 [../README.md](../README.md) 的渠道能力矩阵 / 配置表                                                                                                                                                                                                                                                                                                                                                                                        |
| 新增模块                                                    | 回填本文件                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## 参考

- 为什么这样设计 → [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)
- 在这里工作的约束 → [AGENTS.md](AGENTS.md)
- 根索引 → [../AGENTS.md](../AGENTS.md)
