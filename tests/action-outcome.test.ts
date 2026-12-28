/**
 * `normalizeActionOutcome` —— 写操作返回的归一层。
 *
 * 守三件事，缺一件就退化成「只弹个『签到 ✓』」：
 * 1. `summary` 缺失的渠道（workbuddy / qoder 实测）能从 `results[]` 累加出同样的数；
 * 2. `total_credits` 是**本次净增量**，逐个累加；
 * 3. 失败项**带账号名与原因**，且名字**绝不为空**（ZCode 的 `nickname` 实测是空串）。
 */

import { describe, expect, it } from 'vitest'
import { normalizeActionOutcome } from '../src/action-outcome.ts'

describe('normalizeActionOutcome', () => {
  it('读 summary（有 summary 的渠道，如 trae）', () => {
    const outcome = normalizeActionOutcome({
      results: [{ success: true, total_credits: 100 }],
      summary: { total: 2, success: 1, already: 1, fail: 0, elapsed_ms: 478 },
    })
    expect(outcome.total).toBe(2)
    expect(outcome.succeeded).toBe(1)
    expect(outcome.already).toBe(1)
    expect(outcome.failed).toBe(0)
    expect(outcome.credits).toBe(100)
  })

  /** workbuddy / qoder 实测**没有** `summary`，只有 `results[]`。 */
  it('没有 summary 时从 results 累加出同样的形状', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { success: true, total_credits: 50, nickname: 'a' },
        { success: true, total_credits: 70, nickname: 'b' },
        { skipped: true, reason: 'already', nickname: 'c' },
      ],
    })
    expect(outcome.total).toBe(3)
    expect(outcome.succeeded).toBe(2)
    expect(outcome.already).toBe(1)
    expect(outcome.failed).toBe(0)
    expect(outcome.credits).toBe(120)
  })

  it('已签到（skipped）不计入 succeeded', () => {
    // 实测 trae 的形状：skipped:true 时 success 也可能是 true
    const outcome = normalizeActionOutcome({
      results: [{ success: true, skipped: true, reason: 'already', total_credits: 0 }],
    })
    expect(outcome.already).toBe(1)
    expect(outcome.succeeded).toBe(0)
  })

  it('Trae 只回 already_checked_in 且无 summary 时算已签到而非失败', () => {
    const outcome = normalizeActionOutcome({
      provider: 'trae',
      results: [
        {
          already_checked_in: true,
          auth_index: 'a',
          credits: 50,
          extra_credits: 100,
          nickname: '用户A',
        },
        {
          already_checked_in: true,
          auth_index: 'b',
          credits: 50,
          extra_credits: 100,
          nickname: '用户B',
        },
      ],
    })
    expect(outcome).toMatchObject({ total: 2, succeeded: 0, already: 2, failed: 0 })
    expect(outcome.failures).toEqual([])
  })

  /**
   * cpa-workbuddy（WorkBuddy 浏览器 OAuth 版）的 `DailyActionResult`：
   * `{ outcome: 'claimed' | 'done' | 'inactive' | 'ineligible' | 'failed', credit, label, message }`。
   *
   * 不认这个形状的直接后果是：9 个都已签到的号会让「全部签到」弹出
   * 「签到失败：…（今日已签到）×9」；用户看到截图后反馈的正是这一条。
   */
  it('WorkBuddy(cpa-workbuddy)：outcome=done 全是「已签到」，不算失败', () => {
    const outcome = normalizeActionOutcome({
      results: Array.from({ length: 9 }, (_, i) => ({
        auth_index: `idx-${i}`,
        auth_id: `wb-${i}.json`,
        label: `WorkBuddy · 号${i + 1}`,
        outcome: 'done',
        message: '今日已签到',
      })),
    })
    expect(outcome).toMatchObject({ total: 9, succeeded: 0, already: 9, failed: 0, credits: 0 })
    expect(outcome.failures).toEqual([])
  })

  it('WorkBuddy(cpa-workbuddy)：claimed/done/ineligible/inactive/failed 分别计数', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { label: '甲', outcome: 'claimed', credit: 50, message: '签到成功' },
        { label: '乙', outcome: 'done', message: '今日已签到' },
        {
          auth_index: 'idx-c',
          outcome: 'ineligible',
          message: '当前账号暂不具备签到资格',
        },
        { label: '丁', outcome: 'inactive', message: '当前签到活动未开启' },
        { auth_index: 'idx-e', outcome: 'failed', message: '凭证已失效，请重新登录' },
      ],
    })
    expect(outcome.total).toBe(5)
    expect(outcome.succeeded).toBe(1)
    expect(outcome.already).toBe(1)
    expect(outcome.failed).toBe(3)
    expect(outcome.credits).toBe(50)
    expect(outcome.failures).toEqual([
      { nickname: 'idx-c', reason: '当前账号暂不具备签到资格' },
      { nickname: '丁', reason: '当前签到活动未开启' },
      { nickname: 'idx-e', reason: '凭证已失效，请重新登录' },
    ])
  })

  it('WorkBuddy(cpa-workbuddy)：done 上的 credit 是今日额度，不计入本次净增量', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { label: '甲', outcome: 'claimed', credit: 50 },
        { label: '乙', outcome: 'done', credit: 100 },
        { label: '丙', outcome: 'done', credit: 100 },
      ],
    })
    expect(outcome).toMatchObject({ total: 3, succeeded: 1, already: 2, failed: 0, credits: 50 })
  })

  it('Loomy：items[] 里 ok+already 全为已签到 → 已签到而非 total=0/失败', () => {
    const outcome = normalizeActionOutcome({
      items: [
        {
          auth_index: 'a',
          phone: '136****1835',
          file: 'loomy-1835.json',
          ok: true,
          already: true,
          daily_quota: 5000,
          daily_balance: 5000,
        },
        {
          auth_index: 'b',
          phone: '133****3371',
          file: 'loomy-3371.json',
          ok: true,
          already: true,
          daily_quota: 5000,
          daily_balance: 5000,
        },
      ],
    })
    expect(outcome).toMatchObject({ total: 2, succeeded: 0, already: 2, failed: 0, credits: 0 })
    expect(outcome.failures).toEqual([])
  })

  it('Loomy：本次领取 / 已签到 / 失败 / skipped 分别计数', () => {
    const outcome = normalizeActionOutcome({
      items: [
        {
          auth_index: 'a',
          phone: '136****1835',
          ok: true,
          already: false,
          daily_quota: 5000,
          daily_balance: 5000,
        },
        { auth_index: 'b', phone: '133****3371', ok: true, already: true },
        { auth_index: 'c', phone: '159****4823', ok: false, already: false, error: '签到接口超时' },
        {
          auth_index: 'd',
          phone: '138****0000',
          ok: false,
          already: false,
          skipped: true,
          error: '已停用，跳过',
        },
      ],
    })
    expect(outcome).toMatchObject({ total: 4, succeeded: 1, already: 2, failed: 1, credits: 0 })
    expect(outcome.failures).toEqual([{ nickname: '159****4823', reason: '签到接口超时' }])
  })

  it('Loomy：任务领取 items[] 的 claimed/points/error 归一', () => {
    const outcome = normalizeActionOutcome({
      items: [
        { phone: '136****1835', file: 'a.json', claimed: ['任务A', '任务B'], points: 300 },
        { phone: '133****3371', file: 'b.json', claimed: [], points: 0 },
        { phone: '159****4823', file: 'c.json', error: '读取任务失败：timeout' },
      ],
      points: 300,
    })
    expect(outcome).toMatchObject({ total: 3, succeeded: 1, already: 1, failed: 1, credits: 300 })
    expect(outcome.failures).toEqual([{ nickname: '159****4823', reason: '读取任务失败：timeout' }])
  })

  it('累加本次净增量（不是余额差值）', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { success: true, total_credits: 100 },
        { success: true, total_credits: 20 },
      ],
    })
    expect(outcome.credits).toBe(120)
  })

  it('total_credits 缺失或非数时按 0 计', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { success: true },
        { success: true, total_credits: 'x' },
        { success: true, total_credits: null },
      ],
    })
    expect(outcome.credits).toBe(0)
    expect(outcome.succeeded).toBe(3)
  })

  it('失败项带账号名与原因', () => {
    const outcome = normalizeActionOutcome({
      results: [{ success: false, nickname: 'Zayn', reason: 'rate_limited' }],
    })
    expect(outcome.failed).toBe(1)
    expect(outcome.failures).toEqual([{ nickname: 'Zayn', reason: 'rate_limited' }])
  })

  /** 名字为空时要退到凭据文件名 —— 界面靠它指名道姓。 */
  it('nickname 为空时退到 name / auth_index，绝不留空', () => {
    const outcome = normalizeActionOutcome({
      results: [
        { success: false, nickname: '', name: 'zcode-zai-9327.json', reason: 'boom' },
        { success: false, nickname: '   ', name: '', auth_index: 'idx-2', reason: 'boom' },
        { success: false, reason: 'boom' },
      ],
    })
    expect(outcome.failures.map((f) => f.nickname)).toEqual([
      'zcode-zai-9327.json',
      'idx-2',
      '(unknown)',
    ])
    // 一个都不能是空串 —— 空名字等于没报
    expect(outcome.failures.every((f) => f.nickname !== '')).toBe(true)
  })

  it('reason 缺失时退回 message', () => {
    const outcome = normalizeActionOutcome({
      results: [{ success: false, nickname: 'a', message: '上游说不行' }],
    })
    expect(outcome.failures[0]?.reason).toBe('上游说不行')
  })

  it('summary 优先于 results 累加（上游给了就信上游）', () => {
    const outcome = normalizeActionOutcome({
      results: [{ success: true }],
      summary: { total: 9, success: 9, already: 0, fail: 0 },
    })
    expect(outcome.total).toBe(9)
    expect(outcome.succeeded).toBe(9)
  })

  it('空 / 非对象输入不抛，各计数为 0', () => {
    for (const input of [undefined, null, {}, 'x', 42, []]) {
      const outcome = normalizeActionOutcome(input)
      expect(outcome.total).toBe(0)
      expect(outcome.credits).toBe(0)
      expect(outcome.failures).toEqual([])
    }
  })

  it('summary 是数组时按「没有 summary」处理', () => {
    const outcome = normalizeActionOutcome({
      results: [{ success: true, nickname: 'a' }],
      summary: [],
    })
    expect(outcome.total).toBe(1)
  })
})
