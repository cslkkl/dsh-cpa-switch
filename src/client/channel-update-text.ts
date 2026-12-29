/**
 * 按渠道检查渠道插件更新的展示判定（纯函数，Node 侧可测）。
 *
 * 与旧的 `update-text.ts`（单个合集包）分开：现在每个渠道有各自的上游仓库，
 * 状态需要同时在一条话里表达「哪些可更新 / 哪些已是最新 / 哪些查不到 / 哪个没有上游」。
 *
 * 口径不变：
 * - 查不到上游 ≠ 已是最新；
 * - 已是最新时不给更新按钮；
 * - Trae 没有可用上游源是**已知事实**，不等于检查失败，也不挡其它渠道显示「已是最新」。
 */

import type { Translate } from './locales.ts'
import type { UpdateAction, UpdateView } from './update-text.ts'

/** 宿主 `GET /api/v1/cpa/channel-plugins-update` 的一个渠道项。 */
export interface ChannelPluginUpdateEntryInfo {
  readonly channel?: unknown
  readonly label?: unknown
  readonly pluginId?: unknown
  /** CPA 报的已装版本；null = 清单里没有。 */
  readonly installed?: unknown
  readonly latest?: unknown
  readonly hasUpdate?: unknown
  readonly unavailable?: unknown
  readonly error?: unknown
}

/** 宿主按渠道检查的返回。 */
export interface ChannelPluginsUpdateInfo {
  readonly ok?: boolean
  readonly entries?: readonly ChannelPluginUpdateEntryInfo[]
  readonly error?: string
  readonly checkedAt?: string
}

/** 按渠道更新跑完的结果（POST 返回）。 */
export interface ChannelPluginsUpdateOutcome {
  readonly ok?: boolean
  readonly stopped?: unknown
  readonly updated?: readonly {
    readonly label?: unknown
    readonly tag?: unknown
    readonly offline?: unknown
  }[]
  readonly failed?: readonly { readonly label?: unknown; readonly error?: unknown }[]
  readonly error?: unknown
}

/** 渠道自愈的结果（POST `{action:'repair'}` 返回）。 */
export interface ChannelPluginsRepairOutcome {
  readonly ok?: boolean
  readonly started?: unknown
  readonly updated?: readonly {
    readonly label?: unknown
    readonly tag?: unknown
    readonly offline?: unknown
  }[]
  readonly failed?: readonly { readonly label?: unknown; readonly error?: unknown }[]
  readonly error?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 把多渠道路由状态压成**一行话 + 一个动作**。
 *
 * - 有 `hasUpdate === true` 或已装版本未知 → 「可更新」+ 更新按钮；
 * - 全部已知且相同（+ Trae 无上游源）→ 「已是最新」，不给按钮；
 * - 有查询失败且没有可更新的 → 「检查失败」+ 重试；
 * - 未知 / 无法识别的响应 → 沉默，不编结论。
 */
export function channelUpdatesView(
  info: ChannelPluginsUpdateInfo | undefined,
  t: Translate,
): UpdateView {
  if (info === undefined) return { line: '', action: 'none' }
  if (info.ok === false) {
    return {
      line: t('pluginUpdateCheckFailedWith', { reason: info.error ?? '' }),
      action: 'retry',
    }
  }
  if (!Array.isArray(info.entries) || info.entries.length === 0) {
    return { line: '', action: 'none' }
  }

  const updates: string[] = []
  const unknown: string[] = []
  const current: string[] = []
  const failures: string[] = []
  const unavailable: string[] = []
  let recognized = 0

  for (const entry of info.entries) {
    if (entry === null || typeof entry !== 'object') continue
    const label = text(entry.label) || text(entry.channel)
    if (label === '') continue
    if (entry.unavailable === true) {
      recognized += 1
      unavailable.push(t('channelPluginsUnavailable', { label }))
      continue
    }
    const error = text(entry.error)
    if (error !== '') {
      recognized += 1
      failures.push(t('channelPluginsEntryFailed', { label, reason: error }))
      continue
    }
    const latest = text(entry.latest)
    if (latest === '') continue
    recognized += 1
    const installed = text(entry.installed)
    if (installed === '') {
      unknown.push(t('channelPluginsEntryUnknown', { label, latest }))
      continue
    }
    if (entry.hasUpdate === true) {
      updates.push(t('channelPluginsEntryUpdate', { label, installed, latest }))
    } else {
      current.push(t('channelPluginsEntryCurrent', { label, tag: latest }))
    }
  }

  if (recognized === 0) return { line: '', action: 'none' }

  const action: UpdateAction =
    updates.length > 0 || unknown.length > 0 ? 'update' : failures.length > 0 ? 'retry' : 'none'
  const suffixes = [...failures, ...unavailable]
  if (updates.length > 0 || unknown.length > 0) {
    const line = t('channelPluginsAvailable', { detail: [...updates, ...unknown].join(' · ') })
    return { line: suffixes.length === 0 ? line : `${line}；${suffixes.join('；')}`, action }
  }
  if (failures.length > 0) {
    return { line: t('channelPluginsCheckFailed', { detail: suffixes.join('；') }), action }
  }
  return {
    line: t('channelPluginsCurrent', { detail: [...current, ...unavailable].join(' · ') }),
    action: 'none',
  }
}

/** 按渠道更新跑完后那一行话。 */
export function channelUpdatesResultLine(
  outcome: ChannelPluginsUpdateOutcome | null,
  t: Translate,
): string {
  if (outcome === null) return ''
  if (outcome.ok !== true) {
    const reason = text(outcome.error)
    return t('channelPluginsRunFailed', { reason })
  }
  const updated = Array.isArray(outcome.updated) ? outcome.updated : []
  const failed = Array.isArray(outcome.failed) ? outcome.failed : []
  const tags = updated
    .map((item) => {
      const base = [text(item.label), text(item.tag)].filter((part) => part !== '').join(' ')
      /** 内置兜底件必须点名：它可能是打包时的旧版，不是刚从上游拿的。 */
      return item.offline === true ? `${base}${t('channelPluginsBundledTag')}` : base
    })
    .filter((part) => part !== '')
    .join(' · ')
  let line = ''
  if (tags !== '') {
    line = t(outcome.stopped === true ? 'channelPluginsRunDoneStopped' : 'channelPluginsRunDone', {
      tags,
    })
  }
  if (failed.length > 0) {
    const detail = failed
      .map((item) => {
        const label = text(item.label) || 'plugin'
        return `${label}（${text(item.error) || 'unknown'}）`
      })
      .join(' · ')
    const partial = t('channelPluginsRunPartial', { detail })
    line = line === '' ? partial : `${line}；${partial}`
  }
  return line
}

/**
 * 渠道自愈跑完后那一行话（修复按钮）。
 *
 * ⚠️ **`ok: true` 不等于「都修好了」**：单个渠道下载失败时宿主仍回 ok（CPA 已重启、
 * 其余渠道已就位），失败挂在 `failed` 里。不读它，用户看到的就是「修复完成」而
 * 页签照旧 404 —— 2026-12-29 实机：对方机器 GitHub 下载不通，连点两次修复都没有
 * 任何一句原因。整笔失败（`ok: false`）走调用方原有的 reason 路径，这里不重复。
 */
export function channelRepairResultLine(
  outcome: ChannelPluginsRepairOutcome | null,
  t: Translate,
): string {
  if (outcome === null || outcome.ok !== true) return ''
  const failed = Array.isArray(outcome.failed) ? outcome.failed : []
  if (failed.length === 0) return ''
  const detail = failed
    .map((item) => {
      const label = text(item.label) || 'plugin'
      return `${label}（${text(item.error) || 'unknown'}）`
    })
    .join(' · ')
  return t('channelPluginsRepairPartial', { detail })
}
