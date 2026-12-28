/**
 * 非 CPA 标准 OAuth 的原生登录域：宿主代管一次性凭据并转发到 CPA 管理接口。
 *
 * 密码、验证码、msgid 只在本进程内存与宿主→CPA 请求中出现，不回传浏览器。
 */

import { randomUUID } from 'node:crypto'

import type { CpaGateway } from '../gateway.ts'
import { messageOf, type OpsResult, requireReady } from './result.ts'

interface LoomySmsFlow {
  readonly msgid: string
  readonly phone: string
  readonly expiresAt: number
}

export interface LoginOps {
  loomySendCode(phone: unknown): Promise<OpsResult>
  loomyPassword(phone: unknown, password: unknown): Promise<OpsResult>
  loomySms(flowId: unknown, code: unknown): Promise<OpsResult>
}

export interface LoginDeps {
  readonly gateway: CpaGateway
  readonly onAccountsChanged?: (() => void) | undefined
  readonly now?: () => number
}

function maskPhone(phone: string): string {
  return phone.replace(/^(\d{3})\d{4}(\d{4})$/u, '$1****$2')
}

export function createLoginOps(deps: LoginDeps): LoginOps {
  const flows = new Map<string, LoomySmsFlow>()
  const now = deps.now ?? Date.now

  const post = async (path: string, body: unknown): Promise<Record<string, unknown>> =>
    (await deps.gateway.fetch(path, { method: 'POST', body: JSON.stringify(body) })) as Record<
      string,
      unknown
    >

  const ready = async (): Promise<OpsResult | undefined> => {
    const refused = await requireReady(deps.gateway)
    return refused === undefined ? undefined : refused
  }

  const saved = (data: Record<string, unknown>, phone: string): OpsResult => {
    deps.gateway.invalidateChannel('loomy')
    deps.onAccountsChanged?.()
    return {
      ok: true,
      saved: typeof data.saved === 'string' ? data.saved : '',
      phone: typeof data.phone === 'string' ? data.phone : maskPhone(phone),
      autoRenew: data.auto_renew === true,
    }
  }

  return {
    async loomySendCode(phoneInput) {
      const phone = typeof phoneInput === 'string' ? phoneInput.trim() : ''
      if (!/^1\d{10}$/u.test(phone)) return { ok: false, error: 'bad-phone' }
      const refused = await ready()
      if (refused !== undefined) return refused
      try {
        const data = await post('/v0/management/loomy/send-code', { phone })
        if (typeof data.msgid !== 'string' || data.msgid === '') {
          return { ok: false, error: 'bad-response' }
        }
        for (const [id, flow] of flows) if (flow.expiresAt <= now()) flows.delete(id)
        const flowId = randomUUID()
        flows.set(flowId, { msgid: data.msgid, phone, expiresAt: now() + 5 * 60_000 })
        return { ok: true, flowId, phone: maskPhone(phone) }
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
    },

    async loomyPassword(phoneInput, passwordInput) {
      const phone = typeof phoneInput === 'string' ? phoneInput.trim() : ''
      const password = typeof passwordInput === 'string' ? passwordInput : ''
      if (!/^1\d{10}$/u.test(phone) || password === '')
        return { ok: false, error: 'bad-credentials' }
      const refused = await ready()
      if (refused !== undefined) return refused
      try {
        return saved(await post('/v0/management/loomy/add', { phone, password }), phone)
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
    },

    async loomySms(flowIdInput, codeInput) {
      const flowId = typeof flowIdInput === 'string' ? flowIdInput : ''
      const code = typeof codeInput === 'string' ? codeInput.trim() : ''
      const flow = flows.get(flowId)
      if (flow === undefined || flow.expiresAt <= now()) return { ok: false, error: 'flow-expired' }
      if (!/^\d{4,8}$/u.test(code)) return { ok: false, error: 'bad-code' }
      const refused = await ready()
      if (refused !== undefined) return refused
      try {
        const result = saved(
          await post('/v0/management/loomy/login', {
            phone: flow.phone,
            code,
            msgid: flow.msgid,
          }),
          flow.phone,
        )
        flows.delete(flowId)
        return result
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
    },
  }
}
