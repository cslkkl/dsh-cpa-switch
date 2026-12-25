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
    credits: false,
    checkin: false,
    tasks: false,
    autoCheckin: false,
    school: false,
    import: false,
    login: false,
  },
  aliasPrefix: 'minimax-oauth',
  accountsPath: '/v0/management/auth-files',
  modelsPath: '/v0/management/plugins/cpa-minimax-oauth/models',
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
