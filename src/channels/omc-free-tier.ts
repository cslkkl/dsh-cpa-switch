/**
 * OMC Free Tier 渠道。
 *
 * `/v0/management/plugins/omc-free-tier/automation` 的 accounts[] 就是全量账号
 * （provider / auth_id / auth_index / disabled / jobs）；models 走同插件 /models。
 *
 * @module dsh-cpa-switch/channels/omc-free-tier
 */

import type { ChannelSpec } from './spec.ts'

export const OMCFREETIER = {
  id: 'omc-free-tier',
  label: 'OMC 免费额度',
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
  aliasPrefix: 'omc-free-tier',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/omc-free-tier/automation',
  accountsPath: '/v0/management/plugins/omc-free-tier/automation',
  modelsPath: '/v0/management/plugins/omc-free-tier/models',
  actions: {},
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
