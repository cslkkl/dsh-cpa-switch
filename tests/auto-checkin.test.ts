/**
 * 自动签到开关的读写契约。
 *
 * Loomy 的开关字段是 `auto_checkin`，写接口是 `POST /loomy/settings`；
 * WorkBuddy 与 MiniMax 仍是 PATCH。写方法不统一这件事没有任何编译期信号，
 * 所以在这里逐条钉住：写对路径、写对方法、写对字段、回读值说了算。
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

describe('其余渠道的自动签到写方法保持不变', () => {
  const cases: readonly {
    channel: string
    readFrom: string
    write: string
    field: string
  }[] = [
    {
      channel: 'workbuddy',
      readFrom: '/v0/management/plugins/workbuddy/accounts',
      write: '/v0/management/plugins/workbuddy/config',
      field: 'checkin_auto',
    },
    {
      channel: 'minimax-oauth',
      readFrom: '/v0/management/plugins/cpa-minimax-oauth/config',
      write: '/v0/management/plugins/cpa-minimax-oauth/config',
      field: 'auto-checkin',
    },
  ]

  for (const item of cases) {
    it(`${item.channel} 仍用 PATCH + ${item.field}`, async () => {
      const cpa = makeCpa()
      cpa.reply(item.readFrom, () => ({ [item.field]: false }))
      cpa.reply(item.write, () => ({ status: 'ok' }))

      const result = await opsFor(cpa.gateway).scheduling.setAutoCheckin(item.channel, false)
      expect(result.ok).toBe(true)
      const write = cpa.calls.find((call) => call.path === item.write)
      expect(write?.init?.method).toBe('PATCH')
      expect(JSON.parse(String(write?.init?.body))).toEqual({ [item.field]: false })
    })
  }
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
