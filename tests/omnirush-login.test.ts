import { describe, expect, it } from 'vitest'

import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { createLoginOps } from '../src/ops/login.ts'

describe('OmniRush 原生设备码登录', () => {
  it('页面 token 与 device_code 留在宿主，只把 user_code 交给弹窗', async () => {
    const seen: { path: string; headers?: Record<string, string> }[] = []
    let invalidated = ''
    let changed = 0
    const gateway = {
      async fetch(path: string, init?: CpaRequestInit) {
        seen.push({
          path,
          ...(init?.headers === undefined
            ? {}
            : { headers: init.headers as Record<string, string> }),
        })
        if (path.includes('/dashboard')) {
          return { raw: '<meta name="cpa-freetier-token" content="page-token">' }
        }
        if (path.endsWith('/start')) {
          return {
            device_code: 'hidden-device-code',
            user_code: 'ABCD-EFGH',
            verification_uri_complete: 'https://omnirush.ai/device?code=ABCD-EFGH',
            interval: 5,
          }
        }
        return { status: 'approved', email: 'user@example.com' }
      },
      invalidateChannel(plugin: string) {
        invalidated = plugin
      },
      async requireReady() {
        return undefined
      },
    } as unknown as CpaGateway
    const ops = createLoginOps({
      gateway,
      onAccountsChanged: () => {
        changed += 1
      },
    })
    const started = await ops.omnirushStart()
    expect(started).toMatchObject({
      ok: true,
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://omnirush.ai/device?code=ABCD-EFGH',
    })
    expect(JSON.stringify(started)).not.toContain('hidden-device-code')
    expect(seen.some((call) => call.headers?.['X-Cpa-Freetier-Token'] === 'page-token')).toBe(true)
    const state = String((started as { state?: unknown }).state)
    const polled = await ops.omnirushPoll(state)
    expect(polled).toMatchObject({ ok: true, status: 'approved', email: 'user@example.com' })
    expect(invalidated).toBe('freetier-plugin')
    expect(changed).toBe(1)
    expect(seen.at(-1)?.path).toContain('device_code=hidden-device-code')
    expect(await ops.omnirushPoll(state)).toEqual({ ok: true, status: 'expired' })
  })
})
