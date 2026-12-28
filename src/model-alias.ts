/**
 * 渠道模型别名：把「同名模型」拆成「渠道 + 模型」的唯一值。
 *
 * ## 为什么需要
 *
 * CPA 的模型 id **不带渠道**。同一个模型名被多个渠道供给时，
 * `GetModelProviders` 会把它归到**多个 provider** 名下，于是
 * `pickMixedWithStrategy` 在**所有渠道的号之间**按 `routing.strategy` 轮询。
 *
 * 后果：面板里「只启用一个 WorkBuddy 号」拦不住 —— 那个动作只改同渠道内其它号的
 * `disabled`，管不到别的渠道。实测 `glm-5.3` 被 workbuddy / trae / zcode 同时供给，
 * 三个号轮着来，上游 Prompt/KV 缓存命中率直接对半。
 *
 * 解法（上游文档同款建议，`config.example.yaml`：**For strict backend pinning,
 * use unique aliases/prefixes**）：给每个渠道的同名模型配一个唯一别名
 * `wb/glm-5.3`，写在 CPA 的 `oauth.model-alias` 下。别名只在该渠道名下登记 →
 * 单 provider → 走 `pickSingle` 不进 mixed → **绝不跨渠道**。
 *
 * ## 别名格式
 *
 * 用斜杠前缀（`wb/glm-5.3`），不是别的：
 *
 * - CPA 把斜杠 id 当一等公民（自带测试用 `vendor/gpt-5.6-sol`）；
 * - 别名匹配是纯 `strings.EqualFold`，斜杠本身无语义，只是不与别的字符冲突；
 * - 「渠道/模型」在 id 里直接可见，与「渠道名 + 模型名 = 唯一值」的字面含义一致。
 *
 * ⚠️ **不能给同名模型都配别名**：不重名的模型配了别名，用户在别处（比如脚本里）
 * 用原名反而调不到。所以只有**同名**的才拆。
 *
 * @module dsh-cpa-switch/model-alias
 */

import { aliasPrefixOf, channelOfPrefix, cpaProviderNamesOf } from './channels/registry.ts'

/** 别名表：`模型名 -> 渠道 -> 别名`。只收录**同名**模型。 */
export interface AliasTable {
  /** 展示用：`模型名 -> 供给它的渠道列表`。 */
  readonly overlaps: Readonly<Record<string, readonly string[]>>
  /** 取别名：模型名 + 渠道 → 该渠道专属的模型 id。 */
  readonly aliasOf: (model: string, channel: string) => string | undefined
  /** 反查：别名 → `{ model, channel }`，用于把 CPA 报回来的 id 还原成渠道归属。 */
  readonly resolve: (id: string) => { model: string; channel: string } | undefined
}

/**
 * 渠道 key → 别名前缀。
 *
 * 前缀的**唯一登记处是渠道注册表**（`aliasPrefix` 字段）——
 * 这里只是转出，不维护第二份清单。认不出的渠道原样小写透传
 * （宁可难看也不要错配，也就能覆盖 kimi / mimo 这类非托管渠道）。
 */
export function channelPrefix(channel: string): string {
  return aliasPrefixOf(channel)
}

/** 单个渠道专属别名。斜杠前缀，斜杠后是原模型名。 */
export function aliasFor(model: string, channel: string): string {
  return `${channelPrefix(channel)}/${model}`
}

/**
 * 把一个 id 的**渠道前缀反复剥掉**，直到剩下的是裸名。
 *
 * ⚠️ **必须反复剥，不能只剥一层**（2026-10-13 实踩）：
 * CPA 目录里同一个 trae 模型会同时存在**三种形态** ——
 * `glm-5.2`（裸名）、`trae/glm-5.2`（**我们**写的别名）、
 * `Trae/trae/glm-5.2`（上游又给我们的别名套了一层它自己的前缀）。
 *
 * 只剥一层时第三条的裸名会算成 `trae/glm-5.2` —— 于是：
 * - 用户勾「隐藏 glm-5.2」**匹配不到它**（选择器里那一行照旧在，零报错）；
 * - 同一模型在选择器里占三个条目（`Trae · glm-5.2` 出现三次）。
 *
 * 剥的条件始终是「前缀能反查成**某个托管渠道**」（`channelOfPrefix`）——
 * 第三方自带的 `vendor/xxx` 不会被当别名，剥不动就原样返回。
 */
export function stripChannelPrefixes(id: string): string {
  let name = String(id ?? '').trim()
  /**
   * 上限只为防呆（正常最多两层）：写死循环次数上限，
   * 免得哪天 `channelOfPrefix` 出了怪值把这里变成死循环。
   */
  for (let round = 0; round < 4; round += 1) {
    const slash = name.indexOf('/')
    if (slash <= 0) return name
    const channel = channelOfPrefix(name.slice(0, slash))
    if (channel === undefined) return name
    name = name.slice(slash + 1)
  }
  return name
}

/**
 * 把一个**渠道报的模型 id** 规范化成**裸名**（反复剥掉**本渠道**的前缀）。
 *
 * ⚠️ **两处必须用同一个实现**：
 * - 路由侧的行身份是**裸名**（`route-registry` 的 `row.bare`）；
 * - 面板勾选「隐藏哪个模型」时的键也是裸名。
 *
 * 两边口径不一致的后果是**静默的**：用户勾了隐藏，清单里那一行照样在。
 *
 * 与 {@link stripChannelPrefixes} 的区别：那个剥**任何**托管渠道的前缀
 * （给目录护栏用，它只关心「这个 id 属于哪个渠道」）；这个只剥**本渠道**的，
 * 认不出或属于别人的前缀**原样保留** —— 猜的后果是隐藏键张冠李戴。
 *
 * @param channel - 渠道 id（面板/清单所属的那个）。
 * @param id - 渠道报的 id，可能是 `glm-5.2` / `trae/glm-5.2` / `Trae/trae/glm-5.2`。
 */
export function bareModelNameOf(channel: string, id: string): string {
  const target = String(channel ?? '')
    .trim()
    .toLowerCase()
  let name = String(id ?? '').trim()
  /** 上限只为防呆（正常最多两层）。 */
  for (let round = 0; round < 4; round += 1) {
    const slash = name.indexOf('/')
    if (slash <= 0) return name
    const owner = channelOfPrefix(name.slice(0, slash))
    if (owner === undefined || owner.toLowerCase() !== target) return name
    name = name.slice(slash + 1)
  }
  return name
}

/**
 * 由「模型 → 供给渠道」现算出别名表。
 *
 * ⚠️ **必须用实时数据**：渠道目录随账号增减变动（2026-10-04 实测
 * `deepseek-v4.1-flash` 白天在 workbuddy + trae、晚些时候只剩 workbuddy）。
 * 抄一份写死的清单必然过期，而过期意味着**该拆的没拆**（缓存继续对半），
 * 属于静默失效。
 *
 * ## 两条判定必须分开（2026-10-06 修双重前缀）
 *
 * | 问题 | 依据 | 为什么 |
 * | ---- | ---- | ------ |
 * | 「这条 id 是不是别名」 | **拼形**（`<渠道前缀>/…`） | 别名一旦写进 CPA 配置就是**持久**的，而重名关系会随供给面变 —— 按重名判会**认不出自己写过的别名** |
 * | 「要不要给它生成别名」 | **当前是否重名** | 不重名的模型配别名会让用户用原名调不到（见头文件末注） |
 *
 * 混在一起的后果（实机踩到）：`wb/deepseek-v4.1-flash` 曾经重名、别名已落盘，
 * 后来 trae 不再供给它 → `overlaps` 不再收录 → `resolve()` 失配 → 兜底分支把它
 * 整个当裸名，展示名变成「WorkBuddy · wb/deepseek-v4.1-flash」。
 *
 * @param catalog `模型名 -> 渠道数组`，来自 `auth-files/models` 逐个凭据现查。
 * @param knownIds 目录里**实际出现**的 id（可选）。
 *   给了它就把「已存在的别名」并入识别范围 —— 别名是写进配置的持久状态，
 *   不能只靠现在重不重名来认。不给则退化成「只按重叠算」。
 */
export function buildAliasTable(
  catalog: Readonly<Record<string, readonly string[]>>,
  knownIds: readonly string[] = [],
): AliasTable {
  const overlaps: Record<string, readonly string[]> = {}
  for (const [model, channels] of Object.entries(catalog)) {
    const unique = [...new Set(channels.map((c) => c.trim().toLowerCase()).filter((c) => c !== ''))]
    if (unique.length > 1) overlaps[model] = unique
  }

  // 反向索引：别名（小写）-> { 原始模型名, 渠道 }
  const reverse = new Map<string, { model: string; channel: string }>()
  for (const [model, channels] of Object.entries(overlaps)) {
    for (const channel of channels) {
      reverse.set(aliasFor(model, channel).toLowerCase(), { model, channel })
    }
  }

  /**
   * 再按**目录实况**补一遍识别：凡 id 形如 `<已知渠道>/<裸名>` 就认得出来。
   *
   * 只看「前缀是不是一个渠道 id」，不猜别的 —— 前缀不是已知渠道的斜杠 id
   * （如第三方自带的 `vendor/xxx`）原样留着，交给下层按裸名处理。
   *
   * ⚠️ **裸名要反复剥前缀**（2026-10-13）：目录里有 `Trae/trae/glm-5.2` 这种
   * **双前缀** id（上游给我们的别名又套了一层它自己的前缀）。只剥一层会把裸名
   * 算成 `trae/glm-5.2` —— 于是那个模型既**藏不掉**（用户勾的是 `glm-5.2`），
   * 又在选择器里**多占两个条目**（同一个 trae 模型出现三次）。
   */
  for (const id of knownIds) {
    const slash = id.indexOf('/')
    if (slash <= 0) continue
    const prefix = id.slice(0, slash)
    const channel = channelOfPrefix(prefix)
    if (channel === undefined) continue
    const key = id.toLowerCase()
    if (reverse.has(key)) continue
    reverse.set(key, { model: stripChannelPrefixes(id), channel })
  }

  return {
    overlaps,
    aliasOf(model: string, channel: string): string | undefined {
      const channels = overlaps[model]
      if (channels === undefined) return undefined
      const key = String(channel ?? '')
        .trim()
        .toLowerCase()
      if (!channels.includes(key)) return undefined
      return aliasFor(model, key)
    },
    resolve(id: string): { model: string; channel: string } | undefined {
      return reverse.get(
        String(id ?? '')
          .trim()
          .toLowerCase(),
      )
    },
  }
}

/**
 * 把别名表渲染成 `oauth.model-alias` 段。
 *
 * `indent` 是 `model-alias:` 相对 `oauth:` 的缩进，**必须与 oauth 内其它子键一致**：
 * CPA 8.1.x 的配置用 2 空格，早期回写格式是 4 空格（`renderConfig` 也写 2 空格）。
 * 2026-12-29 实踩：把默认的 4 空格段插进 2 空格的 `oauth:` 后，整份 YAML 非法，
 * CPA 报 `yaml: line 128: did not find expected key` 拒绝启动。段内各层按
 * `indent` 等步长展开，避免出现「外层 2 空格、内层写死 4 空格」的缩进跳变：
 *
 * ```yaml
 * oauth:
 *   auth-dir: "..."
 *   model-alias:        # indent = '  '
 *     workbuddy:
 *       - name: "glm-5.3"
 *         alias: "wb/glm-5.3"
 * ```
 *
 * ⚠️ **必须按「渠道」分组，不能按「模型」分组。**
 *
 * 结构的第二层键是**渠道**：
 *
 * ```yaml
 * oauth:
 *     model-alias:
 *         workbuddy:          # ← 渠道，只能出现一次
 *             - name: "glm-5.3"
 *               alias: "wb/glm-5.3"
 *             - name: "kimi-k2.6"
 *               alias: "wb/kimi-k2.6"
 * ```
 *
 * 按模型循环会写出 `workbuddy:` 十几次 —— YAML 同级重复键**后者覆盖前者**，
 * 结果只剩最后一个模型（2026-10-04 真机数据实测：12 个同名模型只写出 4 条别名，
 * 其余**静默丢失且不报错**）。子串断言全过，只有整份配置当 YAML 解析才抓得到。
 */
export function renderAliasYaml(table: AliasTable, indent = '    '): string {
  /**
   * CPA 的 provider 键 → 别名列表（每个键只出现一次，模型按字典序挂在它下面）。
   *
   * ⚠️ 键必须是 CPA auth 里实际的 `provider` 名（见 {@link cpaProviderNamesOf}），
   * 不是本插件的规范 channel id：free-model-hub 的 auth provider 是 `freehub`，
   * freetier-plugin 是 `cpa-freetier-plugin`，minimax-oauth 有国内/国际两个 provider。
   * 用规范名写下去时 CPA 的 `OAuthModelAliasChannel(provider, authKind)` 永远查不到，
   * 同名模型会继续跨渠道轮询。`alias` 字符串本身仍用本插件的规范前缀，供路由 id 匹配。
   */
  const unit = indent === '' ? '  ' : indent
  const providerIndent = `${unit}${unit}`
  const itemIndent = `${providerIndent}${unit}`
  const aliasIndent = `${itemIndent}  `
  const byProvider = new Map<string, string[]>()
  for (const model of Object.keys(table.overlaps).sort()) {
    for (const channel of table.overlaps[model] ?? []) {
      const line = `${itemIndent}- name: "${model}"\n${aliasIndent}alias: "${aliasFor(model, channel)}"`
      for (const provider of cpaProviderNamesOf(channel)) {
        const list = byProvider.get(provider)
        if (list === undefined) byProvider.set(provider, [line])
        else list.push(line)
      }
    }
  }
  if (byProvider.size === 0) return ''
  const lines: string[] = [`${unit}model-alias:`]
  for (const provider of [...byProvider.keys()].sort()) {
    lines.push(`${providerIndent}${provider}:`)
    lines.push((byProvider.get(provider) ?? []).join('\n'))
  }
  return lines.join('\n')
}
