/**
 * 讯飞 Loomy（loomy）渠道。
 *
 * `/v0/management/loomy/overview` 的 accounts[]：auth_index / file / phone / state /
 * permanent / daily / available；额度也在这个响应里（跟着 accounts 一起）。
 * `file` 是凭据名（相当于别的渠道的 auth_id），所以在 mapAccount 里改名。
 *
 * @module dsh-cpa-switch/channels/loomy
 */

import type { CreditEntry } from '../contracts/domain.ts'
import type { ChannelSpec } from './spec.ts'
import { numberOrUndefined } from './spec.ts'

export const LOOMY = {
  id: 'loomy',
  label: '讯飞 Loomy',
  unit: 'credits',
  capabilities: {
    credits: true,
    checkin: true,
    tasks: true,
    autoCheckin: true,
    school: false,
    import: false,
    login: true,
  },
  aliasPrefix: 'loomy',
  /** 原生弹窗：密码或短信验证码直连 CPA 的 Loomy 登录接口。 */
  loginKind: 'loomy',
  accountsPath: '/v0/management/loomy/overview',
  creditsPath: '/v0/management/loomy/overview',
  modelsPath: '/v0/management/loomy/models',
  actions: {
    checkin: '/v0/management/loomy/checkin',
    tasks: '/v0/management/loomy/claim-tasks',
  },
  /** 自动签到：读 activities 的 auto_checkin，写 settings 的 auto_checkin（POST）。 */
  autoCheckin: {
    readFrom: '/v0/management/loomy/activities',
    write: '/v0/management/loomy/settings',
    field: 'auto_checkin',
    method: 'POST',
  },
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.file ?? ''),
    nickname: String(raw.phone ?? ''),
    disabled: raw.state === 'disabled',
    status: raw.state,
  }),
  parseCredits: (payload) => {
    const map = new Map<unknown, CreditEntry>()
    const list = (payload as { accounts?: Record<string, unknown>[] } | undefined)?.accounts ?? []
    for (const a of list) {
      /**
       * 上游把额度拆成**永久池 + 每日池**两个数（`permanent` / `daily`），
       * `available` 是两者之和。面板汇总格要分别显示这两个池，所以原样带出。
       *
       * ⚠️ 走 `numberOrUndefined`：`Number(null)` 是 0，那会把「上游没给」变成
       * 「永久池剩 0」—— 汇总格就会显示一个假数（见 `channels/spec.ts` 的同名警告）。
       */
      const permanent = numberOrUndefined(a.permanent)
      const daily = numberOrUndefined(a.daily)
      map.set(a.auth_index, {
        remain: Number(a.available ?? 0),
        packages: [],
        fetchedAt: a.points_at,
        ...(permanent === undefined ? {} : { permanent }),
        ...(daily === undefined ? {} : { daily }),
      })
    }
    return map
  },
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
