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
    modelProbe: true,
  },
  /**
   * 探测**串行**（域默认 4）：Loomy 上游在白天 / 高峰时段本就 429（见文件头），
   * 并发点名全部模型会自己把渠道压挂 —— 探测是为了看「模型答不答」，
   * 不该成为压测。
   */
  probeConcurrency: 1,
  aliasPrefix: 'loomy',
  /**
   * 白天 / 高峰上游可能繁忙（429），面板固定提示用户「不是账号或插件故障」。
   * 只说明上游可能的行为，不写死此刻的状态。
   */
  quotaNotice: 'loomy',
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
  /**
   * 「用完每日积分即停」= Loomy 插件的 `daily_only`：每日余额到线时对**付费模型**
   * 请求直接本地 429，不去动那份一次性的永久积分（免费模型照常放行）。
   *
   * 上游默认是 `false`，而维护者要求默认开 ⇒ `bootstrapEnabled: true`
   * 由开机流程写一次；用户手动关过就记进意图，之后不再自动打开。
   * 读的是账号列表同一份 `overview`（`settings.daily_only`），不多打一次请求。
   */
  switches: [
    {
      id: 'dailyOnly',
      readFrom: '/v0/management/loomy/overview',
      readPath: ['settings', 'daily_only'],
      write: '/v0/management/loomy/settings',
      field: 'daily_only',
      method: 'POST',
      bootstrapEnabled: true,
    },
  ],
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.file ?? ''),
    nickname: String(raw.phone ?? ''),
    disabled: raw.state === 'disabled',
    status: raw.state,
    /**
     * 上游直接算好的会话剩余（短信登录 14 天硬过期，存了密码的号会自动续期）。
     * 与积分无关 —— 见 `docs/USAGE.md` 的 Loomy 说明。
     */
    session_days_left: raw.days_left,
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
  /**
   * 「今日每日池已扣」取上游积分流水的 `today_daily`，而不是拿 5000 减剩余 ——
   * 每日发放额是**按号**报的（`dailyQuota`），写死常数会在发放额不同的号上编出假数。
   */
  creditsExtraPath: '/v0/management/loomy/usage',
  parseCreditsExtra: (payload) => {
    const map = new Map<unknown, Partial<CreditEntry>>()
    const list = (payload as { items?: Record<string, unknown>[] } | undefined)?.items ?? []
    for (const item of list) {
      const usedToday = numberOrUndefined(item.today_daily)
      if (usedToday === undefined) continue
      map.set(item.auth_index, { usedToday })
    }
    return map
  },
} as const satisfies ChannelSpec
