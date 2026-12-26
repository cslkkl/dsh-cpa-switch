/**
 * 免费模型中心（free-model-hub）渠道。
 *
 * 同 freetier 的接口形态：`/status` 返回 accounts[]（含 vendor/状态），
 * `/models` 给模型目录；没有签到/任务（README 说明每日签到已移除）。
 *
 * @module dsh-cpa-switch/channels/free-model-hub
 */

import type { ChannelSpec } from './spec.ts'

export const FREEMODELHUB = {
  id: 'free-model-hub',
  label: '免费模型中心',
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
  aliasPrefix: 'free-model-hub',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/free-model-hub/console',
  providerAliases: ['freehub'],
  quotaNote:
    '「免费模型中心」额度机制（不是积分，没有余额格可看）：\n· Kilo 免费池（kilo/kilo-auto/free 等）：匿名免登录，按出口 IP 共享一份「请求额度」；官方只说共享请求额度，没有公布每天/每小时具体多少次，也没有查询剩余次数的接口。\n· 第三方资料写匿名约 200 请求/小时/IP；以实际返回 429（error.code=PROMOTION_MODEL_LIMIT_REACHED，x-should-retry:false）为准，用完等它自行恢复。\n· OpenCode Zen 免费池（big-pickle 等 *-free）：按网络限免；用尽返回 429 FreeUsageLimitError（本机实测 big-pickle 已用尽）。\n· 免费池可能记录 prompt 用于改进服务，别发敏感内容。这些模型花费恒为 ¥0。',
  accountsPath: '/v0/management/plugins/free-model-hub/status',
  modelsPath: '/v0/management/plugins/free-model-hub/models',
  actions: {},
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
