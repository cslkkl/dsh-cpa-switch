# 决策：Trae 渠道迁到 omc-trae-oauth 插件（2026-12-29）

状态：生效

## 问题

旧 `trae.dll`（`mmqz/cpa-multi-plugins`，v0.12.82）走 Trae CN 的 agent-v3 通道。
**2026-12-26 起** Trae CN 给该通道加了准入校验：缺 `X-Helios` / `X-Medusa` /
`x-tt-trace-id` 等准入头或 `available_tool_list` 工具名册不足，就整渠道返回
`403 / 4011 access_rejected [U002]`。实测两个 Trae 账号、换 4 个模型全部如此；
重新登录 / 换号无效（社区实测同样结论，见[问题记录](#实测与证据)）。
该上游仓库的 GitHub 账号 2026-11-09 被停用，镜像仓只有源码、无二进制，等不到更新。

同时 Trae CN 自 2026-12-11 起要求 15 位数字 `device_id` + 64 位 hex `machine_id`；
旧插件的 16 位数字 + UUID-36 设备形状在 v5 上也会被判「限流」的 4011。

## 决策

改用 CPA 原生插件 **`omc-community/omc-trae-oauth` v0.1.4**（2026-12-27 发布）：

- 它注册两个 OAuth 条目 `trae`（国际站）/ `trae-cn`（CN 站），**凭据 provider 仍是 `trae`**，
  并会自动导入 `type: trae` 的凭据；
- Trae CN 的对话走 **`v5/generate` 加密通道**，不再走被拒的 v3；
- 新登录发 15 位数字 / 64 位 hex 设备；旧 16 位数字 + 32 位 hex 凭据在 `4011` 时会
  确定性地派生 15/64 **聊天设备**（不改存储里的刷新绑定）；
- 提供 CPA 原生 quota provider：`GET /v0/management/plugins/omc-trae-oauth/quota?auth_index=…`。

`dsh-cpa-switch` 的 Trae 渠道适配：

| 项              | 旧（cpa-multi-plugins）                               | 新（omc-trae-oauth）                                                                                                 |
| --------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 账号            | `/v0/management/plugins/trae/accounts`                | CPA `/v0/management/auth-files`（`accountFilter` + `mapAccount`）                                                    |
| 额度            | `/v0/management/plugins/trae/credits`（`results[]`）  | 逐账号 `GET …/omc-trae-oauth/quota?auth_index=…`，`parseAccountCredits` 从 bucket `description` 读剩余 / 总额 / 已用 |
| 模型            | `/v0/management/plugins/trae/models/groups?refresh=1` | `auth-files/models` 逐凭据（`modelsFromCredentials`）；`mapModelIds` 只留裸名（去重 `Trae/` 前缀形态）               |
| 登录            | CPA OAuth provider `trae`                             | CPA OAuth provider **`trae-cn`**（CN 站）                                                                            |
| 签到 / 自动签到 | 有（`/checkin`、`checkin_auto`）                      | **没有**（`checkin: false` / `autoCheckin: false`，`actions: {}`）                                                   |

旧的 Trae 签到刷新特例（`ops/actions.run`）一并删除；`tests/trae-relogin.test.ts`
改为测试 auth-files `note` 的接线；Trae 能力位 / 自动签到 / 写路径判据同步更新。

## 本机安装与凭据转换（2026-12-29 实测）

- 旧 `trae.dll` 移到备份并停用（`plugins.configs.trae.enabled: false`），新 DLL 放
  `plugins/omc-trae-oauth.dll`，配置 `plugins.configs.omc-trae-oauth.enabled: true`。
- 旧凭据是**嵌套 `auth` 对象**格式；omc 的 `auth.parse` 只认**扁平格式**
  （`site` / `access` / `refresh` / `expires`（毫秒）/ `uid` / `device_id` / `machine_id`）。
  两份 `trae-*.json` 手工转了扁平格式（保留 `prefix` / `priority` / `note` / `account`）。
- 旧 `machine_id` 是 UUID-36（带连字符），不在 omc 的 `isOldDeviceShape`
  （16 位数字 + **32 位 hex**）判定内，于是不会自动派生 15/64；把 `machine_id`
  去连字符成 32 位 hex 后，插件在聊天时自动用派生 15/64 设备（存储里的
  `device_id` / 密钥 / token 不动）。
- 备份在 `~/.dsh/cpa-panel/runtime/cpa/_backup-trae-to-omc-20261229/`（旧 `trae.dll`、
  原 `config.yaml`、原始与扁平两版凭据）。

## 实测与证据

- `omc-trae-oauth` 注册成功：`/v0/management/plugins` 里 `registered=true`、
  `effective_enabled=true`；旧 `trae` 为 `registered=false`。
- `/v1/models` 里 `owned_by=trae` 210 条（去掉 `Trae/` 前缀形态后 116 个裸名）。
- 配额：账号 1 = `2,350 / 2,350 credits left`，账号 2 = `2,445.28 / 2,450 credits left`。
- **真实推理 200**（两个账号都测过）：`Trae/kimi-k3`、`Trae/kimi-k3-max`、`kimi-k3`
  均返回 `OK` + `reasoning_content` + usage；把账号 1 临时禁用后账号 2 同样 200。
- `trae/glm-5.4`、`trae/kimi-k3.1-pro` 在 v5 流里返回 `code:1005, extra:{"plan":5}`，
  与社区记录的 v5 部分模型结果一致（不是 4011 准入拒绝；推测与免费套餐 / 模型档位有关，
  未进一步验证）。
- 登录入口实测：`GET /v8/management/oauth/auth-url?provider=trae-cn` → `www.trae.cn/authorization`
  （回调 `127.0.0.1`）；`provider=trae` → 国际站 `www.trae.ai`。
- 旧插件对照：迁移前对 `trae/glm-5.4`、`trae/minimax-m4`、`Doubao-Seed-2.1-Turbo`、
  `kimi-k3` 的请求全部 `HTTP 500 ← upstream 403 {"code":4011,"message":"access_rejected [U002]"}`；
  `device_match:false` 是旧插件诊断口径，不是根因（社区已确认重登 / 换号无效）。

社区佐证：[magpie-community/plugins#2998](https://github.com/magpie-community/plugins/issues/2998)、
[TraeWorkAssistant#314](https://github.com/smart-open/TraeWorkAssistant/issues/314)、
[trae2api-hub#46](https://github.com/shuishuipingan/trae2api-hub/issues/46)、
[omc-trae-oauth#2](https://github.com/omc-community/omc-trae-oauth/issues/2)
（后者正是 v0.1.4 修复「全模型 4011 限流」的 issue）。

## 替代方案与否决理由

- **自己给旧 `trae.dll` 打补丁**（补 `available_tool_list` ≥10 项 + `X-Helios` / `X-Medusa`）：
  需重编 c-shared DLL（本机无 gcc），且上游源码仓库已冻结、无发布渠道；社区还发现
  v5 另有一道 prompt ≥ ~128k token 的 4011 闸门。放弃。
- **换别的 CPA Trae 插件**：`zljsdsa123/traework-cliproxy`（`available_tool_list: []`，仍撞第一道门）、
  `ki11a-Conton/magpie-cpa-multi-plugins`（magpie 移植，不是 CPA 插件）等都不满足。
- **走 OpenAI 兼容网关**（trae2api-hub 等）：能拿到 Trae 模型，但不是 CPA 渠道插件，
  会绕开本面板的账号 / 额度管理与 DSH 路由，不选。

## 影响与边界（未做 / 待办）

- **面板的「渠道插件更新源」与自动安装尚未接入 omc**：`channel-plugin-updates.ts`
  的 Trae 仍指向已 404 的旧合集包（`unavailable`）；新机器 / 「修复」不会自动装
  `omc-trae-oauth.dll`，需手动放 DLL 或从它的 GitHub release 安装；插件更新也需手动。
- **没有签到 / 自动签到 / 任务**：这些按钮与开关按 `capabilities` 自动隐藏；要签到请到
  Trae 官方客户端或网页。
- **模型选择器变大**：omc 把各 chat function 的模型都列出来（116 个裸名，含 `-max` /
  `-auto` 变体与子代理名），可在面板「模型可见性」里隐藏不需要的；部分模型在 v5 上返回
  `1005 plan 5`（暂未确认与套餐的关系）。
- **旧凭据的刷新绑定**：为触发 16/32 适配改了 `machine_id`（去连字符），当 JWT 到期
  需要刷新时若绑定续期被拒会退到 cloudide exchange；若失败，在该号上重新登录一次
  （`trae-cn` 入口）即可拿到全新的 15/64 凭据。
- **思考档位**：Trae 档位表已按旧目录校准（见[全渠道档位决策](2026-12-29-reasoning-efforts-all-channels.md)）；
  换 omc 后推理通了，但档位效果尚未逐档实测。omc 新目录里大批未校准模型（`-max` / `-auto` /
  子代理名）**不再回退默认两档**（`NO_DEFAULT_EFFORTS_CHANNELS`）—— 实测 `kimi-k3-max` +
  `reasoning_effort: off` 返回 400（`valid levels: low, high, xhigh`），`low` / `high` 200；
  默认两档的「关」会挂一个必炸的值，所以未校准模型不给 Effort 行；已校准模型照旧。
- **`trae-relogin` 信号**：omc 没有 credits `results[]`，只认 auth-files 的 `note`；
  若 omc 刷新失败时 CPA 不写 `note`，面板不会显示「需重新登录」——待实测。
