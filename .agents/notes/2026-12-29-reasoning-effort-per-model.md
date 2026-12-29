# 决策：思考档位按「逐模型声明」落地（2026-12-29）

状态：生效

> 其中「WorkBuddy 除两条 deepseek 外整行省略档位」与「宿主只认 off / high」已被下午的
> [WorkBuddy 档位照上游声明](2026-12-29-workbuddy-effort-levels.md)取代；关词 `none` 与
> 「没有 `none` 不能发 `off`」的结论仍有效。

## 问题

面板给每个模型挂两档（关 / 开），「关」发什么词原先只按渠道决定
（`OFF_SPELLING`，见[2026-10-06 决策](2026-10-06-reasoning-off-spelling-per-channel.md)）。
2026-12-29 用户实机报「选关之后 400」，逐上游核对后发现按渠道改词**不够**：

- **Loomy**：网关词表 `none, low, medium, high, xhigh`，发 `off` →
  `400 level "off" not supported`（4 个思考模型逐个实测全拒 `off`、全收 `none`）。
- **WorkBuddy**：部署版插件同样拒 `off`（实测 `400 level "off" not supported,
valid levels: low, medium, high, max`）。能关的词是 `none`，但 23 个模型里
  **只有 `deepseek-v4.1-flash` 与 `deepseek-v4-pro` 的目录声明了 `none`** ——
  给整渠道换成 `none` 会让另外 21 个模型一点「关」就失败。
- **MiniMax**：方向相反 —— `MiniMax-M3.1-Flash` 收 `off` 而**拒 `none`**，
  所以它**不能**跟着改成 `none`；其目录用 `thinking_config.mode` 表示能否关思考，
  `forced_on` 的模型（M4 / M3.1-Flash / DeepSeek-Flash）**根本没有可关的档位**。
- **Loomy 的绘图 / 视频模型**：上游写 `capabilities.reasoning: false`，同样没有档位。

即：**「有没有可关的档位」是逐模型的属性，不是逐渠道的**。

## 决策

1. `OFF_SPELLING` 只回答「这个词怎么写」：`loomy: none`、`workbuddy: none`；
   MiniMax / 小浣熊 / Trae 不在表里，退回 `off`。
2. 「这个模型有没有可关的档位」由 `CALIBRATED` 里逐模型的 `reasoningEfforts: false` 承担
   （宿主落 `reasoning: false`，界面不给 Effort 行，请求不带该参数）：
   - WorkBuddy：除 `deepseek-v4.1-flash` / `deepseek-v4-pro` 外全部省略；
   - Loomy：`spark-x2.6`、三个 `seedance-*`、两个绘图模型省略；
   - MiniMax：`MiniMax-M4`、`MiniMax-M3.1-Flash`、`DeepSeek-Flash`（`forced_on`）省略，
     `MiniMax-M3`（`switchable`）保留。
3. 上游声明来源写进[模型能力维护手册](../../docs/MODEL-CAPS.md)的思考档位一节，
   本文件不复制表体（会漂）。
4. 判定顺序固定为**先读上游声明，再实测**：声明能直接给出「收哪些词」时不再烧请求；
   只有「收下但不一定照做」才用响应内容差分（三次重复口径不变）。

## 替代方案（强制）

- **只把 `OFF_SPELLING.workbuddy` 改成 `none`**：不行 —— 21 个不收 `none` 的模型
  会立刻变成「选关就 400」，等于把 Loomy 的 bug 换个渠道重犯。
- **按渠道给「关」词 + 按渠道给「可用档位集合」**：不行 —— 宿主只认 `off` / `high`
  两个键（形状违约是**整个 provider 注册失败**，不是单模型没档位），
  没有「第三档」可声明，多档位词汇在宿主侧无处落地。
- **保留所有档位行、发出去失败再说**：不行 —— 症状是「整轮对话报错」，
  且界面没有入口能改（同 2026-10-27 路由级默认档位那次事故）。
- **给没有可关档位的模型发 `low` 当「关」**：不行 —— 那是替用户偷换语义
  （「关」变成「想得少一点」），与 `reasoningEffortsSwapped` 的「只保证方向」
  是两回事，且违反「上游没给的绝不自造」（F40）。

## 影响

- 收益：选「关」不再炸对话；Effort 行只在**真能关**的模型上出现，
  不再给一批假旋钮（原来 WorkBuddy 23 个模型全部挂着档位行）。
- 代价：WorkBuddy / MiniMax 上多数模型看不到 Effort 行 —— 这是如实反映上游，
  不是功能退化；界面仍保留总开关（关掉时一个都不声明）。
- 未收口（写进根 `AGENTS.md` 待办）：
  - **Trae** 没有上游声明（`model_cache.Thinking` 全空）且推理通道被 `4011 access_rejected`
    拒（设备绑定不一致），**当前无法判定**其词表；需用户在 Trae 面板重登重绑后实测。
  - **商汤小浣熊**：上游真正的控制字段是 `params.raccoon_thinking`（`off` / `level_1..5`），
    而 freetier 插件不解析它、只透传 `reasoning_effort` —— 发什么都 200，
    没有「生效 / 不生效」的证据，需响应内容差分再定。
  - 长期解：档位声明应由渠道目录**运行时同步**（`caps-overrides` 已有该通路），
    而不是全靠手工表 —— 与「`model-caps.ts` 硬编码不可持续」是同一条待办。
