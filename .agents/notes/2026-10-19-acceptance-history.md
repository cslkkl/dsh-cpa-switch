# 依据：真机验收记录（按批次，2026-10-19 汇总）

状态：生效

## 背景

根 `AGENTS.md` 的「验证快照」原先按批次堆着验收叙事（每次真机验过什么、怎么验、
当时看到什么），一年下来占了仪表盘三分之一篇幅。它是**依据**不是规则：
规则只有「哪些路径经真机验过、哪些还只有判据」，细则留在这里。

## 真机待验清单（唯一一处）

> 2026-11-01 从根 `AGENTS.md` 的待办区整批搬来。搬的理由：那几条**不是「写代码就能做」的活**，
> 而是「代码已落地、等人上手点一遍」—— 混在待办里，做完的条目会一直挂着，
> 真正要动手的事反而被淹掉。这里每条都给判据、出处与动手前置，照表点即可。
>
> ⚠️ 「前置」一栏只有两种值：**刷新页面**（只动了浏览器半端）与 **重启 DSH**（动了宿主半端）。
> 两种都要求先 `pnpm build` —— `lib/` 才是宿主真正加载的产物。

| #   | 批次                    | 验什么（判据）                                                                                                                                                                                                                                                                                                                                                                                | 前置     | 出处                                                                                                                  |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | `0.14.0`                | 选择器出现四个组；升级后**每个会话要重选一次**模型（行键带 `providerId`，这是本次已接受的代价）；摘了档位的模型没有 Effort 行；对调的模型「开」比「关」想得多；「未签到」是灰底                                                                                                                                                                                                               | 重启 DSH | [分组决策](2026-10-12-model-selector-grouping.md)、[档位重判](2026-10-12-reasoning-effort-retriage.md)                |
| 2   | 侧栏入口默认关          | 装好**不点开关**时侧栏没有本插件那一行；面板底部打开后出现、关掉后消失；两种状态各自跨重启保持                                                                                                                                                                                                                                                                                                | 重启 DSH | [默认关](2026-10-20-sidebar-entry-default-off.md)                                                                     |
| 3   | 加载态与漂移看门狗      | 摁「全部签到」不再闪骨架；上游撤销禁用后 90 秒内自己禁回去且开关全程不跳；后台标签页不发探针                                                                                                                                                                                                                                                                                                  | 重启 DSH | [面板加载与漂移](2026-10-19-panel-loading-and-drift-ux.md)                                                            |
| 4   | `icon.svg`（实心蓝盘）  | 只看**宿主 30px** 那一档（卡片是 36px）；亮暗主题都要读得清。是否定稿由维护者拍板                                                                                                                                                                                                                                                                                                             | 重启 DSH | [图标重设计](2026-10-13-plugin-icon-redesign.md)                                                                      |
| 5   | 对话界面两个座位 + 裸名 | 选择器里**组内只有裸名**；选择器左侧余额读数（读不到就空着、trae 显示「不限」）                                                                                                                                                                                                                                                                                                               | 刷新页面 | [双座位](2026-10-17-composer-slots.md)、[名字根修](2026-10-17-model-name-root-fix.md)                                 |
| 6   | `0.20.0` ①「设为唯一」  | 同渠道**开两个号** → 两张卡上都有按钮；点其中一个 → 只留它启用，此时**只有被禁用的那张**还有按钮；全部禁用 → 每张都有                                                                                                                                                                                                                                                                         | 刷新页面 | `src/client/select-visibility.ts`、`tests/select-visibility.test.ts`                                                  |
| 7   | `0.20.0` ② 百万档缩写   | ZCode 账号显示 `508M token`、汇总三格同样带 `M`、对话界面选择器左侧读数带 `M`；WorkBuddy 那种几千的积分**不变**（`4,939 积分`）；`0` 仍不带单位                                                                                                                                                                                                                                               | 刷新页面 | `src/client/format.ts`、`tests/format.test.ts`                                                                        |
| 8   | 侧栏入口回栏上          | 打开开关后入口落在栏上那一行，不进「更多」菜单；不存在「等 2 秒退回旧座位」的兜底；取消固定由宿主按钮负责                                                                                                                                                                                                                                                                                     | 刷新页面 | [回到栏上](2026-11-13-sidebar-entry-back-to-rail.md)                                                                  |
| 9   | `Back` 的真机点击       | 高 DPI 缩放下鼠标没命中过；它只有一条路径 `selectPanel(null)`，产物断言里已真调一次 —— 只为补齐「人点得到」这一档                                                                                                                                                                                                                                                                             | 刷新页面 | 本文件「2026-10-19 深夜」一节                                                                                         |
| 10  | provider 消失后的降级   | 旧会话选中的 provider 已消失时输入框会停用；重选一个现存模型后立即恢复，不需要新建会话                                                                                                                                                                                                                                                                                                        | 重启 DSH | [分组决策](2026-10-12-model-selector-grouping.md)                                                                     |
| 11  | `0.23.0` 禁用所有权     | 重启后 `config.yaml` 里 workbuddy / qoder / zcode 三处出现 `lifecycle_auto: false`；把某个号禁用 → 隔一轮（≤5 分钟）仍是禁用；输入栏读数只算启用的号、面板修完漂移后**立刻**跟着变                                                                                                                                                                                                            | 重启 DSH | [所有权与读数](2026-11-14-disable-ownership-and-stale-readout.md)                                                     |
| 12  | 商汤小浣熊（五渠道）    | 重启后「商汤小浣熊」页签可见；点「添加账号」直接拉起 `xiaohuanxiong.com/code/authorize` 授权页（`redirect` 指向 `http://127.0.0.1:<port>/auth/callback`，不是 37913）；授权成功弹窗关闭、面板出现账号与余额；「模型」里有 `sn-*` 模型，DSH 选择器出现「CPA Switch · 商汤小浣熊」组并能真实调用一次；中途关掉弹窗再发起仍能登录（不再报 state 校验失败）；freetier 其它厂商的账号 / 模型不混入 | 重启 DSH | [小浣熊决策](2026-12-29-raccoon-freetier.md)、`tests/raccoon.test.ts`、`tests/oauth-provider.test.ts`                 |
| 13  | OAuth 直启              | 点「添加账号」或卡片「重新登录」立即打开授权页并进入等待（不再需要再点「开始登录」）；关掉弹窗后重新发起正常；WorkBuddy / Trae / MiniMax 各走通一次（有账号完成授权、列表刷新）                                                                                                                                                                                                               | 重启 DSH | `tests/oauth-provider.test.ts`、`src/client/use-account-login.ts`、`src/ops/oauth.ts`                                 |
| 14  | 按渠道插件更新          | 面板列出各渠道已装版本与上游最新版；点更新：停 CPA → 只替换有更新的 DLL → 版本号刷新；GitHub 限流 / 断网时显示「查不到上游版本」而不是「已是最新」；新装 freetier 时 `config.yaml` 自动补 `enabled: true`                                                                                                                                                                                     | 重启 DSH | `tests/channel-plugin-update.test.ts`、`tests/plugin-enable-patch.test.ts`、`src/channel-plugin-updates.ts`           |
| 15  | 全新机器补装            | 没有旧 DLL 的新环境（或清空托管目录）里，旧合集包 404 后仍按渠道装出 WorkBuddy / Loomy / MiniMax / freetier；生成的 `config.yaml` 里 freetier enabled；已有配置只给本次新装插件补 enabled、不撤销用户停用；Trae 仍装不上（已知缺口）                                                                                                                                                          | 重启 DSH | `tests/prepare-fallback.test.ts`、[小浣熊决策](2026-12-29-raccoon-freetier.md)                                        |
| 16  | 面板显示（`71da074`）   | 四个渠道页签显示各自签到时间 / 奖励 / 额度机制；「模型」弹窗每行标上下文窗口（缺省「—」）；MiniMax 的 DeepSeek-Flash 标上游名；Loomy 图像 / 视频模型注明无上下文窗口                                                                                                                                                                                                                          | 重启 DSH | `tests/model-visibility-client.test.ts`、`tests/model-caps.test.ts`                                                   |
| 17  | 小浣熊禁批量探测        | 重启 DSH 后打开商汤小浣熊「模型」弹窗：**没有**「探测一下」按钮，改显示禁用说明；其它渠道仍有按钮；直接 POST `/api/v1/cpa/model-health` `{plugin:'raccoon'}` 回 `{ok:false, reason:'probe-disabled'}` 且不发上游请求                                                                                                                                                                          | 重启 DSH | [决策记录](2026-12-29-raccoon-no-batch-probe.md)、`tests/ops-model-health.test.ts`、`tests/raccoon.test.ts`           |
| 18  | 渠道 DLL 内置兜底       | 发布包 `npm pack` 后 tarball 含 `vendor/plugins/*.dll` 与 manifest；模拟上游失败（断网 / 代理黑洞）时全新 `DSH_HOME` 装完能直接进 WorkBuddy 页签，结果行标注「（内置版本）」；上游可达时装的仍是上游最新、无标注；修复对单渠道失败会点名渠道与原因                                                                                                                                            | 重启 DSH | [决策记录](2026-12-29-bundled-channel-dlls.md)、`tests/bundled-plugin.test.ts`、`tests/channel-plugin-update.test.ts` |

判定「这一批算验过」的口径：表里每行都真机看到过，就回来把这一行**删掉**并往下面
「结论」里补一节当时的证据。**没验的不要勾** —— 这张表的用途是「还欠什么」，不是进度条。

## 结论（按批次，新的在上）

### 2026-12-29：五渠道 + 小浣熊接入（本批）

- **已验（判据 / 只读真机）**：`pnpm check` 全绿（typecheck ×2 / lint / 分层 / 文档路径 /
  format / build / 产物 / test）。DSH 路由实测（当时宿主仍是旧 `lib`）：`/api/v1/cpa/plugins`
  五个渠道，`raccoon` 的 `quotaNotice=raccoon`、无 `loginConsoleUrl`；
  `/accounts?plugin=raccoon&fresh=1` 返回真实账号与余额 3917；`/auth?plugin=raccoon`
  返回 `xiaohuanxiong.com` 授权地址、`redirect` 已改写为本机临时端口；state 轮询 `wait`、
  cancel 返回 `{ok:true,cancelled:false}`；`/channel-plugins-update` 列出五个渠道的已装 /
  最新版本（此前 GitHub 匿名 API 403 限流时如实显示查询失败）。
- **真实 OAuth 登录成功过一次**：`~/.cli-proxy-api/raccoon-8904527.json` 落盘于
  2026-12-29 01:41:42；`/auth-files` 里 `provider` / `type` 是 `freehub`、无 `vendor` 字段；
  CPA `/status` 为 `vendor_id=raccoon`、`auth_id=raccoon-8904527`（不带 `.json`）。
  据此发现归属判据漏认：旧逻辑先要求 provider 映射得上，`freehub` 映射不到 → 模型列表 0、
  模型不进路由、启用 / 删除找不到账号。修复后直接对真实 CPA 调 `ops` 只读复验（走源码模块，
  未重启宿主）：raccoon 模型 10 个、账号 `authId=raccoon-8904527.json`、优先级昵称 `用户60b4f74a`。
- **未验（重启后点界面）**：本机 DSH 仍加载重启前的宿主 `lib` —— 归属修复、模型路由推送、
  面板显示（`71da074`）都要**重启 DSH** 才生效；raccoon 模型进 DSH 选择器并真实调用一次未做
  （不动用户额度）；回调代收的「取消 / 失败后重新发起」未单独走一遍；按渠道更新的 **POST**
  与全新机器按渠道补装未真机跑（只有判据）；Trae 全新安装仍装不上（见 [PLAN.md](../../docs/PLAN.md)）。

### 2026-12-24：宿主 0.4.0-alpha.1 声明兼容

- **已验**：`pnpm check` 全绿（宿主半端与浏览器半端 typecheck 都对着 0.4.0-alpha.1
  类型通过；测试 81 个文件通过 / 1 个跳过）；`dsh --profile web --dump-config` 里
  `dsh-cpa-switch` 已进组合配置，且不再被宿主兼容性门跳过；`dsh plugin --profile web add link:...`
  重新装进本机 profile，`node_modules/dsh-cpa-switch` 符号链接指向本仓。
- **未验**：面板 UI 在 0.4.0-alpha.1 上的逐项点击（余额 / 签到 / 切号 / 路由推送的渲染与交互）
  仍只有旧 0.2.2 线的真机记录，重启后需要点一遍。
- 理由与取舍见[决策记录](2026-12-24-host-line-forward.md)。

### 2026-11-20：模型健康探测的调用密钥与整轮鉴权失败（`0.24.1`）

- **真机已验（2026-11-18，本机 CPA 8317）**：管理密钥在推理接口 401、管理接口 200；
  调用密钥在推理接口 200、管理接口 401，两把钥匙不能混用。
- 修复后探测 workbuddy 的 35 个模型能返回逐模型真实结论：正常应答、空回与上游自身错误
  分开显示；`glm-4.7` 的区域限制与 `hunyuan-image-alpha-edit` 的后端不支持不再被
  同一份 CPA 401 掩盖。
- 代码判据：授权头只用调用密钥、缺少调用密钥时零请求、401/403 整轮返回一条
  `ok:false` 且不再发下一路、HTTP 超时比本域超时宽 3 秒。
  判据在 `tests/ops-model-health.test.ts`；取舍见
  [探测用调用密钥](2026-11-18-probe-uses-call-key.md)。

### 2026-10-20：`0.18.0` → `0.18.1`（侧栏入口默认值翻面）

`0.18.0` 把侧栏入口开关交出去、默认**开**；维护者当天判定「侧栏不该被插件默认占位」，
`0.18.1` 把默认值与两处兜底一起翻成**关**（决策与替代方案见
[默认关](2026-10-20-sidebar-entry-default-off.md)）。

- 发布路径两项复核：守卫基线 `v0.18.0..HEAD` 正确、正文走手写覆盖
  （注解 `release notes come from docs/releases/v0.18.1.md`）、草稿按判据**跳过退役**
  （手写赢时不该消费草稿，与 `v0.16.0` / `v0.17.0` 同形）。
- 顺手修掉一条**空断言**：产物断言里「侧栏行的 disposer 被接住」原本只 grep 源码，
  而假 ctx 的 `slots.inject` 返回 `undefined` ⇒ 组件侧兜成空函数 ⇒「关得掉」永远成立。
  现在假 ctx 真的返回 disposer，并新增「宿主说关 ⇒ 那一行真被摘掉」一档。
- **真机待验**：装好不点开关时侧栏没有那一行；打开 / 关掉后分别跨重启保持。
  ⚠️ 先 `pnpm build` 并**重启 DSH**（宿主半端改了默认值与兜底）。

### 2026-10-19 深夜：侧栏入口（`sidebar.panellist` + `main`）—— 真机已验

验的路径与看到的事实（浏览器半边改动，`pnpm build` + 刷新页面即可，未重启宿主）：

| 项           | 证据                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 侧栏多一行   | 新行「CPA Switch」排在 Automation tasks 与 Usage statistics 之间（`order: 20`），字形与官方那排同为 1px 线条                    |
| 两条注册都在 | `Slots.listSubTree` 实读：`sidebar.panellist` 的 occupants 里 `cpa-panel`（order 20）、`main` 的 occupants 里有 key `cpa-panel` |
| 点开有落点   | 点击侧栏行，中间列渲染出整页面板（状态条 / 四个渠道页签 / 账号卡），不是「点了没反应」                                          |
| 页面外壳     | 顶部一行 `Back`，面板内容按官方页面的 960px 内容列排                                                                            |

**未验**：`Back` 的点击（用屏幕坐标点了几次都没命中，DPI 缩放下鼠标落点不在按钮上）。
它只有一条路径（`ctx.layout.selectPanel(null)`），且产物断言里已用假 ctx 真调过一次
`goBack` 并断言选中 `null` —— 判据在，真机点击待补。

### 2026-10-19：`v0.16.1` —— 草稿正文与草稿退役首次走通

这一版没写 `docs/releases/v0.16.1.md`，正文由 Release Drafter 草稿提供，
于是补上了 `v0.16.0` 留下的两个缺口：

- **守卫基线**：日志 `--exclude=v0.16.1`、`changes in v0.16.0..HEAD`，
  18 条产物改动 → 放行（守卫只判路径，行为等价改动另算）。
- **草稿正文路径**：注解写着「没有手写文件，正文来自 Release Drafter 草稿」，
  并带首行指纹 `(51 chars, starts with: ## 修复)` —— 来源可辨，不是回落。
- **草稿退役的实际删除**：跑完之后 `next` 那条草稿**真的没了**（列表里 drafts 为空），
  且只删非 `v` 开头的草稿、`--cleanup-tag=false` 没连标签一起删。
- 发布后：npm `latest = 0.16.1`（传播约 1 分钟内到位）、Release `v0.16.1` 建成并占 Latest。

⚠️ **仍只有判据的一支**：`--generate-notes` 回落 —— 三条正文来源里唯一没走到的，
触发条件是两个来源都没有（无手写文件、也无草稿），正常发布很难自然出现。

### 2026-10-19 夜：空 `models` 骨架的回归（已回滚）

**我造成的，上线即事故**：为了让「重启后别丢适配器」，我给推送加了「托管渠道永远留一行、
没有模型就 `models: []`」。重启后**一个渠道都没有**（账号页却正常）。

宿主契约不允许：`dsh-llm-pi-ai` 的 `resolveRouteModels` 对空清单是硬错误
（`resolves no models…`），而 `assertServiceable` 是 **strict** 校验 ⇒
**任一** provider 非法就让**整次 update 被拒** —— 不是丢一个适配器，是四个 `cpa-*`
一起消失。重新 apply 插件只是把同一份坏 payload 再发一遍，所以拨开关也回不来。

已回滚（`54c8ceb`），真机验证：重启后 `cpa-workbuddy` 4 / `cpa-trae` 6 / `cpa-qoder` 9
全部恢复。判据反向重钉：「推上去的每个 provider 都必须至少有一个模型」。

**教训（比 bug 本身重要）**：「provider 行」与「模型非空」在宿主那边是**绑死的**，
不能靠补一行空清单绕过；而且**这个坑没有构建期信号**，只有真机重启才暴露。
所以「改推送形状」这类改动，判据必须钉**宿主契约**，不能钉我们的意图。

### 2026-10-19 晚（续）：骨架补进个人 profile 层 —— 真机已验

按维护者的决定，把四行 `cpa-*` 骨架**写进个人 `profiles/web/cordis.patch.yml` 的
`llm-pi-ai` 行**，用 `# >>> cpa-switch 骨架` / `# <<< cpa-switch 骨架` 首尾标记圈住
（与 `imagegen-mcp` 那段同一风格：可人工识别、可脚本定位、不碰别的条目）。

**安全性先验证过，不是试出来的**：

| 校验路径              | 位置                                  | 对空 `models`                           |
| --------------------- | ------------------------------------- | --------------------------------------- |
| 启动 / 重建 fiber     | `resolveProfiles(raw, "deferred")`    | **容忍**（路由保留、只记 catalogError） |
| 运行时 `entry.update` | `assertServiceable` → 默认 `"strict"` | **硬拒绝**（就是当天那次全渠道消失）    |

所以「启动时骨架在（适配器立刻就有）+ 运行时推真清单（非空，走 strict 通过）」两边都对。
`--dump-config` 确认四个键都在组合结果里；`--dump-config-schema` 的 4 条 error
仍全部落在 `preset-*`（已知假阳性，与改动前逐字相同）。

真机结果（重启后）：`cpa-workbuddy` 7 / `cpa-trae` 6 / `cpa-qoder` 9 恢复正常，
`cpa-zcode` 骨架在（该渠道模型被维护者自己全勾掉，所以没有模型 —— 这是意图，不是 bug）。

⚠️ 这一步改的是**个人数据**（`~/.dsh/profiles/web/cordis.patch.yml`），不在本仓、
不入库；仓库只同步了规则与理由（`cordis.patch.yml` 注释、`src/README.md`、
`docs/ARCHITECTURE.md` F39、根 `AGENTS.md` 活跃坑）。

### 2026-10-19 晚：重启后「首条消息报 no adapter」

**真机事故（维护者报告）**：重启 DSH 后第一条消息直接失败，
`no adapter registered for provider "cpa-workbuddy"`；拨一下面板上的插件开关就好了。
顺带观察到 `cpa-panel-routes.json` 里只有三组（缺 `cpa-zcode`）。

两条根因，**一条是代码、一条是我的误判**：

1. **代码**：profile 层（`profiles/web/cordis.patch.yml`）有一行 `- id: llm-pi-ai`
   只声明了 `opencode-go`，而**后层整行替换、不做深合并** ⇒ 随包发布的静态骨架
   （四行 `cpa-*`）**每次启动都被整行盖掉**，我们的 provider 行变成**只能靠运行时推**；
   而推有三个空窗（装配时条目还没在 loader、`boot` 链要等 CPA、设置写入重建 fiber）。
   **⚠️ 当时这里写的修法「托管渠道永远留一行（`models: []`）」是错的、已回滚** ——
   见上面那条「空 `models` 骨架的回归」。留下的只有另一半：在
   `llm/adapters-updated` 与 `agent/created` 上做**幂等自愈**（行在就返回、缺了零 CPA 读重推），
   它不产生空清单，是安全的。
2. **误判**：缺 `cpa-zcode` 被我当成「推送 bug」的证据，**其实是维护者自己把 zcode
   的模型全勾掉了**（他现在用选择器挑模型，不需要那组）。派生文件缺一项，
   第一嫌疑是**用户意图**，不是代码。为此补了
   [运行时状态文件归属表](../../src/README.md)。

真机待验：重启后第一条消息不再报 `no adapter`（**这条仍未解决** —— 根因在 profile 层
整行覆盖静态骨架，需要维护者决定是否改个人配置）；自愈逻辑本身已验证安全。

### 2026-10-17：发布流首次真发布（`v0.16.0`）

守卫在 runner 上跑通、**基线正确排除正在发布的标签**（日志 `changes in v0.15.1..HEAD`，
26 条产物改动 → 放行）；正文走手写覆盖（注解 `release notes come from docs/releases/v0.16.0.md`），
草稿退役按判据**跳过**（那次源码没被消费，删了就是白丢）。

⚠️ **仍只有判据的两支**：`--generate-notes` 回落、草稿退役的**实际删除**路径 ——
本版由手写正文取胜，两条都没走到；下次走草稿正文的版本是它们的首次验证。
每条发布步骤的判据见 `tests/release-workflow.test.ts`。

### 2026-10-19：加载态与漂移看门狗

代码判据齐全（`tests/read-cache.test.ts` / `tests/drift-view.test.ts` /
`tests/intent-drift-client.test.ts`），**真机待验**：

- 面板已显示账号后摁「全部签到」**不再闪骨架**；
- 上游撤销禁用后 **90 秒内**自己禁回去，且开关**全程不跳**、出现一句「恢复你禁用的 N 个」；
- 面板在后台标签页时不发探针（DevTools 网络面板应当看不到 `/account-drift`）。

⚠️ 复验必须先 `pnpm build` **并重启 DSH**。取舍见
[决策记录](2026-10-19-panel-loading-and-drift-ux.md)。

### 2026-10-17：对话界面两个座位 + 裸名

代码里只有判据（`tests/composer-slots.test.ts` / `tests/route-registry.test.ts`），
**没有真机证据**。要验：组内每行只有裸名、收起按钮与菜单根行仍带渠道、
选择器左侧余额读数（读不到时**空着**、trae 不限额显示「不限」）。

判据与取舍见[双座位决策](2026-10-17-composer-slots.md)与
[名字根修](2026-10-17-model-name-root-fix.md)。

### 2026-10-13：模型可见性

**已真机验过**：按钮出现、弹窗列出 32 个模型；取消勾选 `glm-4.6` 保存后清单
32 → 31、其它渠道一个没少。重启后维护者那份勾选（workbuddy 藏 31 / trae 17 /
qoder 12 / zcode 9）真正生效；用真实数据验过护栏放行（97 → 15 行、拦下 0 行）
与反复剥前缀（trae 27 条 id → 16 个模型名）。

两个真机事故的教训写在[决策记录](2026-10-13-model-visibility-in-panel.md)。

### 2026-10-12：0.13.0 / 0.14.0

- **0.13.0 一次重启覆盖的全部项**：`/v1` 鉴权收口（不带密钥 401 / 带密钥 200、
  调用与管理两侧各用各的钥匙）、面板琥珀点提示块、配置代际不符提示、
  渠道插件「a → b」与一键更新、qoder 代理下不再 400、逐模型省略档位
  （`hunyuan-chat` 无档位列）。判据与决策见
  [决策记录](2026-10-11-access-api-keys-enforcement.md)。
- **0.14.0 代码里只有判据、真机未验**：选择器出现四个组（`CPA Switch · 渠道`）、
  升级后每个会话要重选一次模型（行键 `providerId/modelId`，分组键变了 ——
  这是本次唯一被接受的代价）、摘了档位的模型没有 Effort 行、对调的模型
  「开」比「关」想得多、「未签到」是灰底标签。见
  [分组决策](2026-10-12-model-selector-grouping.md)与
  [档位重判](2026-10-12-reasoning-effort-retriage.md)。

### 2026-10-05：模型路由的重载空窗

`pnpm build` 后重启 DSH、写一次设置（切语言）—— 选择框不再退化成 `provider/model`、
composer 不停用，终端出现「重载空窗补回（N ms）」。复验必须**重启**
（宿主半端不随页面刷新加载）。见[决策记录](2026-10-05-route-reload-blank-window.md)。

### 更早：发布路径

已发布版本经真实用户路径验收：装完插件自动下载 CPA、生成密钥、拉起服务、
四渠道页签齐全。版本号看 [npm](https://www.npmjs.com/package/dsh-cpa-switch)。

⚠️ **发布流本身仍只有判据**：发布噪音守卫、`pnpm check:release`、草稿退役、
`--generate-notes` 回落 —— PR CI 只跑 `ci.yml`，`publish.yml` 不在其中，
所以一次绿灯的 PR 说明不了发布路径能跑。**下一次推标签是它们的首次验证**：
留意守卫基线（`--exclude` 生效时 base 是上一个标签）与正文来源那条
`::notice::` / `::warning::`。判据见 `tests/release-workflow.test.ts`。

## 影响

- 这份文件是**依据**：被新验收推翻时新增一节，不追改旧结论。
- 规则侧只剩「哪些经真机验过」这一句判据，在根
  [AGENTS.md](../../AGENTS.md) 的「验证快照」。
