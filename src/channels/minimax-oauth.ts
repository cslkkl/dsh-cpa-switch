/**
 * MiniMax OAuth（cpa-minimax-oauth）渠道。
 *
 * 它**不暴露自定义管理接口**（README 明说），凭证在 CPA 的通用 auth-files 里：
 * provider/type = minimax-code / minimax-code-global；所以 accountsPath 指
 * `/v0/management/auth-files`，再 accountFilter 只留 minimax 那几条。
 *
 * @module dsh-cpa-switch/channels/minimax-oauth
 */

import type { ChannelSpec } from './spec.ts'

export const MINIMAXOAUTH = {
  id: 'minimax-oauth',
  label: 'MiniMax',
  unit: 'credits',
  capabilities: {
    credits: true,
    checkin: false,
    tasks: false,
    autoCheckin: true,
    school: false,
    import: false,
    login: true,
    modelProbe: true,
  },
  aliasPrefix: 'minimax-oauth',
  /**
   * MiniMax 走 CPA 的标准 OAuth 登录：国内站 provider 是 `minimax-code`，
   * 不是渠道 id `minimax-oauth`；「添加账号」直接拿授权页链接并轮询，不绕去
   * CPA 管理控制台。
   */
  oauthProvider: 'minimax-code',
  providerAliases: ['minimax', 'minimax-code', 'minimax-code-global'],
  accountsPath: '/v0/management/auth-files',
  modelsPath: '/v0/management/plugins/cpa-minimax-oauth/models',
  modelsFromCredentials: true,
  creditsPath: '/v0/management/plugins/cpa-minimax-oauth/quota?auth_index={auth_index}',
  creditsPerAccount: true,
  autoCheckin: {
    readFrom: '/v0/management/plugins/cpa-minimax-oauth/config',
    write: '/v0/management/plugins/cpa-minimax-oauth/config',
    field: 'auto-checkin',
    defaultEnabled: true,
  },
  parseAccountCredits: (payload) => {
    const groups = (payload as { groups?: { buckets?: { description?: unknown }[] }[] } | undefined)
      ?.groups
    for (const group of groups ?? []) {
      for (const bucket of group.buckets ?? []) {
        const description = typeof bucket.description === 'string' ? bucket.description : ''
        const match = /([\d,]+(?:\.\d+)?)\s*积分/u.exec(description)
        if (match?.[1] !== undefined) {
          const remain = Number(match[1].replace(/,/gu, ''))
          if (Number.isFinite(remain)) return { remain, packages: [], known: true }
        }
      }
    }
    return undefined
  },
  actions: {},
  accountFilter: (raw) => {
    const p = String(raw.provider ?? '').toLowerCase()
    const t = String(raw.type ?? '').toLowerCase()
    return p.startsWith('minimax') || t.startsWith('minimax')
  },
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.name ?? ''),
    nickname: String(raw.label ?? raw.name ?? ''),
    disabled: raw.disabled === true,
    status: raw.status,
  }),
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
