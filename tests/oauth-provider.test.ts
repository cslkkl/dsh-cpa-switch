import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { loginConsolePathOf } from '../src/channels/registry.ts'
import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'

interface RecordedCall {
  readonly path: string
  readonly method: string
  readonly body?: string | undefined
}

function fakeGateway(
  seen: string[],
  options: {
    replies?: Record<string, unknown>
    invalidations?: string[]
    calls?: RecordedCall[]
  } = {},
): CpaGateway {
  return {
    async fetch(path: string, init?: CpaRequestInit): Promise<unknown> {
      seen.push(path)
      options.calls?.push({
        path,
        method: init?.method ?? 'GET',
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      })
      if (options.replies !== undefined && path in options.replies) return options.replies[path]
      return {
        status: 'ok',
        state: 'oauth-state',
        url: 'https://account.minimax.cn/oauth-authorize?client_id=test',
      }
    },
    invalidateChannel(channel: string): void {
      options.invalidations?.push(channel)
    },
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

  it('标准 OAuth 的进度与取消仍走 v8', async () => {
    const seen: string[] = []
    const ops = opsFor(
      fakeGateway(seen, {
        replies: {
          '/v8/management/oauth/auth-url?provider=workbuddy': {
            url: 'https://example.test/authorize',
            state: 'standard-state',
          },
          '/v8/management/oauth/status?state=standard-state': { status: 'wait' },
          '/v8/management/oauth/session?state=standard-state': { cancelled: true },
        },
      }),
    )
    await ops.oauth.start('workbuddy')
    expect(await ops.oauth.status('standard-state')).toMatchObject({ ok: true, status: 'wait' })
    expect(await ops.oauth.cancel('standard-state')).toEqual({ ok: true, cancelled: true })
    expect(seen).toEqual([
      '/v8/management/oauth/auth-url?provider=workbuddy',
      '/v8/management/oauth/status?state=standard-state',
      '/v8/management/oauth/session?state=standard-state',
    ])
  })

  it('未知渠道在发请求前就拒绝', async () => {
    const seen: string[] = []
    const result = await opsFor(fakeGateway(seen)).oauth.start('not-a-channel')
    expect(result).toEqual({ ok: false, error: 'unknown-provider' })
    expect(seen).toEqual([])
  })
})

describe('小浣熊的 freetier OAuth 流程', () => {
  const START_PATH = '/v0/management/freetier-auth-url?vendor=raccoon'
  const STATUS_PATH = '/v0/management/get-auth-status?state=raccoon-state'
  const CALLBACK_SUBMIT_PATH = '/v0/management/plugins/freetier/login/callback'
  const AUTH_URL = 'https://xiaohuanxiong.com/oauth/authorize?client_id=raccoon'

  function authorizeUrl(rawState: string): string {
    const url = new URL('https://xiaohuanxiong.com/code/authorize')
    url.searchParams.set('login_source', 'desktop')
    url.searchParams.set('appname', '办公小浣熊客户端')
    url.searchParams.set('desktop_callback', 'loopback')
    url.searchParams.set('redirect', 'http://127.0.0.1:37913/auth/callback')
    url.searchParams.set('state', rawState)
    return url.toString()
  }

  it('起授权与查进度走 freetier 的宿主接口，不打开控制台、不碰 v8', async () => {
    const seen: string[] = []
    const invalidations: string[] = []
    const ops = opsFor(
      fakeGateway(seen, {
        invalidations,
        replies: {
          [START_PATH]: { url: AUTH_URL, state: 'raccoon-state' },
          [STATUS_PATH]: { status: 'ok' },
        },
      }),
    )

    expect(await ops.oauth.start('raccoon')).toEqual({
      ok: true,
      state: 'raccoon-state',
      url: AUTH_URL,
    })
    expect(loginConsolePathOf('raccoon')).toBeUndefined()
    expect(await ops.oauth.status('raccoon-state')).toMatchObject({ ok: true, status: 'ok' })
    expect(seen).toEqual([START_PATH, STATUS_PATH])
    expect(invalidations).toEqual([''])
  })

  it('freetier 没有服务端取消接口：关闭弹窗只停止轮询，不发 DELETE', async () => {
    const seen: string[] = []
    const ops = opsFor(
      fakeGateway(seen, {
        replies: { [START_PATH]: { url: AUTH_URL, state: 'raccoon-state' } },
      }),
    )
    await ops.oauth.start('raccoon')
    expect(await ops.oauth.cancel('raccoon-state')).toEqual({ ok: true, cancelled: false })
    expect(seen).toEqual([START_PATH])
  })

  it('插件实例重建后，轮询与取消仍能凭 plugin 参数认出 freetier 流程', async () => {
    const seen: string[] = []
    // 没先调 start：模拟宿主因设置写入重建，内存登记已丢
    const ops = opsFor(fakeGateway(seen, { replies: { [STATUS_PATH]: { status: 'wait' } } }))
    expect(await ops.oauth.status('raccoon-state', 'raccoon')).toMatchObject({
      ok: true,
      status: 'wait',
    })
    expect(await ops.oauth.cancel('raccoon-state', 'raccoon')).toEqual({
      ok: true,
      cancelled: false,
    })
    expect(seen).toEqual([STATUS_PATH])
  })

  it('自定义流程缺 state 时明确失败，不留下无法轮询的会话', async () => {
    const seen: string[] = []
    const result = await opsFor(
      fakeGateway(seen, { replies: { [START_PATH]: { url: AUTH_URL } } }),
    ).oauth.start('raccoon')
    expect(result).toEqual({ ok: false, error: 'no-oauth-state' })
  })

  it('本机回调由面板代收再交 freetier 换票，避开 37913 的单例旧监听', async () => {
    const rawState = 'a'.repeat(64)
    const state = `raccoon_${rawState}`
    const seen: string[] = []
    const invalidations: string[] = []
    const calls: RecordedCall[] = []
    const ops = opsFor(
      fakeGateway(seen, {
        invalidations,
        calls,
        replies: {
          [START_PATH]: { url: authorizeUrl(rawState), state },
          [CALLBACK_SUBMIT_PATH]: {
            ok: true,
            status: 'ok',
            message: '账号已保存',
            auth_id: 'raccoon-u1.json',
          },
        },
      }),
    )

    const started = await ops.oauth.start('raccoon')
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('start failed')
    expect(String(started.state)).toBe(state)
    const authUrl = new URL(String(started.url))
    expect(authUrl.searchParams.get('state')).toBe(rawState)
    const redirect = authUrl.searchParams.get('redirect') ?? ''
    const callbackUrl = new URL(redirect)
    expect(callbackUrl.hostname).toBe('127.0.0.1')
    expect(callbackUrl.pathname).toBe('/auth/callback')
    expect(callbackUrl.port).not.toBe('')
    expect(callbackUrl.port).not.toBe('37913')

    // 本地先校验 state：不匹配不换票、不关闭监听
    const bad = await fetch(`${redirect}?code=test-code&state=wrong`)
    expect(bad.status).toBe(400)
    expect(await bad.text()).toContain('state 校验失败')
    expect(calls.filter((call) => call.path === CALLBACK_SUBMIT_PATH)).toHaveLength(0)

    const callbackLink = `${redirect}?code=test-code&state=${rawState}`
    const good = await fetch(callbackLink)
    expect(good.status).toBe(200)
    expect(await good.text()).toContain('授权成功')

    const submit = calls.filter((call) => call.path === CALLBACK_SUBMIT_PATH)
    expect(submit).toHaveLength(1)
    expect(submit[0]).toMatchObject({ method: 'POST' })
    expect(JSON.parse(submit[0]?.body ?? '{}')).toEqual({ state, url: callbackLink })

    // 回调已换票：轮询直接读结果表，不再打 get-auth-status
    expect(await ops.oauth.status(state)).toMatchObject({ ok: true, status: 'ok' })
    expect(seen).not.toContain(`/v0/management/get-auth-status?state=${state}`)
    expect(invalidations).toContain('')
  })

  it('回调换票失败时，回调页与状态轮询都报出失败原因', async () => {
    const rawState = 'b'.repeat(64)
    const state = `raccoon_${rawState}`
    const calls: RecordedCall[] = []
    const ops = opsFor(
      fakeGateway([], {
        calls,
        replies: {
          [START_PATH]: { url: authorizeUrl(rawState), state },
          [CALLBACK_SUBMIT_PATH]: {
            ok: false,
            status: 'error',
            message: '授权码已失效或不存在，请重新发起登录',
          },
        },
      }),
    )
    const started = await ops.oauth.start('raccoon')
    if (!started.ok) throw new Error('start failed')
    const redirect = new URL(String(started.url)).searchParams.get('redirect') ?? ''
    const page = await fetch(`${redirect}?code=stale-code&state=${rawState}`)
    expect(page.status).toBe(400)
    expect(await page.text()).toContain('授权码已失效或不存在')
    expect(await ops.oauth.status(state)).toMatchObject({
      ok: true,
      status: 'error',
      raw: { message: '授权码已失效或不存在，请重新发起登录' },
    })
    expect(calls.filter((call) => call.path === CALLBACK_SUBMIT_PATH)).toHaveLength(1)
  })
})

describe('客户端登录入口', () => {
  const pluginPanel = readFileSync(
    new URL('../src/client/PluginPanel.tsx', import.meta.url),
    'utf8',
  )
  const accountLogin = readFileSync(
    new URL('../src/client/use-account-login.ts', import.meta.url),
    'utf8',
  )

  it('点「添加账号」/「重新登录」就直接起标准 OAuth 会话，不再停在「开始登录」', () => {
    expect(pluginPanel).toMatch(/accountLogin\.open\('add'\)\s*\n\s*void accountLogin\.start\(\)/u)
    expect(pluginPanel).toMatch(
      /accountLogin\.open\('relogin'\)\s*\n\s*void accountLogin\.start\(\)/u,
    )
  })

  it('进度轮询与取消都带上 plugin，宿主重建后仍能认出小浣熊的自定义流程', () => {
    expect(accountLogin).toContain("paths.authStatus(authState ?? '', plugin)")
    expect(accountLogin).toContain('authCancel(current.state, plugin)')
  })
})
