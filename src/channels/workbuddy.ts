/**
 * WorkBuddy 渠道。
 *
 * @module dsh-cpa-switch/channels/workbuddy
 */

import type { ChannelSpec } from './spec.ts'
import { parseNestedCredits } from './spec.ts'

export const WORKBUDDY = {
  id: 'workbuddy',
  label: 'WorkBuddy',
  unit: 'credits',
  capabilities: {
    credits: true,
    checkin: true,
    tasks: true,
    autoCheckin: true,
    school: true,
    import: true,
    login: true,
    modelProbe: true,
  },
  aliasPrefix: 'wb',
  /** 浏览器 OAuth 登录的 WorkBuddy 凭据由 cpa-workbuddy 插件接管。 */
  accountsPath: '/v0/management/plugins/cpa-workbuddy/dashboard',
  creditsPath: '/v0/management/plugins/cpa-workbuddy/credits',
  creditsRequest: { method: 'POST', body: '{}' },
  modelsPath: '/v0/management/plugins/cpa-workbuddy/models?refresh=1',
  actions: {
    checkin: '/v0/management/plugins/cpa-workbuddy/checkin',
    tasks: '/v0/management/plugins/workbuddy/tasks/run',
    refresh: '/v0/management/plugins/workbuddy/refresh',
    trial: '/v0/management/plugins/workbuddy/trial',
    import: '/v0/management/plugins/workbuddy/import',
  },
  autoCheckin: {
    readFrom: '/v0/management/plugins/cpa-workbuddy/settings',
    readPath: ['config', 'auto_checkin_enabled'],
    write: '/v0/management/plugins/cpa-workbuddy/settings',
    field: 'auto_checkin_enabled',
    method: 'PUT',
  },
  autoLifecycleField: 'lifecycle_auto',
  schoolPath: '/v0/management/plugins/workbuddy/school/vouchers',
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.auth_id ?? raw.name ?? raw.id ?? ''),
    nickname: String(raw.nickname ?? raw.label ?? raw.auth_index ?? ''),
    disabled: raw.disabled === true,
    status: raw.token_expired === true ? 'error' : raw.status,
    /**
     * 凭据到期时间（`expires_at`，另有更晚的 `refresh_expires_at`）。
     * 宿主按当前时间换算成「还剩几天」—— 上游只给时刻、不给天数。
     */
    session_expires_at: raw.expires_at,
  }),
  parseCredits: (payload) => {
    const map = parseNestedCredits(payload)
    const list = (
      payload as
        { accounts?: { auth_index?: unknown; quota?: Record<string, unknown> }[] } | undefined
    )?.accounts
    for (const item of list ?? []) {
      const q = item.quota
      if (q === undefined || q === null) continue
      const remain = Number(q.remaining ?? 0)
      const used = Number(q.used)
      const total = Number(q.total)
      map.set(item.auth_index, {
        remain,
        ...(Number.isFinite(used) ? { used } : {}),
        ...(Number.isFinite(total) && total > 0 ? { size: total } : {}),
        packages: [],
      })
    }
    return map
  },
  /**
   * 签到状态。
   *
   * ⚠️ **不可靠**：`/accounts` 的 `checkin` 字段只有部分账号有，
   * 且实测多个账号返回完全相同的数据（疑似缓存串号），
   * 所以只当作「有就显示、没有就留空」，绝不据此推断「未签到」。
   */
  parseCheckin: (account) => {
    const c = account.checkin
    if (c === undefined || c === null) return undefined
    return {
      checkedToday: c.today_checked_in === true,
      streakDays: Number(c.streak_days ?? 0),
      totalCredits: Number(c.total_credits ?? 0),
      activityName: c.activity_name,
    }
  },
} as const satisfies ChannelSpec
