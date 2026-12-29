/**
 * 环境准备的主流程：逐来源安装 → 写配置 → 探一次就位情况。
 *
 * 从 `index.ts` 拆出来：那里原本既是**再导出桶**又是**实现**，两件事混在一个文件里，
 * 于是「谁在用 prepare」要读完整份文件才知道。现在 `index.ts` 只做转出。
 *
 * ⚠️ **「要不要跳过」不在这里** —— 它在 [install.ts](install.ts) 的 `installSource`
 * 里，作为 `force` 参数。本文件只管**顺序**（先本体、后渠道）与**配置**。
 *
 * @module dsh-cpa-switch/setup/prepare
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { CHANNEL_PLUGIN_UPDATE_SOURCES } from '../channel-plugin-updates.ts'
import { SOURCE_KEYS, managedCpaDir, managedConfigPath, managedPluginsDir } from './paths.ts'
import { countDlls, inspect, listPluginIds } from './download.ts'
import { installChannelPlugin, installSource } from './install.ts'
import type { InstallDeps, SetupStep } from './install.ts'
import { patchPluginEnabled, readPluginEnabled, renderConfig, writeConfig } from './config.ts'

/** `DSH_CPA_SWITCH_DISABLED_CHANNELS` 声明的停用渠道集合（每次现读，不缓存）。 */
function disabledChannelIds(): ReadonlySet<string> {
  return new Set(
    (process.env.DSH_CPA_SWITCH_DISABLED_CHANNELS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== ''),
  )
}

/** 渠道插件环境的缺口：缺 DLL 的渠道、DLL 在但配置里没表态的渠道。 */
export interface ChannelEnvGaps {
  /** 有可用上游、但 `plugins/` 下没有对应 DLL 的渠道 id。 */
  readonly missing: readonly string[]
  /** DLL 在磁盘上、但 `config.yaml` 里没有 `enabled:` 表态的渠道 id。 */
  readonly unconfigured: readonly string[]
}

/**
 * 查各托管渠道的插件环境是否齐（**启动自愈的判据**）。
 *
 * 为什么单列出来：`inspect()` 只看「有没有 exe / 有没有任意一个 dll / 有没有 config」，
 * 它回答不了「Loomy 这个渠道的 dll 在不在、启没启用」。升级后新加的渠道
 * （如 0.29.0 的小浣熊）在旧机器上正是这种缺口：整体 `ok: true`，点进该页签却 404。
 *
 * 只报**有可用上游**的渠道：Trae 的旧合集仓库已 404，缺它的 DLL 修不了，不算缺口。
 */
export function inspectChannelPlugins(): ChannelEnvGaps {
  const disabled = disabledChannelIds()
  const dir = managedPluginsDir()
  const missing: string[] = []
  const unconfigured: string[] = []
  for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
    if (source.unavailable === true) continue
    if (disabled.has(source.channel)) continue
    if (!existsSync(join(dir, `${source.pluginId}.dll`))) {
      missing.push(source.channel)
      continue
    }
    if (readPluginEnabled(source.pluginId) === undefined) unconfigured.push(source.channel)
  }
  return { missing, unconfigured }
}

/**
 * **CPA 正在跑时的渠道补缺**：只复制缺失的 DLL + 补 `enabled`，
 * 不碰 exe、不覆盖已有 DLL、不停进程 —— 新文件不在任何进程的加载列表里，安全。
 *
 * 为什么需要它（2026-12-29 实机）：内置兜底原先只挂在 `boot` 的 `!portBusy` 分支上。
 * 用户更新插件后若没有**完全退出** DSH（或 CPA 因 `manageLifecycle` 之外的路径活着），
 * boot 看到端口被占就跳过补装 —— 0.32.0 装上了、`vendor/` 也在包里，兜底代码却一次
 * 都没跑，页签照旧 404。这条路径让「下次 CPA 重启」自动加载补齐的渠道。
 *
 * ⚠️ 运行中写 `config.yaml` 有小竞态（CPA 保存配置会回写覆盖 `enabled`），接受：
 * 概率低，且面板「修复」按钮仍是最终兜底。
 */
export async function fillMissingChannelDlls(
  options: { install?: InstallDeps | undefined } = {},
): Promise<{
  readonly filled: readonly { channel: string; pluginId: string; tag: string; offline: boolean }[]
  readonly failed: readonly { channel: string; pluginId: string; error: string }[]
}> {
  const dir = managedPluginsDir()
  const disabled = disabledChannelIds()
  const filled: { channel: string; pluginId: string; tag: string; offline: boolean }[] = []
  const failed: { channel: string; pluginId: string; error: string }[] = []
  for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
    if (source.unavailable === true || disabled.has(source.channel)) continue
    if (existsSync(join(dir, `${source.pluginId}.dll`))) {
      if (readPluginEnabled(source.pluginId) === undefined) patchPluginEnabled(source.pluginId)
      continue
    }
    const outcome = await installChannelPlugin(source, { ...(options.install ?? {}) })
    if (outcome.ok) {
      patchPluginEnabled(source.pluginId)
      filled.push({
        channel: source.channel,
        pluginId: source.pluginId,
        tag: outcome.tag ?? '',
        offline: outcome.offline === true,
      })
    } else {
      failed.push({
        channel: source.channel,
        pluginId: source.pluginId,
        error: outcome.error ?? 'unknown',
      })
    }
  }
  return { filled, failed }
}

/**
 * 磁盘上已有 DLL、但 CPA 清单里没有的渠道 id —— 「本体太旧加载不了新插件」的形态
 * （2026-12-30 实机：对方机器 loomy / freetier 正常，只有较新的
 * cpa-workbuddy / cpa-minimax-oauth 在盘上却没被加载）。纯磁盘比对，不碰 CPA。
 */
export function pluginsOnDiskButNotLoaded(loadedIds: ReadonlySet<string>): string[] {
  const dir = managedPluginsDir()
  const out: string[] = []
  for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
    if (source.unavailable === true) continue
    if (existsSync(join(dir, `${source.pluginId}.dll`)) && !loadedIds.has(source.pluginId)) {
      out.push(source.channel)
    }
  }
  return out
}

/** `prepare` 的入参。 */
export interface PrepareInput {
  readonly port: number
  readonly secretKey: string
  /**
   * 调用密钥（`CPA_API_KEY` 的值），写进 `access.api-keys` 供 `/v1` 鉴权。
   * 空串 / 未给时不写这一段（fail-open，boot 会记 warn）。
   */
  readonly apiKey?: string
  readonly onStep?: (step: SetupStep) => void
  /** 安装用的注入点（判据用假实现；生产不传）。 */
  readonly install?: InstallDeps | undefined
}

/** `prepare` 的结果。 */
export interface PrepareResult {
  readonly ok: boolean
  readonly phase?: string
  readonly key?: string
  readonly error?: string
  readonly state?: unknown
  readonly downloaded?: Record<string, unknown>
}

/**
 * 一步到位：下载 CPA 本体与渠道插件、校验、解压、写配置。
 *
 * `onStep` 在每个阶段被调用，供前端显示进度 —— 整个过程要下载约 40 MB、
 * 耗时几十秒，没有反馈用户会以为卡死了。
 *
 * ⚠️ **只写托管目录里的东西**，绝不碰用户已有的 CPA 安装。
 */
export async function prepare(input: PrepareInput): Promise<PrepareResult> {
  const step = (phase: string, detail: Record<string, unknown> = {}): void => {
    input.onStep?.({ phase, ...detail })
  }

  /* 单机可选的停用渠道：`DSH_CPA_SWITCH_DISABLED_CHANNELS=qoder,zcode`。
     被停用的渠道即使 dll 还躺在 plugins/ 里，也**不会写进 config 的 enabled 清单** ——
     否则每次「重新准备环境」的 renderConfig 都会把用户删掉的渠道又启用回来。 */
  const disabledChannels = disabledChannelIds()

  mkdirSync(managedCpaDir(), { recursive: true })
  const done: Record<string, unknown> = {}
  const hadConfig = existsSync(managedConfigPath())

  /**
   * 顺序即依赖：渠道插件解压进 `cpa/plugins/`，先有目录再谈别的；
   * 而用户看到的是「本体 → 渠道」这个顺序（`SOURCE_KEYS`）。
   *
   * 失败时把 `phase` / `key` / `error` 原样带出，路由回给面板 ——
   * 「哪一步失败」是用户唯一能动手的依据，一句「准备失败」等于没说。
   *
   * ⚠️ **旧 `plugins` 合集包已 404**：记下它的失败但不当场返回，后面按渠道
   * 逐个补装（见 {@link CHANNEL_PLUGIN_UPDATE_SOURCES}）。全新机器若没有离线
   * 归档，旧来源必然失败 —— 直接返回等于首次安装永远起不来；按渠道装则至少
   * 能装上所有仍有独立上游的渠道（工作台 / Loomy / MiniMax / freetier→小浣熊）。
   * 若最后仍一个 DLL 都没有，才把这条失败作为原因报出。
   */
  let legacyPluginsError: string | undefined
  for (const key of SOURCE_KEYS) {
    const outcome = await installSource(key, {
      ...(input.onStep === undefined ? {} : { onStep: input.onStep }),
      ...(input.install ?? {}),
    })
    if (!outcome.ok) {
      if (key === 'plugins') {
        legacyPluginsError = outcome.error ?? 'unknown'
        done[key] = { failed: true, error: legacyPluginsError }
        step('plugins-fallback', { error: legacyPluginsError })
        continue
      }
      return {
        ok: false,
        ...(outcome.phase === undefined ? {} : { phase: outcome.phase }),
        key,
        error: outcome.error ?? 'unknown',
      }
    }
    done[key] =
      outcome.reused === true
        ? { reused: true }
        : { name: outcome.name, tag: outcome.tag, verified: outcome.verified }
  }

  /**
   * 按渠道补齐缺失的插件（旧合集包没装的、或上游已独立发版的）。
   *
   * 只装**磁盘上没有**的 `<pluginId>.dll`；已有 DLL 一律不覆盖（默认不覆盖用户
   * 已有安装）。没有可用上游的渠道（Trae 旧仓库已 404）跳过、不算失败。
   */
  let firstChannelError: { channel: string; error: string } | undefined
  for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
    if (source.unavailable === true) {
      done[source.channel] = { skipped: 'unavailable' }
      continue
    }
    if (existsSync(join(managedPluginsDir(), `${source.pluginId}.dll`))) {
      done[source.channel] = { reused: true }
      continue
    }
    const outcome = await installChannelPlugin(source, {
      ...(input.onStep === undefined ? {} : { onStep: input.onStep }),
      ...(input.install ?? {}),
    })
    if (!outcome.ok) {
      const error = outcome.error ?? 'unknown'
      done[source.channel] = { failed: true, error }
      firstChannelError ??= { channel: source.channel, error }
      step('channel-failed', { channel: source.channel, error })
      continue
    }
    done[source.channel] = {
      name: outcome.name,
      tag: outcome.tag,
      verified: outcome.verified,
      ...(outcome.offline === true ? { offline: true } : {}),
    }
  }

  const dllCount = countDlls(managedPluginsDir())
  if (dllCount === 0) {
    const failure = firstChannelError ?? {
      channel: 'plugins',
      error: legacyPluginsError ?? '没有可安装的渠道插件',
    }
    return {
      ok: false,
      phase: 'plugins',
      key: failure.channel,
      error: failure.error,
      downloaded: done,
    }
  }
  if (legacyPluginsError !== undefined) {
    /** 已经由按渠道安装补上，旧来源的失败不再是本次准备的结论。 */
    done.plugins = { fallback: 'per-channel' }
  }

  /**
   * 老机器补装新插件时，DLL 有了但已有 `config.yaml` 里的 `plugins.configs` 没有
   * 这一项 —— CPA 对未列出的插件默认 `enabled: false`，表现为「装好了却 404」。
   *
   * ⚠️ **只给「磁盘上确实有 DLL、且配置里没表过态」的渠道补 enabled**：
   * - DLL 不在（本次没装上 / 上游不可用）→ 不写 enabled —— 写了也只是让 CPA 去加载一个
   *   不存在的插件，反而看不出「这个渠道根本没装」；
   * - 配置里已有同名块（含用户显式 `enabled: false`）→ 一字节不动，那是用户的决定。
   *
   * 不按「本次是否新出现」过滤：配置与 DLL 可能不是同一次写进磁盘的（换过配置、
   * 或只更新了 DLL），只认新出现会让这类机器永远 404。
   */
  if (hadConfig) {
    const pluginsDir = managedPluginsDir()
    for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
      if (source.unavailable === true) continue
      if (disabledChannels.has(source.channel)) continue
      if (!existsSync(join(pluginsDir, `${source.pluginId}.dll`))) continue
      if (readPluginEnabled(source.pluginId) === true) continue
      patchPluginEnabled(source.pluginId)
    }
  }

  /**
   * 写配置。
   *
   * 只在**文件不存在**时写 —— 用户手改过的配置不能被覆盖。
   * 要重建得先删掉它（或调 `writeConfig` 显式覆盖）。
   *
   * 启用清单取**磁盘上实际存在的 dll**：插件在此之前已经解压就位，
   * 所以这是一份「装了什么就启用什么」的准确清单，也不需要维护。
   */
  if (!hadConfig) {
    step('config', {})
    const pluginIds = listPluginIds(managedPluginsDir()).filter((id) => !disabledChannels.has(id))
    writeConfig(
      renderConfig({
        port: input.port,
        secretKey: input.secretKey,
        ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
        pluginIds,
      }),
    )
  }

  const state = inspect({ port: input.port, secretKey: input.secretKey })
  step('done', { state })
  return { ok: state.ok, state, downloaded: done }
}
