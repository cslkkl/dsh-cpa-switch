/**
 * 小浣熊（raccoon）渠道的接线判据。
 *
 * 关键风险不是「能不能调」，而是**别把 freetier 里别的厂商算到小浣熊头上**：
 * freetier 所有厂商共用插件（auth-files 的 provider 不区分厂商），账号、模型、启用/删除/重登
 * 都必须按 vendor / 凭据名再筛一次。这里从注册表、账号归一化、启用/删除到
 * 模型路由逐层钉住这条归属链。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CHANNEL_IDS,
  authFileMatchesChannel,
  channelIdOfAuthFile,
  channelOf,
  dailyCreditsUrlOf,
} from '../src/channels/registry.ts'
import { normalizeAccounts } from '../src/channels/normalize.ts'
import { catalogCapsFromModels } from '../src/caps-overrides.ts'
import type { NormalizedAccount } from '../src/contracts/domain.ts'
import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { attachRouteRegistry } from '../src/route-registry.ts'
import type { RouteRegistryDeps, RouteRegistryHost } from '../src/route-registry.ts'
import { opsFor } from './ops-deps.ts'

const AUTH_FILES = '/v0/management/auth-files'
const STATUS_PATH = '/v0/management/plugins/freetier/status'
const QUOTAS_PATH = '/v0/management/plugins/freetier/quotas'

interface Call {
  readonly path: string
  readonly method: string
  readonly body?: string | undefined
}

/** 静态回复的假通道；记录调用，供断言请求体与路径。 */
function staticCpa(replies: Readonly<Record<string, unknown>>): {
  gateway: CpaGateway
  calls: Call[]
} {
  const calls: Call[] = []
  const gateway = {
    async fetch(path: string, init?: CpaRequestInit): Promise<unknown> {
      calls.push({
        path,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      if (!(path in replies)) throw new Error(`unexpected path: ${path}`)
      return replies[path]
    },
    async read<T>(_key: string, produce: () => Promise<T>): Promise<T> {
      return await produce()
    },
    invalidateChannel(): void {},
    async requireRunning(): Promise<undefined> {
      return undefined
    },
    async requireReady(): Promise<undefined> {
      return undefined
    },
    hasAdminKey: (): boolean => true,
    cacheStats: (): { hits: number; misses: number } => ({ hits: 0, misses: 0 }),
    port: 8317,
  } as unknown as CpaGateway
  return { gateway, calls }
}

interface MutableFile {
  name: string
  provider: string
  auth_index: string
  disabled: boolean
  note?: string
}

/** 凭据表可变的假通道：PATCH 改内存、DELETE 真移除，回读才能看到真实状态。 */
function mutableCpa(initial: readonly MutableFile[]): {
  gateway: CpaGateway
  calls: Call[]
  files: () => MutableFile[]
} {
  let files = initial.map((file) => ({ ...file }))
  const calls: Call[] = []
  const gateway = {
    async fetch(path: string, init?: CpaRequestInit): Promise<unknown> {
      const method = init?.method ?? 'GET'
      calls.push({ path, method, body: typeof init?.body === 'string' ? init.body : undefined })
      if (path === AUTH_FILES && method === 'GET') return { files: files.map((f) => ({ ...f })) }
      if (path === '/v0/management/auth-files/status' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          name?: unknown
          disabled?: unknown
        }
        files = files.map((file) =>
          file.name === body.name ? { ...file, disabled: body.disabled === true } : file,
        )
        return { status: 'ok' }
      }
      if (path.startsWith(`${AUTH_FILES}?name=`) && method === 'DELETE') {
        const name = decodeURIComponent(path.slice(path.indexOf('name=') + 5))
        files = files.filter((file) => file.name !== name)
        return { status: 'ok' }
      }
      return {}
    },
    async read<T>(_key: string, produce: () => Promise<T>): Promise<T> {
      return await produce()
    },
    invalidateChannel(): void {},
    async requireRunning(): Promise<undefined> {
      return undefined
    },
    async requireReady(): Promise<undefined> {
      return undefined
    },
    hasAdminKey: (): boolean => true,
    cacheStats: (): { hits: number; misses: number } => ({ hits: 0, misses: 0 }),
    port: 8317,
  } as unknown as CpaGateway
  return { gateway, calls, files: () => files }
}

describe('注册表：小浣熊是追加的第五个托管渠道', () => {
  it('排在末尾，避免挪动已有页签/模型分组的位置', () => {
    expect(CHANNEL_IDS.at(-1)).toBe('raccoon')
  })

  it('走 freetier 的接口，不打开控制台、不声明签到/一键任务（避免跨厂商动作与误导）', () => {
    const raccoon = channelOf('raccoon')
    expect(raccoon?.label).toBe('商汤小浣熊')
    expect(raccoon?.loginConsolePath).toBeUndefined()
    expect(raccoon?.oauthFlow).toEqual({
      startPath: '/v0/management/freetier-auth-url?vendor=raccoon',
      statusPath: '/v0/management/get-auth-status?state={state}',
      callbackSubmitPath: '/v0/management/plugins/freetier/login/callback',
    })
    expect(raccoon?.providerAliases).toEqual(['freetier', 'freehub'])
    expect(raccoon?.accountsPath).toBe(STATUS_PATH)
    expect(raccoon?.creditsPath).toBe(QUOTAS_PATH)
    expect(raccoon?.configPath).toBe('/v0/management/plugins/freetier/config')
    expect(raccoon?.quotaNotice).toBe('raccoon')
    expect(raccoon?.dailyCreditsUrl).toBe('https://www.xiaohuanxiong.com/work')
    expect(raccoon?.modelCapsPath).toBe('/v0/management/plugins/freetier/models')
    expect(raccoon?.actions).toEqual({})
    expect(raccoon?.capabilities).toMatchObject({
      credits: true,
      checkin: false,
      tasks: false,
      autoCheckin: false,
      login: true,
      modelProbe: false,
    })
  })

  it('⚠️ 不提供批量模型探测（2026-12-29 并发点名 10 个模型被 429 / 200109）', () => {
    expect(channelOf('raccoon')?.capabilities.modelProbe).toBe(false)
    for (const id of CHANNEL_IDS.filter((channel) => channel !== 'raccoon')) {
      expect(channelOf(id)?.capabilities.modelProbe, id).toBe(true)
    }
  })

  it('模型能力目录只取小浣熊：上下文窗口/输出上限/图像能力从 freetier /models 解析', () => {
    const raccoon = channelOf('raccoon')
    const entries = catalogCapsFromModels(
      [
        {
          id: 'sn-deepseek-v4-1-flash-1214',
          vendor_id: 'raccoon',
          context_length: 512000,
          max_output_tokens: 100000,
          supports_images: true,
        },
        { id: 'sn-sensenova-6-8-flash-lite', vendor_id: 'raccoon', context_length: 262144 },
        { id: 'traecn-glm-5.3', vendor_id: 'traecn', context_length: 512000 },
        { id: 'sn-bad-window', vendor_id: 'raccoon', context_length: 0 },
      ],
      raccoon?.modelCapsFilter,
    )
    expect(entries).toEqual([
      {
        id: 'sn-deepseek-v4-1-flash-1214',
        contextWindow: 512000,
        maxOutputTokens: 100000,
        supportsImages: true,
      },
      { id: 'sn-sensenova-6-8-flash-lite', contextWindow: 262144 },
    ])
  })

  it('面板只读宿主下发的 dailyCreditsUrl 渲染官方领取外链（URL 只在渠道 spec 里）', () => {
    expect(dailyCreditsUrlOf('raccoon')).toBe('https://www.xiaohuanxiong.com/work')
    expect(dailyCreditsUrlOf('workbuddy')).toBeUndefined()
    const panel = readFileSync(new URL('../src/client/PluginPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('meta.dailyCreditsUrl')
    expect(panel).toContain("t('claimDailyOfficial')")
    expect(panel).toContain("t('claimDailyOfficialHint')")
    expect(panel).not.toContain('xiaohuanxiong.com')
    expect(panel).toMatch(/href=\{meta\.dailyCreditsUrl\}[\s\S]{0,180}target="_blank"/u)
  })
})

describe('auth-files 归属：聚合插件按凭据名分厂商', () => {
  it('freetier 下只认小浣熊文件，其它厂商的文件不归小浣熊', () => {
    expect(channelIdOfAuthFile({ provider: 'freetier', name: 'raccoon-u1.json' })).toBe('raccoon')
    expect(channelIdOfAuthFile({ provider: 'freetier', name: 'xiaohuanxiong-u2.json' })).toBe(
      'raccoon',
    )
    expect(channelIdOfAuthFile({ provider: 'freetier', name: 'traecn-u1.json' })).toBeUndefined()
    expect(
      channelIdOfAuthFile({ provider: 'freetier', name: 'workbuddycn-u1.json' }),
    ).toBeUndefined()
    expect(channelIdOfAuthFile({ provider: 'freetier', name: 'qodercn-u1.json' })).toBeUndefined()
    // freetier 自己的状态文件不是凭据
    expect(
      channelIdOfAuthFile({ provider: 'unknown', name: 'freetier\\state.json' }),
    ).toBeUndefined()
    expect(
      channelIdOfAuthFile({ provider: 'cpa-freetier-plugin', name: 'cpa-freetier-plugin.json' }),
    ).toBeUndefined()
  })

  it('实测 auth-files 形状：真实小浣熊账号 provider 是 freehub（不是 freetier），仍按文件名/ vendor 认领', () => {
    // 2026-12-29 真机：真实 OAuth 落盘的 raccoon-8904527.json 在 /auth-files 里
    // provider/type 都是 freehub（旧 free-model-hub 的键），没有 vendor 字段。
    expect(channelIdOfAuthFile({ provider: 'freehub', name: 'raccoon-8904527.json' })).toBe(
      'raccoon',
    )
    expect(channelIdOfAuthFile({ provider: 'freehub', name: 'xiaohuanxiong-u2.json' })).toBe(
      'raccoon',
    )
    expect(
      channelIdOfAuthFile({ provider: 'freehub', name: 'user-w-x.json', vendor: 'raccoon' }),
    ).toBe('raccoon')
    // 同为 freehub provider 的旧 free-model-hub 账号不是小浣熊
    expect(channelIdOfAuthFile({ provider: 'freehub', name: 'kilo-free.json' })).toBeUndefined()
    expect(
      channelIdOfAuthFile({ provider: 'freehub', name: 'opencodezen-free.json' }),
    ).toBeUndefined()
  })

  it('其它渠道的归属不受影响（MiniMax 仍按 provider 别名认领）', () => {
    expect(channelIdOfAuthFile({ provider: 'minimax', name: 'minimax-abc.json' })).toBe(
      'minimax-oauth',
    )
    expect(channelIdOfAuthFile({ provider: 'workbuddy', name: 'workbuddy.json' })).toBe('workbuddy')
    expect(channelIdOfAuthFile({ provider: 'loomy', name: 'loomy-1.json' })).toBe('loomy')
  })

  it('authFileMatchesChannel 对聚合渠道只按文件筛，对其它渠道保留 accountFilter', () => {
    expect(authFileMatchesChannel('raccoon', { name: 'raccoon-u1.json' })).toBe(true)
    expect(authFileMatchesChannel('raccoon', { name: 'traecn-u1.json' })).toBe(false)
    expect(authFileMatchesChannel('minimax-oauth', { provider: 'minimax-code' })).toBe(true)
    expect(authFileMatchesChannel('minimax-oauth', { provider: 'freetier' })).toBe(false)
    expect(authFileMatchesChannel('nope', { name: 'raccoon-u1.json' })).toBe(false)
  })
})

describe('账号归一化：只留 vendor_id=raccoon，额度只认小浣熊结果', () => {
  const statusPayload = {
    accounts: [
      {
        auth_index: '1',
        auth_id: 'raccoon-u1.json',
        label: '小浣熊甲',
        vendor_id: 'raccoon',
        status: 'active',
        checkin_today: false,
      },
      {
        auth_index: '2',
        auth_id: 'raccoon-u2.json',
        label: '小浣熊乙',
        vendor_id: 'raccoon',
        disabled: true,
      },
      {
        auth_index: '3',
        auth_id: 'traecn-u3.json',
        label: 'Trae 乙',
        vendor_id: 'traecn',
        status: 'active',
      },
    ],
  }
  const quotasPayload = {
    results: [
      // 小浣熊只报余额：total=0、has_total=false → 不编已用/总额
      { auth_index: '1', vendor_id: 'raccoon', ok: true, remain: 1200, total: 0, has_total: false },
      // 万一上游报了总额，才带上已用/总额
      { auth_index: '2', vendor_id: 'raccoon', ok: true, remain: 50, total: 100, has_total: true },
      // 同插件其它厂商的结果不能被小浣熊误用
      { auth_index: '3', vendor_id: 'traecn', ok: true, remain: 999 },
      // 查询失败 → 余额未知
      { auth_index: '4', vendor_id: 'raccoon', ok: false, remain: 0 },
      // 缺 remain → 余额未知，不编 0
      { auth_index: '5', vendor_id: 'raccoon', ok: true },
      // 无限量原样透传
      { auth_index: '6', vendor_id: 'raccoon', ok: true, unlimited: true, remain: 0 },
    ],
  }

  const accounts = normalizeAccounts('raccoon', statusPayload, quotasPayload)
  const byIndex = new Map(accounts.map((account) => [account.authIndex, account]))

  it('只保留 raccoon 账号；昵称取上游 label，不用 vendor 名当昵称', () => {
    expect(accounts.map((a) => a.authIndex)).toEqual(['1', '2'])
    expect(byIndex.get('1')?.nickname).toBe('小浣熊甲')
    expect(byIndex.get('2')?.nickname).toBe('小浣熊乙')
    expect(byIndex.get('2')?.disabled).toBe(true)
  })

  it('余额：只认 vendor_id=raccoon；total 未确认/缺失不编 used/size；失败或缺 remain 为 null', () => {
    expect(byIndex.get('1')?.credits).toEqual({
      remain: 1200,
      packages: [],
    })
    expect(byIndex.get('2')?.credits).toMatchObject({
      remain: 50,
      used: 50,
      size: 100,
      packages: [],
    })
    // 只有两个账号进了归一化，其它 vendor 的 999 不会出现
    expect(accounts.some((a) => a.credits?.remain === 999)).toBe(false)
  })

  it('失败的/缺余额的账号 credits 为 null（不编 0）；无限量标记透传', () => {
    const extra = normalizeAccounts(
      'raccoon',
      {
        accounts: [
          { auth_index: '4', auth_id: 'raccoon-u4.json', vendor_id: 'raccoon' },
          { auth_index: '5', auth_id: 'raccoon-u5.json', vendor_id: 'raccoon' },
          { auth_index: '6', auth_id: 'raccoon-u6.json', vendor_id: 'raccoon' },
        ],
      },
      quotasPayload,
    )
    expect(extra.map((a) => a.credits)).toEqual([
      null,
      null,
      { remain: 0, unlimited: true, packages: [] },
    ])
  })

  it('没有每日签到信号：parseCheckin 恒为 undefined，不伪造签到状态', () => {
    for (const account of accounts) expect(account.checkin).toBeUndefined()
  })

  it('真实 freetier 形状：auth_id 不带 .json，归一化为凭据文件名（重登/意图/优先级都按文件名关联）', () => {
    const real = normalizeAccounts(
      'raccoon',
      {
        accounts: [
          {
            auth_index: '9',
            auth_id: 'raccoon-8904527',
            file_id: 'raccoon-8904527',
            label: '用户甲',
            vendor_id: 'raccoon',
            status: 'active',
          },
        ],
      },
      { results: [{ auth_index: '9', vendor_id: 'raccoon', ok: true, remain: 3917 }] },
    )
    expect(real[0]?.authId).toBe('raccoon-8904527.json')
    expect(real[0]?.nickname).toBe('用户甲')
    expect(real[0]?.credits?.remain).toBe(3917)
    // 已带 .json 的不重复追加
    expect(accounts[0]?.authId).toBe('raccoon-u1.json')
  })
})

describe('账号读路径：relogin 只按小浣熊凭据的 note 匹配', () => {
  it('小浣熊文件被判死才给账号标 needsRelogin；同插件其它厂商的 note 不影响小浣熊', async () => {
    const cpa = staticCpa({
      [STATUS_PATH]: {
        accounts: [
          { auth_index: '1', auth_id: 'raccoon-u1', vendor_id: 'raccoon', label: '甲' },
          { auth_index: '2', auth_id: 'raccoon-u2', vendor_id: 'raccoon', label: '乙' },
          { auth_index: '3', auth_id: 'traecn-u3.json', vendor_id: 'traecn', label: '丙' },
        ],
      },
      [QUOTAS_PATH]: {
        results: [
          { auth_index: '1', vendor_id: 'raccoon', ok: true, remain: 1200 },
          { auth_index: '2', vendor_id: 'raccoon', ok: true, remain: 50 },
        ],
      },
      [AUTH_FILES]: {
        files: [
          {
            name: 'raccoon-u1.json',
            provider: 'freehub',
            auth_index: '1',
            note: 'CN · Session dead (12153): re-login required',
          },
          // 只给 traecn 一个死号 note，不能影响小浣熊的账号
          {
            name: 'traecn-u3.json',
            provider: 'freetier',
            auth_index: '3',
            note: 'CN · Session dead (12153): re-login required',
          },
        ],
      },
    })
    const result = await opsFor(cpa.gateway).accounts.list('raccoon')
    expect(result.ok).toBe(true)
    const data = (result as { data?: { accounts?: NormalizedAccount[] } }).data
    const accounts = data?.accounts ?? []
    expect(accounts.map((a) => a.authIndex)).toEqual(['1', '2'])
    expect(accounts[0]?.needsRelogin).toBe(true)
    expect(accounts[1]?.needsRelogin).toBeUndefined()

    // 额度读请求按 freetier 的契约发 POST，且不带其它厂商账号
    const quotasCall = cpa.calls.find((call) => call.path === QUOTAS_PATH)
    expect(quotasCall).toMatchObject({ method: 'POST', body: '{"account_ids":[]}' })
  })

  it('优先级读取：auth_id 对到凭据文件名后，昵称用面板显示名而不是文件名', async () => {
    const cpa = staticCpa({
      [AUTH_FILES]: {
        files: [
          {
            name: 'raccoon-8904527.json',
            provider: 'freehub',
            auth_index: '65',
            priority: 0,
            disabled: false,
          },
          { name: 'traecn-u3.json', provider: 'freetier', auth_index: '3', priority: 0 },
        ],
      },
      [STATUS_PATH]: {
        accounts: [
          {
            auth_index: '65',
            auth_id: 'raccoon-8904527',
            file_id: 'raccoon-8904527',
            label: '用户甲',
            vendor_id: 'raccoon',
            status: 'active',
          },
        ],
      },
    })
    const result = await opsFor(cpa.gateway).enable.getPriority('raccoon')
    expect(result).toEqual({
      ok: true,
      items: [{ file: 'raccoon-8904527.json', nickname: '用户甲', priority: 0, disabled: false }],
    })
  })
})

describe('写路径归属：启用/删除只碰小浣熊凭据', () => {
  const initial: MutableFile[] = [
    { name: 'raccoon-u1.json', provider: 'freehub', auth_index: '1', disabled: false },
    { name: 'traecn-u3.json', provider: 'freetier', auth_index: '3', disabled: false },
    { name: 'loomy-1.json', provider: 'loomy', auth_index: '4', disabled: false },
  ]

  it('setEnabled 用 auth_index 定位，但 PATCH 的必须是小浣熊文件', async () => {
    const cpa = mutableCpa(initial)
    const result = await opsFor(cpa.gateway).enable.setEnabled('raccoon', '1', false)
    expect(result.ok).toBe(true)
    const patches = cpa.calls.filter((call) => call.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(JSON.parse(patches[0]?.body ?? '{}')).toEqual({
      name: 'raccoon-u1.json',
      disabled: true,
    })
  })

  it('同插件其它厂商的 auth_index 不能定位到小浣熊（拒绝操作）', async () => {
    const cpa = mutableCpa(initial)
    const result = await opsFor(cpa.gateway).enable.setEnabled('raccoon', '3', false)
    expect(result).toEqual({ ok: false, error: 'auth-not-found' })
    expect(cpa.calls.filter((call) => call.method === 'PATCH')).toHaveLength(0)
  })

  it('remove 只删小浣熊文件；其它厂商的 auth_index 一律 auth-not-found 且不 DELETE', async () => {
    const cpa = mutableCpa(initial)
    const refused = await opsFor(cpa.gateway).remove.remove('raccoon', '3')
    expect(refused).toEqual({ ok: false, error: 'auth-not-found' })
    expect(cpa.calls.filter((call) => call.method === 'DELETE')).toHaveLength(0)

    const removed = await opsFor(cpa.gateway).remove.remove('raccoon', '1')
    expect(removed.ok).toBe(true)
    const deletes = cpa.calls.filter((call) => call.method === 'DELETE')
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.path).toBe(`${AUTH_FILES}?name=${encodeURIComponent('raccoon-u1.json')}`)
    expect(cpa.files().map((file) => file.name)).toEqual(['traecn-u3.json', 'loomy-1.json'])
  })
})

describe('模型路由：freetier 凭据按厂商归属，其它厂商不进小浣熊', () => {
  let home = ''
  let previousHome: string | undefined

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'cpa-raccoon-route-'))
    previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
    writeFileSync(
      join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml'),
      'config-version: 8\noauth:\n    auth-dir: "auth"\n',
      'utf8',
    )
  })

  afterEach(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  })

  it('只查小浣熊凭据的模型；同插件其它厂商的模型不出现，只生成 cpa-raccoon 分组', async () => {
    const files = [
      { name: 'raccoon-u1.json', provider: 'freehub' },
      { name: 'traecn-u2.json', provider: 'freetier' },
    ]
    const models: Record<string, string[]> = {
      'raccoon-u1.json': ['raccoon-deepseek-v4.1-flash'],
      'traecn-u2.json': ['traecn-glm-5.3'],
    }
    const catalog = ['raccoon-deepseek-v4.1-flash', 'traecn-glm-5.3']
    const requested: string[] = []
    const gateway = {
      port: 8317,
      async fetch(path: string): Promise<unknown> {
        requested.push(path)
        if (path === AUTH_FILES) return { files }
        if (path.startsWith('/v0/management/auth-files/models?name=')) {
          const name = decodeURIComponent(path.slice(path.indexOf('name=') + 5))
          return { models: models[name] ?? [] }
        }
        if (path === '/v1/models') return { data: catalog.map((id) => ({ id })) }
        if (path === '/v0/management/plugins/freetier/models') {
          return {
            models: [
              {
                id: 'raccoon-deepseek-v4.1-flash',
                vendor_id: 'raccoon',
                context_length: 512000,
                max_output_tokens: 100000,
                supports_images: true,
              },
              {
                id: 'traecn-glm-5.3',
                vendor_id: 'traecn',
                context_length: 512000,
              },
            ],
          }
        }
        throw new Error(`unexpected path: ${path}`)
      },
    } as unknown as RouteRegistryDeps['gateway']

    const pushed: Record<string, unknown>[] = []
    const entry: {
      options: { name: string; config: unknown }
      fiber: object
      update: (next: { config?: unknown }) => Promise<void>
    } = {
      options: {
        name: '@deepseek-ai/dsh-llm-pi-ai',
        config: {
          providers: {
            cpa: { displayName: 'CPA Switch', apiKeyEnv: 'CPA_API_KEY', api: 'openai-completions' },
          },
        },
      },
      fiber: {},
      update: async (next: { config?: unknown }): Promise<void> => {
        entry.options = { name: '@deepseek-ai/dsh-llm-pi-ai', config: next.config }
        pushed.push(next.config as Record<string, unknown>)
      },
    }
    const host = {
      inject: (_deps: string[], callback: (scope: object) => void) => {
        callback({ loader: { entries: () => [entry] } })
      },
      on: () => () => {},
      logger: { info: () => {}, warn: () => {} },
    } as unknown as RouteRegistryHost
    const refresh = attachRouteRegistry(host, {
      gateway,
      runtime: {
        status: async () => ({ running: true, owned: false }),
      } as unknown as RouteRegistryDeps['runtime'],
      resolveApiKey: async () => 'test-key',
      adminKey: () => 'admin',
      logger: { info: () => {}, warn: () => {} },
    })

    const result = await refresh('boot')
    expect(result.ok).toBe(true)

    const providers = (pushed.at(-1)?.providers ?? {}) as Record<
      string,
      { models?: { id?: string; name?: string }[] }
    >
    expect(providers['cpa-raccoon']).toBeDefined()
    expect(providers['cpa-trae']).toBeUndefined()
    expect(providers['cpa-raccoon']?.models?.map((model) => model.id)).toEqual([
      'raccoon-deepseek-v4.1-flash',
    ])
    // 只问了小浣熊凭据的模型；traecn 的凭据连模型接口都不打
    expect(requested.some((path) => path.includes('traecn-u2.json'))).toBe(false)
    expect(
      requested.some((path) => path.includes('raccoon-u1.json') && path.includes('models')),
    ).toBe(true)

    // 目录带 context_length：后台补完运行时能力后，候选行/下一轮推送带上上下文窗口。
    await vi.waitFor(() => {
      expect(
        refresh.candidatesOf('raccoon').find((row) => row.bare === 'raccoon-deepseek-v4.1-flash')
          ?.contextWindow,
      ).toBe(512000)
    })
    const latest = (pushed.at(-1)?.providers ?? {}) as Record<
      string,
      { models?: { id?: string; contextWindow?: number; maxTokens?: number }[] }
    >
    expect(
      latest['cpa-raccoon']?.models?.find((model) => model.id === 'raccoon-deepseek-v4.1-flash'),
    ).toMatchObject({ contextWindow: 512000, maxTokens: 100000 })
  })
})
