/**
 * 按渠道插件更新的「一行话 + 动作」判据。
 *
 * 三个关键口径：
 * - 全部最新（Trae 无上游源）→ 已是最新，不给按钮；
 * - 有更新 → 报出各渠道版本差 + 「更新」按钮；
 * - 查不到上游 ≠ 已是最新；但 Trae 无上游源不算检查失败。
 */

import { describe, expect, it } from 'vitest'
import {
  channelRepairResultLine,
  channelUpdatesResultLine,
  channelUpdatesView,
} from '../src/client/channel-update-text.ts'
import { makeTranslate, zh } from '../src/client/locales.ts'

const t = makeTranslate((key) => zh[key])

describe('channelUpdatesView', () => {
  it('全部最新 + Trae 无上游源 → 已是最新，不给更新按钮', () => {
    const view = channelUpdatesView(
      {
        ok: true,
        entries: [
          {
            channel: 'workbuddy',
            label: 'WorkBuddy',
            installed: '0.2.3',
            latest: 'v0.2.3',
            hasUpdate: false,
          },
          { channel: 'trae', label: 'Trae', installed: '0.12.82', unavailable: true },
          {
            channel: 'loomy',
            label: '讯飞 Loomy',
            installed: '1.0.12',
            latest: 'v1.0.12',
            hasUpdate: false,
          },
          {
            channel: 'minimax-oauth',
            label: 'MiniMax',
            installed: '0.8.1',
            latest: 'v0.8.1',
            hasUpdate: false,
          },
        ],
      },
      t,
    )
    expect(view.line).toContain('已是最新')
    expect(view.line).toContain('WorkBuddy')
    expect(view.line).toContain('MiniMax')
    expect(view.line).toContain('Trae 无可用上游更新源')
    expect(view.line).not.toContain('查不到')
    expect(view.action).toBe('none')
  })

  it('有更新 → 列出版本差，给出更新按钮', () => {
    const view = channelUpdatesView(
      {
        ok: true,
        entries: [
          {
            channel: 'workbuddy',
            label: 'WorkBuddy',
            installed: '0.2.2',
            latest: 'v0.2.3',
            hasUpdate: true,
          },
          { channel: 'trae', label: 'Trae', installed: '0.12.82', unavailable: true },
          {
            channel: 'loomy',
            label: '讯飞 Loomy',
            installed: '1.0.12',
            latest: 'v1.0.12',
            hasUpdate: false,
          },
          {
            channel: 'minimax-oauth',
            label: 'MiniMax',
            installed: '0.8.0',
            latest: 'v0.8.1',
            hasUpdate: true,
          },
        ],
      },
      t,
    )
    expect(view.line).toContain('可更新')
    expect(view.line).toContain('WorkBuddy 0.2.2 → v0.2.3')
    expect(view.line).toContain('MiniMax 0.8.0 → v0.8.1')
    expect(view.line).not.toContain('已是最新')
    expect(view.action).toBe('update')
  })

  it('已装版本未知 → 报未知 + 更新按钮（不编「已是最新」）', () => {
    const view = channelUpdatesView(
      {
        ok: true,
        entries: [{ channel: 'loomy', label: '讯飞 Loomy', installed: null, latest: 'v1.0.12' }],
      },
      t,
    )
    expect(view.line).toContain('已装版本未知')
    expect(view.line).toContain('v1.0.12')
    expect(view.action).toBe('update')
  })

  it('有渠道查不到上游且没有更新 → 检查失败 + 重试，不说已是最新', () => {
    const view = channelUpdatesView(
      {
        ok: true,
        entries: [
          {
            channel: 'workbuddy',
            label: 'WorkBuddy',
            installed: '0.2.3',
            latest: 'v0.2.3',
            hasUpdate: false,
          },
          { channel: 'loomy', label: '讯飞 Loomy', installed: '1.0.12', error: 'HTTP 403' },
          { channel: 'trae', label: 'Trae', installed: '0.12.82', unavailable: true },
        ],
      },
      t,
    )
    expect(view.line).toContain('检查失败')
    expect(view.line).toContain('HTTP 403')
    expect(view.line).not.toContain('已是最新')
    expect(view.action).toBe('retry')
  })

  it('有更新且有渠道查询失败 → 仍给更新按钮，并注明失败渠道', () => {
    const view = channelUpdatesView(
      {
        ok: true,
        entries: [
          {
            channel: 'workbuddy',
            label: 'WorkBuddy',
            installed: '0.2.2',
            latest: 'v0.2.3',
            hasUpdate: true,
          },
          { channel: 'loomy', label: '讯飞 Loomy', installed: '1.0.12', error: 'HTTP 403' },
        ],
      },
      t,
    )
    expect(view.line).toContain('可更新')
    expect(view.line).toContain('HTTP 403')
    expect(view.action).toBe('update')
  })

  it('顶层失败（如 CPA 未运行读不到已装版本）→ 查不到 + 重试', () => {
    const view = channelUpdatesView({ ok: false, error: 'connect ECONNREFUSED' }, t)
    expect(view.line).toContain('查不到')
    expect(view.line).toContain('ECONNREFUSED')
    expect(view.line).not.toContain('已是最新')
    expect(view.action).toBe('retry')
  })

  it('还没读到 / 空 entries → 沉默，不给按钮', () => {
    expect(channelUpdatesView(undefined, t)).toEqual({ line: '', action: 'none' })
    expect(channelUpdatesView({ ok: true, entries: [] }, t)).toEqual({ line: '', action: 'none' })
  })
})

describe('channelUpdatesResultLine', () => {
  it('没跑过时为空串', () => {
    expect(channelUpdatesResultLine(null, t)).toBe('')
  })

  it('成功且 CPA 没停 → 列出更新到的版本', () => {
    const line = channelUpdatesResultLine(
      {
        ok: true,
        stopped: false,
        updated: [
          { label: 'WorkBuddy', tag: 'v0.2.3' },
          { label: 'MiniMax', tag: 'v0.8.1' },
        ],
        failed: [],
      },
      t,
    )
    expect(line).toContain('已更新到')
    expect(line).toContain('WorkBuddy v0.2.3')
    expect(line).toContain('MiniMax v0.8.1')
    expect(line).not.toContain('停止')
  })

  it('CPA 被停掉必须说出来', () => {
    const line = channelUpdatesResultLine(
      { ok: true, stopped: true, updated: [{ label: 'WorkBuddy', tag: 'v0.2.3' }], failed: [] },
      t,
    )
    expect(line).toContain('CPA 已停止')
  })

  it('部分失败：成功与失败都要点名', () => {
    const line = channelUpdatesResultLine(
      {
        ok: true,
        stopped: true,
        updated: [{ label: 'WorkBuddy', tag: 'v0.2.3' }],
        failed: [{ label: 'MiniMax', error: '解压失败：tar 退出码 2' }],
      },
      t,
    )
    expect(line).toContain('WorkBuddy v0.2.3')
    expect(line).toContain('部分渠道插件更新失败')
    expect(line).toContain('MiniMax')
    expect(line).toContain('tar 退出码 2')
  })

  it('顶层失败带原因', () => {
    const line = channelUpdatesResultLine({ ok: false, error: 'foreign-instance' }, t)
    expect(line).toContain('更新失败')
    expect(line).toContain('foreign-instance')
  })
})

/**
 * 「修复」按钮的结果话术（2026-12-29 实机：对方机器 GitHub 下载不通，
 * 连点两次修复都「没反馈但页签照旧 404」）。
 */
describe('channelRepairResultLine', () => {
  it('⚠️ ok 但部分渠道没修好 → 点名渠道与原因（不把无信息成功留给界面）', () => {
    const line = channelRepairResultLine(
      {
        ok: true,
        started: true,
        updated: [],
        failed: [{ label: 'WorkBuddy', error: '下载失败：connect timeout' }],
      },
      t,
    )
    expect(line).toContain('没修好')
    expect(line).toContain('WorkBuddy（下载失败：connect timeout）')
  })

  it('全部修好 → 空串（调用方不显示）', () => {
    expect(
      channelRepairResultLine(
        { ok: true, started: true, updated: [{ label: 'WorkBuddy', tag: 'v0.2.3' }], failed: [] },
        t,
      ),
    ).toBe('')
  })

  it('整笔失败与 null → 空串（走调用方 reason 路径，不重复）', () => {
    expect(channelRepairResultLine({ ok: false, error: '停不掉正在运行的 CPA' }, t)).toBe('')
    expect(channelRepairResultLine(null, t)).toBe('')
  })
})
