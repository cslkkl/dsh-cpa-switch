import { describe, expect, it } from 'vitest'

import { channelOf } from '../src/channels/registry.ts'
import { normalizeAccounts } from '../src/channels/normalize.ts'

describe('freetier 适配器', () => {
  it('声明了 credits 且余额走 POST /quotas', () => {
    const c = channelOf('freetier')
    expect(c?.capabilities.credits).toBe(true)
    expect(c?.creditsPath).toBe('/v0/management/plugins/freetier/quotas')
    expect(c?.creditsRequest).toEqual({ method: 'POST', body: '{"account_ids":[]}' })
  })

  it('parseCredits 只收 ok:true 的条目，失败的不编成 0', () => {
    const payload = {
      ok: true,
      results: [
        { auth_index: 'a', ok: true, remain: 30, total: 100 },
        { auth_index: 'b', ok: false, remain: 0, total: 0, message: '401' },
        { auth_index: 'c', ok: true, remain: 5, total: 0 },
      ],
    }
    const pay = {
      accounts: [
        { auth_index: 'a', auth_id: 'a.json', label: '甲' },
        { auth_index: 'b', auth_id: 'b.json', label: '乙' },
        { auth_index: 'c', auth_id: 'c.json', label: '丙' },
      ],
    }
    const out = normalizeAccounts('freetier', pay, payload)
    expect(out[0]?.credits?.remain).toBe(30)
    expect(out[0]?.credits?.used).toBe(70)
    expect(out[0]?.credits?.size).toBe(100)
    expect(out[1]?.credits).toBeNull() // 失败条目 → 额度读不到，不是 0
    expect(out[2]?.credits?.remain).toBe(5)
    expect(out[2]?.credits?.used).toBeUndefined()
    expect(out[2]?.credits?.size).toBeUndefined()
  })

  it('parseCredits 不把缺失 / null / 空的 remain 编成 0（额度保持未知）', () => {
    const payload = {
      ok: true,
      results: [
        { auth_index: 'a', ok: true, total: 100 },
        { auth_index: 'b', ok: true, remain: null, total: 100 },
        { auth_index: 'c', ok: true, remain: '', total: 100 },
        { auth_index: 'd', ok: true, remain: 'abc', total: 100 },
        { auth_index: 'e', ok: true, remain: '15', total: '100' },
      ],
    }
    const pay = {
      accounts: ['a', 'b', 'c', 'd', 'e'].map((id) => ({
        auth_index: id,
        auth_id: `${id}.json`,
        label: id,
      })),
    }
    const out = normalizeAccounts('freetier', pay, payload)
    for (const i of [0, 1, 2, 3]) expect(out[i]?.credits).toBeNull()
    expect(out[4]?.credits?.remain).toBe(15)
    expect(out[4]?.credits?.used).toBe(85)
    expect(out[4]?.credits?.size).toBe(100)
  })

  it('签到 / 任务的请求体用 account_ids（单号传 auth_index、全部传空数组）', () => {
    const body = channelOf('freetier')?.actionBody
    expect(body).toBeDefined()
    expect(JSON.parse(body!('checkin', undefined))).toEqual({ account_ids: [] })
    expect(JSON.parse(body!('checkin', ''))).toEqual({ account_ids: [] })
    expect(JSON.parse(body!('checkin', '45ae2dfed4479b92'))).toEqual({
      account_ids: ['45ae2dfed4479b92'],
    })
    expect(JSON.parse(body!('tasks', 'idx-1'))).toEqual({ account_ids: ['idx-1'] })
  })

  it('checkin_today 解析成签到状态', () => {
    const out = normalizeAccounts(
      'freetier',
      { accounts: [{ auth_index: 'x', auth_id: 'x.json', label: 'x', checkin_today: true }] },
      undefined,
    )
    expect(out[0]?.checkin?.checkedToday).toBe(true)
  })
})
