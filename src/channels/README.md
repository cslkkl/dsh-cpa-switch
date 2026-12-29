# channels/ — 渠道知识手册

渠道知识的**唯一来源**。

原先同一份知识登记在四处且互相矛盾：面板适配只认四个渠道、别名前缀认六个、
模型路由展示名又抄一份、生成配置的启用清单还少一个（kimi 从来没被启用过）。
现在只有这里一处，其余全部**派生**。

## 加渠道 / 记模型时的事实源

**「哪个渠道供给哪些模型」只认权威端点**，不认 `owned_by`：

| 问题                                                                                     | 事实源                                                      | 别用什么                      |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| 某渠道**能调到**哪些模型                                                                 | 逐个凭据 `GET /v0/management/auth-files/models?name=<凭据>` | ❌ `/v1/models` 的 `owned_by` |
| 某渠道**声明**支持哪些模型（含没登录的组）                                               | 渠道的 `modelsPath`（见各 spec）                            | ——                            |
| 某模型**属于哪个渠道**                                                                   | 上面第一行的读数里出现过它                                  | ❌ `owned_by`                 |
| ⚠️ **供给面只收「托管渠道 + 能用」的凭据**（2026-10-07）：`auth-files/models`            |
| 只报模型名，而「能不能用」要看同一个 `auth-files` 返回的 `disabled` / `status` /         |
| `unavailable` —— 实测一个 `status=error` + `unavailable=true` 的凭据照样报出 10 个模型。 |
| 认不出的健康度字段一律当**可用**（「过滤过头」比多列几个调不通的模型严重）。             |

⚠️ **`owned_by` 只是 CPA 的辅助标注，可为空，不能用来判归属。** 实测（2026-10-06）：
Trae 供给的 11 条裸名（`custom_model_gemini`、`Doubao-Seed-*`、`kimi-k2.7-code` …）
在 `/v1/models` 里 `owned_by` **全是空串**，一度被误判成「CPA 自有模型」；用权威端点
才查出它们全归 Trae。

⚠️ **一个模型可以同时属于多个渠道**（`kimi-k2.7-code` 同时在 WorkBuddy 与 Trae 名下，
WorkBuddy 侧 id 叫 `kimi-k2.7`、name 是 `Kimi-K2.7-Code`）。**归属表必须能表达一对多**，
不要为了「一个模型一个渠道」的整齐而强行归并 —— 归并了就漏掉另一半渠道。

⚠️ **装了插件 ≠ 是一个渠道**。`mimo` 有 dll、有 `config` 端点、`config.yaml` 里也
`enabled: true`，但**没有凭据**（`auth-files` 里 0 条）→ 供给 0 个模型 → **不进渠道表**。
判据是「有没有凭据」，不是「插件在不在」。

⚠️ **「端点声明」≠「实际可调用」** —— 上表第一、二行回答的是两个不同的问题，
两者会分叉，而且**分叉时没有任何接口能提前告诉你**。

没有自有模型管理路由的渠道（当前是 MiniMax 与 Trae —— omc 插件）用 `modelsFromCredentials: true`：
先在共享的 `auth-files` 里按 `accountFilter` 过滤出本渠道凭据，再逐个
`GET /v0/management/auth-files/models?name=<凭据>` —— 仍是上面那条权威端点，只是按凭据逐个读。

实测（2026-10-06，WorkBuddy CN 账号）：

| 模型                                                                                                    | 渠道端点声明 | 实际调用                               |
| ------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------- |
| `glm-5v-turbo` / `glm-5.3` / `glm-5.2` / `glm-5.1` / `kimi-k2.6` / `deepseek-v4.1-flash` / `minimax-m3` | ✅           | ✅ 通                                  |
| `glm-4.6` / `glm-4.6v` / `glm-4.7`                                                                      | ✅           | ❌ `code 11102 service info not found` |

上游原话：`模型未被该账号区域的上游注册（code 11102 …）；请改用该区域可用模型后重试，
模型列表以 /models 实际返回为准` —— **而它自己违反了这句**：`/models` 里有，实际调不通。

**为什么这属于上游限制、不是我们的 bug**：插件推的 id 与 CPA 目录里的 id 逐条一致
（`wb/glm-4.6v` 就是目录返回的那条），pi-ai 也认它；报错发生在**再往上一跳**
（CPA → 上游区域注册表）。所以**别把它当成路由或别名问题去查** ——
看到 `11102` 就是那个模型在该账号区域不可用，换模型即可。

**为什么不能靠探测规避**：要逐个模型发一次真实请求才知道能不能用，
成本高、会消耗额度，且结果随账号区域/时间变化 —— **不做，只在文档里说明**。

## 文件

- **`spec.ts`** —— `ChannelSpec` 接口 + 上游原始形状 + 共用的数值搬运。
  - 导出：类型 `ChannelSpec` / `AccountPayload` / `CreditsPayload` /
    `RawPackage` / `AutoCheckinPath` / `ModelGroup`；
    函数 `numberOrUndefined` / `toPackage` / `parseNestedCredits`
  - ⚠️ `numberOrUndefined` 把非有限数一律当「没给」：`Number(null)` 是 0，那又变回编一个 0
  - `AutoCheckinPath`：`readFrom` / `write` / `field` + 可选 `method`（`'PATCH' | 'POST'`，缺省 `PATCH`）。
    读与写**不是同一个接口、字段名也不同**，写方法也不统一 —— 见下面「自动签到开关」。
- **`workbuddy.ts`** / **`trae.ts`** / **`loomy.ts`** / **`minimax-oauth.ts`** / **`raccoon.ts`** —— 各一个 spec。
  - WorkBuddy 浏览器 OAuth 的凭据由 CPA 的 `cpa-workbuddy` 插件接管：账号、额度、签到、模型
    与 `autoCheckin`（`/settings` → `config.auto_checkin_enabled`，默认开；基准 `auto_checkin_time`
    默认 09:00 本机时区、每号 ±3h 随机错开）走该插件的新路径；`tasks` / `refresh` / `trial` /
    `import` / `school` 仍走旧 `workbuddy` 插件路径（技术债，见架构 §8.6）。签到奖励：CN +100/号/天；
    国际站按套餐 Free 25 / Pro 50 / Pro+ 100 / Ultra 200；旧 `workbuddy` 的 `checkin_auto`（09:00/21:00 CN）
    若开着会额外触发（幂等）。
  - Trae（omc-trae-oauth 插件，2026-12-29 迁移）：`accountsPath = /v0/management/auth-files` +
    `accountFilter`（provider/type `trae`）；`modelsFromCredentials: true`（`auth-files/models` 逐凭据，
    `mapModelIds` 只留裸名、去掉 `Trae/` 前缀形态）；`creditsPerAccount: true` +
    `parseAccountCredits` 从 omc 的 quota 响应 bucket `description` 读剩余 / 总额 / 已用；**没有签到**，
    `capabilities.checkin = autoCheckin = false`、`actions = {}`；OAuth 登录 provider 是 `trae-cn`（CN 站）。
    旧 `trae.dll` 的管理端点（`/v0/management/plugins/trae/*`）与 `checkin_auto` 已不再使用。
    取舍、凭据格式转换与实测见[决策记录](../../.agents/notes/2026-12-29-trae-omc-plugin-migration.md)。
  - Loomy：`accountsPath` / `creditsPath` 同指 `/v0/management/loomy/overview`；
    `loginKind: 'loomy'` 走 DSH 原生弹窗；自动签到读 `/activities`、写 POST `/settings`。`creditsExtraPath` = `/usage`：把上游积分流水的 `today_daily` 并成 `credits.usedToday`，供卡片第二格显示「每日已用」（读失败只丢那一格，不拖垮整份列表）。
    积分机制：永久积分（初始 5000 + 新手任务 10000 + 邀请码双方各 5000，不清零、用完即止）+
    当日积分池（每天 5000，先扣、不结转，约 00:05 清零；默认 00:10 后自动签到领取）；
    跨账号调度由 Loomy 插件设置 `prefer_daily` / `daily_only` / `daily_floor` 控制
    （`POST /v0/management/loomy/settings`，护栏读 `/loomy/guard`，用量明细读 `/loomy/usage`）。
    邀请码：每个号一个 6 位码（`invite_max: 1`），每号只能填一次；填完双方各 +5000 永久积分
    （`POST /loomy/invite`，面板可从池内其它账号的码选择；三个号互填可行）。
    机制细节与接口见 [USAGE §3.1](../../docs/USAGE.md)。
    `quotaNotice: 'loomy'` 是固定提示：**白天 / 高峰上游可能因服务器繁忙而 429 暂不可用**（多个模型可能一起冷却），不是账号或插件故障；面板固定显示这条说明。
  - MiniMax（渠道 id `minimax-oauth`）：`accountsPath` 指向共享的 `auth-files` + `accountFilter`；
    `modelsFromCredentials: true` 时模型目录由 `ops/accounts.models` 过滤后逐凭据读取；
    `creditsPerAccount: true` + `parseAccountCredits` 从 quota 响应的积分描述里取剩余。
    每日签到 400 积分（免费积分，30 天有效，以签到接口返回 `points` 为准）；自动签到默认开、
    每天 00:00；`show-credit-details` 打开后 quota 响应带余额 / 已消耗 / 累计获得 / 批次 / 免费 / 付费等明细。
    机制细节见 [USAGE §3.1](../../docs/USAGE.md)。
  - 小浣熊（渠道 id `raccoon`，**非官方接入**）：复用 `freetier` 聚合插件。所有厂商共用 auth
    provider，所以它同时声明 `accountFilter`（`/status` 里只留 `vendor_id === 'raccoon'`）
    与 `authFileFilter`（`auth-files` 里只认 `raccoon-*` / `xiaohuanxiong-*`）；模型用
    `modelsFromCredentials: true` 逐凭据读。上下文窗口/输出上限/图像能力从 freetier `/models` 同步：
    `modelCapsPath` 指同一目录、`modelCapsFilter` 只留 `vendor_id === 'raccoon'`，路由同步后写入
    `cpa-model-caps-overrides.json`（当前 10 条：9 个 512K、`sn-sensenova-6-8-flash-lite` 262K；
    均支持图像），模型弹窗逐行标出上下文。余额 `POST /quotas` 只取 `vendor_id === 'raccoon'` 且
    `ok: true` 的条目，缺失 `remain` 不编 0。`capabilities` 里 `checkin` / `tasks` / `autoCheckin`
    都是 **false**：freetier 对小浣熊没有每日签到（`/checkin` 会跳过），本面板不代领一次性桌面
    登录奖励，也避免「全部任务」误触同插件其它厂商。`modelProbe` 同样为 **false**：面板不提供
    「探测一下」、宿主对它的 `candidates` / `probe` 都回 `probe-disabled`（2026-12-29 并发点名
    10 个 `sn-*` 模型被 429 / 200109，账号被临时限制；见
    [决策记录](../../.agents/notes/2026-12-29-raccoon-no-batch-probe.md)）。每日积分每天 00:00 发放（免费版 300、Pro 500、
    企业 1000/人/天；以账号套餐与上游实际发放为准），需当天 24:00 前在官方端「资源用量 › 积分明细」
    点「每日积分领取」并过阿里云验证码（领取后 7 天有效）；`dailyCreditsUrl` 是面板机制说明下方的
    官方领取外链（只打开官方网页，不自动领取）；freetier 的 `raccoon_daily_grant` 任务（默认开、
    每天 08:00 读 `setting_info`）实测只返回 `daily_point_claim` 可领取 300、`point_grant_popups`
    为空，不会自动入账。风险与领取说明的文案键
    是 `quotaNoticeRaccoon`（`quotaNotice: 'raccoon'`）。⚠️ freetier 没有独立渠道；更新它会影响
    该插件里其它厂商。登录用 `oauthFlow` 声明 freetier 自己的宿主接口：
    `GET /v0/management/freetier-auth-url?vendor=raccoon` 起授权（拿 `url` / `state`），
    `GET /v0/management/get-auth-status?state={state}` 轮询（`ok` / `error` / 其它等待）。
    ⚠️ freetier v0.1.86 的本机回调监听固定在 37913 且是**单例**：取消/失败后旧监听
    不释放，新登录的回调会被旧监听按旧 state 判成「state 校验失败」。所以还声明
    `callbackSubmitPath: '/v0/management/plugins/freetier/login/callback'`：`ops/oauth`
    把授权 URL 的 `redirect` 改到自己的临时本机端口接回调，再 POST `{state, url}`
    走 freetier 自己的「粘贴回调链接」入口换票。不打开 freetier 控制台、不走 CPA
    `/v8`；没有 `cancelPath`（freetier 无服务端取消，`ops/oauth` 关闭时只关闭本机
    监听并丢弃本地会话、不发 DELETE）。`loginConsolePath` 当前无渠道使用。
    - 新增 `ChannelSpec` 字段 `authFileFilter`（auth-files 归属）与 `configPath`（聚合插件共用
      上游配置页）时，归属判据是 `registry.ts` 的 `channelIdOfAuthFile` /
      `authFileMatchesChannel`：模型路由、重登提示、启用、删除都走它，不能只写 provider 别名
      （否则会把同插件其它厂商算进小浣熊）。
    - ⚠️ 实测（2026-12-29）真实账号在 `/auth-files` 的 `provider` / `type` 是 **`freehub`**
      （旧 free-model-hub 的键，不是 `freetier`），`auth_id` / `file_id` 也不带 `.json`
      （`raccoon-8904527` ↔ 文件名 `raccoon-8904527.json`）。因此 `channelIdOfAuthFile`
      **先**过 `authFileFilter`、再按 provider 映射；`mapAccount` 把 `auth_id` 补成凭据文件名
      （重登提示 / 意图与漂移键 / 优先级昵称都按文件名关联）。`providerAliases` 同时含
      `freetier` 与 `freehub`（后者是 `oauth.model-alias` 写别名时 CPA 实际的 provider 键）。
      判据见 `tests/raccoon.test.ts` 的「实测 auth-files 形状」与真实形状归一化两条。
  - 改后必测：`tests/channels.test.ts` / `tests/channels-registry.test.ts` / `tests/auto-checkin.test.ts` / `tests/oauth-provider.test.ts`
- **`registry.ts`** —— 唯一查询入口 + 全部派生表。
  - 导出：`CHANNELS` / `CHANNEL_IDS` / `channelOf` / `loginViaOf` / `channelLabel` / `channelOrder` /
    `aliasPrefixOf` / `accountsPathOf` / `configPathOf` / `ACTION_PATHS` / `AUTO_CHECKIN_PATHS` /
    `ROUTE_PREFIXES` / `SCHEDULER_MODE` / `PROVIDER_PREFIX` / `PROVIDER_NAME` /
    `providerIdOf` / `providerLabelOf` / `cpaProviderNamesOf` / `channelIdOfProvider` /
    `channelIdOfAuthFile` / `authFileMatchesChannel` / 类型 `ChannelId`
  - `cpaProviderNamesOf` 是 CPA `oauth.model-alias` 顶层键的唯一来源：有 `providerAliases` 用上游实际 provider 名（当前是 MiniMax 的 `minimax` / `minimax-code` / `minimax-code-global`），否则用规范 channel id；不是 `providerIdOf`（那是宿主模型选择器的 `cpa-*` 分组 id，两套身份不要混）
  - **托管渠道**：有 spec、进面板、进模型路由；**非托管渠道**（kimi / mimo）只登记展示名，
    且**不进模型路由** —— 供给面与 `ROUTE_PREFIXES` 都只认托管渠道，
    判据是「有没有 spec」，CPA 以后新增渠道自动被挡
    （[决策记录](../../.agents/notes/2026-10-07-model-routes-managed-healthy-only.md)）
  - ⚠️ **`loginViaOf` 是「给不给登录入口」的唯一判据**，面板按它分叉，
    不在浏览器半边硬编渠道名
  - ⚠️ 别名前缀的兜底是「原样小写」：不能被猜一个缩写出来
  - `providerIdOf` / `providerLabelOf` 是**模型选择器的分组身份**（一个渠道一个 provider）：
    组名取「`PROVIDER_NAME` · 渠道展示名」，组顺序跟 {@link channelOrder}；
    ⚠️ id **不含 `/`**（行键是 `providerId/modelId`），且**非托管渠道返回 `undefined`** ——
    provider 是路由身份，给不进路由的渠道编 id 只会造出空组
  - ⚠️ **改 `PROVIDER_PREFIX` = 移民事**：已保存的模型选择是 `providerId/modelId`，
    改前缀会让**所有会话的选择一次性失效**（需重选）
    ⚠️ **会话期剩余天数只搬运不编造**：`mapAccount` 交 `session_days_left`（上游直接给天数，
    实测 Loomy）或 `session_expires_at`（只给到期时刻，实测 WorkBuddy），`normalizeAccounts`
    按传入的 `nowMs` 取 `floor` 折成 `sessionDaysLeft`；**两条都没有就是缺字段**（Trae /
    MiniMax / 小浣熊的管理接口不暴露会话期），界面据此整格不画 —— 填 0 会让每张卡都写着
    「今天到期」。判据 `tests/channels.test.ts` 的「会话期剩余天数」。
- **`normalize.ts`** —— 上游 payload → `NormalizedAccount`。
  - 导出：`normalizeAccounts`
  - 显示名兜底链：`nickname`（非空）→ `label`（且不是渠道名）→ `auth_id` 去 `.json` → `auth_index`
  - ⚠️ 空串不是 `??` 能兜住的（实测有渠道返回 `nickname: ""`），必须显式判

## 自动签到开关（按渠道）

托管渠道里 WorkBuddy / Loomy / MiniMax 有自动签到开关；小浣熊没有（freetier 自带的
调度与开关在其控制台里，不映射到面板开关）；Trae 已迁 omc-trae-oauth，不提供签到 / 自动签到。
路径与字段都不统一，唯一真源是各 spec 的 `autoCheckin`（`ChannelSpec.autoCheckin`）：

| 渠道      | 读 `readFrom` / 字段                                                                 | 写 `write` / 方法                                                                                |
| --------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| WorkBuddy | `GET /v0/management/plugins/cpa-workbuddy/settings` 的 `config.auto_checkin_enabled` | `PUT /v0/management/plugins/cpa-workbuddy/settings` 的 `auto_checkin_enabled`（`method: 'PUT'`） |
| MiniMax   | `GET /v0/management/plugins/cpa-minimax-oauth/config` 的 `auto-checkin`（缺省 true） | `PATCH /v0/management/plugins/cpa-minimax-oauth/config` 的 `auto-checkin`                        |
| Loomy     | `GET /v0/management/loomy/activities` 的 `auto_checkin`                              | `POST /v0/management/loomy/settings` 的 `auto_checkin`（`method: 'POST'`）                       |

- **写方法缺省 PATCH**；WorkBuddy 显式 `PUT`，Loomy 显式 `POST`。字段名分别是 `auto_checkin_enabled` / `auto-checkin` / `auto_checkin`，不要互抄（Trae 旧的 `checkin_auto` 随旧插件一起退役）。
- WorkBuddy 的开关只控制 `cpa-workbuddy`（浏览器 OAuth 凭据所属插件）；旧 `workbuddy` 的 `checkin_auto` 不再作为面板开关来源。
- MiniMax 的 `auto-checkin` 在配置里缺省时按插件默认值 `true`（`AutoCheckinPath.defaultEnabled`）。
- MiniMax 的开关默认 `true`，每日签到由 CPA 的 MiniMax 插件按北京时间 00:00 执行；本插件不提供手动签到。
- WorkBuddy 的自动签到基准 `auto_checkin_time` 默认 `09:00`（±3h 随机）；Loomy 每天 00:10 后。
- **读不一定在 `/accounts`**：`ops/accounts.loadAccounts` 对 `autoCheckin.readFrom !== accountsPath`
  的渠道额外 GET 一次 `readFrom`，把 `autoCheckin` 放进账号列表响应；`ops/scheduling.getAutoCheckin`
  仍保留为独立读/诊断（按渠道缓存）。
- **写后回读 + 作废缓存**：`ops/scheduling.setAutoCheckin` 写完后重新 GET `readFrom`，返回值取回读值，
  并 `invalidateChannel(plugin)`。判据 `tests/auto-checkin.test.ts`。

## 渠道级布尔开关（`ChannelSpec.switches`）

自动签到之外的渠道设置（目前只有 Loomy 的 `dailyOnly` = 上游 `daily_only`，
「用完每日积分即停」）。读写机制与自动签到同形（`readFrom` / `readPath` / `write` /
`field` / `method`），由 `registry.ts` 的 `CHANNEL_SWITCHES` 派生，路由是
`/api/v1/cpa/channel-switch`。

- **值的搬运在 spec，文案在浏览器半边**：宿主只下发开关的 `id`，面板用
  `client/PluginPanel.tsx` 的 `SWITCH_TEXT` 查文案 —— 键名从宿主传过来会让
  `tests/locales.test.ts` 那张「每个文案键都要有人用」的判据变成零信号。
  表里没有的 id 不渲染（新开关先补文案再上线）。
- **值随 `/accounts` 一起回来**（`switches: { id: boolean }`），读不到就不给这一格，
  界面据此不画开关；写路径 `ops/scheduling.setSwitch` 写完回读、以回读值回复并作废缓存。
- ⚠️ `bootstrapEnabled: true` 是「**我们要求默认开、而上游默认关**」：开机时只对该开关
  **从没表过态**的情况写一次（`state.ts` 的 `cpa-panel-switches.json` 记表态），
  用户手动关过就永不再自动打开。靠显示层假装它是开的，等于替上游撒谎 —— 理由与替代方案见[决策记录](../../.agents/notes/2026-12-29-switch-default-bootstrap.md)。
- 判据 `tests/channel-switch.test.ts`（读写路径与方法、回读说了算、记表态、
  开机只动没表过态的、写失败不记表态）与 `tests/boot.test.ts`（它在开机流程里的位置）。

## 变更影响路由

- 新增 / 改渠道 → 本文件的清单 + [tests/README.md](../../tests/README.md) +
  根 [AGENTS.md](../../AGENTS.md) 的「渠道能力与单位」事实来源
- 记模型归属 → 先读本文件「加渠道 / 记模型时的事实源」，**别用 `owned_by`**
- 改能力集 → 面板按能力渲染按钮，`tests/channels.test.ts` 会红
- 改自动签到路径 / 字段 / 写方法 → 同步本文件「自动签到开关」与 `tests/auto-checkin.test.ts`
- 改生成配置的启用清单 → [setup/README.md](../setup/README.md)
- 工作约束 → [AGENTS.md](AGENTS.md)

## 参考

- 设计理由与防错清单 → [../../docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)
- 根索引 → [../../AGENTS.md](../../AGENTS.md)
