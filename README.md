<p align="center">
  <img src="icon.svg" alt="dsh-cpa-switch" width="80" height="80">
</p>

<h1 align="center">dsh-cpa-switch</h1>

<div align="center">
  <p><strong>在 DSH 里管好你的 AI 渠道账号</strong></p>
  <p><em>余额、签到、任务、切号，不用离开 DSH</em></p>

  <p>
    <a href="https://www.npmjs.com/package/dsh-cpa-switch"><img src="https://img.shields.io/npm/v/dsh-cpa-switch?style=flat" alt="npm"></a>
    <a href="https://github.com/cslkkl/dsh-cpa-switch/actions/workflows/ci.yml"><img src="https://github.com/cslkkl/dsh-cpa-switch/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DeepSeek%20Harness-Plugin-4176E6?style=flat" alt="DeepSeek Harness Plugin"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT 许可证"></a>
  </p>

  <p>
    <strong><a href="README.md">简体中文</a></strong> · <a href="README_en.md">English</a>
  </p>
</div>

看余额、签到、跑任务、切账号 —— 在 DSH 里管理 CLIProxyAPI（CPA）的账号，
不用再开它的网页控制台。

装完插件即可用：CPA 本体、仍能从上游获取的渠道插件（WorkBuddy / 讯飞 Loomy / MiniMax / freetier）、
配置与密钥都由插件自动备好。启动时会补齐每个渠道缺的 DLL 与 `enabled` 标记，并把过旧的渠道插件换新；
你只需要在渠道页签点「添加账号」登录，模型就会自动出现在选择器里
（Trae 已改用 [omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth) v0.1.4+ 插件 —— 走 Trae CN v5/generate 通道；面板的自动安装/更新暂未接入它，需手动安装或放已有 DLL）。
若某个渠道页签仍报「读取失败：HTTP 404」，面板会直接给出原因与「修复」按钮
（停 CPA → 补齐/换新插件 → 重新启动）。
你只需要 **DSH**；下载要能访问 GitHub Release（直连不通时配好代理）。

> [!NOTE]
> **密钥不出宿主**：面板里的所有操作都由插件代劳，管理密钥只保存在宿主侧，网页拿不到。

## 快速开始

1. **装**：

   ```
   dsh plugin --profile <profile> add dsh-cpa-switch
   ```

   或在 GUI 的插件管理器里填包名 `dsh-cpa-switch`。想从源码装（开发用）见
   [CONTRIBUTING.md](CONTRIBUTING.md)。

2. **打开面板**：DSH 的 **插件 → CPA 切换器**。想让它常驻左侧栏，就打开面板底部那个
   「侧栏入口」开关（默认**关**）—— 打开后入口出现在左侧栏那一列插件图标里。

3. **加号**：渠道列表末尾的「+ 添加账号」——WorkBuddy / Trae / MiniMax / 商汤小浣熊
   点一下就直接拉起浏览器 OAuth 授权页（DSH 弹窗展示进度，并提供可手动点击的授权链接）；
   讯飞 Loomy 的密码 / 短信验证码登录在 DSH 原生弹窗内完成。接入渠道的模型随后自动出现
   在对话的模型选择器里。

   商汤小浣熊复用 freetier 的小浣熊 OAuth（`freetier-auth-url?vendor=raccoon` /
   `get-auth-status`）：点「添加账号」直接拉起授权页，**不再经过 FreeTier 2API 控制台**。
   它是非官方接入，账号风险与每日积分领取方式见下方「支持的渠道」。

> [!NOTE]
> **渠道插件随包内置**：npm 包里带着各渠道验证过的插件 DLL。受限网络下（GitHub 查询通、
> release 二进制下载不通）自动安装会改用内置件，全新机器装完 npm 包就能直接登录使用；
> 内置件是打包时的版本，结果行会标注「（内置版本）」。上游可达时永远优先装上游最新。
> CPA 本体（约 84 MB）不内置，仍需能下载 GitHub Release —— 完全不通时请配代理
> （插件的下载走系统代理）。

装完不显示、或显示「未运行」，见 [AGENTS.md](AGENTS.md) 的活跃坑。

## 它能干什么

- **看账号余额**：按渠道显示各自能拿到的字段 —— WorkBuddy 剩余 / 已用 / 总额积分，Trae 显示剩余 / 已用 / 总额积分（omc-trae-oauth 的配额接口），讯飞 Loomy 显示可用积分（永久 + 每日两池）并把「已用」格换成「每日已用」（取上游积分流水，不是拿发放额减剩余），MiniMax 按账号显示剩余积分，商汤小浣熊显示可用积分（上游只报余额时不给总额与已用）；上游没给的字段保持未知，不编成 0 或已用尽
- **一键签到 / 一键任务**：整个渠道一次点完，也能单账号操作；渠道不支持的按钮不会画出来。商汤小浣熊没有每日签到，面板不显示它的签到 / 任务按钮；一次性桌面登录奖励与每日积分不由本面板代领（每日积分仍需在官方端手动领取）
- **启用 / 禁用账号**：「只用这一个」一步把同渠道其余账号全部禁用；被禁用的号**不会被调度**（WorkBuddy 渠道自带的额度自动启用会被插件关掉，选择只由你改）
- **记住你的选择**：重启后仍是你上次选的号；被别处改回去时照你的选择恢复并提示一句
- **自动签到开关**：三个渠道各有开关（WorkBuddy / 讯飞 Loomy / MiniMax；Trae 改由 omc-trae-oauth 承载后不提供签到 / 自动签到开关）；开关读写对应渠道插件自己的自动签到设置，由插件按自己的时间表执行。小浣熊没有每日签到，不在自动签到开关之列；它的每日积分由 freetier 自己的调度尝试触发
- **签到与额度机制**：WorkBuddy 默认 09:00（本机时区）±3h 随机错开，CN 每号 +100、国际站按套餐 25/50/100/200；讯飞 Loomy 每天 00:10 后自动签到领 5000 每日额度（约 00:05 清零、不结转），永久积分 = 初始 5000 + 新手任务 10000 + 邀请码双方各 5000（每号限填一次、不过期），`prefer_daily` 开启后每日额度用完的号先暂停到次日；MiniMax 每天 00:00（北京时间）自动签到 +400 积分、30 天有效 —— 细节与接口见 [docs/USAGE.md](docs/USAGE.md) §3
- **用完每日积分即停**（讯飞 Loomy）：当日积分用完就拦住该号的付费模型请求，不去动一次性的永久积分；本插件默认开启（上游默认关，开机写一次落实），你手动关掉后不会再被打开
- **启动补签**：`autoCheckinOnStart` 开启且 CPA 在运行时，DSH 启动会给支持签到、当天还没补签的渠道各补一次（WorkBuddy / 讯飞 Loomy；MiniMax 无手动签到、Trae 由 omc 插件承载，均不参与）
- **五个托管渠道**：WorkBuddy / Trae / 讯飞 Loomy / MiniMax / 商汤小浣熊各一个页签；同一套账号卡，签到、任务与自动签到按渠道能力显示（小浣熊与 Trae 不显示签到 / 任务与自动签到开关）
- **登录态还剩几天**：账号卡标出「登录态剩 N 天」（≤3 天转警示色），上游给了来源的渠道才显示；它与「需重新登录」是两条独立信息
- **掉登录态会提示**：余额或凭据接口明确报 401、session dead、token expired、刷新令牌失效（20101）时，卡片显示「需重新登录」并提供入口
- **可选路由前置**：设 `DSH_CPA_SWITCH_ROUTE_BASE_URL`（如 `http://127.0.0.1:8787/v1`）可让 CPA 渠道的模型请求先经过本地账本代理再转发到 CPA；默认直连，改值或撤掉后下一次推送立即生效（启动缓存与降级回推也一样）
- **缓存与额度守住边界**：升级后旧启动缓存里的退役渠道会被忽略，不再推回选择器；上游没给的额度字段保持未知（额度读不到），不编成 0 或已用尽
- **自动检查渠道插件更新**：面板挂载时自动查各渠道插件的上游版本；有更新时显示「更新渠道插件」按钮，点击后停 CPA、只替换有更新插件的 DLL（校验失败会还原、不动其它渠道），启动 CPA 后重新加载；没有更新时显示「已是最新」且不给按钮。Trae 的面板更新源仍指向已失效的旧仓库，会单独注明（omc-trae-oauth 需手动更新）；查不到上游不会冒充「已是最新」
- **进程托管**：DSH 开则 CPA 起（已在跑就复用），DSH 关则一并停止
- **起不来时说清为什么**：端口被占 / 配置代际不符 / 配置加载失败各自点明
- **对话模型自动注册**：各接入渠道的模型自动进选择器，按渠道分组、可只留常用的
- **侧栏入口默认不显示**：开关打开后入口出现在左侧栏那一列插件图标里

配置字段、渠道差异、思考档位、故障提示的逐条说明 →
[docs/USAGE.md](docs/USAGE.md)。

## 支持的渠道

五个托管渠道 **WorkBuddy / Trae / 讯飞 Loomy / MiniMax / 商汤小浣熊** 各一个标签页（按此顺序），
共用同一套账号卡；「+ 添加账号」时，WorkBuddy / Trae / MiniMax 走 CPA 的浏览器 OAuth（MiniMax 的
登录 provider 是 `minimax-code`；Trae 用 `trae-cn` 入口），讯飞 Loomy 用 DSH 原生弹窗完成短信验证码或密码登录；商汤小浣熊
直接走 freetier 的小浣熊 OAuth 授权页（不经过 FreeTier 2API 控制台）。模型按渠道分组进选择器。
各家的余额字段与能力**不是一套**：字段逐家适配、功能按能力降级（不支持的按钮不会画出来）。
权威清单是 [渠道注册表](src/channels/registry.ts) 与各 `ChannelSpec`；逐项使用说明 →
[docs/USAGE.md](docs/USAGE.md)。

> [!WARNING]
> **商汤小浣熊（raccoon）是非官方接入，不是商汤官方支持。** 本插件通过第三方 CPA 插件
> `freetier` 模拟官方客户端调用小浣熊，商汤可能把外部调用判为异常：轻则临时限制
> （HTTP 429 / 200109，通常数小时后自行解除），重则账号所有对话被拒（403 / 200114，
> 连官方桌面端与网页也一样）。请使用可承受风险的账号，**不要用主号或重要账号**；每个用户
> 各自登录自己的账号，不要共享凭据，风险由使用者自行承担。
>
> **防风控**：不要用脚本或并发任务同时探测/调用多个小浣熊模型（2026-12-29 一次并发点名 10 个
> 模型，全部 429 / 200109，账号被临时限制）。面板已关闭该渠道的「探测一下」；其余使用也请尽量
> 一次只用一个模型、串行低频。这只堵住本插件自身的批量探测，外部脚本直连 CPA 仍可能触发。
>
> **每日积分**：每天 00:00 发放（免费版 300 积分/天，Pro 500，企业 1000/人/天；以账号套餐
> 与上游当日实际发放为准）。需在当天 24:00 前到官方客户端或网页（`xiaohuanxiong.com/work`）
> 的「资源用量 › 积分明细」点「每日积分领取」，并完成阿里云验证码。领取后到账，有效期 7 天；
> 当天未领取的额度在 24:00 作废。面板机制说明下方有「去官方领取每日积分」快捷入口（只打开
> 官方网页，领取和验证码仍需手动完成）。freetier 的「小浣熊每日积分」任务默认开、每天 08:00
> 只读取 `setting_info` 尝试触发并检查 `point_grant_popups`；实测本机账号只返回「可领取 300
> 积分」、弹窗为空，不会自动入账，不能代替官方端手动领取和验证码。面板不提供小浣熊的签到 /
> 任务按钮与自动签到开关：freetier 对小浣熊没有每日签到，只支持一次性的桌面端登录奖励
> （每号一次）；本面板不代领（一次性奖励可由 freetier 自己的任务流程处理）。

## 安全

管理密钥只保存在宿主侧，永不下发浏览器 —— 边界与判据见
[架构说明](docs/ARCHITECTURE.md)。

## 已知限制

- **仅 Windows**：CPA 目前以 Windows 可执行文件 + DLL 插件形式提供。
- **下载要能访问 GitHub Release**：直连不通时需要代理。
- **Trae 插件需手动装**：旧合集仓库 404，Trae 现用 [omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth)（Trae CN v5/generate 通道，v0.1.4+）；本面板的自动安装/更新暂未接入它 —— 新机器需手动放 `omc-trae-oauth.dll`（或从它的 GitHub release 安装），自动装的仍是 WorkBuddy / 讯飞 Loomy / MiniMax / freetier。
- **小浣熊的账号风险**：见上方「支持的渠道」警告；它是非官方接入，上游可随时限制或拒绝。
- **freetier 是多厂商共用插件**：`freetier` 的更新会影响该插件里的其它厂商；cpa-switch 只管理其中 `raccoon` 的账号与模型。
- **被限流的号界面看不出**：面板显示「启用」不代表「现在能用」，只有实际对话报错才发现。

## 文档

怎么用、怎么改、为什么这样设计，各有各的落点：

| 想看什么                                            | 去哪                                         |
| --------------------------------------------------- | -------------------------------------------- |
| **怎么用**（配置字段 / 渠道差异 / 思考档位 / 提示） | [docs/USAGE.md](docs/USAGE.md)               |
| 为什么这样设计（不变决策、契约边界、防错清单）      | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| 宿主半边各模块、内部 HTTP 路由表                    | [src/README.md](src/README.md)               |
| 浏览器半边                                          | [src/client/README.md](src/client/README.md) |
| 环境准备                                            | [src/setup/README.md](src/setup/README.md)   |
| 测试覆盖与运行                                      | [tests/README.md](tests/README.md)           |
| 下一步做什么、当前卡在哪                            | [docs/PLAN.md](docs/PLAN.md)                 |
| 维护者索引（规则 / 待办 / 活跃坑）                  | [AGENTS.md](AGENTS.md)                       |

## 致谢

本项目站在以下开源项目之上，特此致谢：

| 部分                                                                                                                                                                                                                                                         | 参考来源                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **工程骨架与插件机制**：tsdown 双目标构建、双 tsconfig、vitest / eslint / prettier、Cordis 集成、配置 schema、React 面板 UI、生命周期写法                                                                                                                    | [dsh-workbuddy-bridge](https://github.com/zlZayn/dsh-workbuddy-bridge)                                                                                  |
| **被管理宿主**：多渠道中转 ProxyAPI，以及账号文件、路由策略等管理 API（上游代码）                                                                                                                                                                            | [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)                                                                                             |
| **渠道协议与能力面**：WorkBuddy / Trae / 讯飞 Loomy / MiniMax 的渠道插件（`workbuddy` / `cpa-workbuddy`、`omc-trae-oauth`（provider `trae`）、`loomy`、`cpa-minimax-oauth`），以及账号聚合、签到、任务、余额协议 —— 面板的渠道能力面按这些插件的实际能力适配 | 各渠道插件的维护者与上游项目 · [workbuddy-bridge-0.1.2-source](https://github.com/ki11a-Conton/workbuddy-bridge-0.1.2-source)（WorkBuddy 渠道协议参考） |
| **小浣熊渠道协议**：小浣熊 OAuth 登录、模型目录、额度与每日积分任务（复用 `freetier` 插件，只取其中 `raccoon` 厂商）                                                                                                                                         | [CLIProxyAPI-freetier2api-plugin](https://github.com/cxy2730/CLIProxyAPI-freetier2api-plugin)                                                           |
| **宿主平台**                                                                                                                                                                                                                                                 | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                                                                                     |

> CLIProxyAPI 运行时产物直接取自上游官方 [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) 的 Release；开发与调研另参考 [zlZayn/CLIProxyAPI](https://github.com/zlZayn/CLIProxyAPI)（`local-autobrowser` 分支）。早期版本曾改从 [cslkkl/CLIProxyAPI](https://github.com/cslkkl/CLIProxyAPI) 的 `release-windows` 工作流取件，但那是**手工触发**的，2026-12-09 实测已落后官方两个月（v8.0.13 vs v8.1.18），会让「更新」把运行时**降级**，故已切回官方源。

> ⚠️ **渠道插件来源**：旧合集包 `mmqz/cpa-multi-plugins` 的 GitHub 账号 2026-11-09 被封、仓库 404，codeberg 镜像只有源码。现在准备环境会先试旧来源/离线归档，失败后按渠道从各自上游补装（WorkBuddy → `ygq-future/cpa-workbuddy`、Loomy → `MYSTERY2019/Loomy2api-CPAMC`、MiniMax → `enihsyou/cpa-minimax-oauth`、小浣熊 → `cxy2730/CLIProxyAPI-freetier2api-plugin` 的 `freetier`）；Trae 现用独立插件 [omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth)（v0.1.4+，Trae CN v5/generate 通道），本面板的自动安装/更新暂未接入它，需手动安装或复用已有 DLL。面板的「更新渠道插件」同样按渠道只替换单个 DLL，不会清空其它渠道；启动自愈与更新都会给「磁盘上有 DLL 但配置里没写过 `enabled`」的渠道补上 `enabled: true`（用户显式关掉的不动）。2026-12-09 对旧合集包候选继任者的复检与判断依据写在 `src/setup/paths.ts` 的 `plugins.mirrors` 注释里。

## 免责声明

本项目仅供个人学习与研究使用，与 WorkBuddy / Trae / 讯飞 Loomy / MiniMax / 商汤小浣熊等各平台官方无关，非官方产品。

- 使用本项目产生的账号风险、额度变动及其它后果，均由使用者自行承担
- 请勿用于商业用途
- 各渠道平台有权随时调整其服务策略，本项目不保证任何功能的持续可用
- 因使用本项目造成的任何损失，作者不承担任何责任

## 贡献

欢迎提 Issue 与 PR。怎么起步、源码安装、`pnpm check` 门禁、提交与 PR 纪律、
文档同步要求 → [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

MIT
