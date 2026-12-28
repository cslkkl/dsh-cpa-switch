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

没有自有模型管理路由的渠道（当前是 MiniMax）用 `modelsFromCredentials: true`：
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
- **`workbuddy.ts`** / **`trae.ts`** / **`loomy.ts`** / **`minimax-oauth.ts`** —— 各一个 spec。
  - WorkBuddy 浏览器 OAuth 的凭据由 CPA 的 `cpa-workbuddy` 插件接管：账号、额度、签到、模型
    与 `autoCheckin`（`/settings` → `config.auto_checkin_enabled`，默认开；基准 `auto_checkin_time`
    默认 09:00 本机时区、每号 ±3h 随机错开）走该插件的新路径；`tasks` / `refresh` / `trial` /
    `import` / `school` 仍走旧 `workbuddy` 插件路径（技术债，见架构 §8.6）。签到奖励：CN +100/号/天；
    国际站按套餐 Free 25 / Pro 50 / Pro+ 100 / Ultra 200；旧 `workbuddy` 的 `checkin_auto`（09:00/21:00 CN）
    若开着会额外触发（幂等）。
  - Trae 的余额结构与其余托管渠道**不同**：只有 `credits_pool_remain`，没有 `used` / `size`；
    `checkin_auto` 默认开、每天 09:00（本机时区），面板开关读写 `/v0/management/plugins/trae/config`。
    签到响应只回 `already_checked_in` 时由 `action-outcome.ts` 计入「今日已签到」；签到奖励入积分池，
    当前免费套餐实测 +50/号/天（以 `checkin_credits` 为准）。
  - Loomy：`accountsPath` / `creditsPath` 同指 `/v0/management/loomy/overview`；
    `loginKind: 'loomy'` 走 DSH 原生弹窗；自动签到读 `/activities`、写 POST `/settings`。
    积分机制：永久积分（初始 5000 + 新手任务 10000 + 邀请码双方各 5000，不清零、用完即止）+
    当日积分池（每天 5000，先扣、不结转，约 00:05 清零；默认 00:10 后自动签到领取）；
    跨账号调度由 Loomy 插件设置 `prefer_daily` / `daily_only` / `daily_floor` 控制
    （`POST /v0/management/loomy/settings`，护栏读 `/loomy/guard`，用量明细读 `/loomy/usage`）。
    邀请码：每个号一个 6 位码（`invite_max: 1`），每号只能填一次；填完双方各 +5000 永久积分
    （`POST /loomy/invite`，面板可从池内其它账号的码选择；三个号互填可行）。
    机制细节与接口见 [USAGE §3.1](../../docs/USAGE.md)。
  - MiniMax（渠道 id `minimax-oauth`）：`accountsPath` 指向共享的 `auth-files` + `accountFilter`；
    `modelsFromCredentials: true` 时模型目录由 `ops/accounts.models` 过滤后逐凭据读取；
    `creditsPerAccount: true` + `parseAccountCredits` 从 quota 响应的积分描述里取剩余。
    每日签到 400 积分（免费积分，30 天有效，以签到接口返回 `points` 为准）；自动签到默认开、
    每天 00:00；`show-credit-details` 打开后 quota 响应带余额 / 已消耗 / 累计获得 / 批次 / 免费 / 付费等明细。
    机制细节见 [USAGE §3.1](../../docs/USAGE.md)。
  - 改后必测：`tests/channels.test.ts` / `tests/channels-registry.test.ts` / `tests/auto-checkin.test.ts`
- **`registry.ts`** —— 唯一查询入口 + 全部派生表。
  - 导出：`CHANNELS` / `CHANNEL_IDS` / `channelOf` / `loginViaOf` / `channelLabel` / `channelOrder` /
    `aliasPrefixOf` / `accountsPathOf` / `configPathOf` / `ACTION_PATHS` / `AUTO_CHECKIN_PATHS` /
    `ROUTE_PREFIXES` / `SCHEDULER_MODE` / `PROVIDER_PREFIX` / `PROVIDER_NAME` /
    `providerIdOf` / `providerLabelOf` / `cpaProviderNamesOf` / 类型 `ChannelId`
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
- **`normalize.ts`** —— 上游 payload → `NormalizedAccount`。
  - 导出：`normalizeAccounts`
  - 显示名兜底链：`nickname`（非空）→ `label`（且不是渠道名）→ `auth_id` 去 `.json` → `auth_index`
  - ⚠️ 空串不是 `??` 能兜住的（实测有渠道返回 `nickname: ""`），必须显式判

## 自动签到开关（按渠道）

托管渠道里只有 WorkBuddy / Loomy / MiniMax 有自动签到开关；Trae 没有。
路径与字段都不统一，唯一真源是各 spec 的 `autoCheckin`（`ChannelSpec.autoCheckin`）：

| 渠道      | 读 `readFrom` / 字段                                                    | 写 `write` / 方法                                                          |
| --------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| WorkBuddy | `GET /v0/management/plugins/workbuddy/accounts` 顶层 `checkin_auto`     | `PATCH /v0/management/plugins/workbuddy/config`                            |
| MiniMax   | `GET /v0/management/plugins/cpa-minimax-oauth/config` 的 `auto-checkin` | `PATCH /v0/management/plugins/cpa-minimax-oauth/config`（默认 true）       |
| Loomy     | `GET /v0/management/loomy/activities` 的 `auto_checkin`                 | `POST /v0/management/loomy/settings` 的 `auto_checkin`（`method: 'POST'`） |

- **写方法缺省 PATCH**，只有 Loomy 显式声明 `POST`；字段名分别是 `checkin_auto` / `auto-checkin` / `auto_checkin`，不要互抄。
- MiniMax 的开关默认 `true`，每日签到由 CPA 的 MiniMax 插件按北京时间 00:00 执行；本插件不提供手动签到。
- **读不一定在 `/accounts`**：`ops/accounts.loadAccounts` 对 `autoCheckin.readFrom !== accountsPath`
  的渠道额外 GET 一次 `readFrom`，把 `autoCheckin` 放进账号列表响应；`ops/scheduling.getAutoCheckin`
  仍保留为独立读/诊断（按渠道缓存）。
- **写后回读 + 作废缓存**：`ops/scheduling.setAutoCheckin` 写完后重新 GET `readFrom`，返回值取回读值，
  并 `invalidateChannel(plugin)`。判据 `tests/auto-checkin.test.ts`。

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
