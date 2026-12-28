/**
 * dsh-cpa-switch —— 宿主半边入口。
 *
 * 三件事，按依赖顺序：
 * 1. **生命周期**：随 DSH 启停 CLIProxyAPI（复用已在跑的实例；**插件重载不杀它**，
 *    只在宿主进程真正退出时关自己启的 —— 见 `process.ts` 的 `SharedChildStore`）。
 * 2. **开机补签**：CPA 就绪后，若今天还没签到就补一次。
 * 3. **HTTP 路由**：给浏览器半边供数 + 转发写操作（管理密钥**只留在这一侧**）。
 *
 * 设计约束（来自现场踩坑）：
 * - 管理密钥能控制整个代理，绝不下发到浏览器；
 * - 子进程必须清空 `HTTP_PROXY` 等变量，否则请求 `127.0.0.1` 会被系统代理拦成 502；
 * - Windows 上子进程默认不随父进程退出，所以**宿主退出时**要显式 kill；
 *   但**插件卸载清理里不许 kill** —— 设置写入（含切会话模型保存默认模型）与
 *   热重载都会重建本插件，杀掉 CPA 会让 Loomy 模型注册丢约 20 秒。
 *
 * 模块划分：本文件只做**装配**，具体实现分在
 * `config` / `credentials` / `process` / `operations` / `routes` / `state` / `setup`。
 *
 * @module dsh-cpa-switch
 */

import { cpaFetch } from './cpa.ts'
import { Config, makeReadConfig } from './config.ts'
import type { ConfigRefs } from './config.ts'
import { PLUGIN_ID } from './ids.ts'
import { AdminKeyStore, resolveApiKey } from './credentials.ts'
import { attachRouteRegistry } from './route-registry.ts'
import type { CredentialsService, LoggerLike } from './credentials.ts'
import { runBoot } from './boot.ts'
import { startDriftGuard } from './drift-guard.ts'
import { CpaProcess } from './process.ts'
import { CpaRuntime } from './runtime.ts'
import { CpaGateway } from './gateway.ts'
import { createOperations } from './ops/index.ts'
import { SetupSession } from './setup/index.ts'
import { registerRoutes } from './routes.ts'
import { buildRoutes } from './route-table.ts'
import { isModelHidden, readHiddenModels } from './state.ts'
import type { RouteSpec } from './routes.ts'

/** 本插件那一行的 Loader 条目 id —— 0.1.7 起它就是设置命名空间。 */
export const ENTRY_ID = PLUGIN_ID

/** loader 诊断用的插件名。 */
export const name = 'cpa-panel'

/**
 * 运行时服务门禁。
 *
 * `credentials`：读 `CPA_ADMIN_KEY` 凭据引用。
 * `connection` **不在这里**：缺了它只该丢掉 HTTP 半边，不该让生命周期一起消失，
 * 所以由 `apply` 内部的 `ctx.inject` 单独把门。
 */
export const inject = ['credentials']

export { Config }

/** 生命周期 effect 的最小上下文。 */
interface EffectContext {
  readonly credentials: CredentialsService
  readonly logger?: LoggerLike | undefined
  readonly effect: (callback: () => (() => void) | void, label: string) => void
  readonly inject: (deps: string[], callback: (scope: InjectScope) => void) => void
}

/** `ctx.inject(['connection'])` 回调收到的面。 */
interface InjectScope {
  readonly connection: {
    readonly fetch: {
      register: (options: {
        path: string
        methods: readonly string[]
        requestBody: 'buffered'
        fetch: (request: Request) => Promise<Response>
      }) => () => void
    }
  }
  readonly effect: (callback: () => (() => void) | void, label: string) => void
  readonly logger?: LoggerLike | undefined
}

/**
 * 组装并交出生命周期。
 *
 * @param ctx - 宿主上下文。
 * @param refs - `apply` 收到的配置引用面。
 */
export async function apply(ctx: EffectContext, refs: ConfigRefs): Promise<void> {
  const readConfig = makeReadConfig(refs)

  const adminKey = new AdminKeyStore({
    credentials: ctx.credentials,
    readConfig,
    logger: ctx.logger,
  })
  await adminKey.load()

  const cpaProcess = new CpaProcess({ logger: ctx.logger })

  const processOptions = () => {
    const config = readConfig()
    return {
      port: config.port,
      exePath: config.exePath,
      manageLifecycle: config.manageLifecycle,
      openControlPanel: config.openControlPanel,
      startTimeoutSeconds: config.startTimeoutSeconds,
    }
  }

  /** 「CPA 在不在跑」的唯一回答者：`status`（只读）与 `ensure`（可拉起）两个语义。 */
  const runtime = new CpaRuntime({ process: cpaProcess, processOptions })

  /**
   * 对 CPA 的唯一通道：连接参数现取、前置判据、读缓存、失效都在里面。
   *
   * 装配层只交出「端口从哪来、密钥从哪来」两件事 —— `CpaOptions` 由通道自己拼，
   * 于是没有任何调用点能拼错它。
   */
  const gateway = new CpaGateway({
    port: () => readConfig().port,
    adminKey: () => adminKey.value,
    cpaFetch: (options, path, init) => cpaFetch(options, path, init),
    runtime,
  })

  /**
   * 路由注册表：**保证 CPA 路由可用的唯一入口**。
   *
   * 骨架（`cordis.patch.yml`）+ 清单（volatile 推送）都由它管，并在宿主
   * `app-boot/config-reload` 时自动重推 —— 机制与根因见 `route-registry.ts`。
   */
  const ensureRoutesFresh = attachRouteRegistry(ctx, {
    gateway,
    runtime,
    resolveApiKey: () => resolveApiKey({ credentials: ctx.credentials }),
    adminKey: () => adminKey.value,
    logger: ctx.logger,
    /**
     * 思考档位的总开关：**传函数不传值** —— 配置字段是 volatile 的，
     * 面板一改就要在**下一次重推**生效，不能把启动时的值焊死在这里。
     */
    reasoningEffortsEnabled: () => readConfig().reasoningEfforts,
    /** 每模型的输出上限（推 `maxTokens`）；`0` = 不声明。与开关同规矩：现读。 */
    maxOutputTokens: () => readConfig().maxOutputTokens,
    /** 开 1M 上下文的渠道（逗号分隔）：命中渠道 provider 带 `anthropic-beta` 头。现读。 */
    context1mChannels: () => readConfig().context1mChannels,
    /**
     * 用户隐藏了哪些模型（**（渠道, 裸名）**）：现读 —— 面板一勾就要在**下一次重推**
     * 生效（重推由 `onModelsVisibilityChanged` 触发）。
     */
    isHiddenModel: (channel, bare) => isModelHidden(readHiddenModels(), channel, bare),
  })

  /**
   * 环境准备的运行态 —— 路由与 boot 都只经它，装配层不再自己管进度。
   *
   * ⚠️ **必须在 `createOperations` 之前建**：更新域要经它换文件
   * （「停 CPA → 覆盖替换」这条序列需要 runtime 与 setup 同时在手，
   * 而 `setup/` 层不许依赖 runtime —— 组装点因此在这里）。
   */
  const setup = new SetupSession({
    readConfig,
    adminKey,
    /** 写配置时落 `access.api-keys`（`/v1` 鉴权）；值在 boot 第一步已备好。 */
    apiKey: () => resolveApiKey({ credentials: ctx.credentials }),
    logger: ctx.logger,
    /** 用户点「一键准备」成功后，CPA 可能刚被拉起 —— 立刻推模型路由。 */
    onPrepared: (trigger) => void ensureRoutesFresh(trigger).catch(() => {}),
  })

  const ops = createOperations({
    gateway,
    logger: ctx.logger,
    onAccountsChanged: () => void ensureRoutesFresh('oauth').catch(() => {}),
    /**
     * 用户改了「哪些模型出现在选择器里」—— **必须立刻重推一次**。
     *
     * ⚠️ 不重推的话要等下一次目录变化才生效，而目录可能几小时都不变 ——
     * 用户看到的是「勾了没反应」，与「勾选没保存」长得一模一样。
     */
    onModelsVisibilityChanged: () => void ensureRoutesFresh('model-visibility').catch(() => {}),
    /**
     * 面板的勾选清单来源 = **路由侧算出来的候选行**（推送侧同一份数据）。
     *
     * ⚠️ 别改成「读渠道目录」：那正是这个功能第一次翻车的地方 —— 目录里的名字
     * （`glm-5.2`）与推送行的键（`Trae/trae/glm-5.2`）一个都对不上，
     * 用户勾了 18 个、选择器里 9 行一个没少，而**零报错**。
     */
    candidateModelRows: (channel) => ensureRoutesFresh.candidatesOf(channel),
    /**
     * 探测要打 `/v1/chat/completions`，那一侧只认**调用密钥**（不是管理密钥）。
     * 现读不缓存：`CPA_API_KEY` 可能刚被「一键准备」写进凭据库。
     */
    resolveApiKey: () => resolveApiKey({ credentials: ctx.credentials }),
    runtime,
    setup,
  })

  // ── 生命周期 effect ────────────────────────────────────────────────────
  ctx.effect(() => {
    let stopped = false
    /**
     * **漂移守卫**：上游的额度生命周期会在 09:00 / 21:00 之后把用户禁用的号写回
     * 启用，而「发现」原来只发生在**面板打开时** —— 面板没开就等于不修，
     * 那段时间请求真的会被调度到不该用的号上（2026-11-14 真机）。
     *
     * ⚠️ 它**只恢复用户早已做过的选择**（判据只有 `intent-drift.ts` 一处，
     * 经 `ops.enable.restoreDisabled` 落地），不是替用户做新决定；
     * 每一轮有改动都留一行日志。为什么推翻 2026-10-19 的「宿主侧不许定时恢复」
     * 见 [决策记录](../.agents/notes/2026-11-14-drift-repair-without-panel.md)。
     */
    const stopDriftGuard = startDriftGuard({
      claim: (plugin) => ops.enable.claimDisabledOwnership(plugin),
      restore: (plugin) => ops.enable.restoreDisabled(plugin),
      logger: ctx.logger,
      isCancelled: () => stopped,
    })

    /** 启动流程整体在 boot.ts —— 装配层只负责把它挂上、并在卸载时收尾。 */
    void runBoot({
      readConfig,
      credentials: ctx.credentials,
      runtime,
      ops,
      setup,
      ensureRoutesFresh,
      logger: ctx.logger,
      isCancelled: () => stopped,
    })
    return () => {
      stopped = true
      stopDriftGuard()
      /**
       * ⚠️ **不在这里停 CPA。**
       *
       * 本 effect cleanup 在**每次插件重载**都会跑（切会话模型 → 保存默认模型 →
       * 写 profile 补丁 → HMR 重建插件）；在这里 `stopIfOwned()` 就等于「切一次
       * 模型重启一次 CPA」，新 CPA 要 ~20 秒才把 Loomy 的模型注册好，期间请求
       * 报 `unknown provider for model lm/...`。已有专门测试与实机验证。
       *
       * CPA 的生命周期只剩两个出口：
       * - 显式 `runtime.stop()`（更新渠道插件 dll 前，仍走 owned 判定）；
       * - `CpaProcess` 里注册的宿主进程 `exit` 钩子（DSH 真正退出时 kill）。
       *
       * 子进程句柄经进程级 `SharedChildStore` 被重载后的新实例接管（`owned` 保持）。
       */
    }
  }, 'cpa-panel: lifecycle')

  // ── HTTP 路由 ──────────────────────────────────────────────────────────
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const routes: RouteSpec[] = buildRoutes({
        ops,
        adminKey,
        readConfig,
        setup,
        runtime,
      })
      return registerRoutes(routes, {
        register: (opts) => connectionCtx.connection.fetch.register(opts),
        logger: connectionCtx.logger ?? ctx.logger,
      })
    }, 'cpa-panel: http routes')
  })
}
