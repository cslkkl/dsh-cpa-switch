/**
 * 环境准备的**运行态**：谁在跑、跑到哪一步了、装的这次成没成。
 *
 * 从 `index.ts` 的 `apply` 闭包里搬出来。原先它是一个可变的 `{running, progress}`
 * 对象，被 `apply` 创建、传给路由、由路由 handler 直接改字段 ——
 * 装配层被迫同时管「进程生命周期」与「一次安装的进度」，而那两件事的失败模式完全不同。
 *
 * 三条语义，路由与 boot 都只经这里：
 *
 * 1. {@link SetupSession.inspect} —— 环境就位情况（只读，给引导页）；
 * 2. {@link SetupSession.run} —— **用户显式触发**的一键准备，同步跑完；
 * 3. {@link SetupSession.autoInstall} —— 开机补装，只在环境不齐时动手，失败不冒泡。
 *
 * @module dsh-cpa-switch/setup/session
 */

import type { PluginConfig } from '../config.ts'
import type { AdminKeyStore, LoggerLike } from '../credentials.ts'
import { writeExeMemory } from '../state.ts'
import { inspect } from './download.ts'
import type { SetupStatus } from './download.ts'
import { managedExePath } from './paths.ts'
import type { SourceKey } from './paths.ts'
import { installSource } from './install.ts'
import type { InstallDeps, InstallOutcome, SetupStep } from './install.ts'
import { fillMissingChannelDlls, inspectChannelPlugins, prepare } from './prepare.ts'
import type { PrepareResult } from './prepare.ts'

/** 一键准备的结果：成功给 `PrepareResult`，抛出物收敛成 `{ok:false, error}`。 */
export type SetupRunResult = PrepareResult | { readonly ok: false; readonly error: string }

/** `SetupSession` 的依赖。 */
export interface SetupSessionDeps {
  /** 每次调用现求值 —— 配置改了立刻生效。 */
  readonly readConfig: () => PluginConfig
  readonly adminKey: AdminKeyStore
  /**
   * 调用密钥（`CPA_API_KEY` 的值）的现读口 —— 写配置时落进 `access.api-keys`。
   *
   * ⚠️ **必须在 `ensureApiKey` 备好凭据之后调才有值**：boot 的第一步就是备它，
   * 而 `run` / `autoInstall` 都在那之后发生。空串 = 没备好（写不进凭据库等），
   * 配置侧 fail-open 不写鉴权段。
   */
  readonly apiKey: () => Promise<string>
  readonly logger?: LoggerLike | undefined
  /** 安装用的注入点（判据用假实现；生产不传）。 */
  readonly install?: InstallDeps | undefined
  /**
   * **用户显式触发**的准备成功之后调用（CPA 可能是这次拉起的）—— 推模型路由用。
   *
   * ⚠️ 开机补装**不**走它：那时 CPA 还没起来，推清单是空转；
   * boot 会在 CPA 就绪之后自己推一次（`ensureRoutesFresh('boot')`）。
   */
  readonly onPrepared: (trigger: string) => void
}

/** 环境准备的运行态。 */
export class SetupSession {
  readonly #deps: SetupSessionDeps
  #running = false
  #progress: unknown

  constructor(deps: SetupSessionDeps) {
    this.#deps = deps
  }

  /** 是否正在准备（面板用它决定要不要轮询进度）。 */
  get running(): boolean {
    return this.#running
  }

  /** 当前进度（宿主 `prepare` 的 step 原样带出）。 */
  get progress(): unknown {
    return this.#progress
  }

  /** 环境就位情况：装了没、缺什么。 */
  inspect(): SetupStatus {
    const config = this.#deps.readConfig()
    return inspect({ port: config.port, secretKey: this.#deps.adminKey.value })
  }

  /**
   * CPA 正在跑时的渠道补缺：只复制缺失 DLL + 补 `enabled`，不停进程、不覆盖已有件。
   *
   * 存在的意义：`boot` 的 `autoInstall` 挂在「CPA 没在跑」上 —— 用户更新插件后
   * 没完全重启 DSH 时，内置兜底一次都跑不到（2026-12-29 实机）。这条路径让
   * 「下次 CPA 重启」自动加载补齐的渠道。异常就地吞掉（与 {@link autoInstall} 同级）。
   */
  async fillMissingDlls(): Promise<Awaited<ReturnType<typeof fillMissingChannelDlls>>> {
    try {
      return await fillMissingChannelDlls({
        ...(this.#deps.install === undefined ? {} : { install: this.#deps.install }),
      })
    } catch (error) {
      this.#deps.logger?.warn?.('cpa-panel: fill missing channel dlls failed: %o', error)
      return { filled: [], failed: [] }
    }
  }

  /**
   * 一键准备：下载 + 校验 + 解压 + 写配置。
   *
   * ⚠️ **同步跑完再返回**（实测约 96 秒）—— 进度靠 {@link progress} 让前端轮询 `/setup` 的 GET。
   * 并发触发时后到的那次直接拿到 `already-running`，不会排第二次队。
   */
  async run(): Promise<SetupRunResult> {
    if (this.#running) return { ok: false, error: 'already-running' }

    this.#running = true
    this.#progress = { phase: 'starting' }
    try {
      const result = await this.#prepare((step) => {
        this.#progress = step
      })
      if (result.ok) this.#deps.onPrepared('setup')
      return result
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.#running = false
      this.#progress = undefined
    }
  }

  /**
   * 更新某个来源到上游最新版 —— **用户显式触发**，与 {@link run} 共用一把运行态锁。
   *
   * ⚠️ **共用 `#running` / `#progress` 是有意的**：两条路都是「下载 17–22 MB」的
   * 同一种长活，允许并发只会让进度互相覆盖，最后谁也说不清界面那行字是哪一次的。
   *
   * ⚠️ **本方法只管替换文件，不管 CPA 的进程**（停 CPA 需要 `runtime`，而本层
   * 不许依赖它）—— 调用方先把 CPA 停下来再进来，见 `ops/plugin-update.ts`。
   */
  async update(key: SourceKey): Promise<InstallOutcome> {
    if (this.#running) return { ok: false, error: 'already-running' }

    this.#running = true
    this.#progress = { phase: 'starting' }
    try {
      const result = await installSource(key, {
        force: true,
        onStep: (step) => {
          this.#progress = step
        },
        ...(this.#deps.install ?? {}),
      })
      if (result.ok) {
        // 渠道换了就可能带来新模型；让宿主重推一次清单
        writeExeMemory(managedExePath())
        this.#deps.onPrepared('plugin-update')
      }
      return result
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.#running = false
      this.#progress = undefined
    }
  }

  /**
   * 开机补装：**只在环境不齐时动手**。
   *
   * 目标：用户装完插件什么都不用点，CPA 自己就装好、配好、跑起来。
   *
   * ⚠️ **只在「环境为空」时动手**（见 `inspect()` 的 `missing`）：
   * - 已经有 exe → 走 `ensure` 复用，**绝不覆盖**；
   * - 只缺渠道插件（有 exe、dll 数 0）→ 补齐插件即可，不重下 exe。
   *
   * 这条判断是硬约束：删掉探测来源却漏了兜底，曾导致**启不动 CPA、用户服务
   * 直接中断**（见 `.agents/notes/incident-exe-discovery-2026-10-03.md`）。
   *
   * ⚠️ **异常就地吞掉，只记日志**：下载环节的网络抖动（代理 TLS 断连等）会抛出，
   * 放任它冒出去会**拖死整个 DSH 宿主**（fatal load failure）。补装失败只该意味着
   * 「这次没装上、面板提示重试」，绝不是「宿主崩了」。
   *
   * @returns 装成功了没有。
   */
  async autoInstall(): Promise<boolean> {
    try {
      const state = this.inspect()
      /**
       * 除了 exe / 任意 dll / config，还要看**每个托管渠道**齐不齐：
       * 缺某个渠道的 DLL，或 DLL 在配置里没 enabled —— 这两种「整体 ok」的缺口
       * 会让该渠道页签静默 404（`inspect()` 的 missing 看不出来）。
       */
      const channels = inspectChannelPlugins()
      const channelGaps = channels.missing.length > 0 || channels.unconfigured.length > 0
      if (state.ok && !channelGaps) return false

      this.#deps.logger?.info?.(
        'cpa-panel: auto install starting (missing: %o, channels: %o)',
        state.missing,
        channels,
      )
      const result = await this.#prepare()
      this.#deps.logger?.info?.(
        'cpa-panel: auto install %s',
        result.ok ? 'ok' : `failed (${String(result.phase)}: ${String(result.error)})`,
      )
      return result.ok
    } catch (error) {
      this.#deps.logger?.warn?.('cpa-panel: auto install failed: %o', error)
      return false
    }
  }

  /**
   * 两条路共用的准备流程：取密钥 → 跑 `prepare` → 记住 exe 位置 + 回填密钥缓存。
   */
  async #prepare(onStep?: (step: SetupStep) => void): Promise<PrepareResult> {
    const config = this.#deps.readConfig()

    /**
     * 用的是 `ensureForAutoInstall()` 而不是 `adminKey.value` —— 首次安装时
     * 后者必然是空，直接传会立刻 `no-admin-key` 卡死，自动安装就成了摆设。
     */
    const secretKey = await this.#deps.adminKey.ensureForAutoInstall()
    /**
     * 调用密钥现读一次：写进配置的 `access.api-keys`（`/v1` 鉴权）。
     * 拿不到就空着 —— 配置侧 fail-open，boot 的补丁路径会再试一次并留 warn。
     */
    const apiKey = await this.#deps.apiKey().catch(() => '')
    const result = await prepare({
      port: config.port,
      secretKey,
      apiKey,
      ...(onStep === undefined ? {} : { onStep }),
    })

    if (result.ok) {
      // 装完就把记忆指向托管的那份，省得下次还要探测
      writeExeMemory(managedExePath())
      /**
       * 装完把密钥缓存回填。不回填的话，后续路由仍以为「没密钥」，会出现
       * 「装好了但面板处处报 no-admin-key」的怪状态。
       */
      if (this.#deps.adminKey.value === '') this.#deps.adminKey.adopt(secretKey, 'auto-install')
    }
    return result
  }
}
