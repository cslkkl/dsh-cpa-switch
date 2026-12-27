import { describe, expect, it } from 'vitest'

import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { createLoginOps } from '../src/ops/login.ts'

function fixture(now = 1_000) {
  const calls: { path: string; body?: string }[] = []
  const invalidated: string[] = []
  let changed = 0
  const gateway = {
    async fetch(path: string, init?: CpaRequestInit) {
      calls.push({ path, ...(typeof init?.body === 'string' ? { body: init.body } : {}) })
      if (path.endsWith('/send-code')) return { msgid: 'secret-msgid', phone: '13800138000' }
      return { saved: 'loomy-1.json', phone: '138****8000', auto_renew: true }
    },
    invalidateChannel(plugin: string) {
      invalidated.push(plugin)
    },
    async requireReady() {
      return undefined
    },
  } as unknown as CpaGateway
  const ops = createLoginOps({
    gateway,
    now: () => now,
    onAccountsChanged: () => {
      changed += 1
    },
  })
  return { ops, calls, invalidated, changed: () => changed }
}

describe('Loomy 原生登录', () => {
  it('发送短信只回 flowId 与脱敏手机号，msgid 留在宿主', async () => {
    const f = fixture()
    const sent = await f.ops.loomySendCode('13800138000')
    expect(sent).toMatchObject({ ok: true, phone: '138****8000' })
    expect(JSON.stringify(sent)).not.toContain('secret-msgid')
    expect(f.calls[0]?.body).toBe('{"phone":"13800138000"}')

    const result = await f.ops.loomySms(String((sent as { flowId?: unknown }).flowId), '123456')
    expect(result).toMatchObject({ ok: true, saved: 'loomy-1.json', autoRenew: true })
    expect(JSON.parse(f.calls[1]?.body ?? '{}')).toEqual({
      phone: '13800138000',
      code: '123456',
      msgid: 'secret-msgid',
    })
    expect(f.invalidated).toEqual(['loomy'])
    expect(f.changed()).toBe(1)
  })

  it('flowId 是一次性的，过期后不能再用', async () => {
    const f = fixture()
    const sent = await f.ops.loomySendCode('13800138000')
    const flowId = String((sent as { flowId?: unknown }).flowId)
    await f.ops.loomySms(flowId, '123456')
    expect(await f.ops.loomySms(flowId, '654321')).toEqual({ ok: false, error: 'flow-expired' })
  })

  it('密码登录校验输入并转发 /loomy/add', async () => {
    const f = fixture()
    expect(await f.ops.loomyPassword('123', 'pw')).toEqual({ ok: false, error: 'bad-credentials' })
    expect(f.calls).toHaveLength(0)
    expect(await f.ops.loomyPassword('13800138000', 'pw')).toMatchObject({ ok: true })
    expect(f.calls[0]).toEqual({
      path: '/v0/management/loomy/add',
      body: '{"phone":"13800138000","password":"pw"}',
    })
  })
})
