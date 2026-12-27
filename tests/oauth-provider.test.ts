import { describe, expect, it } from 'vitest'

import { loginConsolePathOf } from '../src/channels/registry.ts'
import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'

function fakeGateway(seen: string[]): CpaGateway {
  return {
    async fetch(path: string, _init?: CpaRequestInit): Promise<unknown> {
      seen.push(path)
      return {
        status: 'ok',
        state: 'oauth-state',
        url: 'https://account.minimax.cn/oauth-authorize?client_id=test',
      }
    },
    invalidateChannel(): void {},
    async requireRunning(): Promise<undefined> {
      return undefined
    },
    async requireReady(): Promise<undefined> {
      return undefined
    },
    hasAdminKey: (): boolean => true,
    port: 8317,
  } as unknown as CpaGateway
}

describe('标准 OAuth 登录的 provider 映射', () => {
  it('MiniMax 用 minimax-code 起授权，不再打开 CPA 管理控制台', async () => {
    const seen: string[] = []
    const result = await opsFor(fakeGateway(seen)).oauth.start('minimax-oauth')

    expect(seen).toEqual(['/v8/management/oauth/auth-url?provider=minimax-code'])
    expect(result).toMatchObject({
      ok: true,
      state: 'oauth-state',
      url: 'https://account.minimax.cn/oauth-authorize?client_id=test',
    })
    expect(loginConsolePathOf('minimax-oauth')).toBeUndefined()
  })

  it('没有映射的渠道仍按渠道 id 起授权', async () => {
    const seen: string[] = []
    await opsFor(fakeGateway(seen)).oauth.start('workbuddy')
    expect(seen).toEqual(['/v8/management/oauth/auth-url?provider=workbuddy'])
  })

  it('未知渠道在发请求前就拒绝', async () => {
    const seen: string[] = []
    const result = await opsFor(fakeGateway(seen)).oauth.start('not-a-channel')
    expect(result).toEqual({ ok: false, error: 'unknown-provider' })
    expect(seen).toEqual([])
  })
})
