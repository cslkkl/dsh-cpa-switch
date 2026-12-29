# 决策：思考档位推广到所有可接线的托管渠道（2026-12-29）

状态：生效

接续 [WorkBuddy 档位照上游声明](2026-12-29-workbuddy-effort-levels.md)，把同一做法推广到
Loomy、MiniMax、Trae；小浣熊因 CPA 的 freetier 插件未接通而另记边界。

## 问题

用户要求不止 WorkBuddy，其它全部渠道的模型都照上游逐模型声明档位，全部做好。

## 数据源与结果

### Loomy

- 实读 `GET /v0/management/loomy/models`（2026-12-29，3 个号 loaded）：chat 模型带 `efforts`。
- 4 个思考模型：`GLM-5.3-Flash` = low / high / xhigh；`Hy4-Flash`、`deepseek-v4.1-flash-1214`、
  `qwen3.8-flash` = none / low / medium / high / xhigh。
- `GLM-5.3-Flash` 目录未列 none，但同日上午逐模型实测 Loomy 网关**全收 none、拒 off**
  （`none` 是网关通用「不思考」词），所以它也保留「关」。
- `lm/DeepSeek-V4.1-Flash` 是 auth-files/models 里同显示名的另一条 id，沿用 1214 的档位。
- `lm/spark-x2.6`、3 个 seedance、`Hy-Image-3.5-preview`、`doubao-seedream-5-lite` 无 efforts
  → 保持 `reasoningEfforts: false`。关词按 `OFF_SPELLING.loomy = none`。

### MiniMax（minimax-oauth）

- 实查 `GET https://code.minimax.cn/mavis/api/v1/models?region=cn&buildEnv=prod`（CPA MiniMax 凭据；
  与插件 `catalog.go` 的 URL 推导一致，HTTP 200）。
- 当前 3 个模型：`MiniMax-M4` / `DeepSeek-Flash` / `MiniMax-M3.1-Flash`；都是
  `thinking_config.mode = forced_on`（不能关），`effort_options` 去掉 `default` 标记后都是
  low / medium / high / xhigh / max → 登记数组、**无 off**。
- `MiniMax-M3` 不在当前直播目录（只在插件 `pluginModels()` 兜底列表里），不按印象补；
  它的 caps 条目保持原样（无声明）。
- 之前 3 条因 forced_on 整行省略（`reasoningEfforts: false`）作废：没有「关」不等于没有档位。

### Trae

- 直接 POST Trae 原始模型列表 `/api/ide/v1/batch_get_detail_param`（CPA 的 Trae 凭据 + Magpie
  Trae 插件的请求头；SOLO 0.1.69 与 IDE 3.4.30 各一次，分别 102 / 112 个模型；当前 CPA 的
  21 个模型两者都有）。
- 每条带 `reasoning_effort_config`：`options` 用 Trae 原生名 `light` / `high` / `extra_high`
  （可能的 `medium` / `max`），另有 `default_level`、`support_thinking`。
- 宿主键归一：`light → low`、`extra_high → xhigh`；**发出去直接发宿主键**。2026-12-29 实测 CPA
  的 Trae 插件/上游只收 `low/high/xhigh`：`glm-5.3-flashx` / `step-5-preview` 发 `light` /
  `extra_high` 会 400 `valid levels: low, high, xhigh`，发宿主键 200；`trae/glm-5.3` 那条路线较
  宽松、两者都 200，但统一发宿主键即可。早先按「CPA 原样转发、需发原生词」写的
  `LEVEL_SPELLING` 已撤掉。
- caps 表 24 条（当前 21 + 3 个旧 key）全部按原始目录登记：
  - 有思考的：多数 low / high / xhigh；`glm-5.2` 只有 high / xhigh；`Doubao-Seed-2.1-Pro`、
    `Doubao-Seed-2.1-Turbo`、`step-5-preview` 只有 low / high；**没有任何模型含 off/none**。
  - `support_thinking: false` / 无 config：`kimi-k2.6`、`mimo-v2.6-flash`、`mimo-v2.6-pro`、
    `minimax-m3`、`custom_model_gemini` → `reasoningEfforts: false`（整行摘掉）。
  - 6 个当前模型不在 Magpie 的 provider-state（`glm-5.4`、`minimax-m4-highspeed`、
    `kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`qwen4-max`、`custom_model_gemini`），已由原始目录补齐。
- ⚠️ Magpie `providers-state.json` 对 Trae 的无 config 模型显示的是**通用兜底全档位**
  （含 none/minimal；例如 kimi-k2.6 的 provider-state 是七档，但原始目录写的是
  `support_thinking: false`）—— 以原始目录为准，不能照抄 provider-state。
- 推理通道 2026-12-29 已通（omc-trae-oauth v0.1.4 升级；此前 `4011 access_rejected`）。
  接受情况见下文「上游接收测试」；档位"效果"仍未逐模型复验。
- 旧 caps 的 `reasoningEfforts: false` 里，`glm-5.2` / `glm-5.3-flash` / `Doubao-*` /
  `step-5-preview` 其实是「关不掉」，现在改成上游真实可选档位；`kimi-k2.6` 仍 false（原始目录
  确实没有思考）。

### 小浣熊（未接通的边界）

- 原始 `GET https://xiaohuanxiong.com/api/web/llm/v2/model_catalog`（Raccoon 凭据，HTTP 200）
  的每个可见模型带 `params.raccoon_thinking`：`display_levels`（label + `level_1..5`）、
  `can_disable`、`default_level`。例如：
  - `sn-sensenova-6-9-flash`：Low=level_1 / High=level_3 / Max=level_5；可关、默认 off。
  - `sn-sensenova-6-8-flash-lite`：Minimal=level_1 / Low=level_2 / High=level_4 / Max=level_5；可关。
  - `sn-kimi-k3-2-flash`：Minimal=level_1 / Medium=level_3 / Max=level_5；不可关、默认 level_1。
  - `sn-minimax-m4`：Minimal/Low/Medium/High/Max = level_1..5；不可关。
  - `sn-glm-5-3-flash` / `sn-glm-5-4` / `sn-kimi-k3-1-pro`：Minimal/Medium/Max；不可关。
  - `sn-qwen4-max`：Minimal/Medium/Max；可关、默认 off。
  - `sn-deepseek-v4-1-flash-1017/1214`：Minimal/Medium/Max；可关、默认 off。
  - 完整表在本文件的验证输出与 `docs/MODEL-CAPS.md`，模型入表前应重新核一遍。
- 但 CPA 的 freetier 插件（`internal/vendors/raccoon`，本机 freetier v1.1.x）目前：
  - `FetchModels` 只解析窗口 / 计费 / 标签 / 图片，**不解析** `params.raccoon_thinking`；
    adapter 把 `IsReasoning` 硬编码 `true`、`CanDisableThinking = !IsReasoning`，`Efforts` 不填。
  - `Chat` 把宿主给的 OpenAI body **原样转发**，不把 `reasoning_effort` 翻成 Raccoon 实际要的
    顶层 `raccoon_thinking_level`（`off` / `level_1..5`；Magpie 的 Raccoon 插件和若干开源客户端
    都是发这个字段；freetier 只对 workbuddy / cline 等少数 vendor 做了 reasoning_effort 转换）。
  - cpa-switch 能控制的只有 DSH 的 `reasoningEfforts` → 顶层 `reasoning_effort`；
    宿主/pi-ai 的 compat 也没有通用 extra-body 可注入 `raccoon_thinking_level`（只有
    `chat_template_args/kwargs` 这类嵌套字段）。
  - Raccoon 账号今天又被上游 `200109`（429 soft_rate）临时限流，无法做响应差分。
- 结论：**小浣熊档位当前经 CPA 无法生效**，不挂假旋钮；本次不改其 caps / 默认行为（仍走默认
  两档），需 freetier 插件补 `reasoning_effort → raccoon_thinking_level` 映射，或另做请求改写层。
  已记根 `AGENTS.md` 待办；上游档位数据留在 `docs/MODEL-CAPS.md`，插件修好后可照此落表。

## 决策

- Loomy / MiniMax / Trae 按各自上游目录逐模型登记 `ModelCaps.reasoningEfforts` 数组
  （无思考 / 无档位的写 `false`）；其余渠道默认两档不变。WorkBuddy 原表不变。
- **不设档位拼写例外**：显式档位直接发宿主键（`off` 仍由 `OFF_SPELLING` 换）；Trae 的原生词
  只在表内归一为宿主键。早先的 `LEVEL_SPELLING` 已按实测撤掉。
- 不登记 `default_level`：路由级 `reasoning` 继续禁用，`Default` 行（不发参数）由上游决定。
- 小浣熊不挂档位，等 CPA 插件支持。

## 替代方案（强制）

- 照 Magpie 的 Trae provider-state 抄 efforts：不行 —— 它给无 config 模型的是通用全档位
  （含 none/minimal），本机原始目录证实 kimi-k2.6 / mimo-v2.6-* 是 `support_thinking: false`，
  照抄会造出假旋钮。
- 给 Raccoon 直接暴露 `display_levels`：不行 —— 当前 CPA 链路只送 `reasoning_effort`，
  上游要顶层 `raccoon_thinking_level`，插件不翻译，档位不会生效。
- 把 Trae 的 light / extra_high 原样发：不行 —— CPA Trae / 上游实测 400 `valid levels: low, high,
xhigh`（只有 `trae/glm-5.3` 那条路线宽松，不能依赖）。
- 给 Loomy `GLM-5.3-Flash` 去掉「关」：不行 —— 网关通用 none 已实测可关，目录只是没列。

## 影响

- 当前渠道：WorkBuddy（23 条）、Loomy（5 条，含重复 id）、MiniMax（3 条）、Trae（24 条）都有
  逐模型档位；小浣熊待插件。默认两档配置仍保留，新模型/无声明模型照旧走它。
- 效果验证：WorkBuddy 中间档测不出稳定差别（见前文）；Loomy / MiniMax 这次只按上游目录声明，
  未重做完整差分；Trae 已测的模型宿主键各档 200，其余模型被 quota/429 挡住。**声明 ≠ 生效**
  仍成立，UI 展示的是上游声明的档位。
- 判据：`tests/model-caps.test.ts` 四渠道表 + 全表键合法；`tests/model-reasoning.test.ts`
  Trae 宿主键直发与 Raccoon 隐藏；`tests/route-registry.test.ts` Trae Doubao 行（数组、无窗口）。
- 文档同步：USAGE §4.1、MODEL-CAPS 附、src README / src AGENTS、根 AGENTS 待办。

## 上游接收测试（2026-12-29，按 cpa-switch 实际声明的档位逐模型打真实请求）

判据：经 CPA `/v1/chat/completions` 发微型请求（`1+1=?`）；200 = 上游接受该档位；
只要出现 `level ... not supported` 就说明词表错。测试脚本是临时运行的，未入库；结果如下。

- **WorkBuddy**：CPA 可用的 12 个模型 × 全部声明档位 **36/36 → 200**；控制组 `wb/fast-model` 发
  `xhigh` / `off` → 400 `valid levels: low, medium, high, max`（证明校验存在）。另有 2 个 CPA
  报站点不匹配的模型经 Magpie 网关测：`deepseek-v4.1-flash`（none/low/high/max）与
  `kimi-k3.2-flash`（low/medium/high/xhigh/max）全 200。**仍未测的 9 个模型**：`wb/glm-5.3`、
  `wb/glm-5.3-flash`、`wb/glm-5.4`、`wb/kimi-k3.1-pro`、`wb/minimax-m4`、`wb/minimax-m4-highspeed`、
  `wb/minimax-m3.1-flash`、`wb/qwen4-max`、`wb/mimo-v2.6-pro` —— CPA 报
  `model does not belong to the selected WorkBuddy site`（9 个号都是 CN 号），未测。
- **Loomy**：`lm/deepseek-v4.1-flash-1214` 与同模型别名 `lm/DeepSeek-V4.1-Flash` 各 5 档全 200
  （两次测试分别跑通）。`lm/GLM-5.3-Flash` 的 `none` / `low` 200，`high` / `xhigh` 起撞 429
  「模型服务当前繁忙，请稍候」；`lm/Hy4-Flash`、`lm/qwen3.8-flash` 抽样 `low` 200，其余档位撞
  429 / model_cooldown —— 都是上游繁忙，不是档位被拒。控制组把 `off` 发 `lm/GLM-5.3-Flash` →
  400 `valid levels: low, high, xhigh`。其余档位待上游空闲时补测。
- **MiniMax**：`MiniMax-M3.1-Flash` 5 档全 200；`MiniMax-M4`、`DeepSeek-Flash` 首请求即
  402 `billing_error` / 503 `auth_unavailable`，**未测**（账号计费/权限，不是档位被拒）。
- **Trae**：完整通过（该模型全部声明档位 200）的 11 个模型：DeepSeek-V4-Pro-Official、
  `trae/deepseek-v4.1-flash`、Doubao-Seed-2.1-Turbo（2 档）、`trae/glm-5.3`、`trae/glm-5.3-flash`、
  `glm-5.3-flashx`、`kimi-k3`、`trae/minimax-m3.1-flash`、`trae/minimax-m4`、`qwen3.8-max`、
  `step-5-preview`（2 档）。部分通过：`trae/kimi-k3.2-flash` 的 high/xhigh 200、low 当时 429；
  未测：`trae/glm-5.4`、`trae/kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`trae/minimax-m4-highspeed`、
  `trae/qwen4-max` —— 全被 Trae v5 `quota_exhausted` / 429 挡住。控制实测：
  `glm-5.3-flashx` / `step-5-preview` 收 `low/high/xhigh`，拒 `light/extra_high` 400
  `valid levels: low, high, xhigh`。
- **Raccoon**：当前整渠道隐藏、未挂档位；上游目录已核对，但 CPA freetier 插件不翻译请求字段
  （见上节）；账号 200109 限流，未测。

**覆盖**：WorkBuddy 14/23 个模型（CPA 12 个全档 + 网关 2 个全档）；Loomy 2/5 个模型全档、另 3 个
部分档位；MiniMax 1/3 个模型全档；Trae 11/17 个有档位的模型全档、另 1 个部分档位；Raccoon
未挂档位（故未测）。

**结论**：已测的声明档位没有一例被上游拒收（400 只出现在故意发错词的控制组）；现在没有发现
「表里声明、上游却拒」的档位。未测清单来自环境（WorkBuddy CN 站点不匹配）、上游配额/繁忙
（Loomy、Trae）与账号计费（MiniMax 两条），不是档位/词表错误。

## 参考

- 本机 Loomy 目录：`GET /v0/management/loomy/models`
- 本机 MiniMax 目录：`GET https://code.minimax.cn/mavis/api/v1/models?region=cn&buildEnv=prod`
  （源码 `github.com/enihsyou/cpa-minimax-oauth` 的 `cmd/cpa-minimax-oauth/catalog.go`）
- 本机 Trae 原始目录：`POST https://trae-api-cn.mchost.guru/api/ide/v1/batch_get_detail_param`
  （请求头与字段解析参照 Magpie `opencode-trae-auth@0.2.102` 的 `ideHeaders` / `levelsOf`）
- Raccoon：`GET https://xiaohuanxiong.com/api/web/llm/v2/model_catalog`；freetier 源码
  `github.com/cxy2730/CLIProxyAPI-freetier2api-plugin`（`internal/vendors/raccoon/*`）
- 关联决策：[WorkBuddy 档位](2026-12-29-workbuddy-effort-levels.md)、
  [逐模型关词](2026-12-29-reasoning-effort-per-model.md)、
  [只暴露两档的原始决策](2026-10-06-reasoning-effort-two-levels.md)
