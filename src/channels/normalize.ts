/**
 * 上游 `/accounts` + `/credits` → 统一形状的账号。
 *
 * 这一层只做搬运与兜底，**不编值**：上游没给的字段就是 `undefined` / `null`，
 * 由界面决定怎么显示（见 [架构说明](../../docs/ARCHITECTURE.md) 的 F40）。
 *
 * @module dsh-cpa-switch/channels/normalize
 */

import type { CreditEntry, NormalizedAccount } from '../contracts/domain.ts'
import { CHANNEL_IDS, channelLabel, channelOf } from './registry.ts'
import type { AccountPayload } from './spec.ts'

/** 额度接口的 error 是否像「登录态掉了」（401 / credential rejected / invalid grant）。
 *  ⚠️ 渠道层是纯数据层，不许 import ../relogin.ts（check:layering）。 */
function looksLikeCreditAuthError(error: unknown): boolean {
  if (typeof error !== 'string') return false
  return /\b401\b|unauthori[sz]ed|credential rejected|invalid[ _-]?grant|session[_ ]dead|token[_ ]expired|\b20101\b|重新登录/i.test(
    error,
  )
}

/**
 * 账号的显示名。
 *
 * 兜底链有两处**不是** `??` 能解决的：
 *
 * 1. **空串**。ZCode 实测 `nickname: ""`（2026-10-04）—— `'' ?? x` 的结果是 `''`，
 *    所以整条链根本走不到，卡片顶部直接空掉、比别的卡矮一截。
 * 2. **渠道名当昵称没意义**。`label` 在 qoder / workbuddy / zcode 上恒等于渠道名
 *    本身（实测 `label: "qoder"`），拿它兜底等于在卡片上写「Qoder」。
 *
 * 所以：空串与非空都要判；`label` 只在**不是渠道名**时采用；最后退到
 * `auth_id`（去掉 `.json`）—— 那是凭据文件名，稳定、可读、每个账号唯一。
 */
function displayName(account: AccountPayload): string {
  const nickname = typeof account.nickname === 'string' ? account.nickname.trim() : ''
  if (nickname !== '') return nickname

  const label = typeof account.label === 'string' ? account.label.trim() : ''
  if (label !== '' && !isChannelName(label)) return label

  const authId = typeof account.auth_id === 'string' ? account.auth_id.trim() : ''
  if (authId !== '') return authId.replace(/\.json$/u, '')

  return typeof account.auth_index === 'string' ? account.auth_index : ''
}

/**
 * 这个 `label` 是不是就是渠道名本身。
 *
 * 判据：与该渠道的展示名（如 `zcode` → `ZCode`）或渠道 id 相同。
 * 相等即认为它不标识**某个账号**。
 */
function isChannelName(label: string): boolean {
  const lower = label.toLowerCase()
  for (const id of CHANNEL_IDS) {
    if (channelLabel(id).toLowerCase() === lower) return true
  }
  return (CHANNEL_IDS as readonly string[]).includes(lower)
}

/**
 * 把某渠道的账号列表 + 余额合并成统一形状。
 *
 * @param plugin - 渠道 id。
 * @param accountsPayload - `/accounts` 的原始返回。
 * @param creditsPayload - `/credits` 的原始返回（可为空）。
 * @param reloginOf - 凭据名（`auth_id`）→ 是否需要重新登录。
 *   **不传 = 不知道**（该渠道没读到 `auth-files`），此时 `needsRelogin` 留 `undefined`，
 *   界面据此**不显示**那条提示 —— 与「知道它是好的」是两件事（见 `src/relogin.ts`）。
 * @returns 统一形状的账号数组；未知渠道返回空数组。
 */
export function normalizeAccounts(
  plugin: string,
  accountsPayload: unknown,
  creditsPayload: unknown,
  reloginOf?: (authId: string) => boolean | undefined,
): NormalizedAccount[] {
  const channel = channelOf(plugin)
  if (channel === undefined) return []

  const creditsMap =
    creditsPayload === undefined
      ? new Map<unknown, CreditEntry>()
      : channel.parseCredits(creditsPayload)

  /* 额度接口对某个账号回的 error（如 401 credential rejected）→ 视作「需要重新登录」。
     实测 workbuddy：auth-files 的 note 没写 session dead，但 credits 有 error；
     只认 note 会漏掉它（界面上只有「额度读不到」而没有「重新登录」按钮）。 */
  const creditErrorIndexes = new Set<unknown>()
  if (creditsPayload !== undefined && creditsPayload !== null) {
    const p = creditsPayload as { accounts?: unknown[]; results?: unknown[] }
    /**
     * workbuddy 的 credits 用 `accounts[]`，Trae 的 credits 用 `results[]`（都有 error）。
     * 之前只看 accounts → Trae 的 `error: "upstream session_dead (http 401)"` / `token_expired: true`
     * 全被漏掉，界面上就不会出「需重新登录」+「重新登录」按钮（2026-12-26 实测）。
     */
    for (const list of [p.accounts, p.results]) {
      if (!Array.isArray(list)) continue
      for (const it of list) {
        const row = it as {
          auth_index?: unknown
          auth_id?: unknown
          error?: unknown
          token_expired?: unknown
        }
        if (row.token_expired === true || looksLikeCreditAuthError(row.error)) {
          creditErrorIndexes.add(row.auth_index ?? row.auth_id)
        }
      }
    }
  }

  const payload = accountsPayload as
    { accounts?: AccountPayload[]; results?: AccountPayload[] } | undefined
  /**
   * 四种渠道插件的 `/accounts` 有两种历史形状（`accounts` / `results`），
   * 两种都要认。
   *
   * ⚠️ 形状认不出来时**返回空数组**是这里唯一的兜底，而空数组在面板上与
   * 「这个渠道没有号」同形 —— 所以形状知识必须留在 spec 那一侧，
   * 不许在这里靠「多猜几种」补。
   */
  const rawList0 = Array.isArray(payload?.accounts)
    ? payload.accounts
    : Array.isArray(payload?.results)
      ? payload.results
      : Array.isArray((payload as { files?: unknown[] } | undefined)?.files)
        ? (payload as { files: AccountPayload[] }).files
        : []
  const rawList =
    channel.accountFilter === undefined
      ? rawList0
      : rawList0.filter((a) => channel.accountFilter!(a as Record<string, unknown>))

  const mappedList =
    channel.mapAccount === undefined
      ? rawList
      : rawList.map((a) => channel.mapAccount!(a as Record<string, unknown>) as AccountPayload)
  return mappedList.map((account) => {
    const credit = creditsMap.get(account.auth_index)
    /**
     * ⚠️ 键用 `authId`（凭据文件名）而不是 `authIndex`：`auth-files` 里
     * 两列都有，但那是**两份数据源**，只有文件名是逐字节相同的那一个
     * （`auth_index` 在上游重写文件后仍稳定，但它不是跨接口的通用标识 ——
     * 见 `contracts/domain.ts` 的 `authId` 注释）。
     */
    const authId = typeof account.auth_id === 'string' ? account.auth_id : ''
    const fromNote = reloginOf === undefined ? undefined : reloginOf(authId)
    const needsRelogin =
      fromNote === true || creditErrorIndexes.has(account.auth_index) ? true : fromNote
    return {
      authIndex: account.auth_index,
      authId: account.auth_id,
      nickname: displayName(account),
      disabled: account.disabled === true,
      exhausted: account.exhausted === true,
      plan: account.plan,
      region: account.region,
      status: account.status,
      credits: credit ?? null,
      checkin: channel.parseCheckin(account, credit),
      ...(needsRelogin === undefined ? {} : { needsRelogin }),
    }
  })
}
