/**
 * 写操作返回的**归一**：把各渠道形状不同的返回翻译成同一个 ActionOutcome。
 *
 * 判据层（纯函数、零 IO）—— 只回答「发生了什么」，怎么说由浏览器侧的
 * `report.tsx` 决定（见[架构 §4.9](../../docs/ARCHITECTURE.md) 的分工）。
 * 放在判据层而不是业务层，是因为它**不该碰网络、也不需要依赖**；
 * 越界由 `pnpm check:layering` 的 `judgement-no-io` 拦。
 *
 * @module dsh-cpa-switch/action-outcome
 */

import type { ActionFailure, ActionOutcome } from './contracts/domain.ts'

/** 从任意值里取一个有限数字；取不到给 0。 */
function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** 从任意值里取一个非空字符串；取不到给空串。 */
function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 依次取第一个非空字符串；全空则给 `fallback`。 */
function firstNonEmpty(...values: readonly unknown[]): string {
  for (const value of values) {
    const s = str(value)
    if (s !== '') return s
  }
  return typeof values[values.length - 1] === 'string' ? str(values[values.length - 1]) : ''
}

/**
 * 把 CPA 某个写操作的返回归一成 {@link ActionOutcome}。
 *
 * ⚠️ **这层不含任何文案** —— 它只回答「发生了什么」，怎么说由浏览器侧的
 * `report.tsx` 决定（见[架构 §4.9](../../docs/ARCHITECTURE.md) 的分工）。
 *
 * 形状来自 2026-10-04 对四个渠道的实测：
 * ```
 * { results: [{ success, skipped, reason, message, total_credits, nickname }],
 *   summary:  { total, success, already, fail, elapsed_ms } }
 * ```
 * `summary` 只在部分渠道出现（trae 有，workbuddy / qoder 没有），
 * 所以两条取值路径都要走通。
 */
export function normalizeActionOutcome(payload: unknown): ActionOutcome {
  const root = (payload ?? {}) as Record<string, unknown>
  /**
   * Loomy 的签到/任务返回 `{items:[…]}`（不是 `results[]`）；cpa-workbuddy 是
   * `results[]`；旧三渠道也是 `results[]`。这里统一收──否则 Loomy 的「全部签到」
   * 会 total=0，界面上连「已签到」都报不出来。
   */
  const results = Array.isArray(root.results)
    ? (root.results as Record<string, unknown>[])
    : Array.isArray(root.items)
      ? (root.items as Record<string, unknown>[])
      : []
  const summary =
    (Array.isArray(root.summary)
      ? undefined
      : (root.summary as Record<string, unknown> | undefined)) ?? {}

  const failures: ActionFailure[] = []
  let credits = 0
  let succeeded = 0
  let already = 0
  let failed = 0

  const nameOf = (item: Record<string, unknown>): string =>
    firstNonEmpty(
      item.nickname,
      item.label,
      item.name,
      item.phone,
      item.file,
      item.auth_index,
      '(unknown)',
    )

  for (const item of results) {
    const outcome = str(item.outcome)
    /**
     * cpa-workbuddy 的 DailyActionResult 用 `outcome` 表达结果：
     * `claimed`（本次领到）/ `done`（今日已签）/ `inactive` / `ineligible` / `failed`。
     * 它没有 success / skipped / total_credits / summary —— 不认这组字段就是
     * 把每个成功签到都报成「失败」。
     */
    if (outcome !== '') {
      if (outcome === 'claimed') {
        // 只有 claimed 的 credit 是本次净增量；done 上的 credit 是「今日额度」，
        // 不是本次新到账 —— 加进去会把「已签到」误报成「+900」。
        credits += num(item.credit)
        succeeded += 1
        continue
      }
      if (outcome === 'done') {
        already += 1
        continue
      }
      failed += 1
      failures.push({
        nickname: nameOf(item),
        reason: firstNonEmpty(item.message, item.reason, outcome),
      })
      continue
    }
    /**
     * Loomy 签到：`{ok, already, skipped, error, phone, file}`。
     * `ok:true + already:true` 是「今天已签过」；`ok:true + already:false` 才本次领取。
     * 没有 success / skipped 标志，也没有 summary。
     */
    if (typeof item.ok === 'boolean' && typeof item.already === 'boolean') {
      if (item.skipped === true) {
        already += 1
        continue
      }
      if (item.ok === true) {
        if (item.already === true) already += 1
        else succeeded += 1
        continue
      }
      failed += 1
      failures.push({
        nickname: nameOf(item),
        reason: firstNonEmpty(item.error, item.message, item.reason, ''),
      })
      continue
    }
    /**
     * Loomy 任务领取：`{phone, file, claimed:[…], points, failed:[…], error?}`。
     * 没有 success 标志；`claimed` 为空且没有失败 = 今天已领过/没有可领任务。
     */
    if (
      Object.prototype.hasOwnProperty.call(item, 'claimed') ||
      Object.prototype.hasOwnProperty.call(item, 'points')
    ) {
      credits += num(item.points)
      const claimed = Array.isArray(item.claimed) ? item.claimed : []
      const failedList = Array.isArray(item.failed)
        ? item.failed.filter((entry): entry is string => typeof entry === 'string')
        : []
      const error = str(item.error)
      if (error !== '') {
        failed += 1
        failures.push({ nickname: nameOf(item), reason: error })
      } else if (failedList.length > 0) {
        failed += 1
        failures.push({ nickname: nameOf(item), reason: failedList.join('；') })
      } else if (claimed.length > 0) {
        succeeded += 1
      } else {
        already += 1
      }
      continue
    }
    credits += num(item.total_credits) + (item.total_credits === undefined ? num(item.credit) : 0)
    // `skipped` 优先于 `success`：已签到的账号 `success` 也可能是 true。
    // Trae 0.12.82 只回 `already_checked_in: true`（没有 skipped / summary），
    // 同样表示今日已签，不能落进失败分支。
    if (
      item.already_checked_in === true ||
      item.skipped === true ||
      str(item.reason) === 'already'
    ) {
      already += 1
      continue
    }
    if (item.success === true) {
      succeeded += 1
      continue
    }
    failed += 1
    failures.push({
      /**
       * 名字的兜底链。**必须落到一个非空值** —— 界面靠它指名道姓，空名字
       * 等于白报。ZCode 的 `nickname` 实测就是空串，所以这条不是理论风险。
       */
      nickname: nameOf(item),
      reason: firstNonEmpty(item.reason, item.message, item.error, ''),
    })
  }

  const hasSummary =
    summary.total !== undefined ||
    summary.success !== undefined ||
    summary.already !== undefined ||
    summary.fail !== undefined

  return {
    // summary 优先；没有就用 results 累加出来的
    total: hasSummary ? num(summary.total) : results.length,
    succeeded: hasSummary ? num(summary.success) : succeeded,
    already: hasSummary ? num(summary.already) : already,
    failed: hasSummary ? num(summary.fail) : failed,
    credits,
    failures,
  }
}
