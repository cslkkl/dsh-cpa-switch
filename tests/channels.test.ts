import { describe, expect, it } from 'vitest'

import { normalizeAccounts } from '../src/channels/normalize.ts'
import { channelOf, quotaNoticeOf } from '../src/channels/registry.ts'
import { TRAE } from '../src/channels/trae.ts'
import { en, zh } from '../src/client/locales.ts'
import { planText } from '../src/client/plan-text.ts'

describe('渠道提示', () => {
  it('Loomy 标明「白天/高峰上游可能繁忙」为渠道说明，不是故障', () => {
    expect(channelOf('loomy')?.quotaNotice).toBe('loomy')
    expect(quotaNoticeOf('loomy')).toBe('loomy')
    expect(zh.quotaNoticeLoomy).toContain('繁忙')
    expect(en.quotaNoticeLoomy.toLowerCase()).toContain('busy')
  })
})

describe('normalizeAccounts', () => {
  it('未知渠道返回空数组', () => {
    expect(normalizeAccounts('nope', { accounts: [] }, undefined)).toEqual([])
  })

  it('解析 workbuddy/loomy/minimax-oauth 的嵌套 credits 结构', () => {
    const payload = {
      accounts: [
        {
          auth_index: '0',
          auth_id: 'buddy-1.json',
          nickname: '甲',
          credits: {
            total_remain: 100,
            total_used: 20,
            total_size: 120,
            packages: [{ name: '包A', remain: 60, used: 0, size: 60 }],
          },
        },
      ],
    }
    const [account] = normalizeAccounts('workbuddy', { accounts: [{ auth_index: '0' }] }, payload)
    expect(account?.credits?.remain).toBe(100)
    expect(account?.credits?.used).toBe(20)
    expect(account?.credits?.size).toBe(120)
    expect(account?.credits?.packages).toHaveLength(1)
    expect(account?.credits?.packages[0]?.name).toBe('包A')
  })

  it('把上游周期结束日期带到额度包；空日期不补值', () => {
    const credits = {
      accounts: [
        {
          auth_index: '0',
          credits: {
            total_remain: 100,
            packages: [
              { name: '有周期', remain: 25, cycle_end: '2026-10-10' },
              { name: '无周期', remain: 50, cycle_end: '' },
            ],
          },
        },
      ],
    }
    const [account] = normalizeAccounts('workbuddy', { accounts: [{ auth_index: '0' }] }, credits)
    expect(account?.credits?.packages[0]?.cycleEnd).toBe('2026-10-10')
    expect(account?.credits?.packages[1]?.cycleEnd).toBe('')
  })

  /**
   * Loomy 把额度拆成**永久池 + 每日池**（`permanent` / `daily`），且**不给** used / size。
   *
   * 面板顶部那两格靠这两个数换成「永久积分 / 每日积分」—— 上游本来就没给
   * 「已用 / 额度池」，那两格在 Loomy 上恒为 `—`（维护者 2026-12-29 反馈）。
   */
  it('解析 loomy 的永久 / 每日双池，且不编 used / size', () => {
    const base = {
      accounts: [{ auth_index: 'a1', file: 'loomy-1.json', phone: '133****3371', state: 'ok' }],
    }
    const credits = {
      accounts: [{ auth_index: 'a1', permanent: 5000, daily: 4956, available: 9956, points_at: 1 }],
    }
    const [account] = normalizeAccounts('loomy', base, credits)
    expect(account?.credits?.remain).toBe(9956)
    expect(account?.credits?.permanent).toBe(5000)
    expect(account?.credits?.daily).toBe(4956)
    expect(account?.credits?.used).toBeUndefined()
    expect(account?.credits?.size).toBeUndefined()
  })

  it('⚠️ loomy 上游缺池字段时留 undefined，不编 0（否则汇总格会显示假数）', () => {
    const base = { accounts: [{ auth_index: 'a1', file: 'loomy-1.json', state: 'ok' }] }
    const credits = { accounts: [{ auth_index: 'a1', available: 100 }] }
    const [account] = normalizeAccounts('loomy', base, credits)
    expect(account?.credits?.remain).toBe(100)
    expect(account?.credits?.permanent).toBeUndefined()
    expect(account?.credits?.daily).toBeUndefined()
  })

  it('Trae（omc-trae-oauth）从配额 bucket 的 description 读剩余与总额：2,445.28 / 2,450', () => {
    const payload = {
      subscription: { plan: 'Credits', tierName: 'Trae CN' },
      summary: [{ key: 'credits', label: 'Credits', value: 2445.2804, unit: 'credits' }],
      groups: [
        {
          displayName: 'Trae CN',
          buckets: [
            {
              window: 'Credits',
              remainingFraction: 0.9980736326530613,
              description: '2,445.28 / 2,450 credits left',
            },
          ],
        },
      ],
    }
    const entry = TRAE.parseAccountCredits?.(payload, {})
    expect(entry?.remain).toBe(2445.28)
    expect(entry?.size).toBe(2450)
    expect(entry?.used).toBeCloseTo(4.72, 5)
    expect(entry?.known).toBe(true)
    expect(entry?.packages).toEqual([])
  })

  it('Trae 配额没有可解析的 bucket 时退回 summary 的 credits 值，不编 size/used', () => {
    const entry = TRAE.parseAccountCredits?.({ summary: [{ key: 'credits', value: 2350 }] }, {})
    expect(entry?.remain).toBe(2350)
    expect(entry?.size).toBeUndefined()
    expect(entry?.used).toBeUndefined()
    expect(entry?.known).toBe(true)
  })

  it('Trae 配额读不懂时返回 undefined（界面显示 —，不编 0）', () => {
    expect(TRAE.parseAccountCredits?.(undefined, {})).toBeUndefined()
    expect(TRAE.parseAccountCredits?.({ groups: [{ buckets: [{}] }] }, {})).toBeUndefined()
  })

  it('Trae 换到 omc 插件后没有签到 / 自动签到 / 旧管理动作', async () => {
    const { channelOf } = await import('../src/channels/registry.ts')
    const trae = channelOf('trae')
    expect(trae?.capabilities.checkin).toBe(false)
    expect(trae?.capabilities.autoCheckin).toBe(false)
    expect(trae?.autoCheckin).toBeUndefined()
    expect(trae?.actions).toEqual({})
    // 凭据在 CPA auth-files 里，额度逐账号问 omc 的 quota 接口
    expect(trae?.accountsPath).toBe('/v0/management/auth-files')
    expect(trae?.creditsPerAccount).toBe(true)
    expect(trae?.creditsPath).toContain('/plugins/omc-trae-oauth/quota')
    // OAuth 登录条目必须是 CN 站（trae 会打开国际站）
    expect(trae?.oauthProvider).toBe('trae-cn')
  })

  it('Trae 账号在 auth-files 里：auth_id 用文件名、昵称用 label、只留 Trae 自己的凭据', () => {
    const [account] = normalizeAccounts(
      'trae',
      {
        files: [
          {
            name: 'trae-1224230946215722.json',
            provider: 'trae',
            type: 'trae',
            auth_index: 'idx-1',
            label: '用户96518310932',
            disabled: false,
          },
          { name: '.trae-device-identity-cn.json', provider: 'unknown', type: 'unknown' },
        ],
      },
      undefined,
    )
    expect(account?.authId).toBe('trae-1224230946215722.json')
    expect(account?.authIndex).toBe('idx-1')
    expect(account?.nickname).toBe('用户96518310932')
    expect(account?.checkin).toBeUndefined()
  })

  it('无 credits 数据时 credits 为 null', () => {
    const [account] = normalizeAccounts(
      'workbuddy',
      { accounts: [{ auth_index: '0', auth_id: 'x.json', nickname: 'n' }] },
      undefined,
    )
    expect(account?.credits).toBeNull()
  })

  it('昵称回退顺序：nickname > label > auth_index', () => {
    const base = {
      accounts: [
        { auth_index: 'a', nickname: '甲' },
        { auth_index: 'b', label: '乙' },
        { auth_index: 'c' },
      ],
    }
    const out = normalizeAccounts('workbuddy', base, undefined)
    expect(out.map((a) => a.nickname)).toEqual(['甲', '乙', 'c'])
  })

  it('disabled / exhausted 只在严格为 true 时成立', () => {
    const base = {
      accounts: [
        { auth_index: 'a', disabled: true, exhausted: false },
        { auth_index: 'b', disabled: 'yes', exhausted: 1 },
      ],
    }
    const out = normalizeAccounts('workbuddy', base, undefined)
    expect(out[0]?.disabled).toBe(true)
    expect(out[1]?.disabled).toBe(false)
    expect(out[1]?.exhausted).toBe(false)
  })
})

/**
 * 显示名的兜底链。
 *
 * ⚠️ 两处不是 `??` 能挡住的，2026-10-04 真机各中一次：
 * - **空串**：minimax-oauth 实测 `nickname: ""` → `'' ?? x` 就是 `''`，整条链走不到，
 *   卡片顶部空掉、比别的卡矮一截；
 * - **渠道名**：`label` 在 loomy / workbuddy / minimax-oauth 上恒等于渠道名本身
 *   （实测 `label: "loomy"`），拿它兜底等于在卡片上写「loomy」。
 */
describe('账号显示名', () => {
  const one = (account: Record<string, unknown>): string | undefined =>
    normalizeAccounts('trae', { accounts: [{ provider: 'trae', ...account }] }, undefined)[0]
      ?.nickname

  it('有 nickname 就用它', () => {
    expect(one({ auth_index: 'i', nickname: 'Zayn' })).toBe('Zayn')
  })

  it('nickname 是空串时退到 auth_id（去掉 .json）', () => {
    // minimax-oauth 的实测形状
    expect(
      one({ auth_index: '787942931db1f881', nickname: '', auth_id: 'minimax-oauth-zai-9327.json' }),
    ).toBe('minimax-oauth-zai-9327')
  })

  it('nickname 是空白串时同样退到 auth_id', () => {
    expect(one({ auth_index: 'i', nickname: '   ', auth_id: 'a-b.json' })).toBe('a-b')
  })

  it('label 等于渠道名时不采用（那不是账号名）', () => {
    // loomy 实测：nickname 有值时无所谓，这里测 nickname 缺失的情形
    expect(
      one({ auth_index: 'i', nickname: '', label: 'loomy', auth_id: 'loomy-cn-01.json' }),
    ).toBe('loomy-cn-01')
    expect(
      one({
        auth_index: 'i',
        nickname: '',
        label: 'minimax-oauth',
        auth_id: 'minimax-oauth-zai.json',
      }),
    ).toBe('minimax-oauth-zai')
  })

  it('label 是真实昵称时采用（在 auth_id 之前）', () => {
    expect(one({ auth_index: 'i', nickname: '', label: 'Zayn', auth_id: 'trae-1.json' })).toBe(
      'Zayn',
    )
  })

  it('全都取不到时退到 auth_index，绝不留空', () => {
    expect(one({ auth_index: 'i-only' })).toBe('i-only')
    // 兜底链的终点：一个字符串都不能是空的，否则卡片顶部会缺一行
    expect(one({})).toBe('')
  })
})

describe('渠道能力表', () => {
  it('保留渠道都以 credits 计', async () => {
    const { channelOf } = await import('../src/channels/registry.ts')
    expect(channelOf('minimax-oauth')?.unit).toBe('credits')
    expect(channelOf('workbuddy')?.unit).toBe('credits')
  })

  it('不支持的能力如实为 false（按能力降级渲染）', async () => {
    const { channelOf } = await import('../src/channels/registry.ts')
    expect(channelOf('minimax-oauth')?.capabilities.checkin).toBe(false)
    expect(channelOf('trae')?.capabilities.tasks).toBe(false)
    expect(channelOf('workbuddy')?.capabilities.tasks).toBe(true)
  })

  /**
   * 探测并发按渠道声明（2026-12-30 风控审计）：Loomy 上游高峰本就 429，
   * 4 路并发真实推理会自己把渠道压挂，所以它必须串行；其余渠道省略 = 走域默认。
   */
  it('Loomy 声明探测串行，其余渠道不声明（走默认并发）', async () => {
    const { channelOf } = await import('../src/channels/registry.ts')
    expect(channelOf('loomy')?.probeConcurrency).toBe(1)
    expect(channelOf('workbuddy')?.probeConcurrency).toBeUndefined()
    expect(channelOf('trae')?.probeConcurrency).toBeUndefined()
  })
})

/**
 * 上游 `plan` 的取值是**中英混**的。
 *
 * 2026-10-04 用明文管理密钥直连 CPA 实测：TRAE 返回中文 `"免费"`，
 * minimax-oauth 返回英文 `"coding-plan"`。英文界面下漏出中文「免费」正是这么来的。
 *
 * ⚠️ 判据直接打在被测函数上（不是抄一份表）：抄一份的话，实现改了表还在，
 * 判据照样绿。
 *
 * 表里 `basic` / `pro` / `premium` 几条**尚未实测**（来自 dll 枚举字面量），
 * 一并断言是为了「它们存在且大小写不敏感」这件事本身可查；
 * 判据的实际价值在中文与未识别两条 —— 见
 * `.agents/notes/2026-10-04-upstream-value-translation.md`。
 *
 * 被测模块是 `plan-text.ts`（不含 JSX、不引 UI 包）—— 放 `report.tsx` 的话
 * Node 侧装不上 `clsx`，这条判据会**假失败**。
 */
describe('上游 plan 值的本地化', () => {
  /** 用英文表当 `t`，直接断言最终显示的字。 */
  const enT = (key: string): string => en[key as keyof typeof en]
  const zhT = (key: string): string => zh[key as keyof typeof zh]

  it('中文上游值映射得到（这是漏出中文的那个坑）', () => {
    expect(planText(enT, '免费')).toBe('Free')
    // 中文侧统一带「版」：上游给的是档位名（`免费` = Free 档），
    // 单写「免费」与「2 包」同行时读起来像在说「这个号是免费的」（2026-10-06）
    expect(planText(zhT, '免费')).toBe('免费版')
    expect(planText(enT, '基础版')).toBe('Basic')
    expect(planText(enT, '专业版')).toBe('Pro')
  })

  it('英文上游值也映射得到', () => {
    expect(planText(enT, 'free')).toBe('Free')
    expect(planText(enT, 'basic')).toBe('Basic')
    expect(planText(enT, 'pro')).toBe('Pro')
    expect(planText(enT, 'premium')).toBe('Pro')
  })

  it('大小写不敏感', () => {
    expect(planText(enT, 'FREE')).toBe('Free')
    expect(planText(enT, 'Pro')).toBe('Pro')
  })

  it('未识别的值原样透传（上游新增档位不会静默变空）', () => {
    // `coding-plan` 是 minimax-oauth 的实测取值 —— 认不出就该原样显示
    expect(planText(enT, 'coding-plan')).toBe('coding-plan')
    expect(planText(enT, 'enterprise-2026')).toBe('enterprise-2026')
  })

  it('空值不产生文案', () => {
    expect(planText(enT, '')).toBeUndefined()
    expect(planText(enT, '   ')).toBeUndefined()
    expect(planText(enT, undefined)).toBeUndefined()
    expect(planText(enT, null)).toBeUndefined()
  })
})

/**
 * 登录态剩余天数（卡片标签的数据源）。
 *
 * 四条各对应一种「上游真的这么回」的形状，坏掉都不报错、只是数字不对：
 * 给天数就用天数、只给到期时刻就按传入的「现在」换算、**两样都没有时必须缺字段**
 * （那表示这个渠道不暴露会话期，界面据此整格不画；填 0 会让每张卡都写着「今天到期」）。
 */
describe('会话期剩余天数', () => {
  const NOW = Date.parse('2026-12-29T00:00:00Z')
  const daysOf = (plugin: string, account: Record<string, unknown>): number | undefined =>
    normalizeAccounts(plugin, { accounts: [account] }, undefined, undefined, NOW)[0]
      ?.sessionDaysLeft

  it('Loomy 直接给 days_left：取 floor，不四舍五入', () => {
    expect(daysOf('loomy', { auth_index: 'a', file: 'loomy-1.json', days_left: 13.7 })).toBe(13)
    expect(daysOf('loomy', { auth_index: 'a', file: 'loomy-1.json', days_left: 0.9 })).toBe(0)
  })

  it('WorkBuddy 只给 expires_at：按传入的「现在」换算', () => {
    expect(
      daysOf('workbuddy', {
        auth_index: 'a',
        auth_id: 'wb-1.json',
        expires_at: '2027-01-25T20:17:45Z',
      }),
    ).toBe(27)
  })

  it('⚠️ 上游两样都没给时缺字段（不是 0）—— 界面整格不画', () => {
    const [normalized] = normalizeAccounts(
      'trae',
      { accounts: [{ auth_index: 'a', auth_id: 'trae-1.json', nickname: '甲' }] },
      undefined,
      undefined,
      NOW,
    )
    expect(normalized?.sessionDaysLeft).toBeUndefined()
    expect('sessionDaysLeft' in (normalized ?? {})).toBe(false)
  })

  it('已过期的说 0，不报负数', () => {
    expect(
      daysOf('workbuddy', {
        auth_index: 'a',
        auth_id: 'wb-1.json',
        expires_at: '2026-12-01T00:00:00Z',
      }),
    ).toBe(0)
    expect(daysOf('loomy', { auth_index: 'a', file: 'x', days_left: -3 })).toBe(0)
  })

  it('认不出的值不编数：null / 空串 / 乱码日期一律 undefined', () => {
    expect(daysOf('loomy', { auth_index: 'a', file: 'x', days_left: null })).toBeUndefined()
    expect(daysOf('workbuddy', { auth_index: 'a', auth_id: 'x', expires_at: '' })).toBeUndefined()
    expect(
      daysOf('workbuddy', { auth_index: 'a', auth_id: 'x', expires_at: 'tomorrow-ish' }),
    ).toBeUndefined()
  })
})
