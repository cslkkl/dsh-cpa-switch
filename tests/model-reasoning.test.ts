import { describe, expect, it } from 'vitest'

import * as capsModule from '../src/model-caps.ts'
import { REASONING_EFFORTS, offSpellingOf, reasoningEffortsOf } from '../src/model-caps.ts'
import { CHANNEL_IDS } from '../src/channels/registry.ts'

/**
 * 思考档位的判据。
 *
 * ## 为什么只给两档
 *
 * 实测（2026-10-06，`wb/deepseek-v4.1-flash`，每档 10 次）：
 *
 * | 档位 | 思考 token 均值 | 标准差 |
 * | --- | --- | --- |
 * | `none` / `off` | **0**（20 次全 0，无例外） | 0 |
 * | `low` | 1003 | 276 |
 * | `high` | 1044 | 249 |
 * | `max` | 1213 | 296 |
 *
 * 中间档位的差异（t = 0.35 / 1.39 / 1.64）**够不着显著**，而**同一档位内部的
 * 波动比档位之间的差还大** —— 所以「低/中/高/最大」这种刻度是在**制造错误预期**：
 * 用户选了 `max` 未必比 `high` 想得多。
 *
 * 唯一经得起复验的是**「关」是硬的**（恒为 0）。于是只暴露两个**语义确定**的值：
 * 关（`off`）与开（`high`）。
 *
 * ⚠️ **这两个值是本仓自己的契约，不是上游的** —— 上游接受一整套词汇
 * （`minimal`/`low`/`medium`/`high`/`xhigh`/`max` 实测都收），但**收下不等于会照做**。
 * 测不出差别的刻度不给用户，是我们替用户做的判断。
 *
 * ⚠️ **2026-12-29 起 WorkBuddy / Loomy / MiniMax / Trae 是有意例外**：各渠道自己的上游
 * 目录逐模型声明档位（WorkBuddy 凭据 `efforts` 23 条；Loomy `/loomy/models`；
 * MiniMax catalog `effort_options`；Trae `reasoning_effort_config`），插件经
 * `ModelCaps.reasoningEfforts` 数组暴露（`none` 归 `off`；Trae 目录的 `light` / `extra_high`
 * 归一为 `low` / `xhigh`，发送宿主键）。默认两档仍用于没有逐模型声明的渠道 —— 下面这组
 * 常量测的是那条默认路径。
 */
describe('REASONING_EFFORTS', () => {
  it('只有两档：关与开', () => {
    expect(Object.keys(REASONING_EFFORTS)).toEqual(['off', 'high'])
  })

  it('关的档位值是 off —— 实测它让上游产出 0 个思考 token', () => {
    expect(REASONING_EFFORTS.off).toBe('off')
  })

  it('开的档位值是 high', () => {
    expect(REASONING_EFFORTS.high).toBe('high')
  })

  it('⚠️ 默认两档常量不提供测不出差别的中间档位（避免给默认路径加假刻度）', () => {
    for (const level of ['minimal', 'low', 'medium', 'xhigh', 'max']) {
      expect(REASONING_EFFORTS).not.toHaveProperty(level)
    }
  })

  /**
   * ⚠️ **`off` 不许删** —— 删它既达不到任何目的，还会撞上宿主的硬约束
   * （「除 `off` 外至少一个档位」），整个 provider 一起消失。
   */
  it('⚠️ 保留 off —— 删它会撞上宿主的硬约束', () => {
    expect(REASONING_EFFORTS).toHaveProperty('off')
  })
})

/**
 * 声明形状由**宿主**规定（`dsh-llm-pi-ai` 的 `resolveModelReasoning`），
 * 违约不是「这个模型没档位」而是**整个 provider 注册失败、所有模型一起消失**。
 * 所以这几条是硬约束，不是风格。
 */
describe('reasoningEffortsOf', () => {
  it('开关打开时给出两档声明', () => {
    expect(reasoningEffortsOf(true)).toEqual({ off: 'off', high: 'high' })
  })

  it('开关关闭时不声明 —— 回到「没有 Effort 行」的状态', () => {
    expect(reasoningEffortsOf(false)).toBeUndefined()
  })

  it('⚠️ 声明非空（空对象会让宿主判定 provider 非法）', () => {
    const declared = reasoningEffortsOf(true)
    expect(Object.keys(declared ?? {}).length).toBeGreaterThan(0)
  })

  it('⚠️ 除 off 外至少还有一个档位（只有 off 会被宿主判非法）', () => {
    const declared = reasoningEffortsOf(true) ?? {}
    expect(Object.keys(declared).some((level) => level !== 'off')).toBe(true)
  })

  it('⚠️ 每个档位都有非空的值，且只有 off 允许为空', () => {
    const declared = reasoningEffortsOf(true) ?? {}
    for (const [level, wire] of Object.entries(declared)) {
      if (level === 'off') continue
      expect(typeof wire).toBe('string')
      expect((wire as string).length).toBeGreaterThan(0)
    }
  })

  it('开关的两种取值都不返回「声明了却没有档位」的非法形状', () => {
    for (const on of [true, false]) {
      const declared = reasoningEffortsOf(on)
      if (declared === undefined) continue
      expect(Object.keys(declared).length).toBeGreaterThan(1)
    }
  })
})

/**
 * 显式档位（2026-12-29，WorkBuddy / Loomy / MiniMax / Trae）：上游逐模型声明
 * `low/medium/high/xhigh/max` 的子集，插件照抄并把 `none` 归一成宿主键 `off`。
 * **没有 `off` 的模型不补「关」** —— 给不收 `none` 的模型挂「关」就是用户一点整轮 400
 * （v0.29.1 修过的那个 bug）。Trae 目录的原生词 `light` / `extra_high` 已归一为宿主键
 * `low` / `xhigh`；CPA 实测只收宿主键（`light` / `extra_high` 400）。
 */
describe('显式档位（逐模型声明）', () => {
  it('none 归一成 off，其余档位同名原样发', () => {
    expect(reasoningEffortsOf(true, 'workbuddy', false, ['off', 'low', 'high', 'max'])).toEqual({
      off: 'none',
      low: 'low',
      high: 'high',
      max: 'max',
    })
  })

  it('⚠️ 没有 off 的模型不补「关」—— 只列上游声明的档位', () => {
    expect(reasoningEffortsOf(true, 'workbuddy', false, ['low', 'medium', 'high', 'max'])).toEqual({
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max',
    })
    expect(reasoningEffortsOf(true, 'workbuddy', false, ['high'])).toEqual({ high: 'high' })
  })

  it('总开关关闭时显式档位也不声明', () => {
    expect(reasoningEffortsOf(false, 'workbuddy', false, ['low', 'high'])).toBeUndefined()
  })

  it('显式档位下仍按渠道给 off 的词（zcode → none）', () => {
    expect(reasoningEffortsOf(true, 'zcode', false, ['off', 'high'])).toEqual({
      off: 'none',
      high: 'high',
    })
  })

  it('Loomy 的显式 off 仍发 none', () => {
    expect(reasoningEffortsOf(true, 'loomy', false, ['off', 'low', 'high', 'xhigh'])).toEqual({
      off: 'none',
      low: 'low',
      high: 'high',
      xhigh: 'xhigh',
    })
  })

  it('⚠️ Trae 的显式档位原样发宿主键（CPA 只收 low/high/xhigh，不收 light/extra_high）', () => {
    expect(reasoningEffortsOf(true, 'trae', false, ['low', 'high', 'xhigh'])).toEqual({
      low: 'low',
      high: 'high',
      xhigh: 'xhigh',
    })
    expect(reasoningEffortsOf(true, 'trae', false, ['low', 'high'])).toEqual({
      low: 'low',
      high: 'high',
    })
  })

  it('⚠️ Trae 没有逐模型声明时不回退默认两档（上游逐模型只收自己的档位、且拒 off）', () => {
    // 默认两档会挂一个「关 → off」，而实测 kimi-k3-max + off 直接 400
    // valid levels: low, high, xhigh。未校准模型宁可不给 Effort 行。
    expect(reasoningEffortsOf(true, 'trae')).toBeUndefined()
    expect(reasoningEffortsOf(true, 'trae', false, undefined)).toBeUndefined()
  })

  it('其它渠道的显式档位值保持同名（MiniMax 五档）', () => {
    expect(
      reasoningEffortsOf(true, 'minimax-oauth', false, ['low', 'medium', 'high', 'xhigh', 'max']),
    ).toEqual({
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'xhigh',
      max: 'max',
    })
  })

  it('⚠️ 只有 off 的畸形声明返回 undefined（不让宿主判整个 provider 非法）', () => {
    expect(reasoningEffortsOf(true, 'workbuddy', false, ['off'])).toBeUndefined()
    expect(reasoningEffortsOf(true, 'workbuddy', false, [])).toBeUndefined()
  })
})

/**
 * 「关」发出去的**值**按渠道给 —— 因为上游认的词不同。
 *
 * ⚠️ 写错的后果与上面那组**不同**：形状违约是「provider 注册失败、模型一起消失」，
 * 而**值写错是请求时才炸、炸掉整轮对话**（zcode 实测 `1210`）。宿主不校验值，
 * 所以这条**没有兜底**，只能靠这里钉住。
 */
describe('关的拼写按渠道给', () => {
  it('实测过的渠道用 none —— zcode 的词表里没有 off', () => {
    expect(reasoningEffortsOf(true, 'zcode')).toEqual({ off: 'none', high: 'high' })
  })

  /**
   * Loomy 网关 2026-12-29 逐模型实测：`off` → 400 `level "off" not supported,
   * valid levels: none, low, medium, high, xhigh`；`none` → 200。
   * 症状是「选关就整轮失败」，与 zcode 那条同类，所以必须钉住。
   */
  it('⚠️ loomy 用 none —— 它的网关词表里没有 off（实测 400）', () => {
    expect(reasoningEffortsOf(true, 'loomy')).toEqual({ off: 'none', high: 'high' })
    expect(offSpellingOf('loomy')).toBe('none')
  })

  it('其余渠道保持 off（实测它们接受 off 且与 none 等效）', () => {
    for (const channel of ['qoder', 'minimax-oauth', '']) {
      expect(reasoningEffortsOf(true, channel)).toEqual({ off: 'off', high: 'high' })
    }
  })

  it('⚠️ 小浣熊整渠道暂不声明档位（CPA freetier 插件没把 thinking 字段接进请求）', () => {
    expect(reasoningEffortsOf(true, 'raccoon')).toBeUndefined()
    expect(reasoningEffortsOf(true, 'raccoon', false, ['low', 'high'])).toBeUndefined()
  })

  it('渠道大小写与空白不影响判定', () => {
    expect(reasoningEffortsOf(true, ' ZCode ')).toEqual({ off: 'none', high: 'high' })
  })

  it('认不出的渠道退回 off —— 不猜一个它可能不认的词', () => {
    expect(reasoningEffortsOf(true, 'kimi')).toEqual({ off: 'off', high: 'high' })
  })

  it('⚠️ 默认两档换的只是**值**，键仍是 off / high —— 界面文案不受影响', () => {
    for (const channel of ['zcode', 'workbuddy']) {
      expect(Object.keys(reasoningEffortsOf(true, channel) ?? {})).toEqual(['off', 'high'])
    }
  })

  it('⚠️ 默认两档下的托管渠道都要能取到「关」的值，且不许是空串（小浣熊整渠道隐藏、Trae 不默认两档除外）', () => {
    for (const channel of CHANNEL_IDS) {
      if (channel === 'raccoon') {
        expect(reasoningEffortsOf(true, channel)).toBeUndefined()
        continue
      }
      if (channel === 'trae') {
        // Trae 上游逐模型只收自己声明的档位且拒 off；未校准模型不声明档位、不回退默认两档
        // （见 `NO_DEFAULT_EFFORTS_CHANNELS`），所以这里没有「默认两档的关」可取。
        expect(reasoningEffortsOf(true, channel)).toBeUndefined()
        continue
      }
      const declared = reasoningEffortsOf(true, channel) ?? {}
      expect(typeof declared.off).toBe('string')
      expect((declared.off as string).length).toBeGreaterThan(0)
      expect(offSpellingOf(channel).length).toBeGreaterThan(0)
    }
  })

  it('⚠️ zcode 的 off 绝不能是 off —— 那是唯一会让整轮对话失败的组合', () => {
    expect(offSpellingOf('zcode')).not.toBe('off')
  })
})

/**
 * ⚠️ **路由级默认档位是禁区** —— 这里原先测的是 `REASONING_DEFAULT`（常量 +
 * `reasoningDefaultOf`），2026-10-27 两者已删除。
 *
 * 原因：那个字段对**整条路由每个模型**生效，而档位能力是逐模型的 ——
 * 被摘掉档位的模型宿主只认 `off`，请求时拿不到界面值就退回这个默认值 ⇒
 * `UNSUPPORTED_REASONING_EFFORT`，**每次请求都炸整轮对话**。
 *
 * 不能靠「单测这个常量很合理」来防回归（它本身确实自洽），所以判据放在
 * 「推出去的 profile 里到底有没有这个字段」那一侧 ——
 * 见 [tests/route-registry.test.ts](route-registry.test.ts) 的「路由级不许出现 reasoning」。
 * 决策记录见 [../.agents/notes/2026-10-06-reasoning-default-row-removed.md](../.agents/notes/2026-10-06-reasoning-default-row-removed.md)。
 */
describe('路由级默认档位已删除', () => {
  it('⚠️ 模块不再导出 REASONING_DEFAULT / reasoningDefaultOf（加回来会让摘了档位的模型整轮崩）', () => {
    expect(Object.keys(capsModule)).not.toContain('REASONING_DEFAULT')
    expect(Object.keys(capsModule)).not.toContain('reasoningDefaultOf')
  })
})
