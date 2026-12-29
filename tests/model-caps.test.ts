import { describe, expect, it } from 'vitest'

import {
  calibratedChannels,
  calibratedTable,
  capSources,
  capsOf,
  reasoningEffortsOf,
} from '../src/model-caps.ts'

/**
 * 这些值是**外部事实**，抄错就是给用户报一个假的上下文窗口。
 * 所以只断言「取得到、取不到、渠道间不同」三条性质，不逐条钉死数值 ——
 * 数值要改时改 [model-caps.ts](../src/model-caps.ts) 的表，那里有出处。
 */
describe('capsOf', () => {
  it('已校准渠道的模型取得到窗口', () => {
    expect(capsOf('workbuddy', 'deepseek-v4.1-flash')?.contextWindow).toBe(1_000_000)
  })

  it('渠道大小写不敏感', () => {
    expect(capsOf('WorkBuddy', 'glm-5.3')?.contextWindow).toBe(1_000_000)
  })

  it('未校准的渠道取不到（不拿别的渠道的值顶替）', () => {
    expect(capsOf('kimi', 'glm-5.3')).toBeUndefined()
    expect(capsOf('mimo', 'anything')).toBeUndefined()
  })

  it('渠道内没登记过的模型取不到（别名不做前缀猜测）', () => {
    expect(capsOf('trae', 'some-new-model')).toBeUndefined()
    expect(capsOf('qoder', 'some-new-model')).toBeUndefined()
  })

  it('渠道内没校准过的模型取不到', () => {
    expect(capsOf('workbuddy', 'some-new-model')).toBeUndefined()
  })

  /**
   * ⚠️ **「同一个模型的不同写法」与「两个不同模型」必须分开**（2026-11-05 实机）。
   *
   * `kimi-k3-1`（渠道 name = `Kimi-K3`）与 `kimi-k3.1-pro`（`Kimi-K3.1-Pro`）
   * 在渠道目录里是**两条独立条目**。表里原先只有前者，后者查不到 ⇒ 推清单时
   * 不写 `contextWindow` ⇒ 宿主落兜底 **262144**，界面上看起来就是
   * 「K3.1-Pro 只有 262K」，而它其实在渠道目录里写着 1M。
   *
   * 这条判据钉的是**症状本身**（不是某个数值）：K3.1-Pro 必须有出处、
   * 且与 K3 各自独立 —— 别再拿一条去顶另一条。
   */
  it('⚠️ kimi-k3.1-pro 与 kimi-k3-1 是两条模型，各自都要有窗口', () => {
    const k31 = capsOf('workbuddy', 'kimi-k3.1-pro')?.contextWindow
    const k3 = capsOf('workbuddy', 'kimi-k3-1')?.contextWindow
    expect(k31, 'kimi-k3.1-pro 没有窗口出处 ⇒ 界面会显示宿主兜底 262144').toBeDefined()
    expect(k3).toBeDefined()
    expect(k31).toBeGreaterThan(262_144)
  })

  /**
   * ⚠️ **「关不掉」不等于「没有档位」**（2026-11-05 立，2026-12-29 改按上游声明）。
   *
   * 2026-12-29 逐上游核对：WorkBuddy 部署版拒 `off`；23 个模型里只有
   * `deepseek-v4.1-flash` / `deepseek-v4-pro` 的 `efforts` 含 `none`（→ 界面「关」），
   * 其余 21 个模型没有 `none`，但上游仍逐模型声明了 `low/medium/high/xhigh/max` 的子集。
   * 所以现在按凭据快照的 `efforts` 列出档位（`none` 归一为 `off`），不再整行省略 ——
   * 用户没有「关」可选，但有上游声明的档位可选。
   */
  it('⚠️ WorkBuddy 按上游声明逐模型给档位：只有两条 deepseek 含 off', () => {
    expect(capsOf('workbuddy', 'kimi-k3.1-pro')?.reasoningEfforts).toEqual(['low', 'high', 'max'])
    expect(capsOf('workbuddy', 'fast-model')?.reasoningEfforts).toEqual([
      'low',
      'medium',
      'high',
      'max',
    ])
    expect(capsOf('workbuddy', 'deepseek-v4.1-flash')?.reasoningEfforts).toEqual([
      'off',
      'low',
      'high',
      'max',
    ])
    expect(capsOf('workbuddy', 'deepseek-v4-pro')?.reasoningEfforts).toEqual([
      'off',
      'high',
      'xhigh',
    ])

    for (const [model, caps] of Object.entries(calibratedTable().workbuddy ?? {})) {
      const efforts = caps.reasoningEfforts
      if (!Array.isArray(efforts)) continue
      const hasOff = efforts.includes('off')
      expect(hasOff, `${model} 的 off 档位`).toBe(
        model === 'deepseek-v4.1-flash' || model === 'deepseek-v4-pro',
      )
    }
  })

  it('同名模型在不同渠道可以有不同的窗口', () => {
    const wb = capsOf('workbuddy', 'glm-5.1')?.contextWindow
    const zc = capsOf('zcode', 'glm-5.1')?.contextWindow
    expect(wb).toBeDefined()
    expect(zc).toBeDefined()
  })

  it('deepseek-v4.1-flash 记下了「1M 可选、默认不是」这件事', () => {
    const caps = capsOf('workbuddy', 'deepseek-v4.1-flash')
    expect(caps?.supportedContextWindows).toContain(1_000_000)
  })

  it('窗口必须是正整数（0 会被宿主当非法值）', () => {
    for (const channel of calibratedChannels()) {
      for (const model of ['deepseek-v4.1-flash', 'glm-5.3', 'kimi-k2.6']) {
        const caps = capsOf(channel, model)
        if (caps === undefined) continue
        expect(Number.isInteger(caps.contextWindow)).toBe(true)
        expect(caps.contextWindow).toBeGreaterThan(0)
      }
    }
  })

  /**
   * ⚠️ **窗口可以缺，但写了就必须是正整数**（2026-10-12）。
   *
   * 缺 = 「这个模型我没有窗口出处」（Trae 那 11 条裸名的口径）；
   * 但写了 `0` / 负数 / 小数会被宿主当非法值 —— 那是**整个 provider 注册失败**，
   * 所有模型一起消失。所以这条覆盖**全表**，不只上面那三个模型名。
   */
  it('⚠️ 全表：窗口要么不写，要么是正整数（写坏值会让整个 provider 注册失败）', () => {
    for (const [channel, models] of Object.entries(calibratedTable())) {
      for (const [model, caps] of Object.entries(models)) {
        if (caps.contextWindow === undefined) continue
        expect(Number.isInteger(caps.contextWindow), `${channel}.${model}`).toBe(true)
        expect(caps.contextWindow, `${channel}.${model}`).toBeGreaterThan(0)
      }
    }
  })

  /**
   * ⚠️ **只带档位标记的条目不许顺带声明窗口**（2026-10-12）。
   *
   * 为什么值得钉：给「关不掉」的模型加标记时，最省事的做法是**新建一条带窗口的条目**
   * —— 那等于**凭空给这个模型一个窗口值**，而 Trae 那批裸名的渠道口径是「窗口不填、
   * 走兜底 262144」。多写一个 1M 就是**静默把兜底改成了 1M**，谁也不会发现。
   *
   * 所以：**档位标记与窗口是两条独立的证据轴**，标记不能成为编窗口的理由。
   * 这里只钉「确有出处的那几条」不填窗口；别处的窗口值有各自出处，不受本条约束。
   */
  it('⚠️ 只带档位声明的条目不填窗口（别拿声明当编窗口的理由）', () => {
    const flagOnly = [
      // Trae 平台模型：窗口无渠道侧出处，按口径走兜底（档位数组来自原始目录）
      ['trae', 'Doubao-Seed-2.1-Pro', ['low', 'high']],
      ['workbuddy', 'step-5-preview', false],
    ] as const
    for (const [channel, model, expected] of flagOnly) {
      const caps = capsOf(channel, model)
      expect(caps, `${channel}.${model} 应有档位标记`).toBeDefined()
      expect(caps?.reasoningEfforts, `${channel}.${model}`).toEqual(expected)
      expect(caps?.contextWindow, `${channel}.${model} 不该有窗口出处`).toBeUndefined()
    }
  })

  it('上下文窗口与上游目录一致（2026-12-29 核对）', () => {
    // WorkBuddy `.workbuddy-catalog.json` 快照
    expect(capsOf('workbuddy', 'glm-5.4')?.contextWindow).toBe(1_000_000)
    expect(capsOf('workbuddy', 'kimi-k3.2-flash')?.contextWindow).toBe(1_000_000)
    expect(capsOf('workbuddy', 'minimax-m4')?.contextWindow).toBe(1_000_000)
    expect(capsOf('workbuddy', 'minimax-m4-highspeed')?.contextWindow).toBe(1_000_000)
    expect(capsOf('workbuddy', 'qwen4-max')?.contextWindow).toBe(1_000_000)
    // Trae 插件持久化 model_cache（get_detail_param.context_window_tokens.dev）
    expect(capsOf('trae', 'deepseek-v4.1-flash')?.contextWindow).toBe(200_000)
    expect(capsOf('trae', 'glm-5.4')?.contextWindow).toBe(200_000)
    expect(capsOf('trae', 'Doubao-Seed-2.1-Turbo')?.contextWindow).toBe(256_000)
    expect(capsOf('trae', 'custom_model_gemini')?.contextWindow).toBe(300_000)
    // MiniMax 上游目录默认窗口（1M 只是 context_window_options 的可选上限）
    for (const model of ['MiniMax-M4', 'DeepSeek-Flash']) {
      expect(capsOf('minimax-oauth', model)?.contextWindow, model).toBe(400_000)
      expect(capsOf('minimax-oauth', model)?.supportedContextWindows, model).toEqual([
        400_000, 1_000_000,
      ])
    }
    expect(capsOf('minimax-oauth', 'MiniMax-M3.1-Flash')?.contextWindow).toBe(512_000)
    expect(capsOf('minimax-oauth', 'MiniMax-M3.1-Flash')?.supportedContextWindows).toEqual([
      512_000, 1_000_000,
    ])
    expect(capsOf('minimax-oauth', 'MiniMax-M3')?.contextWindow).toBe(1_000_000)
    // Loomy `/loomy/models` 的 context
    expect(capsOf('loomy', 'lm/deepseek-v4.1-flash-1214')?.contextWindow).toBe(1_000_000)
    expect(capsOf('loomy', 'lm/GLM-5.3-Flash')?.contextWindow).toBe(1_048_576)
  })
})

/**
 * **WorkBuddy 档位表**（2026-12-29）：转录自 9 份凭据逐字一致的
 * `model_snapshot.models[].efforts`（源头是上游 `/v3/config` 的
 * `reasoning.supportedEfforts` + 插件补的 `none` / `max`）。
 * `none` 归一为宿主的 `off` 键；其余档位名原样用。
 *
 * ⚠️ 这张表只代表**上游声明了哪些档**，不代表每档真的改变思考量：
 * 2026-12-29 实测 fast/balanced/deep-model 各档都 200 收下，但 reasoning_tokens
 * 区间重叠（见[决策记录](../.agents/notes/2026-12-29-workbuddy-effort-levels.md)）。
 */
describe('WorkBuddy 档位表照凭据快照（2026-12-29）', () => {
  const CREDENTIAL_EFFORTS: Readonly<Record<string, readonly string[]>> = {
    'balanced-model': ['low', 'medium', 'high', 'max'],
    'deep-model': ['low', 'medium', 'high', 'max'],
    'deepseek-v4-pro': ['none', 'high', 'xhigh'],
    'deepseek-v4.1-flash': ['none', 'low', 'high', 'max'],
    'fast-model': ['low', 'medium', 'high', 'max'],
    'glm-5.2': ['high', 'xhigh'],
    'glm-5.3': ['low', 'high', 'max'],
    'glm-5.3-flash': ['low', 'high', 'max'],
    'glm-5.4': ['low', 'high', 'max'],
    'hy4.1-flash': ['high'],
    'hy4.1-flash-paid': ['high'],
    hy4std: ['high'],
    'kimi-k2.8-preview': ['low', 'high', 'max'],
    'kimi-k3-1': ['low', 'high', 'max'],
    'kimi-k3.1-pro': ['low', 'high', 'max'],
    'kimi-k3.2-flash': ['low', 'medium', 'high', 'xhigh', 'max'],
    'mimo-v2.6-pro': ['low', 'high', 'max'],
    'minimax-m3.1-flash': ['low', 'medium', 'high', 'xhigh', 'max'],
    'minimax-m4': ['low', 'medium', 'high', 'xhigh', 'max'],
    'minimax-m4-highspeed': ['low', 'medium', 'high', 'xhigh', 'max'],
    'qwen4-max': ['low', 'high', 'xhigh'],
    'space-bunny': ['low', 'medium', 'high', 'xhigh', 'max'],
    'step-5': ['low', 'medium', 'high', 'xhigh', 'max'],
  }

  it('23 条逐模型对齐：none 归 off，其余档位原名', () => {
    expect(Object.keys(CREDENTIAL_EFFORTS)).toHaveLength(23)
    for (const [model, efforts] of Object.entries(CREDENTIAL_EFFORTS)) {
      const hostLevels = efforts.map((level) => (level === 'none' ? 'off' : level))
      expect(capsOf('workbuddy', model)?.reasoningEfforts, model).toEqual(hostLevels)
    }
  })

  it('⚠️ WorkBuddy 显式档位只出现在这 23 条（表外模型不凭印象补档位）', () => {
    const declared = Object.entries(calibratedTable().workbuddy ?? {})
      .filter(([, caps]) => Array.isArray(caps.reasoningEfforts))
      .map(([model]) => model)
      .sort()
    expect(declared).toEqual(Object.keys(CREDENTIAL_EFFORTS).sort())
  })

  it('⚠️ 全表显式档位只用宿主认的键、至少一个非 off、不重复', () => {
    const hostLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    for (const [channel, models] of Object.entries(calibratedTable())) {
      for (const [model, caps] of Object.entries(models)) {
        const efforts = caps.reasoningEfforts
        if (!Array.isArray(efforts)) continue
        expect(efforts.length, `${channel}.${model} 档位为空`).toBeGreaterThan(0)
        expect(
          efforts.some((level) => level !== 'off'),
          `${channel}.${model} 只有 off`,
        ).toBe(true)
        expect(new Set(efforts).size, `${channel}.${model} 有重复档位`).toBe(efforts.length)
        for (const level of efforts) {
          expect(hostLevels, `${channel}.${model} 档位 ${level} 不在宿主枚举里`).toContain(level)
        }
      }
    }
  })
})

/**
 * **Loomy 档位表**（2026-12-29）：照 `/v0/management/loomy/models` 的 `efforts` 抄；
 * `none` 归一为宿主键 `off`。`none` 是 Loomy 网关通用「不思考」词 —— GLM-5.3-Flash 的
 * `efforts` 未列 `none`，但同日上午逐模型实测全收 `none`、拒 `off`，所以也保留「关」。
 * 非思考模型（`spark-x2.6`）与绘图 / 视频模型仍整行摘掉。
 */
describe('Loomy 档位表照 /loomy/models（2026-12-29）', () => {
  const EXPECTED: Readonly<Record<string, readonly string[]>> = {
    'lm/GLM-5.3-Flash': ['off', 'low', 'high', 'xhigh'],
    'lm/Hy4-Flash': ['off', 'low', 'medium', 'high', 'xhigh'],
    'lm/deepseek-v4.1-flash-1214': ['off', 'low', 'medium', 'high', 'xhigh'],
    // auth-files/models 的另一条 id 形态（同显示名），沿用同一组档位。
    'lm/DeepSeek-V4.1-Flash': ['off', 'low', 'medium', 'high', 'xhigh'],
    'lm/qwen3.8-flash': ['off', 'low', 'medium', 'high', 'xhigh'],
  }

  it('chat 思考模型按目录 efforts（`none`→`off`；GLM-5.3-Flash 也保留网关通用关闭档）', () => {
    for (const [model, expected] of Object.entries(EXPECTED)) {
      expect(capsOf('loomy', model)?.reasoningEfforts, model).toEqual(expected)
    }
  })

  it('非思考模型与绘图 / 视频模型仍整行摘掉', () => {
    for (const model of [
      'lm/spark-x2.6',
      'lm/seedance-2-0',
      'lm/seedance-2-0-fast',
      'lm/seedance-2-5',
      'lm/Hy-Image-3.5-preview',
      'lm/doubao-seedream-5-lite',
    ]) {
      expect(capsOf('loomy', model)?.reasoningEfforts, model).toBe(false)
    }
  })
})

/**
 * **MiniMax 档位表**（2026-12-29）：实查 CPA MiniMax 插件同一份上游目录
 * `…/mavis/api/v1/models?region=cn&buildEnv=prod`。当前 3 条均 `thinking_config.mode=forced_on`
 * （不能关），`effort_options` 去掉 `default` 标记后都是 low/medium/high/xhigh/max。
 * `MiniMax-M3` 不在当前直播目录（只在插件兜底列表里），不按印象补档位。
 */
describe('MiniMax 档位表照上游 catalog（2026-12-29）', () => {
  it('当前 3 条 forced_on 模型都是五档、无 off', () => {
    for (const model of ['MiniMax-M4', 'DeepSeek-Flash', 'MiniMax-M3.1-Flash']) {
      expect(capsOf('minimax-oauth', model)?.reasoningEfforts, model).toEqual([
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
      ])
    }
  })

  it('MiniMax-M3 不在当前直播目录，不按印象补档位', () => {
    expect(capsOf('minimax-oauth', 'MiniMax-M3')?.reasoningEfforts).toBeUndefined()
  })
})

/**
 * **Trae 档位表**（2026-12-29）：直接读 Trae 原始模型列表的 `reasoning_effort_config`
 * （当前 21 个 + 表内 3 个旧模型，共 24 条）。原生 `options` 是 `light` / `high` / `extra_high`
 * → 宿主键 `low` / `high` / `xhigh`；无 `support_thinking`/无 config 的整行摘掉。
 * ⚠️ Magpie 的 `providers-state.json` 给这些模型的是**通用兜底全档位**（含 none/minimal），
 * 与本机原始目录不符（例如 kimi-k2.6 原始是 `support_thinking:false`）—— 以原始目录为准。
 */
describe('Trae 档位表照原始 reasoning_effort_config（2026-12-29）', () => {
  const EXPECTED: Readonly<Record<string, readonly string[] | false>> = {
    'deepseek-v4.1-flash': ['low', 'high', 'xhigh'],
    'glm-5.2': ['high', 'xhigh'],
    'glm-5.3': ['low', 'high', 'xhigh'],
    'glm-5.3-flash': ['low', 'high', 'xhigh'],
    'kimi-k2.6': false,
    'minimax-m3': false,
    custom_model_gemini: false,
    'DeepSeek-V4-Pro-Official': ['low', 'high', 'xhigh'],
    'glm-5.3-flashx': ['low', 'high', 'xhigh'],
    'glm-5.4': ['low', 'high', 'xhigh'],
    'kimi-k3': ['low', 'high', 'xhigh'],
    'kimi-k3.1-pro': ['low', 'high', 'xhigh'],
    'kimi-k3.1-pro-highspeed': ['low', 'high', 'xhigh'],
    'kimi-k3.2-flash': ['low', 'high', 'xhigh'],
    'mimo-v2.6-flash': false,
    'mimo-v2.6-pro': false,
    'minimax-m3.1-flash': ['low', 'high', 'xhigh'],
    'minimax-m4': ['low', 'high', 'xhigh'],
    'minimax-m4-highspeed': ['low', 'high', 'xhigh'],
    'qwen3.8-max': ['low', 'high', 'xhigh'],
    'qwen4-max': ['low', 'high', 'xhigh'],
    'Doubao-Seed-2.1-Pro': ['low', 'high'],
    'Doubao-Seed-2.1-Turbo': ['low', 'high'],
    'step-5-preview': ['low', 'high'],
  }

  it('24 条逐模型对齐：light→low、extra_high→xhigh；无思考/无 config → false', () => {
    expect(Object.keys(EXPECTED)).toHaveLength(24)
    for (const [model, expected] of Object.entries(EXPECTED)) {
      expect(capsOf('trae', model)?.reasoningEfforts, model).toEqual(expected)
    }
  })

  it('⚠️ 原始目录没有 off/none：当前没有任何 Trae 模型声明「关」', () => {
    for (const [model, caps] of Object.entries(calibratedTable().trae ?? {})) {
      if (!Array.isArray(caps.reasoningEfforts)) continue
      expect(caps.reasoningEfforts, model).not.toContain('off')
    }
  })
})

describe('calibratedChannels', () => {
  it('四个托管渠道全部已校准，且有序', () => {
    const list = calibratedChannels()
    for (const channel of ['qoder', 'trae', 'workbuddy', 'zcode']) {
      expect(list).toContain(channel)
    }
    expect([...list].sort()).toEqual([...list])
  })
})

/**
 * 图像输入的判定与窗口**方向相反**：窗口写大了只是压缩晚点，图像写错了代价大得多。
 *
 * 宿主 `DEFAULT_INPUT = ["text"]`，注释写明了为什么：少标 → 附加图片**之前**就被拒，
 * 界面点名说是哪个模型；多标 → 图片发出去、消息**已落库**，provider 中途拒绝，
 * 会话卡在反复重试一个不可能成功的请求。
 *
 * 所以：**只在有出处说「支持」时写 `true`**，不确定一律不写（＝落宿主的 text）。
 */
describe('supportsImages', () => {
  it('确认支持图像的模型带 true', () => {
    expect(capsOf('workbuddy', 'glm-4.6v')?.supportsImages).toBe(true)
    expect(capsOf('qoder', 'qmodel')?.supportsImages).toBe(true)
  })

  it('Loomy 目录 vision:true 的 chat 模型带 true（deepseek-v4.1-flash-1214 实测带图 200）', () => {
    for (const model of [
      'lm/deepseek-v4.1-flash-1214',
      'lm/Hy4-Flash',
      'lm/GLM-5.3-Flash',
      'lm/qwen3.8-flash',
    ]) {
      expect(capsOf('loomy', model)?.supportsImages, model).toBe(true)
      expect(capsOf('loomy', model)?.contextWindow, model).toBeGreaterThan(0)
    }
    // 目录 vision:false 的模型不标
    expect(capsOf('loomy', 'lm/spark-x2.6')?.supportsImages).toBeUndefined()
  })

  it('⚠️ 确认「不支持」的模型也不写字段（不写 false）', () => {
    // 不写 == false == 不确定，三者在宿主侧效果相同（都落 ["text"]）。
    // 表里只出现 true 一种标记，就没有「false 是确认不支持还是没查」的歧义。
    const caps = capsOf('workbuddy', 'glm-4.6')
    expect(caps).toBeDefined()
    expect(caps?.supportsImages).toBeUndefined()
  })

  it('⚠️ 无来源的模型不标（不猜）', () => {
    // zcode 的 glm-4.5-air 维护者明确「未知，暂不标记」
    expect(capsOf('zcode', 'glm-4.5-air')?.supportsImages).toBeUndefined()
    // trae 的 kimi-k2.7-code 不在当前目录、没有渠道侧证据
    expect(capsOf('trae', 'kimi-k2.7-code')).toBeUndefined()
    // custom_model_gemini 现在有上游窗口（300K），但没有渠道侧看图证据，不标 supportsImages
    expect(capsOf('trae', 'custom_model_gemini')?.supportsImages).toBeUndefined()
  })

  it('⚠️ WorkBuddy 侧 glm-5.3 / glm-5.3-flash 实测带真视觉 → 标 ✅（2026-10-30 反证）', () => {
    // 官方文档曾记「GLM-5.3 仅文本」，但 CPA 直连差分实测推翻：
    // 真图（白底黑字 2831）读出 2831、空白图答 NONE、不发图时自述「没收到图片」
    // —— 这是真视觉，不是文本补全。workbuddy 侧补标；zcode/trae 侧各自有据才动。
    for (const model of ['glm-5.3', 'glm-5.3-flash']) {
      expect(capsOf('workbuddy', model)?.supportsImages).toBe(true)
    }
  })

  it('⚠️ 官方说「仅文本」的模型不标', () => {
    // glm-5.3：zcode / trae 侧仍按官方文档保持不标 —— 渠道侧各自有据才动
    for (const ch of ['trae', 'zcode']) {
      expect(capsOf(ch, 'glm-5.3')?.supportsImages).toBeUndefined()
    }
  })

  /**
   * 「**不确定**」与「**有反证**」必须分开（维护者 2026-10-06 定）。
   *
   * 口径是「不确定的填 1M、图片也标 ✅，接受代价」——
   * ⚠️ **但这条只适用于不确定，不适用于已知不支持**：
   *
   * | | 处理 |
   * | --- | --- |
   * | 真·不确定（查不到出处） | 填 1M / 标 ✅ |
   * | 有明确反证（官方说纯文本） | **保持不标** |
   *
   * 前者是**猜**，后者是**推翻事实**。图像标错的代价是**会话卡死**（不可逆），
   * 所以不能用同一条口径处理两者。这一对判据是**成对**的：
   * 只钉一半（「不确定的标了」）挡不住「顺手把有反证的也标了」。
   */
  it('⚠️ 真·不确定的按口径标 ✅（auto 是路由器，本来就说不上准）', () => {
    expect(capsOf('qoder', 'auto')?.supportsImages).toBe(true)
    expect(capsOf('qoder', 'auto')?.contextWindow).toBe(1_000_000)
  })

  it('⚠️ 有反证的**不跟着改**（官方明说纯文本的保持不标）', () => {
    // Qoder 三条：智谱官方说 GLM-5.3 / GLM-5.2 仅文本；MiniMax 官方说 M2.7 不支持图
    for (const id of ['gmodel', 'gm51model', 'mmodel']) {
      const caps = capsOf('qoder', id)
      expect(caps).toBeDefined()
      expect(caps?.supportsImages).toBeUndefined()
      // 但窗口按口径填 1M —— 窗口写大只是压缩晚点，代价可接受
      expect(caps?.contextWindow).toBe(1_000_000)
    }
  })
})

/**
 * 逐模型**省略**思考档位声明（2026-10-10）—— 方向与 `supportsImages` 相反：
 * 这里的标记是**消极的**（有实测反证才写，写 false = 摘掉开关）。
 *
 * 依据：全量实测里 `hunyuan-chat` 是唯一「两档都完全不思考」的模型
 * （0/3、0/3，三条 token 路径全 0，真·假 high）——
 * 给它档位开关是误导，[实测报告](../docs/audits/2026-10-06-reasoning-effort-off-vs-high.md)。
 * ⚠️ **只认实测反证，不认印象**：没测过的模型不写这条标记。
 */
describe('reasoningEfforts 逐模型省略', () => {
  it('hunyuan-chat 带省略标记 —— 实测两档都完全不思考（真·假 high）', () => {
    expect(capsOf('workbuddy', 'hunyuan-chat')?.reasoningEfforts).toBe(false)
  })

  it('⚠️ 没有反证的模型不标（照常走默认两档）', () => {
    // 同渠道、同校准表的其它模型不跟着省略 —— 省略是逐模型的，不是逐渠道的
    expect(capsOf('workbuddy', 'hunyuan-2.0-thinking')?.reasoningEfforts).toBeUndefined()
    expect(capsOf('workbuddy', 'hy3')?.reasoningEfforts).toBeUndefined()
  })
})

/**
 * **方向相反**的模型：对调两个档位的值（2026-10-12 立项）。
 *
 * 实测有一类模型发 `high` 反而比发 `off` 想得**更少**（`dfmodel` 167/31、
 * `gm51model` 185/48）：用户为了「多想点」去选「开」结果适得其反。
 * 对调让界面语义回到「关 = 想得少、开 = 想得多」。
 *
 * ⚠️ 两条硬约束：
 * 1. **对调 ≠ 能关掉** —— 它只保证方向；「关」那一档仍有思考，摘档位是另一档（`reasoningEfforts: false`）
 * 2. **与显式档位声明互斥** —— 一个要摘/列档位、一个要换方向，同时写是自相矛盾
 */
describe('reasoningEffortsSwapped 档位对调', () => {
  it('默认两档对调后仍是同样的两个键 —— 界面文案不变', () => {
    const swapped = reasoningEffortsOf(true, 'workbuddy', true)
    expect(Object.keys(swapped ?? {}).sort()).toEqual(['high', 'off'])
  })

  it('⚠️ 值正好互换：界面「关」发 high、界面「开」发「关」的词', () => {
    expect(reasoningEffortsOf(true, 'workbuddy', true)).toEqual({ off: 'high', high: 'none' })
    // 未对调的照旧（workbuddy 的关词是 none —— 2026-12-29 实测它拒 off）
    expect(reasoningEffortsOf(true, 'workbuddy', false)).toEqual({ off: 'none', high: 'high' })
  })

  it('⚠️ zcode 对调后「开」= `none`（该渠道的关词），不是 `off`', () => {
    expect(reasoningEffortsOf(true, 'zcode', true)).toEqual({ off: 'high', high: 'none' })
  })

  it('总开关关掉时对调同样不声明（逃生通道优先）', () => {
    expect(reasoningEffortsOf(false, 'workbuddy', true)).toBeUndefined()
  })

  it('⚠️ 与显式档位声明互斥：两个标记不许同时出现在一条条目上', () => {
    for (const [channel, models] of Object.entries(calibratedTable())) {
      for (const [model, caps] of Object.entries(models)) {
        const both = caps.reasoningEfforts !== undefined && caps.reasoningEffortsSwapped === true
        expect(both, `${channel}.${model} 同时标了档位声明与「对调」`).toBe(false)
      }
    }
  })

  it('⚠️ 对调标记只认 `true`（没有 false —— 不写就是不对调）', () => {
    for (const [channel, models] of Object.entries(calibratedTable())) {
      for (const [model, caps] of Object.entries(models)) {
        if (caps.reasoningEffortsSwapped === undefined) continue
        expect(caps.reasoningEffortsSwapped, `${channel}.${model}`).toBe(true)
      }
    }
  })
})

/**
 * 三档出处分级（2026-10-06 定）：官方 / 第三方 / 无来源填 1M。
 * 分级只在 [model-caps.ts](../src/model-caps.ts) 的表里维护，判据只钉**结构性质**：
 * 每一档各自可查、且分档本身不会被静默抹平成一张大表。
 */
describe('出处分级', () => {
  it('第三方来源的渠道单独成档（不与官方来源混在一张表里）', () => {
    const tiers = capSources()
    expect(tiers.official).toContain('workbuddy')
    expect(tiers.official).toContain('zcode')
    expect(tiers.thirdParty).toContain('qoder')
    expect(tiers.thirdParty).toContain('trae')
  })

  it('第三方档的渠道要有「未官方确认」的说法，且官方档不要有', () => {
    const tiers = capSources()
    expect(tiers.thirdPartyNote).toMatch(/第三方|未官方确认/)
    expect(tiers.official).not.toContain('qoder')
  })
})
