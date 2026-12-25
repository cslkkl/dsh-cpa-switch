/**
 * 免费额度（freetier，CLIProxyAPI-freetier2api-plugin）渠道。
 *
 * 接口与原来的四渠道不同构：`/accounts` 是 `/status`（响应含 accounts[] + 统计），
 * 额度是 `POST /quotas`（单独走，不走 /credits）。这里先接账号 + 签到 + 任务 + 模型目录。
 *
 * @module dsh-cpa-switch/channels/freetier
 */

import type { ChannelSpec } from './spec.ts'

export const FREETIER = {
  id: 'freetier',
  label: '免费额度',
  unit: 'credits',
  capabilities: {
    credits: false,
    checkin: true,
    tasks: true,
    autoCheckin: false,
    school: false,
    import: false,
    login: false,
  },
  aliasPrefix: 'freetier',
  accountsPath: '/v0/management/plugins/freetier/status',
  modelsPath: '/v0/management/plugins/freetier/models',
  actions: {
    checkin: '/v0/management/plugins/freetier/checkin',
    tasks: '/v0/management/plugins/freetier/tasks/autoall',
  },
  parseCredits: () => new Map(),
  parseCheckin: (account) => {
    const t = (account as Record<string, unknown>).checkin_today
    return typeof t === 'boolean' ? { checkedToday: t } : undefined
  },
} as const satisfies ChannelSpec
