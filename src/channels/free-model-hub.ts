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
  quotaNotice: 'free-model-hub',
  accountsPath: '/v0/management/plugins/free-model-hub/status',
  modelsPath: '/v0/management/plugins/free-model-hub/models',
  actions: {},
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
