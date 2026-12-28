/**
 * 登录域：起一次渠道登录、查进度、取消。
 *
 * 默认走 CPA 的 **v8** OAuth 接口（注意是 `/v8/`，不是 `/v0/`）；渠道 spec 声明了
 * `oauthFlow` 时改走它自己的宿主管理接口（如复用 freetier 聚合插件的小浣熊）。
 * 授权完成的**那一刻**要做两件事，所以合并成一次判定：作废读缓存（账号列表变了）+
 * 通知宿主重推模型路由。放在这里而不是让前端记得调 —— 「完成」是轮询**观察**到的
 * 结果，前端并不知道 CPA 在哪个 tick 落了盘。
 *
 * ⚠️ 声明了 `oauthFlow.callbackSubmitPath` 的渠道，本插件会自己在临时本机端口接
 * 授权回调，再把 `{state, url}` 交给渠道插件的「粘贴回调」管理接口换票。原因：
 * freetier v0.1.86 的小浣熊回调监听是固定 37913 的单例，取消或失败后旧监听不释放，
 * 之后新登录的回调都会被它按旧 state 校验，报「登录回调 state 校验失败」。
 *
 * @module dsh-cpa-switch/ops/oauth
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { channelOf } from '../channels/registry.ts'
import type { OauthFlowSpec } from '../channels/spec.ts'
import type { CpaGateway } from '../gateway.ts'
import { messageOf, type OpsResult, requireReady, requireRunning } from './result.ts'

/** 回调结果与监听的有效期；与 freetier 的登录会话 TTL 同量级。 */
const CALLBACK_TTL_MS = 15 * 60_000
/**
 * 跨插件实例共享回调结果：设置写入会 dispose + 重建本插件，而已经起来的回调
 * 监听还挂在旧实例上；新实例轮询时仍要靠这份结果判定终态。
 */
const CALLBACK_OUTCOMES_KEY = '__dshCpaSwitchOauthCallbackOutcomes'

interface CallbackOutcome {
  readonly status: 'ok' | 'error'
  readonly message?: string
  readonly at: number
}

interface PendingCallback {
  readonly state: string
  readonly channel: string
  readonly url: string
  readonly close: () => void
}

function callbackOutcomes(): Map<string, CallbackOutcome> {
  const holder = globalThis as unknown as Record<string, Map<string, CallbackOutcome> | undefined>
  let map = holder[CALLBACK_OUTCOMES_KEY]
  if (map === undefined) {
    map = new Map()
    holder[CALLBACK_OUTCOMES_KEY] = map
  }
  return map
}

function pruneCallbackOutcomes(now: number = Date.now()): void {
  const map = callbackOutcomes()
  for (const [key, value] of map) {
    if (now - value.at > CALLBACK_TTL_MS) map.delete(key)
  }
}

function rememberCallbackOutcome(state: string, status: 'ok' | 'error', message?: string): void {
  pruneCallbackOutcomes()
  callbackOutcomes().set(state, {
    status,
    ...(message === undefined ? {} : { message }),
    at: Date.now(),
  })
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function callbackPageHtml(label: string, message: string): string {
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    `<title>${escapeHtml(label)} · 登录</title>` +
    '<style>body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#0f1115;color:#e6e8ee;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}div{text-align:center;line-height:1.8}h1{font-size:18px;font-weight:600}p{color:#9aa3b2;font-size:14px}</style></head><body><div><h1>' +
    escapeHtml(message) +
    '</h1><p>可以关闭此页面，回到面板查看账号。</p></div></body></html>'
  )
}

/** 登录域的依赖。 */
export interface OauthDeps {
  readonly gateway: CpaGateway
  /** 账号集合可能变了（授权落盘）—— 宿主用它安排一次模型路由重推。 */
  readonly onAccountsChanged?: (() => void) | undefined
}

/** 登录域的对外方法。 */
export interface OauthOps {
  /** 起一次登录，返回上游授权页地址与 `state`。 */
  start(plugin: string): Promise<OpsResult>
  /**
   * 查一次登录进度（`wait` 之外的取值都表示这次会话结束了）。
   *
   * `plugin` 是可选兜底：客户端会带上，用来在插件实例被重建后仍认出
   * 自定义 OAuth 流程；未带时退回到本次进程起授权时登记的 state。
   */
  status(state: unknown, plugin?: string): Promise<OpsResult>
  /** 取消一次登录会话；`plugin` 的用途同 {@link OauthOps.status}。 */
  cancel(state: unknown, plugin?: string): Promise<OpsResult>
}

/** 组装登录域。 */
export function createOauthOps(deps: OauthDeps): OauthOps {
  /**
   * 本次进程里由自定义 `oauthFlow` 起出来的会话：`state → 流程`。
   *
   * 状态接口与取消接口的路径都得按渠道取 —— 但 `status(state)` / `cancel(state)`
   * 只拿得到 `state`。所以起授权时按返回的 state 登记，轮询到终态（或被取消）
   * 就删掉。标准 OAuth 不登记，继续走 v8 默认路径。
   */
  const customFlows = new Map<string, OauthFlowSpec>()
  /** 本实例起着的本机回调监听：`state → 监听`。 */
  const pendingCallbacks = new Map<string, PendingCallback>()

  function flowPath(template: string, state: string): string {
    return template.replaceAll('{state}', encodeURIComponent(state))
  }

  /**
   * 找出 `state` 所属的自定义流程：优先按客户端带来的 `plugin` 现查 spec
   * （不依赖内存，插件实例重建后仍有效），没有再查本次启动登记的 state。
   */
  function customFlowFor(state: string, plugin: string | undefined): OauthFlowSpec | undefined {
    const declared = plugin === undefined ? undefined : channelOf(plugin)?.oauthFlow
    return declared ?? customFlows.get(state)
  }

  /** 关掉某个 state 的本机回调监听（幂等）。 */
  function closeCallback(state: string): void {
    const pending = pendingCallbacks.get(state)
    if (pending !== undefined) {
      pendingCallbacks.delete(state)
      pending.close()
    }
  }

  /**
   * 在本机临时端口接一次授权回调，收到后交给渠道插件换票。
   *
   * 只绑 127.0.0.1、只认 `GET /auth/callback`，先校验 state 再调用换票接口。
   * 端口选 0 让系统分配（在授权页允许的 1024–65535 内，且避开 37913 的旧监听）。
   */
  function listenForCallback(input: {
    readonly state: string
    readonly channel: string
    readonly label: string
    readonly rawState: string
    readonly submitPath: string
  }): Promise<PendingCallback | undefined> {
    return new Promise((resolve) => {
      let entry: PendingCallback | undefined
      let port = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      let stopped = false
      let handling = false

      const server: Server = createServer((request, response) => {
        void handleCallback(request, response)
      })

      const stop = (): void => {
        if (stopped) return
        stopped = true
        if (timer !== undefined) clearTimeout(timer)
        if (entry !== undefined && pendingCallbacks.get(input.state) === entry) {
          pendingCallbacks.delete(input.state)
        }
        server.close()
      }

      const sendPage = (response: ServerResponse, statusCode: number, message: string): void => {
        response.writeHead(statusCode, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'close',
        })
        response.end(callbackPageHtml(input.label, message))
      }

      const handleCallback = async (
        request: IncomingMessage,
        response: ServerResponse,
      ): Promise<void> => {
        if (request.method !== 'GET') {
          response.writeHead(405, { connection: 'close' })
          response.end()
          return
        }
        const callbackUrl = new URL(request.url ?? '/', `http://127.0.0.1:${port}`)
        if (callbackUrl.pathname !== '/auth/callback') {
          response.writeHead(404, { connection: 'close' })
          response.end()
          return
        }
        if (stopped) {
          sendPage(response, 410, '登录会话已结束，请回到面板重新发起登录。')
          return
        }
        if ((callbackUrl.searchParams.get('state') ?? '') !== input.rawState) {
          sendPage(response, 400, '登录失败：登录回调 state 校验失败，请回到面板重新发起登录。')
          return
        }
        const code =
          callbackUrl.searchParams.get('code') ??
          callbackUrl.searchParams.get('authorization_code') ??
          ''
        if (code.trim() === '') {
          sendPage(response, 400, '登录失败：回调缺少授权码，请回到面板重新发起登录。')
          return
        }
        if (handling) {
          sendPage(response, 409, '登录回调已处理，请回到面板查看账号。')
          return
        }
        handling = true
        try {
          const data = (await deps.gateway.fetch(input.submitPath, {
            method: 'POST',
            body: JSON.stringify({ state: input.state, url: callbackUrl.toString() }),
          })) as { ok?: unknown; status?: unknown; message?: unknown; error?: unknown } | undefined
          const ok = data?.ok === true || data?.status === 'ok'
          if (ok) {
            rememberCallbackOutcome(input.state, 'ok')
            try {
              deps.gateway.invalidateChannel('')
              deps.onAccountsChanged?.()
            } catch {
              /* 插件实例可能正被重建；结果已记录，下一次 status 还会再通知 */
            }
            sendPage(response, 200, '授权成功，账号已写入 CPA。')
          } else {
            const message = String(data?.message ?? data?.error ?? '授权失败，请重新发起登录')
            rememberCallbackOutcome(input.state, 'error', message)
            sendPage(response, 400, `登录失败：${message}`)
          }
        } catch (error) {
          const message = messageOf(error)
          rememberCallbackOutcome(input.state, 'error', message)
          sendPage(response, 500, `登录失败：${message}`)
        } finally {
          setImmediate(() => stop())
        }
      }

      server.on('error', () => {
        resolve(undefined)
      })

      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (address === null || typeof address === 'string') {
          server.close()
          resolve(undefined)
          return
        }
        port = address.port
        entry = {
          state: input.state,
          channel: input.channel,
          url: `http://127.0.0.1:${port}/auth/callback`,
          close: stop,
        }
        pendingCallbacks.set(input.state, entry)
        timer = setTimeout(() => {
          rememberCallbackOutcome(input.state, 'error', '登录超时，请重新发起登录')
          stop()
        }, CALLBACK_TTL_MS)
        timer.unref()
        resolve(entry)
      })
    })
  }

  /**
   * 起一次渠道登录。
   *
   * 标准渠道走 CPA 的 **v8** OAuth 接口；声明了 `oauthFlow` 的渠道走它自己的
   * `startPath`。返回上游授权页地址，用户在浏览器完成授权后 CPA 会自动保存认证文件。
   *
   * 实测：`GET /v8/management/oauth/auth-url?provider=workbuddy`
   * → `{state, status:"ok", url:"https://..."}`
   */
  async function start(plugin: string): Promise<OpsResult> {
    const ready = await requireReady(deps.gateway)
    if (ready !== undefined) return ready
    const channel = channelOf(plugin)
    if (channel === undefined) {
      return { ok: false, error: 'unknown-provider' }
    }
    const provider = channel.oauthProvider ?? plugin
    const flow = channel.oauthFlow
    const path =
      flow?.startPath ?? `/v8/management/oauth/auth-url?provider=${encodeURIComponent(provider)}`

    try {
      const data = (await deps.gateway.fetch(path)) as
        { url?: unknown; state?: unknown; error?: unknown } | undefined

      if (typeof data?.url !== 'string' || data.url === '') {
        return { ok: false, error: String(data?.error ?? 'no-auth-url') }
      }
      if (flow === undefined) {
        return { ok: true, state: data.state, url: data.url }
      }
      if (data.state === undefined || data.state === null || String(data.state) === '') {
        return { ok: false, error: 'no-oauth-state' }
      }

      const stateId = String(data.state)
      customFlows.set(stateId, flow)
      pruneCallbackOutcomes()

      let authUrl = data.url
      const parsed = parseUrl(data.url)
      const rawState = parsed?.searchParams.get('state') ?? ''
      const redirectParam = flow.callbackRedirectParam ?? 'redirect'
      if (
        flow.callbackSubmitPath !== undefined &&
        parsed !== undefined &&
        rawState !== '' &&
        parsed.searchParams.has(redirectParam)
      ) {
        const listener = await listenForCallback({
          state: stateId,
          channel: plugin,
          label: channel.label,
          rawState,
          submitPath: flow.callbackSubmitPath,
        })
        if (listener !== undefined) {
          parsed.searchParams.set(redirectParam, listener.url)
          authUrl = parsed.toString()
          // 同一渠道只保留最新一次登录的本机回调监听。
          for (const pending of [...pendingCallbacks.values()]) {
            if (pending.channel === plugin && pending.state !== stateId) pending.close()
          }
        }
      }
      return { ok: true, state: data.state, url: authUrl }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /**
   * 查一次登录状态。
   *
   * ⚠️ **必须带 `state`**：不带时接口返回 `{"status":"ok"}` 这种无意义的值
   * （实测），带 `state` 才返回真实进度。
   *
   * 标准流程实测取值：`wait` = 等待授权中；（成功后 CPA 自动写入 auth 文件；
   * 取消后返回 `unknown or expired state`）。自定义流程（如 freetier）返回
   * `ok` / `error`，其余值也按等待处理 —— 两边都遵守「非 wait 即终态」。
   * 由本插件代收回调的流程，回调成功/失败先记在结果表里，这里优先读它。
   */
  async function status(state: unknown, plugin?: string): Promise<OpsResult> {
    if (typeof state !== 'string' || state === '') return { ok: false, error: 'missing-state' }

    const running = await requireRunning(deps.gateway)
    if (running !== undefined) return running

    try {
      const flow = customFlowFor(state, plugin)
      pruneCallbackOutcomes()
      const recorded = callbackOutcomes().get(state)
      let status: unknown
      let raw: unknown
      if (recorded !== undefined) {
        callbackOutcomes().delete(state)
        status = recorded.status
        raw = {
          status: recorded.status,
          ...(recorded.message === undefined ? {} : { message: recorded.message }),
        }
      } else {
        const path =
          flow === undefined
            ? `/v8/management/oauth/status?state=${encodeURIComponent(state)}`
            : flowPath(flow.statusPath, state)
        const data = (await deps.gateway.fetch(path)) as { status?: unknown } | undefined
        status = data?.status ?? 'unknown'
        raw = data
      }

      /**
       * 授权完成的**同一个时刻**要通知两方，所以合并成一次判定：
       *
       * 1. 作废读缓存 —— CPA 自己写好了认证文件，那一刻账号列表变了。
       *    放在这里而不是让前端记得调，是因为「完成」是轮询**观察**到的结果，
       *    前端不知道 CPA 到底在哪个 tick 落了盘。
       * 2. `onAccountsChanged` —— 模型目录可能随账号变化，宿主用它安排重推。
       *    不阻塞响应。
       */
      if (status !== 'wait') {
        closeCallback(state)
        customFlows.delete(state)
        deps.gateway.invalidateChannel('')
        deps.onAccountsChanged?.()
      }
      return { ok: true, status, raw }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /** 取消一次登录会话（用户关掉弹窗时调）。 */
  async function cancel(state: unknown, plugin?: string): Promise<OpsResult> {
    if (typeof state !== 'string' || state === '') return { ok: false, error: 'missing-state' }

    closeCallback(state)
    callbackOutcomes().delete(state)
    const flow = customFlowFor(state, plugin)
    if (flow !== undefined && flow.cancelPath === undefined) {
      customFlows.delete(state)
      return { ok: true, cancelled: false }
    }

    const running = await requireRunning(deps.gateway)
    if (running !== undefined) return running

    customFlows.delete(state)
    const cancelPath = flow?.cancelPath
    const path =
      cancelPath === undefined
        ? `/v8/management/oauth/session?state=${encodeURIComponent(state)}`
        : flowPath(cancelPath, state)

    try {
      const data = (await deps.gateway.fetch(path, { method: 'DELETE' })) as
        { cancelled?: unknown } | undefined
      return { ok: true, cancelled: data?.cancelled === true }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  return { start, status, cancel }
}
