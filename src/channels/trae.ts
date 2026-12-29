/**
 * Trae 渠道（omc-trae-oauth 插件）。
 *
 * 2026-12-29 迁移：Trae 由 CPA 原生插件 **`omc-trae-oauth`**（v0.1.4+）承载，
 * 旧的 `mmqz/cpa-multi-plugins` `trae.dll` 已停用 —— 它走 v3 通道，被上游
 * `4011 access_rejected [U002]` 拒了（2026-12-26 起），而 omc 插件改走 Trae CN
 * 桌面端的 `v5/generate` 通道，并会为旧设备形状派生 15 位数字 / 64 位 hex 设备号。
 *
 * 与旧插件的差别（改这里前先读）：
 *
 * - **没有自定义管理接口**：旧插件那套 `/v0/management/plugins/trae/{accounts,credits,models/…}`
 *   已经不存在。账号在 CPA 的通用 `/v0/management/auth-files` 里（provider/type 仍是 `trae`）；
 *   额度走 omc 的 CPA 原生 quota 端点 —— **插件 id 是 `omc-trae-oauth`，凭据 provider 仍是 `trae`**；
 *   模型从 CPA 的 `auth-files/models` 逐凭据读。
 * - **没有签到**：omc 插件不提供每日签到 / 自动签到（签到在 Trae 官方客户端或网页做），
 *   所以 `capabilities.checkin` / `autoCheckin` 都为 false，`actions` 为空。
 * - **登录入口是 `trae-cn`**（CN 站）：omc 注册两个 OAuth 条目 `trae`（国际站）与
 *   `trae-cn`（CN 站），本仓当前的 Trae 账号都在 CN；国际站账号可在 CPA 控制台里登录。
 *
 * @module dsh-cpa-switch/channels/trae
 */

import type { ChannelSpec } from './spec.ts'

/** omc-trae-oauth 的配额响应（`GET /v0/management/plugins/omc-trae-oauth/quota?auth_index=…`）。 */
interface OmcQuotaPayload {
  subscription?: { plan?: unknown; tierName?: unknown }
  summary?: { key?: unknown; value?: unknown }[]
  groups?: { buckets?: { remainingFraction?: unknown; description?: unknown }[] }[]
}

export const TRAE = {
  id: 'trae',
  label: 'Trae',
  unit: 'credits',
  capabilities: {
    credits: true,
    // omc-trae-oauth 没有签到接口；不显示假按钮 / 自动签到开关（2026-12-29）
    checkin: false,
    tasks: false,
    autoCheckin: false,
    school: false,
    import: false,
    login: true,
    modelProbe: true,
  },
  aliasPrefix: 'trae',
  /**
   * 走 CPA 标准 OAuth 时的登录条目。
   *
   * ⚠️ 必须是 `trae-cn` 而不是 `trae`：omc 把两个站点注册成两个条目 ——
   * `trae` 会打开国际站（trae.ai），`trae-cn` 才是 CN 站（trae.cn）。
   */
  oauthProvider: 'trae-cn',
  /** 账号在 CPA 的 auth-files 里（omc 不暴露自己的 `/accounts` 端点）。 */
  accountsPath: '/v0/management/auth-files',
  /**
   * 模型目录从 CPA 的 `auth-files/models` 逐凭据读（omc 没有 `/models/groups`）。
   * `modelsPath` 是契约必填项；逐凭据分支命中时不会走到它 —— 这里写 CPA 的目录
   * 端点（实际模型目录来自 `auth-files/models`，见 `modelsFromCredentials`）。
   */
  modelsPath: '/v1/models',
  modelsFromCredentials: true,
  /**
   * 逐账号额度：omc 的 quota 端点要带 `auth_index`（POST body 或 GET query 均可，
   * 这里用 GET query —— 复用 `creditsPerAccount` 的 `{auth_index}` 替换）。
   */
  creditsPath: '/v0/management/plugins/omc-trae-oauth/quota?auth_index={auth_index}',
  creditsPerAccount: true,
  /**
   * 解析 omc 的配额响应。
   *
   * 形状（实测 2026-12-29）：
   * `{ subscription:{plan:"Credits",tierName:"Trae CN"}, summary:[{key:"credits",value:2350}],
   *    groups:[{buckets:[{description:"2,350 / 2,350 credits left", remainingFraction:1, …}]}] }`
   *
   * **剩余与总额都从 bucket 的 `description` 读**（`N / M credits left`）——
   * 只信 summary 的 `value` 就没有总量、也不该凭空造分母。取不到就返回 undefined
   * （界面显示 `—`），不编 0。
   */
  parseAccountCredits: (payload, _account) => {
    const data = payload as OmcQuotaPayload | undefined
    for (const group of data?.groups ?? []) {
      for (const bucket of group.buckets ?? []) {
        const description = typeof bucket.description === 'string' ? bucket.description : ''
        const match = /([\d,]+(?:\.\d+)?)\s*\/\s*([\d,]+(?:\.\d+)?)\s*credits?\s+left/iu.exec(
          description,
        )
        if (match?.[1] !== undefined && match[2] !== undefined) {
          const remain = Number(match[1].replace(/,/gu, ''))
          const size = Number(match[2].replace(/,/gu, ''))
          if (Number.isFinite(remain) && Number.isFinite(size) && size > 0) {
            return {
              remain,
              size,
              used: Math.max(0, size - remain),
              packages: [],
              unlimited: false,
              known: true,
            }
          }
        }
      }
    }
    // 退路：summary 里 key=credits 的 value（只有剩余；总量与已用留 undefined）
    const hit = (data?.summary ?? []).find(
      (item) => String(item.key ?? '').toLowerCase() === 'credits',
    )
    const value = Number(hit?.value)
    if (Number.isFinite(value) && hit !== undefined) {
      return { remain: value, packages: [], unlimited: false, known: true }
    }
    return undefined
  },
  actions: {},
  /** auth-files 里只留 Trae 自己的凭据（provider/type 为 `trae` 或 `trae-cn`）。 */
  accountFilter: (raw) => {
    const provider = String(raw.provider ?? '').toLowerCase()
    const type = String(raw.type ?? '').toLowerCase()
    return provider === 'trae' || provider === 'trae-cn' || type === 'trae' || type === 'trae-cn'
  },
  /**
   * CPA auth-files 的条目 → 账号行。
   *
   * `auth-files` 里没有 `auth_id` 字段（只有 `name`），而 `normalizeAccounts` 按
   * `auth_id` 做「需重新登录」/意图的键 —— 这里统一成凭据文件名（`.json`）。
   */
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.auth_id ?? raw.name ?? raw.id ?? ''),
    // 保留上游给的 nickname / label —— `displayName` 的兜底链靠它们（空串 / 渠道名
    // 该跳过什么都在 normalize.ts 判）；auth-files 的真实条目没有 nickname，用 label。
    ...(typeof raw.nickname === 'string' ? { nickname: raw.nickname } : {}),
    ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
    disabled: raw.disabled === true,
    status: raw.status,
  }),
  /**
   * 模型 id 去重：omc 对同一个模型会同时给裸名（`kimi-k3`）与 `Trae/` 前缀形态
   * （`Trae/kimi-k3`）。只留裸名那一份 —— 与推送行的首选形态（无斜杠裸名）一致，
   * 面板的「模型」弹窗里同一个模型就不会出现两行。
   */
  mapModelIds: (ids) => {
    const bare = new Set(ids.filter((id) => !/^(?:Trae|trae)\//u.test(id)))
    return ids.filter((id) => bare.has(id) || !/^(?:Trae|trae)\//u.test(id))
  },
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
