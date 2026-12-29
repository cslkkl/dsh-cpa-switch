/**
 * 渠道插件更新域：查上游有没有新版、用户点了才换。
 *
 * ## 为什么不自动更新
 *
 * 上游随时可能改行为（模型目录、请求形状、签到协议都改过），**静默升级**等于把
 * 上游的风险直接灌给用户。所以这里只有两条路：**如实报告**（{@link PluginUpdateOps.check}）
 * 与**用户显式触发**（{@link PluginUpdateOps.update}）。
 *
 * ## 为什么必须由本域（而不是 setup 层）来停 CPA
 *
 * Windows 上正在被加载的 dll **改不了名**，所以替换前必须停 CPA，而停 CPA 要
 * `runtime` —— `setup/` 层不许依赖它（见 [setup/AGENTS.md](../setup/AGENTS.md)）。
 * 于是「停 → 换文件 → 报告」这条序列落在本层：它同时看得见 `runtime` 与 `setup`。
 *
 * ⚠️ 旧合集包的 `check/update` 不走 `requireReady` / `requireRunning`：查版本打的是
 * GitHub，换文件要求 CPA 正好**停着**。按渠道的单插件检查/更新则需要先读 CPA 的
 * `/v0/management/plugins` 拿已装版本（`checkChannels`），这一步**只读**、不起 CPA。
 *
 * @module dsh-cpa-switch/ops/plugin-update
 */

import type { LoggerLike } from '../credentials.ts'
import type { CpaGateway } from '../gateway.ts'
import { channelLabel } from '../channels/registry.ts'
import { CHANNEL_PLUGIN_UPDATE_SOURCES } from '../channel-plugin-updates.ts'
import type { ChannelPluginUpdateSource } from '../channel-plugin-updates.ts'
import type { CpaRuntime } from '../runtime.ts'
import {
  SOURCES,
  SOURCE_KEYS,
  findAsset,
  installChannelPlugin,
  patchPluginEnabled,
  pluginsOnDiskButNotLoaded,
  readOfflineArchive,
} from '../setup/index.ts'
import type { Asset, InstallDeps, SetupSession, SourceKey } from '../setup/index.ts'
import { readInstalled } from '../state.ts'
import { messageOf, type OpsFailure, type OpsResult, type OpsSuccess } from './result.ts'

/**
 * 不带 `?key=` 时更新哪个来源。
 *
 * 面板只暴露渠道插件（CPA 本体的替换风险高得多）；机制本身按 `SourceKey` 通用，
 * 所以命名带 `key` 而不是写死 —— 以后要把本体纳进来，不用改这条路径。
 */
const DEFAULT_KEY: SourceKey = 'plugins'

/** 更新域的依赖。 */
export interface PluginUpdateDeps {
  readonly runtime: CpaRuntime
  /**
   * 修复后「CPA 是否真的加载了插件」复检的重试间隔（毫秒），默认 2000。
   * 判据注入 0：刚起口的插件注册是异步的，生产要等，测试不等。
   */
  readonly verifyDelayMs?: number | undefined
  readonly setup: SetupSession
  /** 按渠道更新时读 CPA 插件清单（拿已装版本）；旧合集包的两条路不碰它。 */
  readonly gateway?: CpaGateway | undefined
  readonly logger?: LoggerLike | undefined
  /** 安装用的注入点（测试用假实现；生产不传）。 */
  readonly install?: InstallDeps | undefined
}

/**
 * 「查版本」这一条路径的结果。
 *
 * ## 为什么它比 {@link OpsResult} 多一格
 *
 * `OpsFailure` 只带 `error` / `reason`，这是全层共用的契约（见本文件
 * {@link PluginUpdateOps.update} 里不回 `stopped` 的那段理由）。**这里破例一次，
 * 因为「本地有没有离线归档」没有第二个回答者**：`stopped` 能去读 `/status`，
 * 而归档只存在于 `runtime/cpa/offline/`，只有 `readOfflineArchive` 知道。
 *
 * 不把这一格报出去的直接后果是**那条兜底路径在界面上不可达**：查不到上游 ⇒
 * 界面只给「重试」⇒ 用户永远点不到「更新」⇒ 明明能重装却只能反复重试
 * （2026-11-13，上游仓库消失后的实际局面）。
 *
 * 所以失败时**同时**说两件事：上游为什么查不到（`error` / `reason`），
 * 以及自己还能做什么（`offline.tag`）。
 */
export type PluginUpdateCheckResult = OpsSuccess | PluginUpdateCheckFailure

/** 查版本失败的那一支 —— 比 {@link OpsFailure} 多一格「本地还能装什么」。 */
export type PluginUpdateCheckFailure = OpsFailure & {
  readonly offline?: { readonly tag: string }
}

/** 一个渠道插件的更新检查结果。 */
export interface ChannelPluginUpdateEntry {
  readonly channel: string
  readonly label: string
  readonly pluginId: string
  /** CPA 报的已装版本；null = CPA 插件清单里没有这个插件。 */
  readonly installed: string | null
  /** 上游最新 tag（不可用 / 查询失败时没有）。 */
  readonly latest?: string
  /** 只在已装版本和上游都已知时有：`false` = 已是最新。 */
  readonly hasUpdate?: boolean
  /** 没有可用上游更新源（当前只有 Trae 的旧合集仓库失效）。 */
  readonly unavailable?: true
  /** 该渠道查询上游失败；其它渠道照常。 */
  readonly error?: string
}

/** 按渠道检查上游更新的结果。 */
export type ChannelPluginsCheckResult =
  | {
      readonly ok: true
      readonly entries: readonly ChannelPluginUpdateEntry[]
      readonly checkedAt: string
    }
  | OpsFailure

/** 更新成功的一个渠道插件。 */
export interface ChannelPluginUpdateDone {
  readonly channel: string
  readonly label: string
  readonly pluginId: string
  readonly tag: string
  /** 装的是包内置 DLL（上游拿不到的兜底），界面要说明「内置版本、可能比上游旧」。 */
  readonly offline?: boolean
}

/** 更新失败的一个渠道插件。 */
export interface ChannelPluginUpdateFailed {
  readonly channel: string
  readonly label: string
  readonly pluginId: string
  readonly error: string
}

/** 按渠道更新插件的结果。 */
export type ChannelPluginsUpdateOutcome =
  | {
      readonly ok: true
      readonly stopped: boolean
      readonly updated: readonly ChannelPluginUpdateDone[]
      readonly failed: readonly ChannelPluginUpdateFailed[]
    }
  | OpsFailure

/** 更新域的对外方法。 */
export interface PluginUpdateOps {
  /** 查「已装的 tag」与「上游最新的 tag」。`key` 为空时按 {@link DEFAULT_KEY}。 */
  check(key: string): Promise<PluginUpdateCheckResult>
  /** 更新：停 CPA → 覆盖替换 → 报告。 */
  update(key: string): Promise<OpsResult>
  /** 按渠道查四个主插件（WorkBuddy / Trae / Loomy / MiniMax）的上游更新。 */
  checkChannels(): Promise<ChannelPluginsCheckResult>
  /** 按渠道更新：只装当前有更新的插件；`channels` 可限定范围（空 = 全部）。 */
  updateChannels(channels?: unknown): Promise<ChannelPluginsUpdateOutcome>
  /**
   * 渠道插件**自愈**（页签 404 的修复）：停 CPA → 补缺的 DLL / 缺的 enabled /
   * 过旧的 DLL → 重新启动 CPA。详见实现处的说明。
   */
  repairChannels(): Promise<ChannelPluginsRepairOutcome>
  /**
   * **启动自检**：渠道 DLL 在盘上却没被 CPA 加载 → 多半是本体太旧，自动走一次
   * 渠道自愈（内含升级本体 + 重启 + 复验）。没有缺口时零动作（不打扰正在跑的 CPA）。
   */
  upgradeCoreIfPluginsNotLoaded(): Promise<OpsResult>
}

/** 渠道插件自愈的结果。 */
export type ChannelPluginsRepairOutcome =
  | {
      readonly ok: true
      /** 修复后 CPA 是否已经重新跑起来。 */
      readonly started: boolean
      readonly updated: readonly ChannelPluginUpdateDone[]
      readonly failed: readonly ChannelPluginUpdateFailed[]
    }
  | OpsFailure

/** 把路由传来的字符串收窄成来源类别；不认识时 `undefined`。 */
function asSourceKey(value: string): SourceKey | undefined {
  const keys: readonly string[] = SOURCE_KEYS
  return keys.includes(value) ? (value as SourceKey) : undefined
}

/** 解析 `key`：空串取默认值，其余必须是已知来源。 */
function resolveKey(raw: string): SourceKey | undefined {
  const trimmed = raw.trim()
  return trimmed === '' ? DEFAULT_KEY : asSourceKey(trimmed)
}

/** 上游 tag 带 `v`，CPA metadata.version 不带；比较前统一去掉前缀 `v`。 */
function normalizedVersion(value: string): string {
  return value.trim().replace(/^v/iu, '')
}

interface EvaluatedChannels {
  readonly ok: true
  readonly entries: readonly ChannelPluginUpdateEntry[]
  readonly assets: ReadonlyMap<string, Asset>
}

/** 组装更新域。 */
export function createPluginUpdateOps(deps: PluginUpdateDeps): PluginUpdateOps {
  const query = deps.install?.findAsset ?? findAsset

  /**
   * 查版本。
   *
   * 「有没有新版」的判据是**tag 是否相同**，不是解析版本号：
   * 上游的 tag 形如 `v0.8.66`，相等就是同一份；不相等就把两个 tag 都交给界面，
   * 由人来看谁大 —— 这样不必写一套 semver 解析（少一个纯判据文件、少一堆边界）。
   *
   * ⚠️ **没记录过安装 tag 时 `hasUpdate` 是 `undefined`，不是 `true`/`false`**：
   * 老机器升级上来时磁盘上根本没这笔记录（判据见 [state.ts](../state.ts) 的
   * `readInstalled`），那时「装的是哪版」**不知道**。编一个 `true` 会催用户去更新
   * 一份可能已经最新的东西；编 `false` 则把真话说反。如实报「未知」，界面照此显示。
   */
  async function check(rawKey: string): Promise<PluginUpdateCheckResult> {
    const key = resolveKey(rawKey)
    if (key === undefined) {
      return { ok: false, reason: 'unknown-source', error: `不认识的来源：${rawKey}` }
    }

    const installed = readInstalled(key) ?? null

    let latest: { tag: string; name: string; size: number }
    try {
      const asset = await query(SOURCES[key])
      latest = { tag: asset.tag, name: asset.name, size: asset.size }
    } catch (error) {
      // 查不到上游（断网 / 代理 / GitHub 限流）不是「没有新版」，是一句失败
      deps.logger?.warn?.('cpa-panel: plugin update check failed: %o', error)
      /**
       * ⚠️ **查不到上游时仍可能装得动**：`installSource` 有离线归档兜底
       * （见 [setup/install.ts](../setup/install.ts)）。
       *
       * 不说出这一格，界面在失败态只会给「重试」—— 于是那条回退路径在界面上
       * **根本不可达**（用户永远没有「更新」按钮可按）。所以这里把归档版本一并报出去，
       * 由界面决定给不给那个按钮；界面文案必须说明「装的是归档、不是新版」。
       */
      const archived = readOfflineArchive(SOURCES[key])
      return {
        ok: false,
        error: messageOf(error),
        reason: 'release-query-failed',
        ...(archived === undefined ? {} : { offline: { tag: archived.tag } }),
      }
    }

    return {
      ok: true,
      key,
      installed,
      latest,
      ...(installed === null ? {} : { hasUpdate: installed.tag !== latest.tag }),
      checkedAt: new Date().toISOString(),
    }
  }

  /**
   * 更新。
   *
   * 三步，每一步失败都说清是哪一步：
   * 1. 端口上是**外部实例** → 直接拒绝（杀自己的进程与杀别人的是两件事）；
   * 2. 自己启的还在跑 → `runtime.stop()` 停掉，**更新完不自动起**（替用户决定重启
   *    与本仓「不越权」的口径相反，用户自己点「启动」）；
   * 3. 换文件（`setup.update` → `installSource(force)`，内含备份与失败还原）。
   *
   * ⚠️ `stopped` 要回给浏览器：CPA 现在是**停着**的，界面据此提示用户去启动，
   * 不然用户会以为插件把服务搞坏了。
   */
  async function update(rawKey: string): Promise<OpsResult> {
    const key = resolveKey(rawKey)
    if (key === undefined) {
      return { ok: false, reason: 'unknown-source', error: `不认识的来源：${rawKey}` }
    }

    const status = await deps.runtime.status()
    if (status.foreign) {
      return {
        ok: false,
        reason: 'foreign-instance',
        error: '端口上的 CPA 不是本插件启动的（外部实例），不能停它来换文件',
      }
    }

    let stopped = false
    if (status.running) {
      const stop = await deps.runtime.stop()
      if (!stop.stopped) {
        return {
          ok: false,
          reason: stop.reason ?? 'stop-failed',
          error: '停不掉正在运行的 CPA —— 文件被占用时改不了名',
        }
      }
      stopped = true
    }

    /**
     * ⚠️ 失败时**不回 `stopped`**：失败形状（`OpsFailure`）只带 `error` / `reason`，
     * 这是全层共用的契约，不该为一条路径放宽。界面要知道 CPA 停没停，去读
     * `/status` —— 「CPA 在不在跑」本来就只有那一个回答者。
     */
    const outcome = await deps.setup.update(key)
    if (!outcome.ok) {
      return {
        ok: false,
        reason: outcome.phase ?? 'install-failed',
        error: outcome.error ?? 'unknown',
      }
    }

    return {
      ok: true,
      key,
      tag: outcome.tag,
      name: outcome.name,
      verified: outcome.verified,
      /** CPA 现在是停着的，界面据此提示用户手动启动。 */
      stopped,
      /**
       * 装的是**离线归档**（上游不可达）。
       *
       * ⚠️ 必须原样带给浏览器：那时装上去的是已知的旧版本，界面要说「这不是新版」。
       * 吞掉这个字段，用户就会以为上游还在发版。
       */
      ...(outcome.offline === true ? { offline: true } : {}),
    }
  }

  /** 读 CPA `/v0/management/plugins`，拿插件 id → metadata.version。 */
  async function readInstalledPluginVersions(): Promise<
    { readonly ok: true; readonly versions: ReadonlyMap<string, string> } | OpsFailure
  > {
    if (deps.gateway === undefined) {
      return {
        ok: false,
        reason: 'gateway-unavailable',
        error: 'CPA 网关不可用，无法读取已装插件版本',
      }
    }
    try {
      const payload = (await deps.gateway.fetch('/v0/management/plugins')) as
        { plugins?: { id?: unknown; metadata?: { version?: unknown } }[] } | undefined
      const versions = new Map<string, string>()
      for (const plugin of payload?.plugins ?? []) {
        const id = typeof plugin?.id === 'string' ? plugin.id : ''
        const version = typeof plugin?.metadata?.version === 'string' ? plugin.metadata.version : ''
        if (id !== '' && version !== '') versions.set(id, version)
      }
      return { ok: true, versions }
    } catch (error) {
      return {
        ok: false,
        reason: 'plugin-list-failed',
        error: `读取 CPA 插件版本失败（CPA 未运行？）：${messageOf(error)}`,
      }
    }
  }

  /**
   * 逐渠道查上游。内部同时返回已查到的资产，更新时直接复用、不再打一遍 GitHub。
   *
   * 一个渠道查询失败不拖垮其它渠道：失败只写在自己的 entry.error 上。
   * Trae 的 `unavailable` 不查询上游，也不算失败。
   */
  /**
   * 上游 release 查询缓存：5 分钟内不重复打 GitHub（未认证 60 次/小时；
   * 面板挂载、重试、启动 CPA 后的自动重读都可能连续触发）。
   * 只缓存**成功**的查询；失败不缓存，用户点「重试」还能立即再试。
   */
  const RELEASE_CACHE_TTL_MS = 5 * 60_000
  const releaseCache = new Map<string, { readonly asset: Asset; readonly at: number }>()

  async function evaluateChannels(): Promise<EvaluatedChannels | OpsFailure> {
    const installed = await readInstalledPluginVersions()
    if (installed.ok !== true) return installed
    const query = deps.install?.findAsset ?? findAsset
    const entries: ChannelPluginUpdateEntry[] = []
    const assets = new Map<string, Asset>()

    for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
      const label = channelLabel(source.channel)
      const version = installed.versions.get(source.pluginId) ?? null
      if (source.unavailable === true) {
        entries.push({
          channel: source.channel,
          label,
          pluginId: source.pluginId,
          installed: version,
          unavailable: true,
        })
        continue
      }
      try {
        const cached = releaseCache.get(source.channel)
        let asset: Asset
        if (cached !== undefined && Date.now() - cached.at < RELEASE_CACHE_TTL_MS) {
          asset = cached.asset
        } else {
          asset = await query(source)
          releaseCache.set(source.channel, { asset, at: Date.now() })
        }
        const latest = asset.tag
        const hasUpdate =
          version === null ? undefined : normalizedVersion(version) !== normalizedVersion(latest)
        entries.push({
          channel: source.channel,
          label,
          pluginId: source.pluginId,
          installed: version,
          latest,
          ...(hasUpdate === undefined ? {} : { hasUpdate }),
        })
        assets.set(source.channel, asset)
      } catch (error) {
        entries.push({
          channel: source.channel,
          label,
          pluginId: source.pluginId,
          installed: version,
          error: messageOf(error),
        })
      }
    }
    return { ok: true, entries, assets }
  }

  async function checkChannels(): Promise<ChannelPluginsCheckResult> {
    const evaluated = await evaluateChannels()
    if (evaluated.ok !== true) return evaluated
    return {
      ok: true,
      entries: evaluated.entries,
      checkedAt: new Date().toISOString(),
    }
  }

  /**
   * 按渠道更新：先读已装版本并确认哪些插件有更新，再一次性停 CPA，逐个替换 DLL。
   * 更新完**不自动启动 CPA**（与旧更新路径同一口径）；界面会把 `stopped` 说出来，
   * 用户点「启动」后 `updateChannels` 才能从 CPA 元数据读到新版本。
   */
  async function updateChannels(rawChannels?: unknown): Promise<ChannelPluginsUpdateOutcome> {
    /** 与 {@link repairChannels} 同一条让路口径：有准备 / 自愈在跑就不抢锁。 */
    if (deps.setup.running) {
      return {
        ok: false,
        reason: 'setup-busy',
        error: '环境正在准备 / 自动修复中，请等它跑完再更新。',
      }
    }
    let wanted: ReadonlySet<string> | undefined
    if (rawChannels !== undefined) {
      if (!Array.isArray(rawChannels) || rawChannels.some((item) => typeof item !== 'string')) {
        return { ok: false, reason: 'bad-channels', error: '渠道列表必须是字符串数组' }
      }
      const known = new Set(CHANNEL_PLUGIN_UPDATE_SOURCES.map((source) => source.channel))
      const picked = rawChannels as string[]
      for (const channel of picked) {
        if (!known.has(channel)) {
          return { ok: false, reason: 'unknown-channel', error: `不认识的渠道：${channel}` }
        }
      }
      wanted = new Set(picked)
    }

    const evaluated = await evaluateChannels()
    if (evaluated.ok !== true) return evaluated
    const relevant = evaluated.entries.filter(
      (entry) => wanted === undefined || wanted.has(entry.channel),
    )
    const targets = relevant.filter(
      (entry) => typeof entry.latest === 'string' && entry.hasUpdate !== false,
    )
    const failedChecks = relevant.filter((entry) => entry.error !== undefined)
    if (targets.length === 0) {
      if (failedChecks.length > 0) {
        return {
          ok: false,
          reason: 'check-failed',
          error: `查不到上游版本：${failedChecks
            .map((entry) => `${entry.label}（${entry.error ?? ''}）`)
            .join('；')}`,
        }
      }
      return { ok: true, stopped: false, updated: [], failed: [] }
    }

    const status = await deps.runtime.status()
    if (status.foreign) {
      return {
        ok: false,
        reason: 'foreign-instance',
        error: '端口上的 CPA 不是本插件启动的（外部实例），不能停它来换文件',
      }
    }

    let stopped = false
    if (status.running) {
      const stop = await deps.runtime.stop()
      if (!stop.stopped) {
        return {
          ok: false,
          reason: stop.reason ?? 'stop-failed',
          error: '停不掉正在运行的 CPA —— 文件被占用时改不了名',
        }
      }
      stopped = true
    }

    const updated: ChannelPluginUpdateDone[] = []
    const failed: ChannelPluginUpdateFailed[] = []
    for (const target of targets) {
      const source = CHANNEL_PLUGIN_UPDATE_SOURCES.find(
        (item) => item.channel === target.channel,
      ) as ChannelPluginUpdateSource
      const asset = evaluated.assets.get(target.channel)
      const outcome = await installChannelPlugin(source, {
        ...(deps.install ?? {}),
        ...(asset === undefined ? {} : { asset }),
      })
      if (outcome.ok) {
        /**
         * 新装插件（尤其从小浣熊开始接入的 `freetier`）在已有 config.yaml 里可能
         * 没有 `plugins.configs.<id>`；CPA 对未列出的插件默认 `enabled: false`。
         * 此时 CPA 已被停掉，补写是安全的；已有块（含用户显式禁用）一字节不动。
         */
        patchPluginEnabled(target.pluginId)
        updated.push({
          channel: target.channel,
          label: target.label,
          pluginId: target.pluginId,
          tag: outcome.tag ?? '',
          ...(outcome.offline === true ? { offline: true } : {}),
        })
      } else {
        failed.push({
          channel: target.channel,
          label: target.label,
          pluginId: target.pluginId,
          error: outcome.error ?? 'unknown',
        })
      }
    }
    for (const entry of failedChecks) {
      failed.push({
        channel: entry.channel,
        label: entry.label,
        pluginId: entry.pluginId,
        error: `查不到上游版本：${entry.error ?? ''}`,
      })
    }
    return { ok: true, stopped, updated, failed }
  }

  /**
   * 渠道插件自愈：用户看到某渠道页签「读取失败：HTTP 404」时点「修复」走这里。
   *
   * 顺序与理由：
   * 1. **先趁 CPA 还跑着读出各插件版本**（停掉后 `/v0/management/plugins` 就调不到了）；
   * 2. 停掉本插件拉起的 CPA（外部实例不能动，如实拒绝）；
   * 3. `setup.run()` 重跑准备：补缺失的 DLL、给「磁盘有 DLL 但配置没 enabled」的渠道
   *    补 enabled、补其它缺件（此时 CPA 已停，写配置不会和它抢写）；
   * 4. 把「已装但落后上游」的 DLL 换新（`updateChannels` 的老逻辑）；
   * 5. 把 CPA **重新拉起来** —— 这是与 {@link updateChannels}「保持停止」的区别：
   *    用户点的是「修复」，修完就该能直接登录账号。
   */
  async function repairChannels(): Promise<ChannelPluginsRepairOutcome> {
    /**
     * **入口先让路**：启动自检与用户点击可能同时命中同一条自愈（2026-12-30 实机：
     * 对方机器 boot 正在升级本体，手动修复撞上 `already-running`，界面却把它显示成
     * 「CPA 本体升级失败：already-running」—— 用户完全看不懂）。有任务在跑就直接
     * 说清「正在自动修复，等它跑完」，不进去抢锁再撞。
     */
    if (deps.setup.running) {
      return {
        ok: false,
        reason: 'setup-busy',
        error: '环境正在准备 / 自动修复中（启动自检可能正在升级 CPA 本体），请等它跑完再点。',
      }
    }
    const status = await deps.runtime.status()
    if (status.foreign) {
      return {
        ok: false,
        reason: 'foreign-instance',
        error: '端口上的 CPA 不是本插件启动的（外部实例），不能自动停止它来修复',
      }
    }

    let evaluated: EvaluatedChannels | undefined
    if (status.running) {
      const result = await evaluateChannels()
      if (result.ok === true) evaluated = result
    }

    if (status.running) {
      const stop = await deps.runtime.stop()
      if (!stop.stopped) {
        return {
          ok: false,
          reason: stop.reason ?? 'stop-failed',
          error: '停不掉正在运行的 CPA —— 无法修复渠道插件',
        }
      }
    }

    const prepared = await deps.setup.run().catch((error: unknown) => ({
      ok: false as const,
      error: messageOf(error),
    }))
    if (prepared.ok !== true) {
      return {
        ok: false,
        reason: 'prepare-failed',
        error: `准备环境失败：${prepared.error ?? 'unknown'}`,
      }
    }

    const updated: ChannelPluginUpdateDone[] = []
    const failed: ChannelPluginUpdateFailed[] = []
    /**
     * prepare 阶段就失败的渠道（全新机器 GitHub 下载不通时 `evaluated` 常常是
     * undefined —— 这里是失败原因的唯一出处）。不接住的话，「修复」把下载失败
     * 吞成一次无信息的成功：用户看到流程跑完、页签照旧 404，却不知道为什么
     * （2026-12-29 实机：对方机器 WorkBuddy / MiniMax 都没装上、点修复无反馈）。
     */
    const prepareFailed = new Map<string, string>()
    const downloaded = prepared.downloaded ?? {}
    for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
      const row = downloaded[source.channel] as { failed?: unknown; error?: unknown } | undefined
      if (row?.failed === true) {
        prepareFailed.set(
          source.channel,
          typeof row.error === 'string' && row.error !== '' ? row.error : 'unknown',
        )
      }
    }
    if (evaluated !== undefined) {
      for (const entry of evaluated.entries) {
        if (entry.unavailable === true) continue
        /**
         * 换 DLL 的两种情况：
         * - **已装版本落后上游**（`hasUpdate === true`）→ 换新；
         * - **CPA 插件清单里没有它**（`installed === null` ⇒ `hasUpdate` 缺失）→
         *   说明 DLL 没被加载 / 没被认出来（缺件已由 `setup.run()` 补过，这里再按上游
         *   重装一次最新的），否则会停在「文件在、插件没注册」的 404 上。
         * `hasUpdate === false`（明确已是最新）才跳过。
         */
        if (entry.hasUpdate === false) continue
        const source = CHANNEL_PLUGIN_UPDATE_SOURCES.find(
          (item) => item.channel === entry.channel,
        ) as ChannelPluginUpdateSource
        const asset = evaluated.assets.get(entry.channel)
        const outcome = await installChannelPlugin(source, {
          ...(deps.install ?? {}),
          ...(asset === undefined ? {} : { asset }),
        })
        if (outcome.ok) {
          patchPluginEnabled(entry.pluginId)
          updated.push({
            channel: entry.channel,
            label: entry.label,
            pluginId: entry.pluginId,
            tag: outcome.tag ?? '',
            ...(outcome.offline === true ? { offline: true } : {}),
          })
        } else {
          /** 重装尝试的失败更具体，同渠道只报它这一次。 */
          prepareFailed.delete(entry.channel)
          failed.push({
            channel: entry.channel,
            label: entry.label,
            pluginId: entry.pluginId,
            error: outcome.error ?? 'unknown',
          })
        }
      }
    }
    for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
      const error = prepareFailed.get(source.channel)
      if (error === undefined) continue
      failed.push({
        channel: source.channel,
        label: channelLabel(source.channel),
        pluginId: source.pluginId,
        error,
      })
    }

    const ensured = await deps.runtime.ensure()
    if (!ensured.running) {
      return {
        ok: false,
        reason: ensured.reason ?? 'start-failed',
        error: `环境已修复，但 CPA 没能启动（${ensured.reason ?? 'unknown'}）`,
      }
    }

    /**
     * ⚠️ **成功判据是「CPA 真的加载了渠道插件」，不是流程跑完**（2026-12-29 实机：
     * 对方点修复后没有任何反馈、页签照旧 404 —— dll 就位、`enabled` 也写了，
     * CPA 却不认它，多半是本体太旧）。刚起口的插件可能还在注册，读不到时短重试。
     * 下载本来就失败的渠道（`failed` 里）不重复报 —— 那条原因更准。
     */
    const failedChannels = new Set(failed.map((item) => item.channel))
    const notLoadedOf = async (): Promise<readonly ChannelPluginUpdateEntry[]> => {
      const after = await evaluateChannels()
      if (after.ok !== true) return []
      return after.entries.filter(
        (entry) =>
          entry.unavailable !== true &&
          entry.installed === null &&
          !failedChannels.has(entry.channel),
      )
    }
    let notLoaded = await notLoadedOf()
    if (notLoaded.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, deps.verifyDelayMs ?? 2000))
      notLoaded = await notLoadedOf()
    }
    /**
     * **dll 就位却不加载 → 头号嫌疑是 CPA 本体太旧**（2026-12-29 实机：对方机器
     * loomy / freetier 正常，只有较新的 cpa-workbuddy / cpa-minimax-oauth 不被加载）。
     * 趁 CPA 还停着强制升级本体（`installSource` 自带备份与失败还原），再验一次。
     */
    let coreUpgradeError: string | undefined
    if (notLoaded.length > 0) {
      /**
       * ⚠️ **替换 exe 前必须先停 CPA**（2026-12-30 实机：对方报「CPA 本体升级失败：
       * tar 退出码 1」—— 走到这里时 `ensure()` 已经把 CPA 拉起来了，Windows 上
       * 正在运行的 exe 覆盖不了，bsdtar 解压落盘直接失败）。停不掉就如实报，
       * 不带病硬升。
       */
      const stoppedAgain = await deps.runtime.stop()
      if (!stoppedAgain.stopped) {
        coreUpgradeError = `停不掉正在运行的 CPA（${stoppedAgain.reason ?? 'unknown'}），无法替换本体`
      } else {
        let upgraded: { ok?: boolean; error?: string }
        try {
          upgraded = await deps.setup.update('cpa')
        } catch (error) {
          upgraded = { ok: false, error: messageOf(error) }
        }
        if (upgraded.ok === true) {
          const restarted = await deps.runtime.ensure()
          if (restarted.running) {
            notLoaded = await notLoadedOf()
            if (notLoaded.length > 0) {
              await new Promise((resolve) => setTimeout(resolve, deps.verifyDelayMs ?? 2000))
              notLoaded = await notLoadedOf()
            }
          }
        } else {
          const raw = 'error' in upgraded ? String(upgraded.error) : 'unknown'
          // already-running 不是「升级坏了」，是另一条准备 / 自愈在跑 —— 说人话。
          coreUpgradeError = raw === 'already-running' ? '已有准备任务在跑' : raw
        }
      }
    }
    if (notLoaded.length > 0) {
      return {
        ok: false,
        reason: 'plugin-not-loaded',
        error:
          `渠道插件已就位并启用，但 CPA 没有加载：${notLoaded.map((entry) => entry.label).join('、')} —— ` +
          '多半是 CPA 本体版本过旧（较新的渠道 DLL 需要新本体）。' +
          (coreUpgradeError === undefined
            ? '已尝试升级本体仍未生效，请把 DSH 启动日志发回维护者。'
            : `CPA 本体升级失败：${coreUpgradeError}`),
      }
    }
    return { ok: true, started: true, updated, failed }
  }

  /**
   * 启动自检（2026-12-30）：旧 CPA 本体加载不了较新的渠道 DLL（实机：loomy /
   * freetier 正常，cpa-workbuddy / cpa-minimax-oauth 在盘上却不进清单）。
   * 与其等用户点修复，boot 起 CPA 后直接查一次清单：**有缺口**才走渠道自愈
   * （内含升级本体 + 重启 + 复验）；齐了就直接返回，不停进程、不查 GitHub。
   */
  async function upgradeCoreIfPluginsNotLoaded(): Promise<OpsResult> {
    if (deps.gateway === undefined) {
      return {
        ok: false,
        reason: 'gateway-unavailable',
        error: 'CPA 网关不可用，无法读取已加载插件清单',
      }
    }
    let loadedIds: ReadonlySet<string>
    try {
      const data = (await deps.gateway.fetch('/v0/management/plugins')) as {
        plugins?: { id?: unknown }[]
      }
      loadedIds = new Set(
        (data.plugins ?? []).map((plugin) => String(plugin.id ?? '')).filter((id) => id !== ''),
      )
    } catch (error) {
      return { ok: false, reason: 'cpa-unreachable', error: messageOf(error) }
    }
    const gaps = pluginsOnDiskButNotLoaded(loadedIds)
    if (gaps.length === 0) return { ok: true, skipped: 'all-loaded' }
    const repaired = await repairChannels()
    return repaired.ok
      ? { ok: true, repaired: gaps, updated: repaired.updated, failed: repaired.failed }
      : repaired
  }

  return {
    check,
    update,
    checkChannels,
    updateChannels,
    repairChannels,
    upgradeCoreIfPluginsNotLoaded,
  }
}
