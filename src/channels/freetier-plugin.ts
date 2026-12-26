/**
 * cpa-freetier-plugin（免费模型（Free Tier））渠道。
 *
 * 它只注册 resource 路由（/v0/resource/plugins/cpa-freetier-plugin/api/...），
 * 账号在 `api/omnirush/accounts` 的 accounts[]（id/email/label/enabled/status）；
 * 状态页 api/status 里有 models[]。没有额度/签到。
 *
 * @module dsh-cpa-switch/channels/freetier-plugin
 */

import type { ChannelSpec } from './spec.ts'

export const FREETIERPLUGIN = {
  id: 'freetier-plugin',
  label: '免费模型（Free Tier）',
  unit: 'credits',
  capabilities: {
    credits: false,
    checkin: false,
    tasks: false,
    autoCheckin: false,
    school: false,
    import: false,
    login: true,
  },
  aliasPrefix: 'freetier-plugin',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/cpa-freetier-plugin/dashboard',
  providerAliases: ['cpa-freetier-plugin'],
  quotaNotice: 'freetier-plugin',
  accountsPath: '/v0/resource/plugins/cpa-freetier-plugin/api/omnirush/accounts',
  modelsPath: '/v0/resource/plugins/cpa-freetier-plugin/api/status',
  actions: {},
  mapAccount: (raw) => ({
    auth_index: String(raw.id ?? ''),
    auth_id: String(raw.id ?? ''),
    nickname: String(raw.label ?? raw.email ?? raw.id ?? ''),
    disabled: raw.enabled === false,
    status: raw.status,
  }),
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
