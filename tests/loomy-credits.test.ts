/**
 * Loomy 的额度读数：双池 + 「今日每日池已扣」。
 *
 * 钉住三件事，坏掉都**不报错**、只是数字不对：
 *
 * 1. `permanent` / `daily` 从 `/overview` 原样带出，缺字段**不编 0**；
 * 2. `usedToday` 来自**另一条**读（`/usage` 的 `today_daily`，上游积分流水），
 *    由 `ops/accounts` 并到该号的额度条目上；
 * 3. 那条附加读**失败时不许拖垮整份账号列表** —— 那格退回「没有这个数」。
 */

import { describe, expect, it } from 'vitest'
import type { CpaRequestInit } from '../src/cpa.ts'
import { channelOf } from '../src/channels/registry.ts'
import type { CreditEntry } from '../src/contracts/domain.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'

interface FetchCall {
  readonly path: string
}

/** 造一个只回固定响应的假通道；`failures` 里的路径抛错。 */
function makeCpa(
  replies: Readonly<Record<string, unknown>>,
  failures: readonly string[] = [],
): { gateway: CpaGateway; calls: FetchCall[] } {
  const calls: FetchCall[] = []
  const gateway = {
    async fetch(path: string, _init?: CpaRequestInit): Promise<unknown> {
      calls.push({ path })
      if (failures.includes(path)) throw new Error(`boom: ${path}`)
      return replies[path] ?? {}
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

const OVERVIEW = '/v0/management/loomy/overview'
const USAGE = '/v0/management/loomy/usage'
const ACTIVITIES = '/v0/management/loomy/activities'
const AUTH_FILES = '/v0/management/auth-files'

const overview = {
  accounts: [
    {
      auth_index: 'idx-1',
      file: 'loomy-3371.json',
      phone: '133****3371',
      state: 'ok',
      permanent: 25000,
      daily: 4315,
      available: 29315,
      points_at: 1,
    },
  ],
}

const usage = {
  items: [
    {
      auth_index: 'idx-1',
      phone: '133****3371',
      daily: 4315,
      today_daily: 685,
      paid_requests: 118,
    },
  ],
}

describe('Loomy 双池解析', () => {
  it('permanent / daily 原样带出', () => {
    const channel = channelOf('loomy')
    expect(channel).toBeDefined()
    const map = channel?.parseCredits(overview)
    const entry = map?.get('idx-1') as CreditEntry | undefined
    expect(entry?.remain).toBe(29315)
    expect(entry?.permanent).toBe(25000)
    expect(entry?.daily).toBe(4315)
    expect(entry?.used).toBeUndefined()
  })

  it('⚠️ 上游缺池字段时留 undefined，不编 0', () => {
    const map = channelOf('loomy')?.parseCredits({
      accounts: [{ auth_index: 'a', available: 100 }],
    })
    const entry = map?.get('a') as CreditEntry | undefined
    expect(entry?.remain).toBe(100)
    expect(entry?.permanent).toBeUndefined()
    expect(entry?.daily).toBeUndefined()
  })

  it('parseCreditsExtra 把 today_daily 折成 usedToday，非数值的条目跳过', () => {
    const parse = channelOf('loomy')?.parseCreditsExtra
    expect(parse).toBeDefined()
    const map = parse?.({
      items: [
        { auth_index: 'idx-1', today_daily: 685 },
        { auth_index: 'idx-2', today_daily: null },
        { auth_index: 'idx-3' },
      ],
    })
    expect(map?.get('idx-1')).toEqual({ usedToday: 685 })
    expect(map?.has('idx-2')).toBe(false)
    expect(map?.has('idx-3')).toBe(false)
  })
})

describe('账号列表并入「今日每日池已扣」', () => {
  const firstCredits = async (gateway: CpaGateway): Promise<CreditEntry | null | undefined> => {
    const result = await opsFor(gateway).accounts.list('loomy')
    expect(result.ok).toBe(true)
    const data = (result as { data?: { accounts?: { credits?: CreditEntry | null }[] } }).data
    return data?.accounts?.[0]?.credits
  }

  it('附加读成功时并到该号的额度条目上', async () => {
    const cpa = makeCpa({
      [OVERVIEW]: overview,
      [USAGE]: usage,
      [ACTIVITIES]: { auto_checkin: true },
      [AUTH_FILES]: { files: [] },
    })
    const credits = await firstCredits(cpa.gateway)
    expect(credits?.remain).toBe(29315)
    expect(credits?.permanent).toBe(25000)
    expect(credits?.daily).toBe(4315)
    expect(credits?.usedToday).toBe(685)
    expect(cpa.calls.some((call) => call.path === USAGE)).toBe(true)
  })

  it('⚠️ 附加读失败只丢那一格，账号列表照常返回', async () => {
    const cpa = makeCpa(
      {
        [OVERVIEW]: overview,
        [ACTIVITIES]: { auto_checkin: true },
        [AUTH_FILES]: { files: [] },
      },
      [USAGE],
    )
    const credits = await firstCredits(cpa.gateway)
    expect(credits?.remain).toBe(29315)
    expect(credits?.usedToday).toBeUndefined()
  })

  it('流水里没有这个号时不并（不拿别的号的数顶替）', async () => {
    const cpa = makeCpa({
      [OVERVIEW]: overview,
      [USAGE]: { items: [{ auth_index: 'other', today_daily: 99 }] },
      [ACTIVITIES]: { auto_checkin: true },
      [AUTH_FILES]: { files: [] },
    })
    const credits = await firstCredits(cpa.gateway)
    expect(credits?.usedToday).toBeUndefined()
  })

  it('没有附加接口的渠道（trae）不多打一次读', async () => {
    const cpa = makeCpa({
      '/v0/management/plugins/trae/accounts': {
        accounts: [{ auth_index: 't1', auth_id: 'trae-1.json', nickname: '甲', status: 'active' }],
      },
      '/v0/management/plugins/trae/credits': {
        results: [{ auth_index: 't1', credits_pool_remain: 100, credits_pool_known: true }],
      },
      [AUTH_FILES]: { files: [] },
    })
    const result = await opsFor(cpa.gateway).accounts.list('trae')
    expect(result.ok).toBe(true)
    expect(cpa.calls.map((call) => call.path)).not.toContain('/v0/management/loomy/usage')
  })
})
