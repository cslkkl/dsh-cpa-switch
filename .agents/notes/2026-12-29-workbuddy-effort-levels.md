# 决策：WorkBuddy 档位照上游逐模型声明（2026-12-29）

状态：生效

取代[同日上午的逐模型决策](2026-12-29-reasoning-effort-per-model.md)中「WorkBuddy 除两条
deepseek 外整行省略档位」的部分；「关」词与「没有 `none` 不能发 `off`」的结论继续有效。

> 2026-12-29 下午：同一做法已推广到 Loomy / MiniMax / Trae，见
> [全渠道档位决策](2026-12-29-reasoning-efforts-all-channels.md)；小浣熊的边界也在该文。

## 问题

v0.29.1 把 WorkBuddy 23 个模型里没有 `none` 的 21 个模型**整行摘掉档位** —— 原因是
`off` / `none` 会让整轮 400，而当时按「宿主只肯声明 `off` / `high` 两档」处理。
用户指出 Magpie 的 WorkBuddy 渠道里每个模型都有档位，要求参考它的思考档位，并认为
上游应该会接收这些档位。

## 查到了什么

- **Magpie 的做法**（`@magpie-community/opencode-workbuddy-auth@0.2.92` 的 `effortsOf`）：
  优先用上游 `reasoning.supportedEfforts`；没有该字段时回退 `low` / `high` / `max` +
  默认档；只有 `!onlyReasoning && canDisableThinking` 或 `OFF_TAKEN`（`deepseek-v4.1-flash`）
  才加 `none`。它给模型的是一整套档位，不是 `off` / `high` 两档。
- **本机上游声明**（比 Magpie 更直接）：
  - `$DSH_HOME/.workbuddy-catalog.json` 的 `entries[*].models[].reasoning` 有 23 条，
    带 `supports` / `onlyReasoning` / `supportedEfforts` / `defaultEffort` / `canDisableThinking`；
  - `~/.cli-proxy-api/workbuddy*.json` 九份凭据的 `model_snapshot.models[].efforts` **逐字一致**：
    `none` 只出现在 `deepseek-v4.1-flash`（`none, low, high, max`）与
    `deepseek-v4-pro`（`none, high, xhigh`）；其余 21 个模型是 `low` / `medium` / `high` /
    `xhigh` / `max` 的子集（完整表在 `src/model-caps.ts` 与 `tests/model-caps.test.ts`）。
  - Magpie 的 `providers-state.json` 给出的 23 条与凭据表同值。
- **宿主支持多档**：`dsh-llm-pi-ai` 的 `THINKING_LEVELS` 是
  `off, minimal, low, medium, high, xhigh, max`；`reasoningEfforts` 接受这些键
  （`resolveModelReasoning` 只按 `THINKING_LEVELS` 取键；空对象 / 只有 `off` /
  非 `off` 空串等形状错误会让整个 provider 注册失败）。所以多档不需要自造词，
  `none` 归一成 `off` 即可。
- **实测（CPA `/v1/chat/completions`，球拍与球那道题，2–3 次/档）**：
  - `wb/fast-model`（2 次/档，`reasoning_tokens`）：无字段 371 / 417；`none` 400 / 290；
    `low` 497 / 430；`medium` 466 / 386；`high` 375 / 344；`max` 465 / 244。
    **全部 200 收下；`none` 没有关掉思考**（仍有 290–400 tokens）。
  - `wb/balanced-model`（3 次/档）：`low` [250, 261, 282]、`high` [243, 273, 211]、
    `max` [300, 239, 333]。
  - `wb/deep-model`（3 次/档）：`low` [304, 316, 369]、`high` [275, 305, 251]、
    `max` [321, 396, 270]。
  - 区间大量重叠，甚至有 `high` 低于 `low`；按本仓「区间不重叠才算」的口径，**中间档
    测不出稳定差别**。此前 `wb/deepseek-v4.1-flash` 10 次/档的数据也一样
    （`low` 1003±276、`high` 1044±249、`max` 1213±296，见 2026-10-06 两份记录）。
  - 边界：本机 WorkBuddy 账号只有 `fast-model` / `balanced-model` / `deep-model` 能通；
    `wb/glm-5.3`、`wb/kimi-k3.2-flash`、`wb/deepseek-v4.1-flash` 都报
    `model does not belong to the selected WorkBuddy site` —— 是站点/账号归属限制，
    不是档位无效。glm / kimi / deepseek 的档位只能以凭据声明为准。

## 决策

1. **WorkBuddy 23 条照凭据 `model_snapshot.models[].efforts` 逐模型登记档位数组**：
   `none` 归一为宿主键 `off`（发出去仍按 `OFF_SPELLING.workbuddy` → `none`），其余档位名
   原样用。**没有 `off` 的模型不补「关」** —— 它们只是不能关，不是没有档位。
2. `ModelCaps.reasoningEfforts` 的类型从 `false` 扩展为 `false | readonly ReasoningLevel[]`；
   `reasoningEffortsOf(enabled, channel, swapped, levels?)` 增可选显式档位参数：
   给了 `levels` 就按它出（`off` 换词、其余同名），省略则保持默认两档。畸形显式列表
   （只有 `off` / 空）返回 `undefined`，宁可不发档位，也不让宿主拒掉整个 provider。
3. **不登记 `default_effort`**：路由级 `reasoning` 仍是禁区；选择器的 `Default` 行
   （不发参数）由宿主补，上游按自己的默认档决定。
4. **其它渠道不变**：Loomy / MiniMax / Trae / 小浣熊仍按各自判定（两档默认或 `false`）。

## 替代方案（强制）

- 不继续「没有可关档位的 WorkBuddy 模型整行省略」：那是 v0.29.1 的临时保守解；上游
  自己声明了各模型可收的档位，用户也明确要求按 Magpie 的做法给出。
- 不把「多档」推广到其它渠道：只有 WorkBuddy 有可信的逐模型声明；其它渠道没有同等证据。
- 不做运行时从凭据同步：cpa-switch 拿不到 CPA 凭据内容（`/auth-files` 不含
  `model_snapshot`），运行时补丁 `CapsOverride` 目前只承载 `reasoningEfforts: false`，
  不承载档位数组。现在是手工转录，已挂进根 `AGENTS.md` 待办。

## 边界

- 风险：**声明 ≠ 生效**。中间档实际能差多少仍可能测不出；但至少每个列出的值都是
  上游声明收下的，不会出现「点了就 400」的错值。上游改声明时这份手工表会漂 ——
  同运行时同步待办。

## 影响

- WorkBuddy 的 23 个模型重新都有 Effort 行（v0.29.1 只保留两条 deepseek）；两条 deepseek
  仍有「关」（`off` → `none`），其余 21 个只有上游声明的档位、没有「关」；`efforts`
  只有 `high` 的模型（`hy4std` / `hy4.1-flash` / `hy4.1-flash-paid`）选择器里只有
  `Default` + `high`。总开关（配置 `reasoningEfforts`）关掉时仍然一个档位都不声明。
- 文档同步：`docs/USAGE.md`、`docs/MODEL-CAPS.md`、`src/README.md`、`src/AGENTS.md`、
  根 `AGENTS.md` 待办；同日上午的决策记录顶部加了更新提示。
- 判据：`tests/model-caps.test.ts`（23 条表对照 + 宿主键合法性 + 只有两条 deepseek 有 `off`）、
  `tests/model-reasoning.test.ts`（显式档位映射与不补 `off`）、
  `tests/route-registry.test.ts`（推送侧 fast-model 与 deepseek 的行）。

## 参考

- Magpie WorkBuddy 插件：`~/.cache/magpie/bun/install-cache/@magpie-community/opencode-workbuddy-auth/0.2.92@@registry.npmmirror.com@@@1/index.mjs`
  （`effortsOf` / `OFF_TAKEN` / `defaultEffortOf`）
- 本机目录与凭据快照：`~/.dsh/.workbuddy-catalog.json`、`~/.cli-proxy-api/workbuddy*.json`
  （只看 `model_snapshot.models[].efforts` / `default_effort`，不记录凭据）
- 宿主契约：`@deepseek-ai/dsh-llm-pi-ai` 的 `THINKING_LEVELS` / `resolveModelReasoning`
- 关联决策：[同日上午的逐模型决策](2026-12-29-reasoning-effort-per-model.md)、
  [只暴露两档的原始决策](2026-10-06-reasoning-effort-two-levels.md)
