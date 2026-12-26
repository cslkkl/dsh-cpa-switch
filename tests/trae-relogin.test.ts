import { describe, expect, it } from 'vitest'

import { normalizeAccounts } from '../src/channels/normalize.ts'

describe('Trae 登录态失效 → 需重新登录', () => {
  it('credits 的 results[] 里 error 含 session_dead / 401 → needsRelogin=true', () => {
    const payload = {
      provider: 'trae',
      results: [
        {
          auth_index: 'i-dead',
          error:
            'ent_usage: upstream session_dead (http 401): {"code":1001,"message":"not able to authenticate you"}（若 refresh 报 code 20101 则凭证链已被服务端轮换，需退出账号重新登录）',
          nickname: '用户74288669119',
          token_expired: true,
        },
        { auth_index: 'i-live', credits_pool_remain: 2400, credits_pool_known: true },
      ],
    }
    const out = normalizeAccounts(
      'trae',
      {
        results: [
          { auth_index: 'i-dead', auth_id: 'trae-dead.json', nickname: 'dead' },
          { auth_index: 'i-live', auth_id: 'trae-live.json', nickname: 'live' },
        ],
      },
      payload,
    )
    expect(out[0]?.needsRelogin).toBe(true)
    expect(out[1]?.needsRelogin).toBeUndefined()
    expect(out[1]?.credits?.remain).toBe(2400)
  })

  it('token_expired:true 也算（哪怕 error 文案换了个说法）', () => {
    const out = normalizeAccounts(
      'trae',
      { results: [{ auth_index: 'i1', auth_id: 't.json' }] },
      { results: [{ auth_index: 'i1', token_expired: true, error: 'some other wording' }] },
    )
    expect(out[0]?.needsRelogin).toBe(true)
  })

  it('20101 只在独立词边界命中：requestId 1201017 不算登录态失效', () => {
    const out = normalizeAccounts(
      'trae',
      { results: [{ auth_index: 'i1', auth_id: 't.json' }] },
      {
        results: [
          {
            auth_index: 'i1',
            credits_pool_remain: 100,
            error: 'HTTP 500; requestId 1201017; upstream busy',
          },
        ],
      },
    )
    expect(out[0]?.needsRelogin).toBeUndefined()
    expect(out[0]?.credits?.remain).toBe(100)
  })

  it('独立的 20101 仍判为需重新登录', () => {
    const out = normalizeAccounts(
      'trae',
      { results: [{ auth_index: 'i1', auth_id: 't.json' }] },
      { results: [{ auth_index: 'i1', error: 'refresh failed: code 20101' }] },
    )
    expect(out[0]?.needsRelogin).toBe(true)
  })
})
