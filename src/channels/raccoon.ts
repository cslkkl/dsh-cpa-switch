/**
 * 商汤小浣熊（raccoon）渠道 —— 复用 CPA 的 freetier 插件。
 *
 * 小浣熊不是独立插件：freetier 把多个免费厂商聚在一个插件里（声明 provider 键
 * `freetier`，实测 auth-files 里账号的 `provider`/`type` 是 `freehub`）。本渠道只取其中 `vendor_id === 'raccoon'` 的
 * 账号（`/status`）与 `raccoon-*.json` / `xiaohuanxiong-*.json` 凭据
 * （`auth-files`），所以账号与模型都必须**按 vendor 过滤**，不能只看 provider。
 *
 * 能力边界（2026-12-29 对照 freetier v0.1.86 源码）：
 * - freetier 的 `SupportsCheckinFor(raccoon)` 恒为 false：小浣熊没有每日签到；
 *   `/checkin` 会跳过这些账号，故不声明签到/一键任务，避免把「一次性的桌面端
 *   登录奖励」伪装成每日签到，也避免一键任务把 freetier 里其它厂商的账号一起跑。
 * - 每日积分：每天 00:00 发放（免费版 300、Pro 500、企业 1000/人/天；以账号套餐与上游
 *   实际发放为准），需当天 24:00 前在官方网页/客户端手动领取并完成阿里云验证码（领取后
 *   有效期 7 天；未领取当天作废）。freetier 的 `setting_info` 定时任务只尝试触发并检查
 *   `point_grant_popups`；实测只返回 `daily_point_claim` 可领取 300、弹窗为空，不会自动入账。
 *   面板机制说明下方用 `dailyCreditsUrl` 给官方领取入口（只打开官方网页）；风险与领取说明见
 *   `quotaNotice: 'raccoon'` 的界面文案。
 * - 登录走 freetier 插件自己的宿主管理接口（控制台的「小浣熊登录」也是调这两条）：
 *   `GET /v0/management/freetier-auth-url?vendor=raccoon` 拿授权页与 state，
 *   `GET /v0/management/get-auth-status?state=…` 轮询进度。面板直接发起，
 *   不打开 FreeTier 2API 控制台，也不走 CPA 的 `/v8/management/oauth/*`。
 *
 * ⚠️ 非官方接入：商汤会限制非官方客户端调用，轻则临时限制（HTTP 429 / 200109），
 * 重则账号所有对话被拒（403 / 200114，官方客户端同样受影响）。界面必须持续提示，
 * 不要把它描述成官方支持，也不要共享/复用他人的账号凭据。
 *
 * ⚠️ 不做批量模型探测（`capabilities.modelProbe: false`）：2026-12-29 实测同一账号
 * 在 16:06:27 同秒被点名 10 个 `sn-*` 模型（全部 429 / 200109「检测到异常调用行为」），
 * 账号被临时限制。面板不提供「探测一下」，宿主也拒绝该渠道的探测请求；要验证模型，
 * 请在一次对话里单独发一句。
 *
 * @module dsh-cpa-switch/channels/raccoon
 */

import type { CreditEntry } from '../contracts/domain.ts'
import type { ChannelSpec } from './spec.ts'

/** freetier `/quotas` 里的一条结果（只列本渠道用到的字段）。 */
interface FreetierQuotaRow {
  auth_index?: unknown
  vendor_id?: unknown
  ok?: unknown
  remain?: unknown
  total?: unknown
  has_total?: unknown
  unlimited?: unknown
  fetched_at?: unknown
}

/** freetier 的 auth-files 凭据名：[vendor]-[uid].json。 */
const AUTH_FILE_NAME = /^(?:raccoon|xiaohuanxiong)[-_]/iu

/**
 * freetier `/status` 的 `auth_id` / `file_id` 是凭据文件名**去掉 `.json`**
 * （实测 `auth_id: "raccoon-8904527"` ↔ auth-files `name: "raccoon-8904527.json"`）。
 *
 * 本仓约定 `auth_id` 与 auth-files 的 `name` 逐字相同（重登提示、意图/漂移的键、
 * 优先级昵称都按它关联），所以这里补回扩展名；已带 `.json` 的不重复追加。
 */
function authFileNameOf(raw: Record<string, unknown>): string {
  const stem = String(raw.file_id ?? raw.auth_id ?? '').trim()
  if (stem === '') return ''
  return stem.toLowerCase().endsWith('.json') ? stem : `${stem}.json`
}

export const RACCOON = {
  id: 'raccoon',
  label: '商汤小浣熊',
  unit: 'credits',
  capabilities: {
    credits: true,
    checkin: false,
    tasks: false,
    autoCheckin: false,
    school: false,
    import: false,
    login: true,
    modelProbe: false,
  },
  aliasPrefix: 'raccoon',
  /**
   * 小浣熊的 OAuth 由 freetier 自己管：两条都是宿主的根级管理接口，不能加
   * `/plugins/freetier` 前缀。freetier 没有服务端取消接口（控制台也只是停止
   * 轮询），所以只声明起授权与查进度；`ops/oauth` 关闭时不再向 CPA 发 DELETE。
   */
  oauthFlow: {
    startPath: '/v0/management/freetier-auth-url?vendor=raccoon',
    statusPath: '/v0/management/get-auth-status?state={state}',
    /**
     * freetier 的 37913 回调监听是单例：取消/失败后会留着旧 state，之后新登录
     * 的回调会被旧监听判成 state 不匹配。改由本插件临时端口收回调，再交给
     * freetier 自带的「粘贴回调链接」入口换票（与它自己的回调兜底同一实现）。
     */
    callbackSubmitPath: '/v0/management/plugins/freetier/login/callback',
  },
  /**
   * freetier 的账号/模型共用插件（provider 不区分厂商）；必须叠加 vendor 过滤。
   *
   * 实测 auth-files 里小浣熊账号的 `provider` 是 `freehub`（旧 free-model-hub 的键，
   * 不是插件源码里的 `freetier`）；`freetier` 保留给声明层，`freehub` 供
   * `oauth.model-alias` 按 CPA 实际 provider 键写别名。
   */
  providerAliases: ['freetier', 'freehub'],
  accountsPath: '/v0/management/plugins/freetier/status',
  configPath: '/v0/management/plugins/freetier/config',
  creditsPath: '/v0/management/plugins/freetier/quotas',
  modelsPath: '/v0/management/plugins/freetier/models',
  modelsFromCredentials: true,
  /**
   * freetier 的 `/models` 带 `context_length` / `max_output_tokens` / `supports_images`；
   * 同一目录混有其它厂商，路由侧只取 `vendor_id === 'raccoon'` 的条目补运行时能力。
   */
  modelCapsPath: '/v0/management/plugins/freetier/models',
  modelCapsFilter: (model) => String(model.vendor_id ?? '') === 'raccoon',
  creditsRequest: { method: 'POST', body: '{"account_ids":[]}' },
  actions: {},
  quotaNotice: 'raccoon',
  /** 官方每日积分入口：登录后从「资源用量 › 积分明细」/「每日积分领取」手动领取，面板只负责打开页面。 */
  dailyCreditsUrl: 'https://www.xiaohuanxiong.com/work',
  /** `/status` 的 accounts[] 含 freetier 全部厂商；只留小浣熊。 */
  accountFilter: (raw) => String(raw.vendor_id ?? '') === 'raccoon',
  /**
   * 同插件下还有 traecn / workbuddycn 等，只能按凭据名（及文件内 vendor 字段，
   * 若宿主透传）认领。其它厂商的号必须挡在模型路由、重新登录提示与启用/删除
   * 操作之外。⚠️ 实测真实账号在 `/auth-files` 里的 `provider` 是 `freehub`
   * （不是 `freetier`）且没有 `vendor` 字段，见 `registry.ts` 的
   * `channelIdOfAuthFile`：归属先看本过滤器，不能先要求 provider 映射得上。
   */
  authFileFilter: (file) =>
    AUTH_FILE_NAME.test(String(file.name ?? '')) ||
    String(file.vendor ?? '').toLowerCase() === 'raccoon',
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: authFileNameOf(raw),
    nickname: String(raw.label ?? raw.nickname ?? ''),
    disabled: raw.disabled === true,
    status: raw.status,
  }),
  /**
   * POST /quotas → `{results:[…]}`，其中混有 freetier 其它厂商的结果。
   * - 只收 `vendor_id === 'raccoon'` 且 `ok === true` 的条目；
   * - `remain` 缺失/非数 = 余额未知，跳过（不编 0）；
   * - `has_total` 只在为 true 且 total > 0 时才给已用/总额；小浣熊通常只报余额；
   * - `unlimited` 原样透传，供界面显示「无限」。
   */
  parseCredits: (payload) => {
    const map = new Map<unknown, CreditEntry>()
    const list = (payload as { results?: FreetierQuotaRow[] } | undefined)?.results ?? []
    for (const row of list) {
      if (row.ok !== true) continue
      if (String(row.vendor_id ?? '') !== 'raccoon') continue
      const authIndex = row.auth_index
      if (typeof authIndex !== 'string' || authIndex === '') continue

      const unlimited = row.unlimited === true
      const rawRemain = row.remain
      let remain: number
      if (unlimited) {
        const parsed = Number(rawRemain)
        remain = Number.isFinite(parsed) ? parsed : 0
      } else {
        if (rawRemain === null || rawRemain === undefined || rawRemain === '') continue
        remain = Number(rawRemain)
        if (!Number.isFinite(remain)) continue
      }

      const total = Number(row.total ?? 0)
      const totalKnown =
        Number.isFinite(total) &&
        total > 0 &&
        (row.has_total === true || row.has_total === undefined)
      map.set(authIndex, {
        remain,
        ...(totalKnown ? { used: Math.max(0, total - remain), size: total } : {}),
        ...(unlimited ? { unlimited: true } : {}),
        packages: [],
        ...(typeof row.fetched_at === 'string' && row.fetched_at !== ''
          ? { fetchedAt: row.fetched_at }
          : {}),
      })
    }
    return map
  },
  /** 小浣熊没有可靠的每日签到信号；面板不显示签到格。 */
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
