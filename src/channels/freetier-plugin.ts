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
  quotaNote:
    '「免费模型（Free Tier）」额度机制（不是积分）：\n· Kilo 免费池（kilo-auto/free、openrouter/free、nvidia/*:free 等）：匿名免登录，按出口 IP 共享请求额度；官方没公布具体次数/剩余次数，第三方说匿名约 200 请求/小时/IP，以实际返回 429 为准。\n· OpenCode Zen 免费模型（*-free 等）：按网络限免，用尽返回 429 FreeUsageLimitError。\n· OmniRush 那批（gpt-6-sol / gpt-6-astra 等）：要 OmniRush 账号，本机未登录 → 502 authentication required，先用不了。\n· 免费池可能记录 prompt 用于改进服务，别发敏感内容。这些模型花费恒为 ¥0。',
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
