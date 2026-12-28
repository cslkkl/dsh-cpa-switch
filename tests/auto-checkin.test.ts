/**
 * 自动签到开关的读写契约。
 *
 * 四个渠道的路径、字段、写方法都不统一：
 * - WorkBuddy：读 cpa-workbuddy settings 的嵌套 `config.auto_checkin_enabled`，写 PUT；
 * - Trae / MiniMax：PATCH `/config`（字段缺省时按默认开启）；
 * - Loomy：POST `/loomy/settings`。
 * 写方法不统一这件事没有任何编译期信号，所以在这里逐条钉住：
 * 写对路径、写对方法、写对字段、回读值说了算。
 */

import { describe, expect, it } from 'vitest'
import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'

type Reply = unknown | ((init?: CpaRequestInit) => unknown)

interface FetchCall {
  readonly path: string
  readonly init?: CpaRequestInit
}

function makeCpa(): {
  gateway: CpaGateway
  calls: FetchCall[]
  invalidations: string[]
  reply: (path: string, value: Reply) => void
} {
  const replies = new Map<string, Reply>()
  const calls: FetchCall[] = []
  const invalidations: string[] = []

  const gateway = {
    async fetch(path: string, init?: CpaRequestInit): Promise<unknown> {
      calls.push(init === undefined ? { path } : { path, init })
      const reply = replies.get(path)
      return typeof reply === 'function'
        ? (reply as (init?: CpaRequestInit) => unknown)(init)
        : (reply ?? {})
    },
    async read<T>(_key: string, produce: () => Promise<T>): Promise<T> {
      return await produce()
    },
    invalidateChannel(plugin: string): void {
      invalidations.push(plugin)
    },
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

  return {
    gateway,
    calls,
    invalidations,
    reply: (path, value) => {
      replies.set(path, value)
    },
  }
}

describe('Loomy 自动签到开关', () => {
  it('账号列表从 activities 读 auto_checkin，而不是默认成关闭', async () => {
    let auto = true
    const cpa = makeCpa()
    cpa.reply('/v0/management/loomy/overview', {
      accounts: [
        {
          auth_index: 'idx-loomy',
          file: 'loomy-3371.json',
          phone: '133****3371',
          state: 'ok',
          permanent: 5000,
          daily: 5000,
          available: 10000,
          points_at: 1,
        },
      ],
      settings: { checkin_off: false },
    })
    cpa.reply('/v0/management/loomy/activities', () => ({ auto_checkin: auto }))
    cpa.reply('/v0/management/auth-files', { files: [] })

    const ops = opsFor(cpa.gateway)
    const first = await ops.accounts.list('loomy')
    expect(first.ok).toBe(true)
    const firstData = (
      first as { data?: { autoCheckin?: unknown; accounts?: { credits?: { remain?: number } }[] } }
    ).data
    expect(firstData?.autoCheckin).toBe(true)
    expect(firstData?.accounts?.[0]?.credits?.remain).toBe(10000)

    auto = false
    const second = await ops.accounts.list('loomy')
    expect((second as { data?: { autoCheckin?: unknown } }).data?.autoCheckin).toBe(false)
  })

  it('写开关走 POST /loomy/settings + auto_checkin，并回读确认、作废缓存', async () => {
    let auto = true
    const cpa = makeCpa()
    cpa.reply('/v0/management/loomy/activities', () => ({ auto_checkin: auto }))
    cpa.reply('/v0/management/loomy/settings', (init: CpaRequestInit | undefined) => {
      const body = JSON.parse(String(init?.body)) as { auto_checkin?: boolean }
      auto = body.auto_checkin === true
      return { status: 'ok' }
    })

    const result = await opsFor(cpa.gateway).scheduling.setAutoCheckin('loomy', false)
    expect(result).toEqual({ ok: true, enabled: false })
    expect(cpa.invalidations).toEqual(['loomy'])

    const write = cpa.calls.find((call) => call.path === '/v0/management/loomy/settings')
    expect(write?.init?.method).toBe('POST')
    expect(JSON.parse(String(write?.init?.body))).toEqual({ auto_checkin: false })
  })
})

describe('WorkBuddy 自动签到开关', () => {
  const SETTINGS = '/v0/management/plugins/cpa-workbuddy/settings'

  it('读嵌套 config.auto_checkin_enabled，写 PUT settings，不再碰旧 workbuddy 插件', async () => {
    let auto = true
    const cpa = makeCpa()
    cpa.reply(SETTINGS, (init: CpaRequestInit | undefined) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { auto_checkin_enabled?: boolean }
        auto = body.auto_checkin_enabled === true
        return { status: 'ok' }
      }
      return { config: { auto_checkin_enabled: auto, auto_checkin_time: '09:00' } }
    })

    const ops = opsFor(cpa.gateway)
    expect(await ops.scheduling.getAutoCheckin('workbuddy')).toEqual({ ok: true, enabled: true })

    const off = await ops.scheduling.setAutoCheckin('workbuddy', false)
    expect(off).toEqual({ ok: true, enabled: false })
    expect(cpa.invalidations).toEqual(['workbuddy'])
    const write = cpa.calls.find((call) => call.path === SETTINGS && call.init?.method === 'PUT')
    expect(write?.init?.method).toBe('PUT')
    expect(JSON.parse(String(write?.init?.body))).toEqual({ auto_checkin_enabled: false })
    expect(cpa.calls.some((call) => call.path.includes('/plugins/workbuddy/'))).toBe(false)
  })

  it('账号列表也从 settings 嵌套字段带出 autoCheckin', async () => {
    const cpa = makeCpa()
    cpa.reply('/v0/management/plugins/cpa-workbuddy/dashboard', {
      accounts: [
        {
          auth_index: 'idx-wb',
          name: 'wb-1.json',
          label: 'WorkBuddy · 甲',
          status: 'active',
          disabled: false,
        },
      ],
    })
    cpa.reply('/v0/management/plugins/cpa-workbuddy/credits', {
      accounts: [
        {
          auth_index: 'idx-wb',
          quota: { remaining: 100, used: 20, total: 120 },
        },
      ],
    })
    cpa.reply('/v0/management/auth-files', { files: [] })
    cpa.reply(SETTINGS, { config: { auto_checkin_enabled: false } })

    const result = await opsFor(cpa.gateway).accounts.list('workbuddy')
    expect(result.ok).toBe(true)
    const data = (
      result as {
        data?: { autoCheckin?: unknown; accounts?: { credits?: { remain?: number } }[] }
      }
    ).data
    expect(data?.autoCheckin).toBe(false)
    expect(data?.accounts?.[0]?.credits?.remain).toBe(100)
  })
})

describe('Trae 自动签到开关', () => {
  const CONFIG = '/v0/management/plugins/trae/config'

  it('配置缺 checkin_auto 时默认开启；写 PATCH checkin_auto 并回读', async () => {
    let cfg: Record<string, unknown> = { enabled: true }
    const cpa = makeCpa()
    cpa.reply(CONFIG, (init: CpaRequestInit | undefined) => {
      if (init?.method === 'PATCH') {
        cfg = { ...cfg, ...(JSON.parse(String(init.body)) as Record<string, unknown>) }
        return { status: 'ok' }
      }
      return cfg
    })

    const ops = opsFor(cpa.gateway)
    expect(await ops.scheduling.getAutoCheckin('trae')).toEqual({ ok: true, enabled: true })

    const off = await ops.scheduling.setAutoCheckin('trae', false)
    expect(off).toEqual({ ok: true, enabled: false })
    const write = cpa.calls.find((call) => call.path === CONFIG && call.init?.method === 'PATCH')
    expect(write?.init?.method).toBe('PATCH')
    expect(JSON.parse(String(write?.init?.body))).toEqual({ checkin_auto: false })
    expect(await ops.scheduling.getAutoCheckin('trae')).toEqual({ ok: true, enabled: false })
  })

  it('账号列表在配置没有该键时也回传 autoCheckin=true', async () => {
    const cpa = makeCpa()
    cpa.reply('/v0/management/plugins/trae/accounts', {
      accounts: [
        {
          auth_index: 'idx-trae',
          auth_id: 'trae-1.json',
          nickname: 'Trae甲',
          status: 'active',
          disabled: false,
        },
      ],
    })
    cpa.reply('/v0/management/plugins/trae/credits', {
      results: [
        {
          auth_index: 'idx-trae',
          credits_pool_remain: 100,
          credits_pool_known: true,
          checked_in: true,
        },
      ],
    })
    cpa.reply('/v0/management/auth-files', { files: [] })
    cpa.reply(CONFIG, { enabled: true })

    const result = await opsFor(cpa.gateway).accounts.list('trae')
    expect(result.ok).toBe(true)
    const data = (
      result as {
        data?: { autoCheckin?: unknown; accounts?: { credits?: { remain?: number } }[] }
      }
    ).data
    expect(data?.autoCheckin).toBe(true)
    expect(data?.accounts?.[0]?.credits?.remain).toBe(100)
  })
})

describe('MiniMax 自动签到开关仍用 PATCH + auto-checkin', () => {
  const CONFIG = '/v0/management/plugins/cpa-minimax-oauth/config'

  it('写 PATCH config 并回读；关闭后 enabled=false', async () => {
    let cfg: Record<string, unknown> = { 'auto-checkin': true, enabled: true }
    const cpa = makeCpa()
    cpa.reply(CONFIG, (init: CpaRequestInit | undefined) => {
      if (init?.method === 'PATCH') {
        cfg = { ...cfg, ...(JSON.parse(String(init.body)) as Record<string, unknown>) }
        return { status: 'ok' }
      }
      return cfg
    })

    const result = await opsFor(cpa.gateway).scheduling.setAutoCheckin('minimax-oauth', false)
    expect(result).toEqual({ ok: true, enabled: false })
    const write = cpa.calls.find((call) => call.path === CONFIG && call.init?.method === 'PATCH')
    expect(write?.init?.method).toBe('PATCH')
    expect(JSON.parse(String(write?.init?.body))).toEqual({ 'auto-checkin': false })
  })
})

describe('MiniMax 账号列表仍从插件 config 读自动签到与逐账号额度', () => {
  it('auto-checkin=true 且 quota 响应解析出 400 积分', async () => {
    const cpa = makeCpa()
    const authFiles = {
      files: [
        {
          name: 'minimax-1.json',
          provider: 'minimax',
          type: 'minimax',
          auth_index: 'idx-minimax',
          disabled: false,
          status: 'active',
        },
      ],
    }
    cpa.reply('/v0/management/auth-files', authFiles)
    cpa.reply('/v0/management/plugins/cpa-minimax-oauth/config', {
      'auto-checkin': true,
      'checkin-time': '00:00',
      enabled: true,
    })
    cpa.reply('/v0/management/plugins/cpa-minimax-oauth/quota?auth_index=idx-minimax', {
      groups: [{ buckets: [{ description: '400 积分，最近到期 2027-01-27 00:00' }] }],
    })

    const result = await opsFor(cpa.gateway).accounts.list('minimax-oauth')
    expect(result.ok).toBe(true)
    const data = (
      result as {
        data?: { autoCheckin?: unknown; accounts?: { credits?: { remain?: number } }[] }
      }
    ).data
    expect(data?.autoCheckin).toBe(true)
    expect(data?.accounts?.[0]?.credits?.remain).toBe(400)
  })
})
