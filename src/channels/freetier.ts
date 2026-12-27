/**
 * 免费额度（freetier，CLIProxyAPI-freetier2api-plugin）渠道。
 *
 * 接口与原来的四渠道不同构：`/accounts` 是 `/status`（响应含 accounts[] + 统计），
 * 额度是 `POST /quotas`（单独走，不走 /credits）：creditsPath 指它，creditsRequest 给 POST 体。
 *
 * @module dsh-cpa-switch/channels/freetier
 */

import type { ChannelSpec } from './spec.ts'

export const FREETIER = {
  id: 'freetier',
  label: '免费额度',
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
  aliasPrefix: 'freetier',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/freetier/console',
  accountsPath: '/v0/management/plugins/freetier/status',
  modelsPath: '/v0/management/plugins/freetier/models',
  creditsPath: '/v0/management/plugins/freetier/quotas',
  creditsRequest: { method: 'POST', body: '{"account_ids":[]}' },
  actions: {
    checkin: '/v0/management/plugins/freetier/checkin',
    tasks: '/v0/management/plugins/freetier/tasks/autoall',
  },
  /**
   * freetier 的 /checkin 与 /tasks/autoall 要的是 `{account_ids:[...]}`：
   * 空数组 = 全部账号；单号要传 auth_index（它的 pool.Load 认 auth_index）。
   * 不这样写，默认 `{auth_index}` 里没有 account_ids → 单号按钮变成操作全部账号。
   */
  actionBody: (_kind, authIndex) =>
    JSON.stringify({ account_ids: authIndex === undefined || authIndex === '' ? [] : [authIndex] }),
  /**
   * POST /quotas → `{results:[{auth_index, ok, remain, total, ...}]}`。
   * `ok:false` 的条目不要编成 0（跳过 → 界面显示「额度读不到」）。
   */
  parseCredits: (payload) => {
    const map = new Map()
    const list = (payload as { results?: Record<string, unknown>[] } | undefined)?.results ?? []
    for (const r of list) {
      if (r.ok !== true) continue
      const ai = r.auth_index
      if (typeof ai !== 'string' || ai === '') continue
      // 上游没给 remain（缺失 / null / 空串 / 非有限数）就是「不知道」—— 不编成 0。
      const rawRemain = r.remain
      if (rawRemain === null || rawRemain === undefined || rawRemain === '') continue
      const remain = Number(rawRemain)
      if (!Number.isFinite(remain)) continue
      const total = Number(r.total ?? 0)
      map.set(ai, {
        remain,
        used: Number.isFinite(total) && total > 0 ? Math.max(0, total - remain) : undefined,
        size: Number.isFinite(total) && total > 0 ? total : undefined,
        packages: [],
      })
    }
    return map
  },
  parseCheckin: (account) => {
    const t = (account as Record<string, unknown>).checkin_today
    return typeof t === 'boolean' ? { checkedToday: t } : undefined
  },
} as const satisfies ChannelSpec
