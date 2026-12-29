/**
 * 模型能力（上下文窗口）校准表。
 *
 * ## 262144 是兜底，不是真实能力
 *
 * 插件注册模型时只给 `id` 与展示名，不给容量；宿主 `dsh-llm-pi-ai` 的
 * `DEFAULT_CONTEXT_WINDOW = 262144`（`lib/index.js`）于是成了显示值。
 * **那是宿主兜底，跟模型真实能力无关** —— 别拿它当事实（架构 §4.9 同款要求）。
 *
 * ## 为什么还要自己校准
 *
 * CPA 的 `/v1/models` 实际只给 `id` / `object` / `owned_by` 三个字段
 * （2026-10-06 实测 72 条，无一条带容量），所以真实值只能从**别处**取。
 *
 * ⚠️ **但「不透出」的原因不是 CPA 不支持，而是渠道插件没填值。** 这条区分很重要
 * —— 它决定我们在**等谁**（见 `AGENTS.md` 待办区与
 * [决策记录](../.agents/notes/2026-10-06-why-manual-table-remains.md)）：
 *
 * - **通路是通的**：CPA 的 `openai` handler 会输出 `context_length`，条件是
 *   registry 里该模型的 `ContextLength > 0`
 *   （上游 `internal/registry/model_registry.go` 的 `convertModelToMap`，`case "openai"` 分支：
 *   `if model.ContextLength > 0 { result["context_length"] = … }`）。
 * - **插件总线也带这些字段**：上游 `sdk/pluginapi/types.go` 的 `PluginModel` 有
 *   `ContextLength` / `InputTokenLimit` / `SupportedInputModalities` 等。
 * - **实测 72 条 0 条带值** —— 渠道插件注册时没往 registry 填，`> 0` 不成立，
 *   字段被 `omitempty` 略过。
 *
 * 所以人工表在可预见的将来仍然需要，理由从「等 CPA 加功能」改成「**等渠道插件填值**」。
 *
 * ## 出处分三档（`capSources()` 现查，别抄清单）
 *
 * | 档 | 渠道 | 来源与可信度 |
 * | --- | --- | --- |
 * | 官方 | workbuddy / zcode | 见下「官方档出处」。官方文档或随包发布的真实源码 |
 * | 第三方 | qoder / trae | **第三方仓库映射，未官方确认**；拿到官方来源时替换 |
 * | 无来源 | 上表未覆盖的模型 | **按口径填 1M**，见下「无来源为什么填 1M」 |
 *
 * 分档的理由与取舍见[决策记录](../.agents/notes/2026-10-06-model-caps-source-tiers.md)。
 *
 * ## 官方档出处
 *
 * - WorkBuddy：`zlZayn/dsh-workbuddy-bridge` 的 `src/catalog/index.ts`
 *   `FALLBACK_WORKBUDDY_MODELS` —— **随包发布的真实源码**（不是 dll 里的 Go 注释），
 *   逐模型带 `contextWindow`，与 WorkBuddy 渠道的模型 id 一一对应。
 *   国际端点那档的 `FALLBACK_WORKBUDDY_AI_MODELS` 是同仓另一张清单，
 *   只用于本表里**当前供给**的模型（`hy4-preview-f`），别拿它整表覆盖 CN 档。
 * - ZCode：cpa-multi-plugins `PROTOCOL.md`「模型目录」，写的是 `上下文/输出`。
 *
 * 见 [UPSTREAM-SOURCE.md](UPSTREAM-SOURCE.md) 的仓库清单。
 *
 * ## 第三方档出处
 *
 * Qoder 的 14 个别名与各自窗口来自第三方 Qoder CN Proxy 仓库的发布说明 ——
 * 那是**推断的映射，不是官方文档**。Trae 的 5 条同理。
 * 将来若拿到官方来源，**就地替换这些数字并把渠道从 `THIRD_PARTY_CHANNELS` 移除**。
 *
 * ## 无来源为什么填 1M
 *
 * 别名不透明的模型（`qmodel` / `hy4-preview-x` / `space-bunny` 之类）多半是各家旗舰，
 * 1M 是这批模型近期的通用上限。这是**知情取舍**：
 *
 * - 填大了 → 压缩触发晚一点；填兜底 262144 → 把**已知偏保守**的值伪装成事实，更坏。
 * - 已知代价：实际窗口更低时 `context-overflow` 救援不生效，用户收到一次原始
 *   provider 报错。可接受，不是灾难。
 *
 * ⚠️ **只对 WorkBuddy 渠道成立**：同一模型名被别的渠道供给时，别名的上限可能不同
 * （例：`glm-5.3` 在 ZCode 侧是 1M/128K，见 cpa-multi-plugins `PROTOCOL.md`）。
 * 表按**渠道**分开存，查不到就留兜底 —— **宁可显示 262K 这个明确的兜底，
 * 也不要给别的渠道编一个 WorkBuddy 的值**。
 *
 * ## `supportsImages` 的出处与方向
 *
 * 来自**逐个模型的公开文档核实**（2026-10-06，维护者整理），分两档：
 *
 * - **一档（官方文档明确）**：Qoder 的 `qmodel*`/`dmodel`/`kmodel*` 等、
 *   WorkBuddy 的 `hy3`/`glm-5v-turbo`/`kimi-k2.*`/`deepseek-v4.1-flash` 等、
 *   ZCode 的 `glm-5.x`/`glm-4.6v`/`glm-5v-turbo`。
 * - **二档（第三方社区验证）**：Qoder 的 `dmodel`/`dfmodel`（第三方仓库标注）。
 *
 * ⚠️ **它比窗口更需要保守**：窗口写大只是压缩晚点，图像写错是**会话卡死**
 * （见 {@link ModelCaps.supportsImages}）。所以第三档之外还砍掉了两类：
 *
 * - 官方**明说纯文本**的（Qoder `gmodel`/`gm51model`/`mmodel`、WorkBuddy `glm-4.6` 等）
 * - **有矛盾信息**的（WorkBuddy `hunyuan-2.0-thinking` —— 官方给的是混元 2.0，
 *   未单独确认 thinking 变体；ZCode `glm-4.5-air` —— 维护者明确「未知，暂不标记」）
 *
 * ## 「不确定」与「有反证」是**两回事**（维护者 2026-10-06 定）
 *
 * 维护者口径：「不确定的填 1M、图片也标 ✅，接受代价」。
 * ⚠️ **但这条只适用于「不确定」，不适用于「已知不支持」** —— 两者代价不同：
 *
 * | | 处理 | 理由 |
 * | --- | --- | --- |
 * | **真·不确定**（查不到出处） | 填 1M / 标 ✅ | 代价可接受，用户基本不用老旧模型 |
 * | **有明确反证**（官方说纯文本） | **保持不标** | 标了就是拿**已知错误**换风险，而图像代价**不可逆** |
 *
 * 前者是**猜**，后者是**推翻事实**。混为一谈会让「不确定也标」这条口径
 * 悄悄变成「标错了也没关系」，而图像标错的后果是会话卡死。
 * 落到表上：`qoder.auto`（智能路由，本来就说不准）标了 ✅；
 * `qoder.gmodel`/`gm51model`/`mmodel` 有官方纯文本出处，**保持不标**。
 *
 * Trae 的 11 条裸名**整条不填**（渠道侧证据不足），走宿主兜底。
 * 渠道侧实际 id 清单见 `channels/README.md` 的事实源一节。
 *
 * @module dsh-cpa-switch/model-caps
 */

/**
 * 宿主 `dsh-llm-pi-ai` 的 `THINKING_LEVELS` 全集，按升级顺序。
 *
 * 只用于 {@link ModelCaps.reasoningEfforts} 的显式档位声明（WorkBuddy / Loomy / MiniMax / Trae）：
 * 键必须在这里，值由 {@link reasoningEffortsOf} 给 —— `off` 按渠道换词，其余按渠道拼写（默认同名）。
 */
export type ReasoningLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** 单个模型的能力元数据。 */
export interface ModelCaps {
  /**
   * 上下文窗口（token）。**可以缺** —— 缺就是「这个模型我没有窗口出处」。
   *
   * ⚠️ **为什么允许缺**（2026-10-12）：档位类的实测标记（{@link reasoningEfforts} /
   * {@link reasoningEffortsSwapped}）与窗口是**两条独立的证据轴**。
   * Trae 那 11 条裸名按渠道口径**窗口故意不填**（等渠道侧证据），但它们照样需要
   * 「档位要不要摘/对调」的标记 —— 若窗口是必填，就只能为了挂标记去**编一个窗口**，
   * 那是拿一条没有出处的数据换一条有出处的数据。
   *
   * 缺省时推送侧**完全不写** `contextWindow`（而不是写 `undefined`）⇒ 宿主落自己的
   * 兜底 262144，与「这个模型没有校准条目」**行为一致**。判据
   * `tests/route-registry.test.ts` 的「只带档位标记的条目不许顺带改窗口」。
   */
  readonly contextWindow?: number
  /** 可选窗口；默认取 `contextWindow`，有更大值时说明「能开但默认没开」。 */
  readonly supportedContextWindows?: readonly number[]
  /**
   * 确认支持**图像输入**？**只在有出处说「支持」时写 `true`**，否则不写。
   *
   * ⚠️ **判定方向与 `contextWindow` 相反 —— 这里不写才是保守。**
   *
   * 宿主 `DEFAULT_INPUT = ["text"]`（`dsh-llm-pi-ai/lib/index.js:940`），
   * 它的注释就是这条取舍的判据：少标 → 附加图片**之前**就被拒，界面点名是哪个模型；
   * 多标 → 图片发出去、消息**已落库**，provider 中途拒绝，
   * 会话卡在反复重试一个不可能成功的请求。
   *
   * 所以**没有 `false` 这个值**：不写 == 不支持 == 没查，三者在宿主侧效果相同
   * （都落 `["text"]`）。表里只出现 `true` 一种标记，就不会有
   * 「`false` 是确认不支持还是没查」的歧义。
   */
  readonly supportsImages?: boolean
  /**
   * 输出上限（token）—— 推给宿主的 `maxTokens`；不写就落路由级默认
   * （插件配置 `maxOutputTokens`，默认 384000）。
   *
   * 这里只放**逐模型的例外**（值须有渠道侧出处，如 WorkBuddy 目录的
   * `maxOutputTokens` 字段）；默认值在插件配置里，不在这张表。
   *
   * ⚠️ **只对会把值送进上游的渠道生效**：实测仅 workbuddy 真按它截断；
   * qoder 的请求由模板自带上限、客户端值不进请求；trae 会丢弃该字段并
   * 自行补大值。见[实测报告](../docs/audits/2026-10-08-cpa-stream-probe.md) 附录。
   * ⚠️ **报大安全、报小截断**：上游对超报值不拒绝（384k 实测 200），
   * 不确定时宁可报大。
   */
  readonly maxOutputTokens?: number
  /**
   * 该模型的思考档位声明。**不写 = 默认两档**（`off` / `high`，发词按渠道）。
   *
   * - `false`：**摘掉**整行 —— 宿主落 `reasoning: false`，界面不给 Effort 行。
   *   只认实测反证（两档都 0 思考的「真·假 high」；或既不能关、上游也没给可选档位）。
   * - 档位数组：**上游逐模型声明**的档位（宿主键名，见 {@link ReasoningLevel}）。
   *   `off` 表示该模型可关，发出去按渠道换成 `none` / `off`；其余档位键同名原样发
   *   （Trae 目录的 `light` / `extra_high` 已归一为宿主键 `low` / `xhigh`；实测 CPA 的
   *   Trae 插件只收 `low` / `high` / `xhigh`，不收 `light` / `extra_high`）。
   *   2026-12-29 起：WorkBuddy 23 条（凭据快照 `model_snapshot.models[].efforts`；只有两条
   *   deepseek 含 `off`）、Loomy（`/loomy/models` 的 `efforts` + 网关通用 `none`，4 个思考模型
   *   含 `off`）、MiniMax（上游目录 `effort_options` / `thinking_config`，当前 3 条均
   *   `forced_on` 所以无 `off`）、Trae（列表 `reasoning_effort_config`，当前模型均无 `off`）。
   *   其余渠道不写 = 默认两档。这是对「默认两档」的例外，详见
   *   [决策记录](../.agents/notes/2026-12-29-reasoning-efforts-all-channels.md)。
   *
   * ⚠️ 数组必须只用宿主的 `THINKING_LEVELS`，且**至少一个非 `off`**；写错不是
   * 「这个模型没档位」，而是**整个 provider 注册失败、全部模型消失**。
   * 实测「声明 ≠ 生效」：各渠道中间档上游 200 收下，但思考量测不出稳定差别；
   * 别把 `max` 当成「一定更想」。判据 [tests/model-caps.test.ts](../tests/model-caps.test.ts) +
   * [tests/model-reasoning.test.ts](../tests/model-reasoning.test.ts)。
   *
   * 宿主对省略 `reasoningEfforts` 的模型条目落 `reasoning: false`
   * （`dsh-llm-pi-ai` 的 `resolveModelReasoning`，`efforts === void 0` 分支）。
   *
   * ⚠️ **摘了档位的模型与「路由级默认档位」水火不容**（2026-10-27 实机事故）：
   * 路由级 `reasoning` 是**整条路由共用**的，而被摘掉档位的模型宿主只认 `off`；
   * 请求路径上拿不到界面值就退回这个默认值 ⇒ **每次都抛
   * `UNSUPPORTED_REASONING_EFFORT`、整轮对话失败**，而界面没有入口能改。
   * 所以路由级 `reasoning` 现在**一律不声明**（见 {@link REASONING_EFFORTS} 的末节）。
   *
   * 依据与取舍见[决策记录](../.agents/notes/2026-10-10-hunyuan-chat-omits-reasoning-efforts.md)；
   * 判据 [tests/model-caps.test.ts](../tests/model-caps.test.ts) +
   * [tests/route-registry.test.ts](../tests/route-registry.test.ts)。
   */
  readonly reasoningEfforts?: false | readonly ReasoningLevel[]
  /**
   * **对调**该模型的两个档位 —— 界面「关」发上游「开」的词、界面「开」发「关」的词。
   *
   * ## 为什么需要这一档
   *
   * 实测有一类模型**方向是反的**：发 `high` 反而比发 `off` **想得更少**。
   * 2026-10-12 三重复测的例子（off / high 中位数字数）：
   * `dfmodel` 167 / **31**、`gm51model` 185 / **48**、`kmodel_latest` 158 / **57**。
   *
   * 对用户来说这比「没差别」更坏：他为了「多想点」去选「开」，**结果适得其反**。
   * 对调之后界面语义回到「关 = 想得少、开 = 想得多」——**方向正确**。
   *
   * ## ⚠️ 对调 ≠ 真的能关掉
   *
   * 这类模型实测「关」那一档**仍有思考**（上表里 31–57 字；有的模型更多）。
   * **上游没给一个真能关掉思考的词** —— 对调只能保证方向，不能保证「关 = 0 思考」。
   * 所以不要把它当成「关不掉」的替代：**能关的照常关**；关不掉且上游**没给可选档位**的
   * 走 `false`（摘掉档位）；上游给了档位数组的按数组列出（没有 `off` 键）；
   * 只有「方向反了」的才来这里。
   *
   * ## 与 {@link ModelCaps.reasoningEfforts} 互斥
   *
   * 一个要**摘掉/显式列档位**、一个要**换个方向声明** —— 同时写是自相矛盾，
   * 判据直接拦住（`tests/model-caps.test.ts`）。
   *
   * ⚠️ **值必须来自至少三次重复实测**：单次测量会翻类 ——
   * 2026-10-12 那次复测里，上一版单次数据的「方向相反」名单**有一半翻了类**
   * （`wb/glm-5.3` 585/38 → 12/12、`gmodel` 309/48 → 193/698、`kimi-k3` 反的变正的）。
   * 详见[实测报告](../docs/audits/2026-10-06-reasoning-effort-off-vs-high.md)的后续复测一节。
   */
  readonly reasoningEffortsSwapped?: true
}

/**
 * 暴露给用户的思考档位 —— **只有两个**：关（`off`）与开（`high`）。
 *
 * ## 为什么不是一整套刻度
 *
 * 实测（2026-10-06，`wb/deepseek-v4.1-flash`，每个档位各测 10 次）：
 *
 * | 档位 | 思考 token 均值 | 标准差 |
 * | --- | --- | --- |
 * | `off` / `none` | **0**（合计 20 次全 0，无例外） | 0 |
 * | `low` | 1003 | 276 |
 * | `high` | 1044 | 249 |
 * | `max` | 1213 | 296 |
 *
 * 三点结论：
 *
 * 1. **「关」是硬的** —— 恒为 0，唯一经得起复验的值；
 * 2. **中间档位的差异够不着显著**（t = 0.35 / 1.39 / 1.64，一般要 ≥2），
 *    而**同一档位内部的波动（±280）比档位之间的差（±200）还大**；
 * 3. 因此「低/中/高/最大」这种刻度是在**制造错误预期** —— 用户选 `max`
 *    未必比 `high` 想得多。
 *
 * ⚠️ **这是本仓替用户做的判断，不是上游的契约。** 上游**接受**一整套词汇
 * （`minimal`/`low`/`medium`/`high`/`xhigh`/`max` 实测都收下并返回 200），
 * 但**收下不等于会照做**。既然测不出差别，就不给用户一个假旋钮。
 *
 * ## 值的选择
 *
 * - 关 → 按渠道换词（见 {@link OFF_SPELLING}：`zcode` / `loomy` / `workbuddy` 等用 `none`）。
 * - 开 → `high`：档位名用最熟悉的一个，**不承诺深浅**。
 *
 * 两档是**默认行为**（不是模型能力），由 {@link reasoningEffortsOf} 按总开关 + 渠道给出。
 * 逐模型例外只有两种：
 *
 * - 有实测反证（两档都完全不思考 / 无档位可用）的模型，由
 *   {@link ModelCaps.reasoningEfforts} 写 `false` **省略**声明（2026-10-10，`hunyuan-chat`）；
 * - **2026-12-29 起 WorkBuddy / Loomy / MiniMax / Trae** 按上游逐模型声明登记档位数组
 *   （`ModelCaps.reasoningEfforts`）：选择器显示各模型自己可选的档位。WorkBuddy 只有两条
 *   deepseek 含 `off`，Loomy 的 4 个思考模型含 `off`，MiniMax / Trae 的当前模型都没有 `off`。
 *   ⚠️ 实测中间档思考量大多测不出稳定差别（见
 *   [决策记录](../.agents/notes/2026-12-29-reasoning-efforts-all-channels.md)）—— 这是照上游
 *   目录展示的有意例外，不是「刻度真的有用」的证据。
 */
export const REASONING_EFFORTS = { off: 'off', high: 'high' } as const

/** 档位**名**（宿主与界面认的那个键）—— 从 {@link REASONING_EFFORTS} 推导，不手写。 */
const OFF_KEY = 'off' as const
const HIGH_KEY = 'high' as const

/**
 * 「关」发出去的值 —— **按渠道给**，因为上游认的词不同。
 *
 * ## 为什么不能只有一个 `off`
 *
 * `zcode` 的合法词汇表里**没有 `off`**，只有 `none`（实测 2026-10-06）：
 *
 * ```
 * model=zcode/glm-5.2  reasoning_effort=off
 * → 400 upstream 400: {"error":{"code":"1210","message":
 *     "reasoning_effort must be one of: none, minimal, low, medium, high, xhigh, max"}}
 * ```
 *
 * 即**在 zcode 上选「关」会让整轮对话失败** —— 那是**硬错误**，不是「档位不生效」。
 * 这与 `AGENTS.md` 记的 `11150` 是同一类症状（上游对推理档位返硬错误），
 * 但成因不同：那次是上游抽风，这次是**我们的值本来就写错了**。
 *
 * 证据（`zcode/glm-5.2`，每档 3 次）：`off` **3/3 被 `1210` 拒**；
 * `none` 3/3 通过参数校验（随后落到 `3006 model not allowed` —— 那是模型不可用，
 * **与档位无关**，别混为一谈）。`zcode/glm-5.3` 九个档位全部 200，也接受 `none`。
 *
 * ## 为什么按渠道就能表达
 *
 * `reasoningEfforts` 是 **provider 级**声明，而**渠道与 provider 一一对应**
 * （见 `route-registry.ts` 的 `providerId` 粒度）—— 所以「按渠道换拼写」在现有结构下
 * 就做得到，**不必拆 provider**。
 *
 * ## 为什么不是 `none` 一刀切
 *
 * 其余三个渠道实测接受 `off` 且与 `none` 等效（都是 0 个思考 token）。
 * 为一个渠道去改另外三个渠道的请求参数，收益为零而风险非零。
 *
 * ⚠️ **超集安全、缺项不安全**：宿主只校验声明**形状**（非空、除 `off` 外至少一个、
 * 值非空串），**不校验值是否为上游认的词** —— 写错只会到请求时才炸，且炸掉整轮对话。
 * 所以这里的每个值都必须有实测出处，**别猜**。
 *
 * ⚠️ **每个渠道都要有一个值**：漏了就会退回 `REASONING_EFFORTS.off`，
 * 而在只认 `none` 的渠道上那正是崩的那个值。判据钉住这条。
 *
 * 理由与替代方案见[决策记录](../.agents/notes/2026-10-06-reasoning-off-spelling-per-channel.md)。
 */
/**
 * ## 为什么必须有这张表（2026-12-29 逐上游核对）
 *
 * 「关」发出去的词**每个上游都不一样**，写错的后果不是「档位不生效」，而是**整轮请求 400**：
 *
 * - **Loomy**：网关词表是 `none, low, medium, high, xhigh`，发 `off` →
 *   `400 level "off" not supported`（逐模型实测：4 个思考模型全拒 `off`、全收 `none`；
 *   含目录未声明 `none` 的 `GLM-5.3-Flash` —— `none` 是网关通用的「不思考」词，
 *   声明列表只列可思考深度）。
 * - **WorkBuddy**：部署版插件同样拒 `off`（实测 `400 level "off" not supported,
 *   valid levels: low, medium, high, max`）。能关思考的词是 `none`，且**只有目录声明了
 *   `none` 的模型**放行（23 个里只有 `deepseek-v4.1-flash` 与 `deepseek-v4-pro`）；
 *   其余模型的上游声明也包含 `low` / `medium` / `high` / `xhigh` / `max` 的子集，2026-12-29 起
 *   按 `ModelCaps.reasoningEfforts` 数组登记 —— **没有 `off` 键的模型不显示「关」**，
 *   不是整行省略（见 `CALIBRATED.workbuddy`）。
 * - **MiniMax**：反过来 —— `MiniMax-M3.1-Flash` 收 `off` 而**拒 `none`**，所以这里
 *   **不能**跟着改成 `none`；它的目录用 `thinking_config.mode` 表示能否关思考
 *   （`forced_on` = 关不掉 ⇒ 逐模型省略）。
 * - **zcode / free-model-hub（已退役）**：目录写的「关」词是 `none`，保留只为历史可查。
 *
 * ⚠️ 这张表只回答「发哪个词」。**「哪些模型能关 / 有哪些档位」是逐模型的事**，
 * 由 `CALIBRATED` 里的 `reasoningEfforts: false | 档位数组` 承担 —— 只按渠道改词会留下一半坏模型。
 * 新渠道接入时**先核对上游词表再填**，并逐模型标「有没有可关的档位」；
 * 落空退回 `off`，在只认 `none` 的上游就是上面那个 400。
 */
const OFF_SPELLING: Readonly<Record<string, string>> = {
  zcode: 'none',
  'free-model-hub': 'none',
  loomy: 'none',
  workbuddy: 'none',
}

/**
 * 整渠道**暂不声明** Effort 的渠道（不是「这个模型没档位」，是这条路暂时走不通）。
 *
 * 小浣熊：上游 `model_catalog` 有逐模型 `params.raccoon_thinking`（display_levels 用
 * `level_1..5`），但 CPA 的 freetier 插件不解析它，聊天只是把 OpenAI body 原样转发；
 * 上游要的是顶层 `raccoon_thinking_level`，而 DSH 只能发 `reasoning_effort` ⇒ 发什么
 * 都不会生效。给 UI 挂上任何档位都是假旋钮，先整渠道隐藏 Effort 行；等插件补映射
 * （或加转发层）后把 `raccoon` 从这里删掉。见[全渠道决策](../.agents/notes/2026-12-29-reasoning-efforts-all-channels.md)。
 */
const NO_EFFORT_CHANNELS: ReadonlySet<string> = new Set(['raccoon'])

/**
 * 没有逐模型档位声明时**不回退到默认两档**的渠道。
 *
 * Trae：上游逐模型只收自己声明的档位（`low` / `high` / `xhigh` 的子集等），
 * 而且**没有任何模型收 `off`** —— 默认两档里的「关」会让请求直接 400
 * （2026-12-29 实测 `kimi-k3-max` + `reasoning_effort: off` →
 * `valid levels: low, high, xhigh`）。omc 插件的新目录里有一大批未校准模型
 * （`-max` / `-auto` / 子代理名……），它们在校准表里没有条目；给它们挂默认两档
 * 等于给「关」挂一个必炸的值。这里直接不声明档位（界面无 Effort 行，由上游按自己的
 * 默认档处理）；已校准的模型仍走显式档位数组（`reasoningEffortsOf` 的 `levels` 分支）。
 */
const NO_DEFAULT_EFFORTS_CHANNELS: ReadonlySet<string> = new Set(['trae'])

/** 「开」发出去的值 —— 各上游实测都收 `high`（Loomy / WorkBuddy / MiniMax），暂无按渠道差异。 */
const HIGH_SPELLING = REASONING_EFFORTS.high

/**
 * 某渠道「关」发出去的值（查不到就是 `off`）。
 *
 * 供判据逐渠道枚举用 —— **每个渠道都得能取到一个值**，落空即退回 `off`，
 * 而在只认 `none` 的渠道上那正是崩的那个值。
 */
export function offSpellingOf(channel: string): string {
  const key = String(channel ?? '')
    .trim()
    .toLowerCase()
  return OFF_SPELLING[key] ?? REASONING_EFFORTS.off
}

/**
 * ## ⚠️ 路由级 `reasoning` 是禁区
 *
 * 这里曾经有一个 `REASONING_DEFAULT = 'high'`，只为去掉选择器里的 `Default` 行 ——
 * 那是宿主在「路由没声明默认档位」时补的一行。**已删除**，别再往回加。
 *
 * 因为路由级字段对**整条路由上每个模型**生效，而档位能力是**逐模型**的：
 * 被 {@link ModelCaps.reasoningEfforts} 摘掉档位的模型宿主只认 `off`，请求时
 * 拿不到界面值就退回这个默认值 ⇒ 抛 `UNSUPPORTED_REASONING_EFFORT`，
 * **每次请求都炸**，界面也没有入口能改（2026-10-27 实机，`zcode/glm-5.3-flash`）。
 *
 * 而档位这事本来就**可以直接依赖上游** —— 它按模型/版本一直在变，硬编码猜不准，
 * `Default`（= 什么都不发、由上游自己决定）正是那个兜底。
 * 决策与"别再试"的三条替代方案见
 * [决策记录](../.agents/notes/2026-10-06-reasoning-default-row-removed.md)。
 */

/**
 * 按总开关 + 渠道 + 可选的逐模型档位给出宿主要的 `reasoningEfforts` 声明；
 * 关掉开关时返回 `undefined`（不声明）。
 *
 * ⚠️ **返回形状由宿主规定**（`dsh-llm-pi-ai` 的 `resolveModelReasoning`），
 * 违约的后果**不是「这个模型没档位」而是整个 provider 注册失败、所有模型一起消失**：
 *
 * - 空对象 → `invalid(...declared an empty reasoningEfforts...)`；
 * - 除 `off` 外没有别的档位 → `offers no level beyond "off"`；
 * - 除 `off` 外的档位值为空串 → `must not be an empty string`。
 *
 * 形状由本函数保证（默认两档 / 显式档位数组都经它产出），**调用方别自己拼**。
 * 判据见 [tests/model-reasoning.test.ts](../tests/model-reasoning.test.ts)。
 * 整渠道暂不支持的（`NO_EFFORT_CHANNELS`，目前仅 `raccoon`）一律返回 `undefined`。
 *
 * ⚠️ **档位名与发出去的值是两回事**：
 * - 默认两档：键恒为 `off` / `high`；「关」的值（`'off'` / `'none'`）按渠道给。
 * - 显式档位（{@link ModelCaps.reasoningEfforts} 数组）：键是上游声明的档位名
 *   （宿主 `THINKING_LEVELS` 子集）；`off` 仍按渠道换词，其余键同名原样发
 *   （Trae 目录的 `light` / `extra_high` 已归一为宿主键 `low` / `xhigh`）。
 *
 * @param enabled 面板上的总开关（「允许切换思考档位」）。
 * @param channel 渠道 id；决定「关」发哪个词（见 {@link OFF_SPELLING}）。
 * @param swapped 对调两个档位的值（见 {@link ModelCaps.reasoningEffortsSwapped}）——
 *   仅用于默认两档的「方向相反」模型；给了 `levels` 时以显式档位为准。
 * @param levels 上游逐模型声明的档位；省略 = 默认两档。`off` 按渠道换词，其余同名原样发。
 */
export function reasoningEffortsOf(
  enabled: boolean,
  channel = '',
  swapped = false,
  levels?: readonly ReasoningLevel[],
): Readonly<Record<string, string>> | undefined {
  if (!enabled) return undefined
  const key = String(channel ?? '')
    .trim()
    .toLowerCase()
  if (NO_EFFORT_CHANNELS.has(key)) return undefined
  if (levels !== undefined) {
    const declared: Record<string, string> = {}
    for (const level of levels) {
      declared[level] = level === 'off' ? offSpellingOf(channel) : level
    }
    // 宿主硬约束：除 off 外至少一个档位。畸形声明宁可不发，也不让整个 provider 消失。
    return Object.keys(declared).some((level) => level !== 'off') ? declared : undefined
  }
  // 没有逐模型声明、又不许回退默认两档的渠道（见 NO_DEFAULT_EFFORTS_CHANNELS）。
  if (NO_DEFAULT_EFFORTS_CHANNELS.has(key)) return undefined
  const off = offSpellingOf(channel)
  /**
   * 对调后仍是**同样的两个键**（界面文案不变），只是把值换过来：
   * 界面「关」→ 上游 `high`（想得少的那档）、界面「开」→ 上游的「关」词。
   * zcode 的「关」词是 `none`，对调后它就落在「开」这一档上。
   */
  return swapped
    ? { [OFF_KEY]: HIGH_SPELLING, [HIGH_KEY]: off }
    : { [OFF_KEY]: off, [HIGH_KEY]: HIGH_SPELLING }
}

/**
 * 第三方来源的渠道（**未官方确认**）。
 *
 * 这些渠道的值来自第三方仓库推断，可信度低于官方档 —— 判据
 * [tests/model-caps.test.ts](../tests/model-caps.test.ts) 钉住「两档分开且第三方要有说法」。
 */
const THIRD_PARTY_CHANNELS: readonly string[] = ['qoder', 'trae']

/** 第三方档的说明文案（一处写，判据与调用方都读它）。 */
const THIRD_PARTY_NOTE = '第三方仓库映射，未官方确认；拿到官方来源时替换'

/**
 * 渠道 → 模型 → 能力。
 *
 * 值来自 [model-caps 头注](#module-dsh-cpa-switchmodel-caps) 的三档出处；
 * 新增条目必须同时写清**属于哪一档**，**别凭印象填**。
 */
const CALIBRATED: Readonly<Record<string, Readonly<Record<string, ModelCaps>>>> = {
  workbuddy: {
    // ── 档位（2026-12-29）：按上游逐模型声明登记，不再把「关不掉」的模型整行省略 ──
    // 出处：`~/.dsh/.workbuddy-catalog.json` 的 23 条 `reasoning` 声明 + 9 份 WorkBuddy
    // 凭据 `model_snapshot.models[].efforts`（9 份逐字一致；Magpie 的 providers-state 同值）。
    // `none` 归一为宿主键 `off`（发出去仍按 OFF_SPELLING → `none`），其余档位名原样用。
    // 只有 `deepseek-v4.1-flash` / `deepseek-v4-pro` 含 `none`；其余 21 个模型只有
    // `low/medium/high/xhigh/max` 的子集，所以选择器里**没有「关」**，而不是没有档位行。
    // 不登记 `default_effort`：宿主 `Default` 行（不发参数）由上游按自己的默认档处理。
    // ⚠️ 实测（2026-12-29，wb/fast-model、balanced-model、deep-model）：各档上游都 200 收下，
    // 但 reasoning_tokens 区间重叠，中间档测不出稳定差别 —— 保留这些档位是按上游声明的
    // 有意选择，不代表它们真的更省/更想。依据与数据见
    // .agents/notes/2026-12-29-workbuddy-effort-levels.md。
    // 这份目录之外的模型（hy4-preview-f、hunyuan-chat 等）保持原有判定，不按印象补。
    'deepseek-v4.1-flash': {
      contextWindow: 1_000_000,
      supportedContextWindows: [300_000, 1_000_000],
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'high', 'max'],
    },
    'deepseek-v4-pro': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['off', 'high', 'xhigh'],
    },
    'deepseek-v4-flash': { contextWindow: 1_000_000, supportsImages: true },
    'deepseek-v3-2-volc': { contextWindow: 1_000_000 },
    'glm-5.2': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['high', 'xhigh'],
    },
    // 2026-10-30 实测：真图读出 2831、空白图答 NONE —— 真视觉，官方「仅文本」的反证
    //（CPA 直连 /v1/chat/completions 差分对照）。改判据见 tests/model-caps.test.ts。
    'glm-5.3': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    'glm-5.3-flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    // 2026-12-28 快照（`.workbuddy-catalog.json`）：contextWindow 1000000 / supportsImages true
    'glm-5.4': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    'glm-5.1': { contextWindow: 200_000, supportsImages: true },
    'glm-5.0': { contextWindow: 1_000_000, supportsImages: true },
    'glm-5v-turbo': { contextWindow: 200_000, supportsImages: true },
    'glm-4.6': { contextWindow: 200_000 },
    'glm-4.6v': { contextWindow: 128_000, supportsImages: true },
    'glm-4.7': { contextWindow: 200_000 },
    'kimi-k2.6': { contextWindow: 256_000, supportsImages: true },
    'kimi-k2.7': { contextWindow: 256_000, supportsImages: true },
    'kimi-k2.5': { contextWindow: 262_144, supportsImages: true },
    'kimi-k2-thinking': { contextWindow: 256_000, supportsImages: true },
    'kimi-k2.8-preview': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    // ⚠️ `kimi-k3-1` 与 `kimi-k3.1-pro` 是**两条不同的模型**（渠道目录里 name 分别是
    // `Kimi-K3` 与 `Kimi-K3.1-Pro`），不能互相顶替 —— 曾只登记前者，后者落宿主兜底
    // 262144，界面上看起来「K3.1-Pro 只有 262K」，其实是**没校准条目**。
    // 出处：WorkBuddy 渠道目录（`.workbuddy-catalog.json` 的 `workbuddy:cli` 快照，
    // `contextWindow: 1000000` / `supportsImages: true`）。
    'kimi-k3-1': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    /**
     * 档位 `['low', 'high', 'max']` —— **没有「关」**。
     *
     * 2026-11-05 实测过 off/high：off = 200 / 274 / 415、high = 358 / 493 / 497 / 540
     * （`reasoning_content` 字符数）—— 「关」照样思考；渠道目录也写 `onlyReasoning: true` /
     * `canDisableThinking: false`。2026-12-29 起按凭据快照的 `efforts` 列出上游确实收的
     * 三档，不再整行省略 —— 用户没有「关」可选，但有档位可选。
     */
    'kimi-k3.1-pro': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    // 2026-12-28 快照：contextWindow 1000000 / supportsImages true
    'kimi-k3.2-flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'minimax-m3': { contextWindow: 512_000, supportsImages: true },
    // 同一份 WorkBuddy 渠道目录（`contextWindow: 1000000` / `supportsImages: true`）——
    // 与 `kimi-k3.1-pro` 是**同一类漏登记**：目录里有、表里没有 ⇒ 界面显示兜底 262144。
    'minimax-m3.1-flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    // 2026-12-28 快照：MiniMax-M4 / M4-Highspeed 均 contextWindow 1000000 / supportsImages true
    'minimax-m4': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'minimax-m4-highspeed': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    // 同上（`Xiaomi MiMo-V2.6-Pro`，目录给 1M/128K/带图）。
    // ⚠️ 这条是 2026-11-05 由 `scripts/audit-model-caps.mjs` 体检出来的
    // —— 它上线后一直落兜底，而没有任何报错。
    'mimo-v2.6-pro': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'max'],
    },
    // 2026-12-28 快照：Qwen4-Max contextWindow 1000000 / supportsImages true
    'qwen4-max': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'minimax-m2.7': { contextWindow: 200_000 },
    'minimax-m2.5': { contextWindow: 204_800 },
    // ⚠️ 混元 2.0 的 Thinking 变体可能有差异 —— 官方文档给的是混元 2.0，
    // 未单独确认 thinking 变体，按「不确定不标」处理（维护者 2026-10-06 判定）。
    'hunyuan-2.0-thinking': { contextWindow: 256_000 },
    hy3: { contextWindow: 192_000, supportsImages: true },
    'hy3-x': { contextWindow: 192_000, supportsImages: true },
    'hy4-preview': { contextWindow: 1_000_000 },
    /**
     * 2026-11-05 新出现的两条（渠道目录里 name 都叫 `Hy4`，差别只在计费：
     * `hy4free` 有限时免费徽标、`hy4std` 是 `x0.29 credits`）。
     *
     * 出处：WorkBuddy 渠道目录 —— `contextWindow: 960000`、`maxTokens: 64000`、
     * `supportsImages: true`。
     *
     * ⚠️ **先由运行时补丁自动接住、再补到这里**：它们上线当天就被
     * `caps-overrides.ts` 补上了（`storages/cpa-model-caps-overrides.json`），
     * 所以用户没看到过「262K」。这正是那条机制存在的理由 —— 补表只是让它
     * 从「运行时推测」变成「有出处的永久值」。
     *
     * 档位（2026-12-29）：凭据快照给 `hy4std` 的 `efforts` 是 `['high']` —— 只有这一档、
     * 关不掉（`onlyReasoning: true` / `canDisableThinking: false`）。`hy4free` 不在 23 条
     * 快照里，维持默认两档，不凭印象补。
     */
    hy4free: { contextWindow: 960_000, supportsImages: true },
    hy4std: {
      contextWindow: 960_000,
      supportsImages: true,
      reasoningEfforts: ['high'],
    },
    // 国际端点清单（`FALLBACK_WORKBUDDY_AI_MODELS`）的值：默认 300K、可开到 1M。
    // ⚠️ 档位摘掉：三次重复实测「关」那一档照样思考（178/176/0 字）—— 关不掉的假旋钮。
    'hy4-preview-f': {
      contextWindow: 300_000,
      supportedContextWindows: [300_000, 1_000_000],
      reasoningEfforts: false,
    },
    'hy4-preview-x': { contextWindow: 1_000_000 },
    // ── 以下无来源，按口径填 1M（见头注「无来源为什么填 1M」）──
    auto: { contextWindow: 1_000_000, supportsImages: true },
    default: { contextWindow: 1_000_000 },
    // hunyuan-chat：实测两档都完全不思考（真·假 high，0/3、0/3，三条 token 路径全 0）
    // —— 档位开关纯属误导，逐模型省略声明（不省渠道里其它模型的）。
    // 依据见 docs/audits/2026-10-06-reasoning-effort-off-vs-high.md 与决策记录。
    'hunyuan-chat': { contextWindow: 1_000_000, reasoningEfforts: false },
    // 档位摘掉（2026-10-12 三重复测）：关不掉 —— off=[135,122,139]、high=[180,184,207]。
    // ⚠️ 只带档位标记、**不填窗口**：这条模型的窗口没有渠道侧出处，按渠道口径走兜底
    //（与 Trae 那 11 条裸名同一条口径），别为了挂标记去编一个窗口。
    'step-5-preview': { supportsImages: true, reasoningEfforts: false },
    'space-bunny': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    // ── 档位表（2026-12-29）：按 WorkBuddy 凭据快照逐模型声明 ──
    // 窗口出处：凭据 model_snapshot 的 context_length / max_output_tokens（9 个号声明一致）。
    'balanced-model': {
      contextWindow: 300_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
    },
    'step-5': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'hy4.1-flash': {
      contextWindow: 960_000,
      supportsImages: true,
      reasoningEfforts: ['high'],
    },
    'fast-model': {
      contextWindow: 300_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
    },
    'hy4.1-flash-paid': {
      contextWindow: 960_000,
      supportsImages: true,
      reasoningEfforts: ['high'],
    },
    'deep-model': {
      contextWindow: 300_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
    },
  },
  /**
   * 讯飞 Loomy：出处是渠道自己的模型目录 `GET /v0/management/loomy/models`
   * （2026-12-29 实读：chat 模型带 `vision` / `context` / `efforts` / `tools`）。
   * 窗口取目录的 `context`；`vision: true` 的 chat 模型标 `supportsImages: true`，
   * 其中 `deepseek-v4.1-flash-1214` 另经真实带图请求验证：200 且答出图片颜色。
   * ⚠️ 键是路由行的 `bare`（带 Loomy 插件自己的 `lm/` 前缀），不是目录里的裸 id。
   * 不把 `vision: true` 但 `context: 0` 的 seedance / 图片生成模型列进来。
   */
  loomy: {
    // ── 档位（2026-12-29 实读 `/loomy/models`）──
    // 思考模型的 `efforts` 照抄（`none` 归一为宿主键 `off`）。`none` 是 Loomy 网关通用的
    // 「不思考」词：GLM-5.3-Flash 目录未列 none，但同日上午逐模型实测它同样收 none、拒 off；
    // 所以 4 个思考模型都保留「关」。spark-x2.6 没有 efforts，绘图 / 视频模型也没有，保持 false。
    'lm/GLM-5.3-Flash': {
      contextWindow: 1_048_576,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'high', 'xhigh'],
    },
    'lm/Hy4-Flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'xhigh'],
    },
    'lm/deepseek-v4.1-flash-1214': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'xhigh'],
    },
    // auth-files/models 里同显示名（DeepSeek V4.1 Flash 1214）的另一条 id 形态。
    'lm/DeepSeek-V4.1-Flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'xhigh'],
    },
    'lm/qwen3.8-flash': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'xhigh'],
    },
    'lm/spark-x2.6': { contextWindow: 1_048_576, reasoningEfforts: false },
    // ── 档位行省略（2026-12-29 上游目录核对）──
    // Loomy `/api/v1/models` 对这些模型写 `capabilities.reasoning: false`（绘图 / 视频 /
    // 无思考声明），即没有可关的思考档位 —— 发档位只是让它「收下但不生效」。
    'lm/seedance-2-0': { reasoningEfforts: false },
    'lm/seedance-2-0-fast': { reasoningEfforts: false },
    'lm/seedance-2-5': { reasoningEfforts: false },
    'lm/Hy-Image-3.5-preview': { reasoningEfforts: false },
    'lm/doubao-seedream-5-lite': { reasoningEfforts: false },
  },
  zcode: {
    'glm-5.2': { contextWindow: 1_000_000, supportsImages: true },
    // 档位摘掉（2026-10-12 三重复测）：四种词（none/off/low/high）全部 200 且**思考 0 字**
    // —— 真·假 high，给开关纯属误导。
    'glm-5.3': { contextWindow: 1_000_000, reasoningEfforts: false },
    'glm-5.3-flash': { contextWindow: 1_000_000, supportsImages: true, reasoningEfforts: false },
    'glm-5': { contextWindow: 200_000 },
    'glm-5-turbo': { contextWindow: 200_000 },
    'glm-4.6': { contextWindow: 200_000 },
    'glm-4.6v': { contextWindow: 131_072, supportsImages: true },
    'glm-4.7': { contextWindow: 200_000 },
    'glm-5.1': { contextWindow: 200_000, supportsImages: true },
    'glm-5v-turbo': { contextWindow: 200_000, supportsImages: true },
    // glm-4.5-air：维护者明确「未知，暂不标记」→ 不标（落宿主 text）
    'glm-4.5-air': { contextWindow: 131_072 },
  },
  /**
   * ⚠️ **第三方档，未官方确认**：14 个别名与窗口来自第三方 Qoder CN Proxy
   * 仓库的发布说明。注释里不重复清单（会漂），逐条看下面的表体。
   *
   * ## 归属已另有一份**渠道侧**核对（2026-10-06）
   *
   * 用渠道插件自己的 `/models/groups` 返回逐个对过 display name ——
   * **10/14 与第三方总结一致**，4 条不一致（`dfmodel` 插件报 `DeepSeek-Flash`、
   * `kmodel` 报 **`Kimi-K2.8-Preview`** 而非第三方说的 K2.7-Code、
   * `dmodel`/`mmodel` 只是连字符差异）。
   * 本表**不含模型名**（只存能力），所以那处差异不影响这里；
   * 记下来是为了下次别再照抄第三方那份过期的映射。
   *
   * ## 窗口值：插件源码是 180000，本表按口径填 1M
   *
   * 渠道插件（`reference/cpa-multi-plugins/plugins/qoder/models.go`）的
   * **动态路径**取上游 `max_input_tokens`、缺省回落 **180000**；
   * **静态 fallback** 里 `qmodel_38max`/`qfmodel`/`kmodel`/`kmodel_latest` 都写 **180000**。
   *
   * ⚠️ 也就是说 1M **不是「查不到」——是「有一个已知值 180000，我们选择填 1M」**。
   * 这是维护者口径（2026-10-06：「不确定的填 1M，接受代价」）的**知情应用**，
   * 不是笔误。窗口写大的代价只是压缩晚点。
   */
  qoder: {
    qmodel_38max: { contextWindow: 1_000_000, supportsImages: true },
    qfmodel: { contextWindow: 1_000_000, supportsImages: true },
    qmodel_latest: { contextWindow: 1_000_000, supportsImages: true },
    qmodel: { contextWindow: 1_000_000, supportsImages: true },
    q37fmodel: { contextWindow: 1_000_000, supportsImages: true },
    dmodel: { contextWindow: 1_000_000, supportsImages: true },
    /**
     * ── 以下 4 条：**档位方向相反，对调**（2026-10-12 三重复测）──
     *
     * 实测「关」比「开」想得**更多**（用户为了多想点去选「开」反而更少）：
     * `dfmodel` off=[121,185,187] / high=[90,65,38]、
     * `gfmodel` off=[84,203,180] / high=[25,31,21]、
     * `gm51model` off=[174,173,187] / high=[102,44,38]、
     * `gmodel` off=[216,142,413] / high=[67,51,38]。
     *
     * ⚠️ 对调**只修方向**：这些模型「关」那一档仍会思考（25–413 字），
     * 上游没给一个真能关掉思考的词。
     */
    dfmodel: { contextWindow: 1_000_000, supportsImages: true, reasoningEffortsSwapped: true },
    // 智谱官方：GLM-5.3 仅文本 → 保持不标（**有反证**，不是「不确定」）
    gmodel: { contextWindow: 1_000_000, reasoningEffortsSwapped: true },
    gfmodel: { contextWindow: 1_000_000, supportsImages: true, reasoningEffortsSwapped: true },
    // GLM-5.2 纯文本 → 保持不标（**有反证**）
    gm51model: { contextWindow: 1_000_000, reasoningEffortsSwapped: true },
    // ⚠️ 窗口：插件源码 wbModels() 写 180000、动态路径取上游 max_input_tokens
    //    （缺省回落 180000）。按维护者口径「不确定填 1M」——**这是知情取舍**，
    //    不是查不到：真实值逐账号不同，我们拿不到。图片标 ✅（Kimi K2.x 系列）。
    kmodel: { contextWindow: 1_000_000, supportsImages: true },
    // M2.7 官方不支持图片 → 保持不标（**有反证**）。
    // 窗口：同理按口径填 1M（原有出处是 204800）。
    mmodel: { contextWindow: 1_000_000 },
    /**
     * 智能路由：**真正的不确定**（它本身不是模型，是路由器）——
     * 按维护者口径填 1M + 标 ✅。
     *
     * 窗口另有出处：插件源码 `wbModels()` 给 `auto` 的是 200000。
     * 两者不同是有意的（口径优先），不是笔误。
     */
    auto: { contextWindow: 1_000_000, supportsImages: true },
    // 无来源，按口径填 1M（见头注）。
    kmodel_latest: { contextWindow: 1_000_000, supportsImages: true },
  },
  /**
   * ⚠️ **第三方档，未官方确认**：Trae 的 5 条来自第三方仓库。
   *
   * **其余 11 条裸名不在此表** —— 它们是 Trae 平台模型（`Doubao-*` / `qwen*` /
   * `custom_model_gemini` …），渠道侧真实窗口可能不同，按维护者口径**不填、走兜底**，
   * 等有渠道侧证据再补。归属见 [channels/README.md](channels/README.md) 的事实源一节。
   *
   * ⚠️ **`kimi-k2.7-code` 也在那 11 条里**（同一个模型 WorkBuddy 侧叫 `kimi-k2.7`，
   * 那边标了 256K）。Trae 侧的窗口没有渠道证据，所以这里**不填** ——
   * 别把 WorkBuddy 的值搬过来：同一模型在不同渠道上限本就可能不同。
   *
   * ── 档位标记（2026-10-12 三重复测）──
   *
   * 下面几条带 `reasoningEfforts: false`（关不掉：off 那一档照样思考 100+ 字）或
   * `reasoningEffortsSwapped` 的，是**只带档位证据**的条目 —— 窗口仍然不填。
   * 两条证据轴独立：有档位出处不等于有窗口出处（见 {@link ModelCaps.contextWindow}）。
   */
  trae: {
    // 窗口出处：Trae 插件持久化的 model_cache（`get_detail_param.context_window_tokens.dev`，
    // 两个凭据 2026-12-23 快照一致；除 Doubao-Seed-2.1-Turbo 256K / Gemini 300K 外均为 200K）。
    // 2026-12-29 复核：之前表里写的 1M 与当前上游目录不一致，已按上游值改正。
    //
    // ── 档位（2026-12-29，直接读 Trae 原始模型列表）──
    // 源：`/api/ide/v1/batch_get_detail_param`（CPA 凭据以 SOLO 0.1.69 / IDE 3.4.30 各拉一次；
    // 112 个模型，当前 21 个在两者里都有）。每条的 `reasoning_effort_config.options` 是 Trae
    // 原生名 light / high / extra_high（可能还有 medium / max），支持者才有 `support_thinking: true`；
    // 映射到宿主键 light→low、extra_high→xhigh；**发出去直接发宿主键**（2026-12-29 实测：
    // `glm-5.3-flashx` / `step-5-preview` 收 low/high/xhigh，`light` / `extra_high` 直接 400
    // valid levels: low, high, xhigh —— CPA Trae 插件/上游收的是宿主词，不是目录里的原生词）。
    // `support_thinking: false` / 无 config 的模型（kimi-k2.6、mimo-v2.6-flash/pro、minimax-m3、
    // custom_model_gemini）整行摘掉。**没有模型含 off/none** —— Trae 配置里没有「关」；
    // 旧实测 off/high 都 200 只是因为它忽略不认识的词（当时把「关不掉」误当成「没有档位」）。
    // 推理通道在 2026-12-29 插件升级 omc-trae-oauth v0.1.4 后已通（此前 4011 access_rejected）；
    // 但本机账号很快撞上 Trae v5 quota_exhausted/429，尚未把所有模型档位效果复验完。
    // `default_level` 不登记：路由级默认仍是禁区。
    'deepseek-v4.1-flash': {
      contextWindow: 200_000,
      supportsImages: true,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'glm-5.2': {
      contextWindow: 1_000_000,
      supportsImages: true,
      reasoningEfforts: ['high', 'xhigh'],
    },
    'glm-5.3': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'glm-5.3-flash': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'kimi-k2.6': {
      contextWindow: 256_000,
      supportsImages: true,
      reasoningEfforts: false,
    },
    'minimax-m3': {
      contextWindow: 200_000,
      supportsImages: true,
      reasoningEfforts: false,
    },
    custom_model_gemini: { contextWindow: 300_000, reasoningEfforts: false },
    'DeepSeek-V4-Pro-Official': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'glm-5.3-flashx': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'glm-5.4': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'kimi-k3': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'kimi-k3.1-pro': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'kimi-k3.1-pro-highspeed': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'kimi-k3.2-flash': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'mimo-v2.6-flash': {
      contextWindow: 200_000,
      reasoningEfforts: false,
    },
    'mimo-v2.6-pro': {
      contextWindow: 200_000,
      reasoningEfforts: false,
    },
    'minimax-m3.1-flash': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'minimax-m4': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'minimax-m4-highspeed': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'qwen3.8-max': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    'qwen4-max': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high', 'xhigh'],
    },
    // 该条没有窗口出处（按渠道口径走宿主兜底），只登记档位。
    'Doubao-Seed-2.1-Pro': { reasoningEfforts: ['low', 'high'] },
    'Doubao-Seed-2.1-Turbo': {
      contextWindow: 256_000,
      reasoningEfforts: ['low', 'high'],
    },
    'step-5-preview': {
      contextWindow: 200_000,
      reasoningEfforts: ['low', 'high'],
    },
  },
  /**
   * MiniMax OAuth：上游 MiniMax Code 目录的 **默认窗口** 是 `limit.context`，1M 是
   * `context_window_options` 里的可选项（`higher_usage`，更费额度）。
   * - DeepSeek-Flash / MiniMax-M4：默认 400K，可选 400K / 1M
   * - MiniMax-M3.1-Flash：默认 512K，可选 512K / 1M
   * - MiniMax-M3：上游目录未给默认值证据，按插件 models.go 的 1M 兜底
   * 插件 catalog.go 取 `max(limit.context, windows...)`，向 CPA 报的是上限 1M；
   * 但它的请求路径没有选择窗口的参数，所以 DSH/路由按**默认窗口**取，避免误以为默认就是 1M。
   * DeepSeek-Flash 的上游显示名是 `DeepSeek-Flash-1214`。
   * 档位（2026-12-29 实查 `…/mavis/api/v1/models?region=cn&buildEnv=prod`）：当前 3 条
   * 均 `thinking_config.mode = forced_on`（不能关），`effort_options` 去掉 `default` 标记后
   * 都是 low / medium / high / xhigh / max —— 照此登记数组，不再整行省略。
   * ⚠️ `MiniMax-M3` 不在当前直播目录（只在插件兜底列表里），保持原样；其它账号若给出
   * 它自己的 effort_options，应以目录为准再补。
   */
  'minimax-oauth': {
    'MiniMax-M4': {
      contextWindow: 400_000,
      supportedContextWindows: [400_000, 1_000_000],
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'DeepSeek-Flash': {
      contextWindow: 400_000,
      supportedContextWindows: [400_000, 1_000_000],
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'MiniMax-M3.1-Flash': {
      contextWindow: 512_000,
      supportedContextWindows: [512_000, 1_000_000],
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    'MiniMax-M3': { contextWindow: 1_000_000 },
  },
}

/**
 * 取某个渠道下某模型的能力；**查不到返回 `undefined`**。
 *
 * 调用方据此决定写不写 `contextWindow` —— 不写就落到宿主兜底 262K，
 * 那是个**明确的兜底值**，好过编一个错的。
 */
export function capsOf(channel: string, model: string): ModelCaps | undefined {
  const byModel =
    CALIBRATED[
      String(channel ?? '')
        .trim()
        .toLowerCase()
    ]
  if (byModel === undefined) return undefined
  return byModel[model]
}

/** 已校准的渠道列表（供文档与测试现查，别手抄）。 */
export function calibratedChannels(): readonly string[] {
  return Object.keys(CALIBRATED).sort()
}

/**
 * 校准表的只读视图（供判据枚举**全表性质**，别手抄清单）。
 *
 * 现有两个用途：① 「省略档位」与「对调档位」两个标记**互斥**；
 * ② 对调标记只认 `true`（没有 `false`）。
 * 这两条都是**表级不变量** —— 只测某几个模型的话，新增条目时可以悄悄违反。
 */
export function calibratedTable(): Readonly<Record<string, Readonly<Record<string, ModelCaps>>>> {
  return CALIBRATED
}

/** 校准表的出处分档（供文档与测试现查，别手抄）。 */
export interface CapSources {
  /** 官方来源的渠道。 */
  readonly official: readonly string[]
  /** 第三方仓库推断的渠道（**未官方确认**）。 */
  readonly thirdParty: readonly string[]
  /** 第三方档的说明文案。 */
  readonly thirdPartyNote: string
}

/**
 * 现算校准表的出处分档。
 *
 * 「官方档」= 已校准渠道减去第三方档 —— 别手抄两个清单，抄了就会漂。
 */
export function capSources(): CapSources {
  const thirdParty = [...THIRD_PARTY_CHANNELS].sort()
  return {
    official: calibratedChannels().filter((channel) => !thirdParty.includes(channel)),
    thirdParty,
    thirdPartyNote: THIRD_PARTY_NOTE,
  }
}
