/**
 * 讯飞 Loomy（loomy）渠道。
 *
 * `/v0/management/loomy/overview` 的 accounts[]：auth_index / file / phone / state /
 * permanent / daily / available；额度也在这个响应里（跟着 accounts 一起）。
 * `file` 是凭据名（相当于别的渠道的 auth_id），所以在 mapAccount 里改名。
 *
 * @module dsh-cpa-switch/channels/loomy
 */

import type { ChannelSpec } from './spec.ts'

export const LOOMY = {
  id: 'loomy',
  label: '讯飞 Loomy',
  unit: 'credits',
  capabilities: {
    credits: true,
    checkin: true,
    tasks: true,
    autoCheckin: false,
    school: false,
    import: false,
    login: true,
  },
  aliasPrefix: 'loomy',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/loomy/accounts',
  accountsPath: '/v0/management/loomy/overview',
  creditsPath: '/v0/management/loomy/overview',
  modelsPath: '/v0/management/loomy/models',
  actions: {
    checkin: '/v0/management/loomy/checkin',
    tasks: '/v0/management/loomy/claim-tasks',
  },
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.file ?? ''),
    nickname: String(raw.phone ?? ''),
    disabled: raw.state === 'disabled',
    status: raw.state,
  }),
  parseCredits: (payload) => {
    const map = new Map<unknown, { remain: number; packages: []; fetchedAt?: unknown }>()
    const list = (payload as { accounts?: Record<string, unknown>[] } | undefined)?.accounts ?? []
    for (const a of list) {
      map.set(a.auth_index, {
        remain: Number(a.available ?? 0),
        packages: [],
        fetchedAt: a.points_at,
      })
    }
    return map
  },
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
