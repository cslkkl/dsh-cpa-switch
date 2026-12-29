/**
 * 路由注册表：**「保证 CPA 路由可用」的唯一入口**。
 *
 * ## 为什么要有这个入口
 *
 * 路由要同时满足三件事，缺一不可：
 *
 * 1. **骨架常在** —— 声明在 `cordis.patch.yml`（随包发布）。任何设置写入
 *    （切语言、改主题、存模型页配置）都会让 profile 整体重载
 *    （`app-boot/src/index.ts:289`），运行时注入的 volatile 值随之消失；
 *    静态骨架不受影响。
 * 2. **清单新鲜** —— 模型清单随账号增减变化，只能运行时推。宿主在重载末尾
 *    emit `app-boot/config-reload`（`app-boot/src/index.ts:300`），订阅它重推。
 * 3. **空窗不可见** —— 重载到重推之间那一瞬，基线上的 `cpa` 只有骨架、**没有 models**。
 *    选择器此刻把选中项退化成已保存的 `provider/model`（`cpa/dfmodel`）并**停用**
 *    composer（宿主 `dsh-client-ui-model-selection` 的契约），用户看到的是
 *    「闪一下 + 用不了」。所以订阅到重载后**先原样推回上一份成功的清单**（零 CPA 读），
 *    再去读目录核对。
 *
 * 这是一条根因链上的三段（`reconcileProfilePatches` → 下游 fiber 重建 → volatile 值消失），
 * 至今踩到过 4 次：路由永久消失 → 订阅从未注册 → 重推太慢 → **空窗本身可见**。
 * 前三次修的都是「值最终会不会回来」，第 4 次修的是「回来之前那段不许被看见」
 * （见 [决策记录](../.agents/notes/2026-10-05-route-reload-blank-window.md)）。
 *
 * 所以这里收成一个入口：**查目录 → 算别名 → 补骨架 → 推清单**。
 * 调用方只管在「可能变了」的时候调它，不用关心哪一步由谁负责。
 * **拿不到完整清单时只回推上一份成功的清单；没有历史就保持空，绝不发明清单。**
 *
 * @module dsh-cpa-switch/route-registry
 */

import type { CpaGateway } from './gateway.ts'
import type { CpaRuntime } from './runtime.ts'
import {
  CHANNEL_IDS,
  CHANNEL_SPECS,
  PROVIDER_PREFIX,
  channelIdOfAuthFile,
  ROUTE_PREFIXES,
  channelLabel,
  channelOf,
  channelOrder,
  providerIdOf,
  providerLabelOf,
} from './channels/registry.ts'
import { aliasFor, buildAliasTable, stripChannelPrefixes, type AliasTable } from './model-alias.ts'
import {
  capsOverrideOf,
  catalogCapsFromModels,
  syncChannelCatalogCaps,
  syncCapsFromCatalog,
} from './caps-overrides.ts'
import { capsOf, reasoningEffortsOf } from './model-caps.ts'
import { patchModelAlias } from './setup/config.ts'
import { readCachedRoutes, writeCachedRoutes } from './state.ts'
import { CPA_API_KEY_REF, type LoggerLike } from './credentials.ts'

/**
 * 时钟：**「等多久」的唯一入口**。
 *
 * 为什么是个端口，而不是到处直接 `setTimeout` / `Date.now`：等待策略是**行为契约**
 * （退避到 4s 封顶、loader 最多等 10 秒），而拿真时间测它只能跑满秒级窗口 ——
 * 既慢又不稳；整条 attach/refresh 路径套全局假定时器又会卡住
 * （vitest 的 fake timers 与本路径上的真实异步不兼容，实测超时而非断言失败）。
 * 注入之后，「间隔序列」与「不无限等」都能用确定性时钟断言（见
 * `tests/route-registry.test.ts`）。
 *
 * 默认值就是真实的 `setTimeout` / `Date.now`：加的是**可选**字段，
 * 生产行为与加之前逐字相同。
 */
export interface Clock {
  now(): number
  sleep(ms: number): Promise<void>
}

/**
 * **用户把所有模型都藏起来了**（2026-10-13）。
 *
 * 这是一个**必须与「目录读残」区分开**的状态：
 * - 读残 ⇒ 该重试、该让目录护栏拦下、该继续等；
 * - 用户全藏 ⇒ 那些动作全是白跑（重试一百次也还是全藏），
 *   而每次刷新都排一条重读链，用户看到的是「面板一直在刷新」。
 *
 * 所以它单独一个类型：调用方 `instanceof` 一下就知道该按哪种处理。
 */
export class HiddenAllModelsError extends Error {
  /** 被隐藏的行数（诊断用）。 */
  readonly hiddenCount: number

  constructor(hiddenCount: number) {
    super('every routable model is hidden by the user')
    this.name = 'HiddenAllModelsError'
    this.hiddenCount = hiddenCount
  }
}

/** 生产用的时钟。测试注入自己的实现（见 `tests/route-registry.test.ts`）。 */
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/**
 * **历史 provider 键**：拆分组之前所有模型都挂在这一个键下（2026-10-12 之前）。
 *
 * 升级上来的机器上它挂着**上一版**的整份清单 —— 推送时必须清掉，
 * 否则选择器里会多一个永远不更新的「幽灵组」（挂满陈旧模型）。
 * 判据见 `tests/route-registry.test.ts` 的「按渠道分组」。
 */
const LEGACY_PROVIDER_ID = 'cpa'

/**
 * 渠道展示名与顺序**一律从渠道注册表派生**，这里不再抄第二份清单。
 *
 * 原先这里手写了六个渠道的展示名与顺序，而面板只认四个、生成配置的启用清单又少一个 ——
 * 同一份知识三处登记且互相矛盾，漂了不报错（见 [channels/README.md](channels/README.md)）。
 */

/**
 * 推给 `llm-pi-ai` 的单个模型行。
 *
 * **`id` 与 `name` 不是同一个东西的两种写法**：
 * - `id` —— 真正发出去的（进请求 body 的 `model` 字段）。同名模型用**渠道别名**
 *   （`wb/glm-5.3`），这是「选了哪个渠道就只用那个渠道的号」的保证；
 * - `name` —— 纯展示标签（`glm-5.3`），**不参与路由**。渠道**不在**这里 ——
 *   它由 provider 分组标题承载（见 {@link displayNameOf}）。
 *
 * 所以模型选择器里每个条目只出现一次，用户看到的是 `name`，
 * 发出去的是 `id`。
 */
interface RouteModel {
  readonly id: string
  readonly name: string
  /**
   * 上下文窗口（token）。
   *
   * **不写就落宿主兜底 262144** —— 那是显示值，不是模型真实能力。
   * 只在校准表里有该渠道的条目时才写（见 `model-caps.ts`）。
   */
  readonly contextWindow?: number
  /**
   * 可选的思考档位（宿主 `dsh-llm-pi-ai` 的字段名）。
   *
   * 形状由宿主规定，写错会让**整个 provider 注册失败**（不是单个模型没档位）——
   * 所以只由 {@link reasoningEffortsOf} 产出一个常量，别在这里手工拼。
   * 判据见 [tests/model-reasoning.test.ts](../tests/model-reasoning.test.ts)。
   */
  readonly reasoningEfforts?: Readonly<Record<string, string>>
}

/** 推给 `llm-pi-ai` 的 provider profile（形状须过其 profile schema）。 */
interface RouteProfile {
  readonly displayName: string
  readonly api: 'openai-completions'
  readonly baseURL: string
  readonly apiKeyEnv: typeof CPA_API_KEY_REF
  /**
   * provider 级自定义请求头 —— 宿主 `llm-pi-ai` 会把它加到该 provider 的每个出站请求
   * （`dsh-llm-pi-ai` 的 `requestHeaders(profile.headers, …)`）。用于按渠道协商
   * `anthropic-beta`（例如 1M 上下文）。不声明就不写这个字段。
   */
  readonly headers?: Readonly<Record<string, string>>
  /**
   * ⚠️ **路由级 `reasoning` 一律不许出现** —— 这个字段曾经在这里（见 git 历史的
   * `REASONING_DEFAULT`），2026-10-27 因为一次整轮崩溃被删除。
   *
   * 它作用于**整条路由上的每一个模型**，而档位能力是**逐模型**的：被
   * `model-caps.ts` 摘掉档位的模型宿主只认 `off`，请求时拿不到界面值就退回
   * 这个默认值 ⇒ 抛 `UNSUPPORTED_REASONING_EFFORT`、整轮对话失败。
   * 取舍与「别再试」的三条替代方案见 `model-caps.ts` 里 REASONING_DEFAULT 那段注释。
   *
   * 所以这个类型里**故意不声明该字段**：写上去编译就报错，比注释可靠。
   */
  readonly models: readonly RouteModel[]
}

/** loader entry 的最小面（避免直接依赖宿主内部类型）。 */
interface LoaderEntryLike {
  readonly options: {
    readonly id?: string
    readonly name?: string
    readonly config?: unknown
  }
  readonly fiber?: unknown
  update(options: { config?: unknown }): Promise<unknown>
}

/** loader 服务的最小面。 */
interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>
}

/** 宿主上下文的最小面（只需 `inject` 与可选 logger）。 */
export interface RouteRegistryHost {
  inject(deps: string[], callback: (scope: object) => void): unknown
  readonly logger?: LoggerLike | undefined
}

/**
 * Cordis 上下文上的事件订阅面。
 *
 * `ctx.on` 运行时确实存在（事件总线方法被 mixin 到 ctx 上），但插件拿到的
 * `EffectContext` 类型**不声明它** —— 所以这里单独取出来，并在下面断言存在。
 * 之前把 `on` 写成可选的，结果编译通过、运行时取不到方法、订阅**从未注册**，
 * 却没有任何痕迹（2026-10-04 实踩，见 issue #9）。
 */
interface EventEmitterLike {
  on(event: string, callback: () => void): () => void
}

/**
 * 一次同步的结果（进日志，便于定位触发链）。
 *
 * `ok` = **条目上现在有没有一份可用清单**；`stale` = 这份是上一份成功的清单，
 * 不是这一轮读出来的。两者独立：读目录失败但有历史 → `ok: true, stale: true`。
 */
export interface SyncResult {
  readonly ok: boolean
  readonly models?: number
  readonly reason?: string
  /** 推的是上一份成功的清单（读目录失败或读不全），不是这一轮算出来的。 */
  readonly stale?: boolean
}

/** 目录读取与凭据解析所需的依赖。 */
export interface RouteRegistryDeps {
  /** 对 CPA 的唯一通道（连接参数现取、读缓存、失效都在里面）。 */
  readonly gateway: CpaGateway
  /** 「CPA 在不在跑」也走同一份探活记忆 —— 别自己 `probePort`。 */
  readonly runtime: CpaRuntime
  /** 读回 CPA_API_KEY 的值（空串表示未备好，调用方回退管理密钥）。 */
  readonly resolveApiKey: () => Promise<string>
  readonly adminKey: () => string
  readonly logger?: LoggerLike | undefined
  /** 等多久的入口；不传就用真实时钟（见 {@link Clock}）。 */
  readonly clock?: Clock | undefined
  /**
   * 面板总开关：要不要给模型声明思考档位（`off` / `high` 两档）。
   *
   * **现读、不缓存**（配置字段全 volatile，值随时会变）；不传按 `false` ——
   * 与「不开这个功能时行为不变」对齐，也让测试不必逐个补参数。
   *
   * ⚠️ 关掉它是这个功能**唯一的逃生通道**：上游可能对档位值返硬错误
   * （实测 `11150 the reasoning effort value is not supported`），一旦要求
   * 每个请求都带档位，抽风时就会**每次会话都中招**；关掉即回到不声明。
   */
  readonly reasoningEffortsEnabled?: (() => boolean) | undefined
  /**
   * 推给每个模型的输出上限（`maxTokens`）；`0` 或不传 = 不声明（宿主回退
   * `DEFAULT_MAX_TOKENS = 32768`）。**现读、不缓存**。
   *
   * ⚠️ 生效范围只限**会把值送进上游**的渠道：实测 workbuddy 真按它截断，
   * qoder / trae 的客户端值到不了上游（见
   * docs/audits/2026-10-08-cpa-stream-probe.md 的附录）。
   */
  readonly maxOutputTokens?: (() => number) | undefined
  /**
   * 被用户隐藏的模型 —— **（渠道 id, 裸名）** 的判定，**现读、不缓存**。
   *
   * ⚠️ **这是「推送」不是「展示」**：隐藏的模型**不进清单**，于是宿主的选择器里
   * 根本没有它。不传按「什么都没藏」—— 与「不开这个功能时行为不变」对齐。
   *
   * ⚠️ 键用（渠道, 裸名）而**不是行 id**：行 id 可能带渠道别名（`wb/glm-5.3`），
   * 而别名会随上游供给面变化 —— 拿它当键，上游一变存的东西就匹配不上，
   * 表现为「用户勾过要藏，某天它又自己冒出来了」，且没有任何报错。
   */
  readonly isHiddenModel?: ((channel: string, bare: string) => boolean) | undefined
  /**
   * 显示设置改动后要**重推一次清单**。
   *
   * ⚠️ 没有它，用户勾完「隐藏」要等下一次目录变化才生效 —— 而目录可能几小时
   * 都不变，用户看到的是「勾了没反应」。由装配层接到 {@link RouteRefresher.refresh}。
   */
  readonly onDisplayChanged?: (() => void) | undefined
  /**
   * 开 **1M 上下文** 的渠道 id（逗号分隔）。命中的渠道：provider profile 带上
   * `anthropic-beta: context-1m-2025-08-07`，且该渠道里 `model-caps` 声明了
   * `supportedContextWindows` 的模型，窗口取其中的最大值。**现读、不缓存**。
   *
   * ⚠️ 端到端还依赖 CPA `passthrough-headers` 与渠道插件透传 `anthropic-beta`；
   * 不满足时开了只是 DSH 侧压缩阈值放宽，上游仍按默认窗口处理。
   */
  readonly context1mChannels?: (() => string) | undefined
}

/** `auth-files` 里一个凭据的形状（归属识别 + 健康度判据用）。 */
interface AuthFileRef {
  readonly name?: unknown
  readonly provider?: unknown
  /** 面板禁用的号。实测禁用时 `auth-files/models` 返 0 个模型，判据是双保险。 */
  readonly disabled?: unknown
  /** 上游给的状态串；实测取值含 `active` / `disabled` / `error`。 */
  readonly status?: unknown
  /** 上游标的「当前不可用」。实测 `error` 的凭据它为 `true`。 */
  readonly unavailable?: unknown
}

/** 每个渠道各提供哪些模型 + 这一轮读**是否完整**。 */
interface ChannelModels {
  readonly byChannel: Record<string, string[]>
  /**
   * 任一条读失败即 `false`。
   *
   * **半截读数不许当事实用**：这份读同时喂「别名段」与「路由清单」两处 ——
   * 别名段是整段替换（`patchModelAlias`），少一个渠道就等于把 CPA 里已有的别名**删掉**；
   * 清单少一个渠道则同名模型退化成裸名，用户选中的那条当场从目录里消失。
   */
  readonly complete: boolean
  /**
   * 读失败的凭据名（**逐个**记，不再只记一个布尔）。
   *
   * 为什么要区分「暂时」与「永远」（2026-10-06 补）：
   *
   * - **暂时**（超时、连接被拒、5xx）→ 它下一秒可能就好了，应当**等**；
   * - **永远**（404、凭据已失效）→ 等多久都不会好。此时若仍然要求
   *   「全部渠道都读到」，**一个坏渠道就能把门永久卡死** → 用户看到的是
   *   「所有模型都消失」，比原来的「显示成 CPA · xxx」严重得多。
   *
   * 所以失败要记下**是谁**、**什么性质**，由调用方决定等还是跳过。
   */
  readonly failures: readonly ChannelFailure[]
  /**
   * 本轮被挡掉的**托管**凭据（禁用 / 已报错 / 当前不可用）。
   *
   * 它是**目录护栏的逃生口信号**（见 `refresh` 的 `allowedChannels`）：
   * 这个号名下的模型从清单里消失是**合法**的 —— 用户主动禁用、或上游标它不可用。
   * 不记它的话，护栏会把这次合法的缩水当成「这轮读残了」拦下来，
   * 于是**删号 / 禁用会把清单永久卡在旧值上**。
   *
   * ⚠️ 只记**托管**渠道的号：非托管渠道（kimi / mimo）本来就不供给模型，
   * 它们被挡掉不该放行任何缩水。
   * ⚠️ 它与 `failures` **不是一回事**：那个是「读不出来」（要等，或跳过），
   * 这个是「读得出来但不该用」（合法缩水）。
   */
  readonly dropped: readonly DroppedCredential[]
}

/** 一条被挡掉的托管凭据（护栏的逃生口信号，见 {@link ChannelModels.dropped}）。 */
export interface DroppedCredential {
  /** 凭据名（`auth-files` 里的 `name`）。 */
  readonly name: string
  readonly provider: string
}

/** 一条凭据读失败的原因分类。 */
export interface ChannelFailure {
  /** 凭据名（`auth-files` 里的 `name`）。 */
  readonly name: string
  readonly provider: string
  /** `permanent` = 等也没用（404 / 凭据失效）；`transient` = 可能自愈。 */
  readonly kind: 'permanent' | 'transient'
}

/**
 * 一个凭据**能不能用**。
 *
 * 实测（2026-10-07）：`auth-files/models` **只报模型名，不报这个号能不能调**。
 * 一个 `status=error` + `unavailable=true` 的 kimi 凭据照样报出 10 个模型，
 * 于是它们被推进路由清单、顶着 `Kimi · xxx` 的名字，用户选了必然失败。
 *
 * 所以健康度必须**从 `auth-files` 自己给的字段读**，不能等调用时报错才发现：
 * - `disabled` —— 面板禁用 / 已登出的号（实测这类号报 0 个模型）；
 * - `unavailable` —— 上游标的当前不可用（实测 `error` 的凭据为 `true`）；
 * - `status` —— 上游给的状态串。
 *
 * ⚠️ **认不出的字段一律当「可用」**：上游加字段不该让已健康的渠道集体消失，
 * 那是「过滤过头」，比多列几个调不通的模型严重（与 `failureKindOf`
 * 「宁可判成暂时」同一个取向）。
 *
 * @returns `false` = 这个号的模型不该进清单。
 */
export function credentialUsable(file: AuthFileRef): boolean {
  if (file.disabled === true) return false
  if (file.unavailable === true) return false
  const status = typeof file.status === 'string' ? file.status.trim().toLowerCase() : ''
  return status !== 'error' && status !== 'disabled' && status !== 'unavailable'
}

/**
/**
 * 读「每个渠道各提供哪些模型」。
 *
 * ⚠️ **失败只标 `complete: false`，不塞空数组**。曾经写成
 * `catch { map[provider] = [] }` —— 于是「这个渠道读失败了」与「这个渠道没有模型」
 * 长得一模一样，零信号，而下游会拿它算出残缺的别名表与残缺的清单
 * （2026-10-05 定位「选择框闪成 cpa/xxx」时发现）。
 *
 * 失败同时按**性质**分类（见 {@link ChannelFailure}）：404 / 凭据失效这类
 * **永远好不了**的，必须能与「超时」分开 —— 否则一个坏渠道会让上层永远等下去。
 */
async function readChannelModels(deps: RouteRegistryDeps): Promise<ChannelModels> {
  const byChannel: Record<string, string[]> = {}
  const failures: ChannelFailure[] = []
  const dropped: DroppedCredential[] = []
  let files: AuthFileRef[] = []
  let listFailed = false
  try {
    const list = (await deps.gateway.fetch('/v0/management/auth-files')) as {
      files?: unknown
    }
    files = Array.isArray(list?.files) ? (list.files as AuthFileRef[]) : []
  } catch {
    /**
     * ⚠️ **凭据列表读失败必须显式区别于「列表为空」**。
     *
     * 曾经这里写成 `catch { map[provider] = [] }` 的兄弟形态：上层只看 `failures`
     * 时会把「一条凭据都没读到」当成「没有凭据」，进而落进 `ownership-unsynced`
     * 的**重试**路径去傻等。
     *
     * 现在用一个 `transient` 失败条目标出来 —— 它是**暂时**的（列表端点超时/
     * 连接被拒都会这样），要等；但**等的是这一次读**，不是「等某个渠道」。
     */
    listFailed = true
    failures.push({ name: '', provider: '', kind: 'transient' })
  }
  if (!listFailed) {
    await Promise.all(
      files.map(async (file) => {
        /**
         * auth-files 的 provider 名可能是别名（minimax→minimax-oauth）；聚合插件
         * （freetier）的 provider 认不出具体厂商（实测小浣熊账号是 `freehub`），
         * 归属走渠道自己的 authFileFilter —— 否则 freetier 里其它厂商的凭据会被
         * 算到小浣熊名下，或小浣熊凭据被整条漏掉。
         */
        const provider = channelIdOfAuthFile(file)
        if (provider === undefined) return
        /**
         * **只收「托管渠道 + 能用的号」的供给面**（2026-10-07）。
         *
         * 两条闸各治一种「有名字、用不了」：
         *
         * 1. `channelOf(provider) === undefined` ⇒ 不是本插件管的渠道。
         *    CPA 侧渠道是动态的（实测存在 kimi / mimo 等未登记渠道），
         *    本插件只管 {@link CHANNELS} 里的四个 —— 其余一律不进路由清单，
         *    **不靠特判渠道名**，新渠道自动被这条闸挡住。
         * 2. `!credentialUsable(file)` ⇒ 这个号已禁用 / 已报错 / 当前不可用。
         *    实测这类号仍会报出一批模型名，不挡掉就会顶着渠道名进清单。
         *
         * ⚠️ **被挡掉的渠道不算「读失败」**：它不是读不出来，是**不该出现**。
         * 记进 `failures` 会让上层按「暂时/永远」重试或跳过，那是另一件事
         * （见 {@link ChannelFailure}）。
         */
        if (channelOf(provider) === undefined) return
        if (!credentialUsable(file)) {
          /**
           * ⚠️ **这里必须记下来，不能只是 `return`**（2026-10-07）。
           *
           * 被挡掉有两种后果完全不同的读法：
           * - 当成「这个渠道没供模型」→ 清单少一块，看起来与「读残了」一模一样；
           * - 记成「这个号**合法地**不供了」→ 上层才知道这次缩水是对的。
           *
           * 护栏（见 `refresh`）需要后者：不记的话，用户一禁用账号，
           * 那份少了模型的清单就会被护栏判成「读残」而**永久卡在旧值上**。
           */
          dropped.push({ name: String(file.name), provider })
          return
        }
        try {
          const data = (await deps.gateway.fetch(
            `/v0/management/auth-files/models?name=${encodeURIComponent(String(file.name))}`,
            { timeoutMs: 60000 },
          )) as { models?: unknown }
          /**
           * 与目录那侧**共用一份解析**（`catalogIds`）—— 上游两个端点的条目形态不同
           * （这里是字符串数组、`/v1/models` 是 `{ id }`），但「取 id 列表」这件事只有
           * 一个判据，抄两份必然漂。
           *
           * `undefined` 时交空对象：`catalogIds` 内部就是 `?? []`，与原来的
           * `(data.models ?? [])` 逐字等价（`exactOptionalPropertyTypes` 不许
           * 显式传 `undefined`，所以不写成 `{ data: data.models }`）。
           */
          const ids = catalogIds(
            data.models === undefined ? {} : { data: data.models as unknown[] },
          )
          byChannel[provider] = [...new Set([...(byChannel[provider] ?? []), ...ids])]
        } catch (error) {
          failures.push({
            name: String(file.name),
            provider,
            kind: failureKindOf(error),
          })
        }
      }),
    )
  }

  return { byChannel, complete: failures.length === 0, failures, dropped }
}

/**
 * 判断一次读失败是**暂时**还是**永远**。
 *
 * 判据是「等下去有没有可能自己好」：
 *
 * - `4xx`（404 / 401 / 403）→ **永远**。接口不存在、凭据被撤销，重试一万次也一样；
 * - 其余（超时、`ECONNREFUSED`、5xx、网络抖动）→ **暂时**，可能自愈。
 *
 * ⚠️ **宁可判成暂时**：误判成 permanent 会**跳过**一个其实健康的渠道，
 * 于是它的模型从清单里消失（用户看到模型少了）；误判成 transient 只是**多等一轮**，
 * 而重试有 120s 总预算兜底。代价不对称，所以只在**明确**是 4xx 时才判永久。
 *
 * 触发形态实测：CPA 的失败会以 `Error` 抛出、消息里带状态码或 `code` 字段
 * （见 `cpa.ts` 的错误归一），所以这里同时看 `message` 与 `code`。
 */
export function failureKindOf(error: unknown): 'permanent' | 'transient' {
  const text = `${(error as { message?: unknown })?.message ?? ''} ${
    (error as { code?: unknown })?.code ?? ''
  }`
  // 4xx：400–499。带词界，避免把 "4017" 之类的端口号/计数误判
  if (/\b4\d{2}\b/.test(text)) return 'permanent'
  if (/\b(404|401|403|410)\b/.test(text)) return 'permanent'
  return 'transient'
}

/**
 * 渠道 → 模型，反过来再翻成 模型 → 渠道。别名表要的是后者。
 *
 * ⚠️ **收键前必须先剥渠道前缀**：实测 `auth-files/models` 返回的是**别名形态**
 * （`wb/glm-4.6`、`zcode/glm-4.6`），不是裸名。原样收键会让「同一模型的两条别名」
 * 变成两个不同的键，**同名关系永远算不出来**：
 *
 * ```
 * 'wb/glm-4.6'    → ['workbuddy']     ← 各自成键
 * 'zcode/glm-4.6' → ['zcode']         ← 于是 overlaps 看不到「两家都供」
 * 裸名 'glm-4.6' 根本不在键里
 * ```
 *
 * 后果是**静默失效**：`overlaps` 恒为空 → `patchModelAlias` 整个跳过
 * （它要求 `overlaps` 非空）→ 别名不再自动生成，新出现的重名模型在所有渠道的号
 * 之间轮询（正是[别名决策](../.agents/notes/2026-10-04-channel-pinned-model-alias.md)
 * 要解决的问题），而**没有任何报错**。
 *
 * 剥前缀只认**已知渠道前缀**（{@link channelOfPrefix}）—— 第三方自带的
 * `vendor/xxx` 这类斜杠 id 原样保留，不参与同名判定。
 */
function invertByChannel(
  byChannel: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [channel, models] of Object.entries(byChannel)) {
    for (const raw of models) {
      if (raw === '') continue
      const bare = stripChannelPrefix(raw)
      if (bare === '') continue
      if (out[bare] === undefined) out[bare] = []
      out[bare].push(channel)
    }
  }
  return out
}

/**
 * 剥掉 id 的渠道前缀（**反复剥**，见 `stripChannelPrefixes`）。
 *
 * ⚠️ 转调 `model-alias.ts` 的那一份，**不要在这里自己写一遍**：
 * 目录护栏的键（`guardKeyOf`）与「隐藏模型」的键都走它 —— 两处口径漂开就会出现
 * 「用户隐藏的模型被护栏当成缩水拦回」（2026-10-13 实踩）。
 *
 * ⚠️ 曾经它上面还压着一句「剥掉**开头**的已知渠道前缀」—— 那是只剥一层的年代留下的。
 * 现在剥到认不出为止（`Trae/trae/glm-5.2` → `glm-5.2`），只剥一层会让第三种形态
 * 藏不掉、在选择器里占三个条目。两句话说同一件事，读的人只会信上一次改完的那句。
 */
function stripChannelPrefix(id: string): string {
  return stripChannelPrefixes(id)
}

/**
 * 实时算别名表：从**已经读全的**渠道目录找出同名模型，按渠道拆别名。
 *
 * 前提是调用方拿到的 `channels.complete === true` —— 这张表会被整段替换进 CPA 配置，
 * 半截等于**删别名**。别名段与路由清单**共用同一次渠道读**：各读一次必然互相打架
 * （一处看到 5 个渠道、另一处 4 个，写出自相矛盾的配置）。
 *
 * `knownIds` 传**已存在于 CPA 配置里的别名**（`aliases` 段）—— 别名是持久状态，
 * 上游供给面一变就可能不再重名，只看重叠会认不出自己写过的别名（双重前缀 bug）。
 */
function aliasTableOf(
  byChannel: Readonly<Record<string, readonly string[]>>,
  existing: readonly string[],
): AliasTable {
  return buildAliasTable(invertByChannel(byChannel), existing)
}

/** 判断模型 id 归属哪个渠道：显式前缀优先，否则按凭据目录反查。 */
function routeOwnerOf(
  id: string,
  byChannel: Readonly<Record<string, readonly string[]>>,
): { plugin: string | undefined; bare: string } {
  const slash = id.indexOf('/')
  if (slash > 0) {
    const prefix = id.slice(0, slash)
    const hit = ROUTE_PREFIXES.find((c) => c.toLowerCase() === prefix.toLowerCase())
    if (hit !== undefined) return { plugin: hit, bare: id.slice(slash + 1) }
  }
  for (const plugin of ROUTE_PREFIXES) {
    if ((byChannel[plugin] ?? []).includes(id)) return { plugin, bare: id }
  }
  return { plugin: undefined, bare: id }
}

/**
 * 从目录里取出 id 列表（条目可能是字符串或 `{ id }`）。
 *
 * 单独抽出来是因为**三处**要用：构造路由行、给别名表提供「实际存在哪些 id」
 * （别名是持久状态，识别不能只靠当前重名 —— 见 {@link aliasTableOf}）、
 * 以及**每个凭据报出的模型名**（`auth-files/models`）。
 *
 * ⚠️ **上游两个端点的条目形态不一样**：`/v1/models` 返 `{ id }` 对象、
 * `auth-files/models` 实测返字符串。同一条解析原先在 `readChannelModels` 里
 * **又抄了一份**，两处一旦只改一处，症状是「渠道报了模型名但认不出来」
 * —— 清单少一堆模型，不报错。所以这里就是那条判据的唯一 home
 * （判据 `tests/route-registry.test.ts` 的「渠道报出的模型可以是 `{ id }` 对象」）。
 */
function catalogIds(catalog: { data?: unknown[] }): string[] {
  return (catalog.data ?? [])
    .map((m) => (typeof m === 'string' ? m : (m as { id?: unknown })?.id))
    .filter((id): id is string => typeof id === 'string' && id !== '')
}

/**
 * 一行的**展示名**（`glm-5.3`，就是裸名）—— 唯一一份，两处共用。
 *
 * ⚠️ **渠道只由分组标题承载，行里不再烤一遍渠道名**（2026-10-17 根修）：
 * 行本来就挂在 `cpa-<渠道>` 这个 provider 分组下，组标题
 * （`providerLabelOf`，形如 `CPA Switch · WorkBuddy`）已经把渠道说清楚了 ——
 * 原先返回 `${row.label} · ${row.bare}`（`WorkBuddy · glm-5.3`）是**冗余**。
 * 依据：`name` 是**纯展示载荷**，路由身份、别名、目录护栏、隐藏键、去重键
 * **都不用它**（宿主原话「Directory names are presentation-only」），
 * 所以去掉前缀不牵动任何路由行为。
 *
 * ⚠️ **但它仍然必须是模型名，不能退回渠道名**（2026-10-14 实踩）：
 * 候选行原先交出去的是**渠道名**（`WorkBuddy`），于是弹窗里每一行都显示同一个词
 * —— 三四十行长得一模一样，用户根本分不清勾的是哪个模型（真机截图即如此）。
 * 根因是「推给选择器的显示名」与「候选行的 label」各算了一份，其中一份漏了模型名。
 * **去渠道 ≠ 去模型名**：裸名照样能区分同一分组下的不同行，渠道名不能。
 *
 * 所以这里就是那条判据的唯一 home：`toModel` 的 `name` 与候选行的 `label`
 * 都从它取（判据 `tests/route-registry.test.ts` 的「候选行展示名 = 推送行的 name」）。
 */
function displayNameOf(row: { bare: string }): string {
  return row.bare
}

/**
 * 一个渠道分组：`id` 是模型选择器的**分组身份**（`cpa-<渠道>`），`profile` 是推给宿主的那份。
 *
 * 为什么 id 与 profile 分开而不是塞进 profile 里：`profile` 的键就是宿主的
 * provider id（`providers.<id> = profile`），把 id 也写进值里会出现**两份**说法，
 * 还会被宿主 schema 当成未知字段（`z.dict(profile)` 收的是 dict，值必须是 profile 形状）。
 */
interface ChannelGroupProfile {
  readonly id: string
  readonly profile: RouteProfile
}

/**
 * 算好的清单 + **每行 id 属于哪个托管渠道**。
 *
 * 那张表只服务一件事：目录护栏**按渠道放行**（见 `refresh`）——
 * 「被跳过 / 凭据不可用」的渠道名下模型消失是合法的，别的渠道不是。
 * 所以它**不进** {@link RouteProfile}（那是推给宿主的形状），只在进程内流传。
 */
interface BuiltProfile {
  /** 按渠道分好组的清单（每个有模型的渠道一组）。 */
  readonly groups: readonly ChannelGroupProfile[]
  readonly channelOf: ReadonlyMap<string, string>
  /**
   * **过滤之前**的全部候选行（含被用户隐藏的）—— 面板勾选清单的来源。
   *
   * ⚠️ 与 `groups` 的区别只有一个：`groups` 是**过滤之后**要推给宿主的，
   * 这里是「不隐藏的话会推哪些」。面板必须拿这份，否则勾掉的行会从清单里消失、
   * 用户没法勾回来（单向操作）。
   */
  readonly candidates: readonly RowCandidate[]
}

/**
 * 当前生效的模型请求 base URL。
 *
 * 每次构建/推送都现读环境变量；缓存只存模型目录，不许把旧地址焊进快路径。
 */
function routeBaseUrl(port: number): string {
  const override = process.env.DSH_CPA_SWITCH_ROUTE_BASE_URL?.trim()
  return override !== undefined && override !== ''
    ? override
    : `http://127.0.0.1:${String(port)}/v1`
}

/**
 * 从 CPA 实时目录构造 `providers.cpa` 的 profile。
 *
 * **同名模型按渠道拆行**：一个模型名被多个渠道供给时，每个渠道各注册一行，
 * id 用该渠道专属的别名（`wb/glm-5.3`）、展示名是该模型的裸名（`glm-5.3`，
 * 渠道由分组标题承载 —— 见 {@link displayNameOf}）。
 * 不拆的话 CPA 会在所有渠道之间轮询，面板选了哪个渠道都不名副实。
 *
 * 渠道目录与别名表**由调用方传入**（同一次读、同一份表）：这里不再自己读，
 * 免得别名段与清单各读一次、各算一份而互相矛盾。
 */
function buildCpaRouteProfile(
  catalog: { data?: unknown[] },
  channels: Readonly<Record<string, readonly string[]>>,
  aliases: AliasTable,
  deps: RouteRegistryDeps,
): BuiltProfile {
  const ids = catalogIds(catalog)
  if (ids.length === 0) {
    throw new Error('catalog is empty — caller must treat empty as "no route" before building')
  }
  const byChannel = channels

  /** 开 1M 的渠道集合（小写）；空集 = 全渠道默认窗口。 */
  const context1m = new Set(
    (deps.context1mChannels?.() ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s !== ''),
  )
  const CONTEXT_1M_BETA = 'context-1m-2025-08-07'

  const rows: { id: string; bare: string; label: string; channel: string }[] = []
  for (const id of ids) {
    // 别名本身可能被 CPA 换回来（目录里就是 `wb/glm-5.3`），先还原成「模型 + 渠道」。
    const aliased = aliases.resolve(id)
    if (aliased !== undefined) {
      rows.push({
        id,
        bare: aliased.model,
        label: channelLabel(aliased.channel),
        channel: aliased.channel,
      })
      continue
    }
    const { plugin, bare } = routeOwnerOf(id, byChannel)
    const channels = aliases.overlaps[bare]
    if (channels !== undefined && plugin !== undefined) {
      for (const channel of channels) {
        const channelAlias = aliases.aliasOf(bare, channel)
        if (channelAlias === undefined) continue
        rows.push({
          id: channelAlias,
          bare,
          label: channelLabel(channel),
          channel,
        })
      }
      continue
    }
    /**
     * **认不出归属 → 不产出行**（2026-10-07）。
     *
     * 原来这里兜底成 `CPA · xxx`：目录里有、但没有任何渠道的可用凭据供给它。
     * 那个兜底是**谎称**—— CPA 是代理层、不生产模型，把别人的模型说成
     * 「CPA 自有」正是当初把 Trae 的 11 条平台模型误判的同一个坑
     * （见 [决策记录](../.agents/notes/2026-10-06-model-ownership-and-image-capability.md)）。
     *
     * 而它长得和「这轮读丢了归属」**完全一样**，下游无从分辨。
     *
     * 现在不产出行，两个后果都是对的：
     * - 真没主（远端目录里的、没凭据供的）⇒ 本来就调不通，不该出现在选择器；
     * - 这轮读丢了 ⇒ 少一行，等下一轮补上（护栏见 `refresh`）。
     *
     * ⚠️ `rows` 可能因此为空 —— 那由调用方按「拿不到完整清单」处理
     * （{@link buildCpaRouteProfile} 末尾的 throw）。
     */
    if (plugin === undefined) continue
    rows.push({ id, bare, label: channelLabel(plugin), channel: plugin })
  }

  /**
   * ## 过滤掉用户隐藏的模型（2026-10-13）
   *
   * 这是「隐藏」真正生效的地方 —— 隐藏的模型**不进清单**，于是宿主的选择器里
   * 根本没有它（界面那边的勾选只是收集意愿）。
   *
   * ⚠️ **判据是（渠道, 裸名）而不是行 id**：行 id 带渠道别名（`wb/glm-5.3`），
   * 而别名会随上游供给面变化 —— 用行 id 当键，上游一变就匹配不上，
   * 表现为「用户明明藏过，某天它又自己冒出来」，且**零报错**。
   *
   * ⚠️ **过滤在读完之后、算清单之前**：这样 `rows.length === 0` 那条
   * 「一个能路由的都没有」的判据仍然成立 —— 如果用户把某渠道全藏了，
   * 那个渠道不会有清单（而不是推一份空的上去，宿主会拒）。
   * 但**整份都空**要按「拿不到完整清单」处理：那是**用户的选择**，
   * 不是读失败，所以不能让它去撞目录护栏（见下面的 `hiddenAll` 分支）。
   */
  const isHidden = deps.isHiddenModel
  const hiddenAll = rows.length > 0 && isHidden !== undefined
  /**
   * ## 同一（渠道, 裸名）只留一行（2026-10-13）
   *
   * CPA 目录里同一个 trae 模型会同时存在三种 id 形态 —— `glm-5.2`、
   * `trae/glm-5.2`（**我们**写的别名）、`Trae/trae/glm-5.2`（上游又套了一层前缀）。
   * 三行**裸名相同**（剥掉反复前缀之后），于是选择器里同一个模型占三个条目，
   * 而用户勾一次「隐藏」三个一起消失 —— 那是**看起来对、实际很乱**的中间态。
   *
   * 保留哪一条：**优先我们自己的别名形态**（`aliasFor(bare, channel)`，它是写进
   * CPA 配置的那一份、最稳定），其次**不带斜杠的裸名行**，最后按 id 字典序 ——
   * 三条都是确定性的，同一份目录每轮算出同一结果（护栏、缓存、判据都依赖这一点）。
   *
   * ⚠️ 去重**不改变**「同一模型在多个渠道各占一行」那条语义：键里带渠道，
   * 跨渠道的同名模型照旧各留一行（那正是别名机制存在的理由）。
   */
  const byKey = new Map<string, { id: string; bare: string; label: string; channel: string }>()
  for (const row of rows) {
    const key = `${row.channel}\u0000${row.bare}`
    const current = byKey.get(key)
    if (current === undefined) {
      byKey.set(key, row)
      continue
    }
    if (preferRow(row, current) < 0) byKey.set(key, row)
  }
  rows.splice(0, rows.length, ...[...byKey.values()])
  /**
   * ## 候选行 = **过滤之前**的那批（2026-10-13）
   *
   * 交出去给面板当勾选清单用（见 {@link RouteRefresher.candidatesOf}）。
   * ⚠️ **必须在过滤之前抓**：隐藏掉的行也要在清单里，否则用户没法把它勾回来
   * （面板只列「当前会推送的」＝勾掉的那些就消失了，等于单向操作）。
   *
   * ⚠️ **`label` 取展示名（`glm-5.3`），不是渠道名**（2026-10-14 实踩）：
   * 原先这里交出去的是渠道名，弹窗里每一行都是「WorkBuddy」，
   * 全是同一个词 —— 用户没法分辨自己在勾哪个模型。它必须与推送行的 `name` 同源
   * （{@link displayNameOf}），否则两份显示名必然漂开。
   */
  const candidates: RowCandidate[] = rows.map((row) => {
    // 与 toModel 同一口径：表优先，表里没有才看运行时补丁；给面板的模型清单标上上下文窗口。
    const caps = capsOf(row.channel, row.bare)
    const contextWindow =
      caps?.contextWindow ??
      (caps === undefined ? capsOverrideOf(row.channel, row.bare)?.contextWindow : undefined)
    return {
      id: row.id,
      bare: row.bare,
      label: displayNameOf(row),
      channel: row.channel,
      ...(contextWindow === undefined ? {} : { contextWindow }),
    }
  })
  const kept =
    isHidden === undefined ? rows : rows.filter((row) => !isHidden(row.channel, row.bare))
  if (kept.length === 0) {
    /**
     * ⚠️ 全部被隐藏时**抛一个可辨认的错误**：调用方据此按「用户的选择」处理，
     * 而不是当成「目录读残了」去重试 / 触发护栏。区分这两件事很重要 ——
     * 当成读残的话，用户藏光之后每次刷新都会排重读链，而永远好不了。
     */
    throw new HiddenAllModelsError(hiddenAll ? rows.length : 0)
  }
  rows.splice(0, rows.length, ...kept)

  if (rows.length === 0) {
    throw new Error('no routable model after channel split')
  }
  rows.sort((a, b) => {
    // 托管渠道按注册表顺序在前，非托管的按登记顺序跟在后面，认不出的排最后。
    const orderOf = (row: { channel: string }): number => channelOrder(row.channel)
    const ia = orderOf(a)
    const ib = orderOf(b)
    if (ia !== ib) return ia - ib
    return a.bare.localeCompare(b.bare)
  })
  /**
   * 思考档位声明：**逐行按各自渠道给**。
   *
   * ⚠️ 这里曾经是「整份清单共用一个对象」，前提是「档位不分渠道」。
   * 实测推翻了这个前提：`off` 在 zcode 上是**硬错误**（`1210`），
   * 该渠道只认 `none`（见 `model-caps.ts` 的 `OFF_SPELLING`）。
   *
   * 好在**宿主本就是逐模型读这个字段的**（`dsh-llm-pi-ai` 的
   * `resolveModelReasoning(provider, entry, base)` 里 `entry.reasoningEfforts`），
   * 所以按渠道各给一份是正当用法，**不必拆 provider**。
   */
  const effortsEnabled = deps.reasoningEffortsEnabled?.() ?? false
  /**
   * ⚠️ **这里曾经声明过路由级默认档位（`reasoning: 'high'`），已删除。**
   *
   * 它当初只为去掉选择器里的 `Default` 行，但那个字段作用于**整条路由**，
   * 而档位能力是**逐模型**的 ⇒ 被摘掉档位的模型（宿主只认 `off`）会在请求路径上
   * 退回这个默认值并抛 `UNSUPPORTED_REASONING_EFFORT`，**整轮对话失败**。
   * 2026-10-27 实机事故。取舍与替代方案见 `model-caps.ts` 的同名注释段。
   *
   * 别再加回来 —— 判据钉住「路由级不许出现 reasoning」，
   * 而 `RouteProfile` 类型里也没有这个字段（写上去编译就报错）。
   */
  /**
   * 输出上限的**路由级默认**：逐行落成该行的 `maxTokens`（模型级例外见
   * `model-caps.ts` 的 `ModelCaps.maxOutputTokens`）。
   *
   * ⚠️ **非正整数一律不写**：宿主把 `maxTokens` 当描述符校验（必须是正整数），
   * 写错值会让**整个 provider 注册失败、全部模型消失** —— 与 `reasoningEfforts`
   * 的形状坑同类。`0` 是「不声明」的开关值，不是要写出去的值。
   */
  const routeMaxOutputTokens = deps.maxOutputTokens?.() ?? 0
  /** 一行 → 宿主认的模型条目（全部渠道共用同一条映射，差异只由 `caps` / 渠道拼写给）。 */
  const toModel = (row: {
    id: string
    bare: string
    label: string
    channel: string
  }): RouteModel => {
    // 校准表里有该渠道的条目才写 contextWindow；查不到就省略 → 落宿主兜底 262k。
    const caps = capsOf(row.channel, row.bare)
    /**
     * ## 运行时补丁：表里**完全没有**这条模型时才用（2026-11-05）
     *
     * `model-caps.ts` 是编译进产物的表，模型却随上游随时变 —— 新模型一出现，
     * 表里没有它 ⇒ 不写 `contextWindow` ⇒ 界面显示兜底 **262144**，
     * 而渠道目录里可能写着 1M。`kimi-k3.1-pro` 就是这么藏了几天的。
     *
     * ⚠️ **只在 `caps === undefined` 时取补丁**：表是人写的有出处值，
     * 运行时数据不许覆盖它 —— 哪怕表里那条**故意不填窗口**（走兜底是有意的选择），
     * 也不许被一次上游读数改掉。补丁的来源与三条口径见
     * [caps-overrides.ts](caps-overrides.ts)。
     */
    const patch = caps === undefined ? capsOverrideOf(row.channel, row.bare) : undefined
    let contextWindow = caps?.contextWindow ?? patch?.contextWindow
    // 该渠道开了 1M 且模型声明了可选窗口：窗口取上限（默认窗口 → 1M）。
    if (context1m.has(row.channel) && caps?.supportedContextWindows?.length) {
      contextWindow = Math.max(contextWindow ?? 0, ...caps.supportedContextWindows)
    }
    const images = caps?.supportsImages === true || patch?.supportsImages === true
    // 逐模型档位：
    // - 校准表 `reasoningEfforts: false`（实测反证：两档都无思考 / 无档位可用）
    //   ⇒ 不发档位声明，宿主落 `reasoning: false`，界面不给 Effort 行；
    // - 校准表档位数组（目前 WorkBuddy 23 条）⇒ 按上游逐模型声明输出（`off` 按渠道换词）；
    // - `reasoningEffortsSwapped`（实测方向相反）⇒ 默认两档、把值对调；
    // - 其余 ⇒ 默认两档 `off` / `high`。
    // 运行时补丁也能写 `reasoningEfforts:false`（表里没有、新渠道目录里 reasoning=false
    // 或无 efforts 的模型）—— 不给它们挂假 Effort 行。
    // 判据见 tests/route-registry.test.ts「思考档位声明」。
    const declaredEfforts = caps?.reasoningEfforts
    const reasoningEfforts =
      declaredEfforts === false || patch?.reasoningEfforts === false
        ? undefined
        : reasoningEffortsOf(
            effortsEnabled,
            row.channel,
            caps?.reasoningEffortsSwapped === true,
            declaredEfforts === undefined ? undefined : declaredEfforts,
          )
    // 模型级例外优先于路由级默认；`0` / 非法值都落到「不写」。运行时补丁的 maxOutputTokens 也算。
    const maxOutputTokens = caps?.maxOutputTokens ?? patch?.maxOutputTokens ?? routeMaxOutputTokens
    return {
      id: row.id,
      name: displayNameOf(row),
      /**
       * 窗口：**只在有出处时写**。校准表里的条目可以只带档位标记而不带窗口
       * （两条证据轴独立）—— 那时**一个字段都不写**，让宿主落自己的兜底
       * 262144，与「压根没有校准条目」逐字相同。判据见「只带档位标记的条目…」。
       */
      ...(contextWindow === undefined ? {} : { contextWindow }),
      /**
       * 输出上限：**只在正整数时写**（`0` = 用户关掉了声明）。
       *
       * 宿主没读到时回退 `DEFAULT_MAX_TOKENS = 32768`；声明只对会把值送进
       * 上游的渠道生效（实测 workbuddy 真截断，qoder / trae 到不了上游）。
       * 判据见 `tests/route-registry.test.ts`「输出上限声明」。
       */
      ...(Number.isInteger(maxOutputTokens) && maxOutputTokens >= 1
        ? { maxTokens: maxOutputTokens }
        : {}),
      /**
       * 模态走 `input`（pi-ai 的字段名；直连 DeepSeek 适配器才用 `inputModalities`）。
       *
       * ⚠️ **只在 `supportsImages === true` 时写** —— 省略时宿主落
       * `DEFAULT_INPUT = ["text"]`（`dsh-llm-pi-ai/lib/index.js:940`）。
       * 少标＝附加图片前就被拒；多标＝图片已发出去、消息已落库，
       * provider 中途拒绝，会话卡在反复重试。所以不写才是保守。
       */
      ...(images ? { input: ['text', 'image'] } : {}),
      /**
       * 思考档位：**逐模型带上、值按该行的渠道给**（开关打开时）。
       *
       * ⚠️ 这里对多数模型仍是「乐观默认」：没实测过的模型标了也只表现为
       * 「开了开关却看不到思考」，不会崩。**实测反证的模型不在此列** ——
       * 校准表标 `reasoningEfforts: false` 的（现为 `hunyuan-chat`，两档都 0 思考）
       * 直接省略声明、不出现 Effort 行，见上面的逐模型省略分支。
       *
       * ⚠️ 但**「关」的拼写不能宽** —— 写错是硬错误、炸整轮对话（实测 `1210`）。
       * 逃生通道仍是面板上的总开关。
       */
      ...(reasoningEfforts === undefined ? {} : { reasoningEfforts }),
    }
  }

  /**
   * **按渠道分组**（2026-10-12）：一个渠道一个 provider，组名与组顺序从渠道注册表派生。
   *
   * 为什么拆：选择器**按 provider 分组**，而四个渠道的模型原先全挂在同一个 `cpa` 下
   * —— 实测 96 行平铺成一层，翻起来很长。拆开之后组数 = 渠道数，找模型先按渠道收敛。
   *
   * ⚠️ **`rows` 已按渠道排序**（上面的 `channelOrder`），所以这里按顺序收集即可，
   * 不必再排一次；组内顺序就是原来的裸名序。
   */
  const groups = new Map<
    string,
    { id: string; displayName: string; channel: string; models: RouteModel[] }
  >()
  for (const row of rows) {
    const providerId = providerIdOf(row.channel)
    const displayName = providerLabelOf(row.channel)
    /**
     * 认不出渠道 ⇒ **不产出行**（与「认不出归属不产出行」同一条纪律）。
     * `rows` 的每一行都来自托管渠道，这里只是把不变量写成代码：
     * 与其落进兜底组，不如让它在推之前就消失（少显示 ≠ 显示错）。
     */
    if (providerId === undefined || displayName === undefined) continue
    const group = groups.get(providerId) ?? {
      id: providerId,
      displayName,
      channel: row.channel,
      models: [],
    }
    group.models.push(toModel(row))
    groups.set(providerId, group)
  }

  /**
   * 每个组的公共部分（除 `models` / `displayName` 外全同）：一次算好再展开，
   * 避免四个组各抄一遍 `baseURL` / `apiKeyEnv` 而漂开。
   *
   * ⚠️ **这里不许出现任何「按整条路由生效」的档位字段**（`reasoning`）——
   * 见上面的注释与 `RouteProfile` 类型的说明。
   */
  const shared: Omit<RouteProfile, 'displayName' | 'models'> = {
    api: 'openai-completions',
    /**
     * 默认直连 CPA；设了 DSH_CPA_SWITCH_ROUTE_BASE_URL（完整 URL，如
     * http://127.0.0.1:8787/v1）就让 DSH 里所有 CPA 渠道的模型请求先经过本地
     * 代理（需要它转发回 CPA `/v1`）—— CPA 自己仍监听 gateway.port 不动。
     */
    baseURL: routeBaseUrl(deps.gateway.port),
    apiKeyEnv: CPA_API_KEY_REF,
  }
  return {
    groups: [...groups.values()].map((group) => ({
      id: group.id,
      profile: {
        displayName: group.displayName,
        ...shared,
        ...(context1m.has(group.channel) ? { headers: { 'anthropic-beta': CONTEXT_1M_BETA } } : {}),
        models: group.models,
      },
    })),
    /** 护栏按渠道放行要用（见 `refresh`）—— 它是这一份清单的行归属，不推给宿主。 */
    channelOf: new Map(rows.map((row) => [row.id, row.channel])),
    /**
     * 候选行（**过滤之前**的那批，按渠道分组）—— 面板的勾选清单读它。
     * 不推给宿主，只在进程内流传。
     */
    candidates,
  }
}

/**
 * 等目录稳定：CPA 启动后凭据**分批加载**，`/v1/models` 从空慢慢变多 ——
 * 立刻读会拿到残缺目录。连续两次**内容**一致才认为稳定；到上限仍为空视为无可用模型。
 *
 * ## 为什么看内容而不是条数（2026-10-06，第 2 层的根）
 *
 * 旧判据是「连续两次**计数**一致」，而计数相等**不等于**目录没变：
 *
 * - CPA 换了凭据 / 刚加完号 → 目录**内容**变了，但**条数恰好没变** ⇒ 被当成「稳定」；
 * - 于是一份**陈旧**目录被当作新事实推出去，与渠道供给面对不上 ——
 *   与 `CPA · xxx` **同源**（两份读不一致），只是方向相反。
 *
 * 判据升级为「**排序后的 id 集合**连续两次相同」：条数相同而集合不同时继续等。
 * 代价是稳定判定**最多**多等一轮（250ms 起），换来的是「稳定」这个词
 * 真正等于「不再变了」。
 *
 * 读取间隔**指数退避**：冷启动从 250ms 起，逐轮翻倍到 4s 封顶 —— 既不拖慢
 * 已稳定的读取，也不放大冷启动的轮询量。**不许退回固定间隔**：固定 4s 意味着
 * 每次宿主重载后的重推都白等一轮（目录早就稳定了），用户看到的就是
 * 「切个语言，模型要两三秒才回来」（2026-10-04 实测，见 issue #9）。
 */
export async function readStableCatalog(
  deps: RouteRegistryDeps,
): Promise<{ data?: unknown[] } | undefined> {
  const clock = deps.clock ?? systemClock
  const apiKey = await deps.resolveApiKey()
  const bearer = apiKey !== '' ? apiKey : deps.adminKey()
  const deadline = clock.now() + 120000
  let previous = ''
  let delayMs = 250
  while (clock.now() < deadline) {
    const fetched = (await deps.gateway.fetch('/v1/models', {
      headers: { authorization: `Bearer ${bearer}` },
      timeoutMs: 15000,
    })) as { data?: unknown[] }
    const ids = catalogIds(fetched)
    /**
     * 空目录不算稳定（继续等凭据加载完）；非空则比较**内容指纹**。
     *
     * 指纹用「排序后拼接」而不是 `JSON.stringify(原序)` —— 上游返回顺序
     * 未必稳定，用原序会把「只是重排」误判成「还在变」，白等满预算。
     */
    const fingerprint = ids.length > 0 ? [...ids].sort().join('\n') : ''
    if (fingerprint !== '' && fingerprint === previous) return fetched
    previous = fingerprint
    await clock.sleep(delayMs)
    delayMs = Math.min(delayMs * 2, 4000)
  }
  return undefined
}

/**
 * **一份「就绪」的读快照**：模型目录与渠道供给面，且两者已被验证**互相对得上**。
 *
 * ## 为什么必须有这个类型
 *
 * 原先这两份数据是**各读各的**，各自判断自己的成败：
 *
 * | 读 | 自己的判据 | 它看不见什么 |
 * | -- | ---------- | ------------ |
 * | `runtime.status()` | `running` | 没起来时整个清单为空（**症状 1**：启动竞态） |
 * | `readStableCatalog()` | 条数连续两次一致 | 渠道供给面还是不是空的（**症状 2**：`CPA · xxx`） |
 * | `readChannelModels()` | 没抛错 → `complete` | 模型目录有没有跟上（**反向**同一个洞） |
 *
 * 三者**都通过**、却互相矛盾时，推出去的清单就是「id 齐了、归属没齐」——
 * 展示名落进 `CPA` 兜底，而**没有任何判据会报错**。
 *
 * 所以「就绪」不再等于「每个读各自成功」，而是
 * **「两份数据都在，且它们的交集关系是确定的」** —— 见 {@link agreeOnOwnership}。
 */
export interface ReadySnapshot {
  /** 模型目录（`/v1/models`，已稳定）。 */
  readonly catalog: { data?: unknown[] }
  /** 渠道供给面（逐凭据读，`byChannel` 的键是渠道 id）。 */
  readonly channels: Record<string, string[]>
  /**
   * 被**跳过**的渠道（永久性读失败的那些）。
   *
   * 非空表示这一轮清单是**残缺**的 —— 别名的生成范围因此收窄。
   * 调用方据此决定要不要写别名段（见 `refresh`）。
   */
  readonly skipped: readonly ChannelFailure[]
  /**
   * 被**挡掉**的托管凭据（禁用 / 不可用）。
   *
   * 与 {@link ReadySnapshot.skipped} 并列，但性质相反：那个是「读不出来」，
   * 这个是「读得出来、但不该供给」。两者都让清单**合法地**变小 ——
   * 目录护栏因此把这两个来源的渠道一并放行（见 `refresh`）。
   */
  readonly dropped: readonly DroppedCredential[]
}

/** 读取快照失败的原因（供 `degrade` 与日志用）。 */
export type ReadyFailure =
  | 'idle'
  | 'catalog-unavailable'
  | 'channel-read-failed'
  | 'channel-read-incomplete'
  | 'ownership-unsynced'

/**
 * **归属是否已经算全** —— 统一的「就绪」判据。
 *
 * 规则：目录里的每个 id，要么能在渠道供给面里找到归属，
 * 要么它**确属无归属**（第三方自带 / 用户手配的直连，从来不在任一渠道的供给面里）。
 *
 * 两类必须分开，否则会把「还没读到」当成「确实没有」：
 *
 * - **供给面为空或明显偏少** → 很可能只是**慢半拍**，此时「查不到归属」是
 *   **不确定**，不能当成事实 → 判为未就绪（继续等）。
 * - **供给面有内容，却仍查不到某个 id 的归属** → 那这个 id 就是**真没归属**，
 *   是事实 → 允许推（展示名 `CPA · …` 是对的）。
 *
 * 判据的形状（**保守**）：只看「供给面非空」这一个条件。
 * 不试图猜「应该有几个渠道才够」—— 那会引入第二个会漂的事实。
 * 代价是供给面「部分到」时可能多等一轮，而多等的代价远小于推一份错清单。
 *
 * ⚠️ **跳过的渠道不算「供给面为空」**：某渠道永久失败被跳过时，它名下的模型
 * 就是查不到归属 —— 那是**已知残缺**，不是「还没读到」。所以只要还有**别的**
 * 渠道读到了内容，就认为这一轮可信（残缺由 {@link ReadySnapshot.skipped} 显式带出）。
 *
 * @returns `true` = 可以推；`false` = 还没就绪，调用方应继续等或回推上一份。
 */
export function agreeOnOwnership(
  catalog: { data?: unknown[] },
  channels: Readonly<Record<string, readonly string[]>>,
): boolean {
  const ids = catalogIds(catalog)
  if (ids.length === 0) return false

  /**
   * 供给面是否「有内容」。至少要有一个模型 —— 一个都没有说明这一轮
   * `auth-files/models` 全是空读（CPA 刚起、凭据还在分批加载）。
   */
  const supplyCount = Object.values(channels).reduce((sum, list) => sum + list.length, 0)
  if (supplyCount === 0) return false

  return true
}

/**
 * 供给面「慢半拍」时最多重试多少轮。
 *
 * 为什么**不是** 120s 全额预算：那个预算是给 `readStableCatalog`「等目录长齐」用的，
 * 而这里的等待是「等**另一份**读追上」。两者量级不同 —— 目录要等 CPA 加载凭据
 * （秒级到十几秒），而供给面与目录之间只差**一次往返**。
 *
 * 实测（2026-10-06）：给满 120s 会让「渠道一直读不到」这条既有路径从
 * 「立刻 degrade」变成「等满 5 秒才 degrade」，把 4 条既有判据拖成超时。
 *
 * 所以给一个**短**预算（1s 内 3 轮：250 + 500），够覆盖「慢半拍」，
 * 又不会把「真的读不到」拖成假死。**不许**调成 0 —— 那就是本批要修的那个洞。
 */
const SYNC_RETRY_BUDGET_MS = 750

/**
 * 读一份**就绪**的快照：两个目录都读到，且归属已经算得出来。
 *
 * ## 为什么「未就绪」要**重试**而不是直接放弃
 *
 * 未就绪有两种，必须分开对待：
 *
 * - **真的读不到**（CPA 没跑、接口报错）→ 立即放弃，交给 `degrade` 回推上一份。
 *   死等没有意义 —— 等再久它也不会自己好。
 * - **读到了但不同步**（`ownership-unsynced`）→ **这是「慢半拍」，要接着等**。
 *   两个目录都在陆续填充（CPA 刚起、凭据分批加载），下一秒就一致了。
 *
 * ⚠️ 这正是原先那个洞的**反面**：老代码在「不同步」时**当成就绪**直接推；
 * 而一刀切地「不同步就放弃」会走到另一个极端 —— 第一次读永远早于供货面，
 * 于是**永远推不出清单**。
 *
 * ## 一个坏渠道不许把门永久卡死
 *
 * **永久性**失败的渠道（404 / 凭据失效）被**跳过**并记进 `skipped`，
 * 不参与「等」—— 等它一万年也不会好。只有**暂时性**失败才进等待循环。
 * 否则「一个渠道坏了」会升级成「所有模型都消失」，比原来的症状更严重。
 *
 * ## 重试不是无限等
 *
 * 两个等待都有**短**预算（{@link SYNC_RETRY_BUDGET_MS}），超了就如实返回失败，
 * 由 `degrade` 回推上一份成功清单、没有历史则保持空 ——
 * **绝不孤立地「不通过就不推」**。
 *
 * @returns 快照，或失败原因（调用方据此 `degrade`）。
 */
export async function readReadySnapshot(
  deps: RouteRegistryDeps,
): Promise<{ ok: true; snapshot: ReadySnapshot } | { ok: false; reason: ReadyFailure }> {
  const clock = deps.clock ?? systemClock
  if (!(await deps.runtime.status()).running) return { ok: false, reason: 'idle' }

  const deadline = clock.now() + SYNC_RETRY_BUDGET_MS
  let delayMs = 250
  for (;;) {
    const read = await readChannelModels(deps).catch(() => undefined)
    if (read === undefined) return { ok: false, reason: 'channel-read-failed' }

    /** 永久失败 → 跳过该渠道，带着 `skipped` 继续；暂时失败 → 等。 */
    const transient = read.failures.filter((f) => f.kind === 'transient')
    const skipped = read.failures.filter((f) => f.kind === 'permanent')
    if (transient.length > 0) {
      // 暂时读不到：退避后再来一轮（凭据可能正在加载）
      if (clock.now() >= deadline) return { ok: false, reason: 'channel-read-incomplete' }
      await clock.sleep(delayMs)
      delayMs = Math.min(delayMs * 2, 4000)
      continue
    }

    const catalog = await readStableCatalog(deps)
    if (catalog === undefined) return { ok: false, reason: 'catalog-unavailable' }

    if (agreeOnOwnership(catalog, read.byChannel)) {
      return {
        ok: true,
        snapshot: {
          catalog,
          channels: read.byChannel,
          skipped,
          dropped: read.dropped,
        },
      }
    }

    // 不同步 = 慢半拍：退避后再读一轮
    if (clock.now() >= deadline) return { ok: false, reason: 'ownership-unsynced' }
    await clock.sleep(delayMs)
    delayMs = Math.min(delayMs * 2, 4000)
  }
}

/**
 * 护栏的比较单位：**（渠道，模型裸名）** —— **不是行 id**。
 *
 * ⚠️ 用行 id 比会误判（2026-10-07 设计判据时发现）：同名模型被多渠道供给时
 * 行 id 是渠道别名（`wb/glm-5.3`），而**一个渠道消失后别名本身就不再生成了** ——
 * 剩下的那个渠道的行会从 `qoder/glm-5.3` 变回裸名 `glm-5.3`。
 * 拿行 id 比，就会把这次**合法**的改名当成「qoder 少了 glm-5.3」而拦下，
 * 于是「跳过坏渠道」这条逃生口**根本走不通**。
 *
 * 用「渠道 + 裸名」比则不受别名形态影响：那个模型**还由那个渠道供着**，
 * 只是它现在不需要别名了。
 */
function guardKeyOf(id: string, channel: string): string {
  return `${channel}\u0000${stripChannelPrefix(id)}`
}

/**
 * **目录护栏**：这一轮的新清单比上一份**少了**哪些行。
 *
 * ## 为什么问「比上一份差吗」，不问「齐了吗」
 *
 * 「还在长」与「永远长不出来」在时间上不可区分 —— 前五轮都卡在这个阈值上
 * （调松推出半成品、调严一个坏渠道把门卡死，见
 * [决策记录](../.agents/notes/2026-10-06-startup-does-not-wait.md)）。
 * 而「**比上一份差吗**」答得了：CPA 的模型目录只会因加号增长
 * （加号、加渠道、重启加载），不会自己缩小。
 *
 * ## 为什么比集合、不比数量
 *
 * 数量持平不算安全：「少一个、多一个」条数一样，却**换了内容**，
 * 而换掉的那个可能正是用户选中的那条。只有集合能分开「读残了」与「内容变了」。
 *
 * ## 为什么按渠道放行
 *
 * 缩水有两种：**读残了**（该拦）与**合法地少了**（不该拦）。
 * 后者的信号是「某个渠道本轮被跳过 / 凭据不可用」—— 它名下模型消失
 * 是用户自己要的结果（删号、禁用），拦下来就是**把删号卡死**。
 *
 * ⚠️ 放行必须**只覆盖那个渠道**：整体放行的话，用户只要有一个长期禁用的号，
 * 护栏就永久失效 —— 那正好把本批要治的病放回来。
 *
 * ⚠️ **认不出渠道的行按缩水处理**（保守）：从**老**磁盘缓存恢复的基线没有
 * 行归属表，那时宁可多跑一轮重读，也不要放过一次真的读残。
 *
 * ⚠️ **用户自己隐藏的模型不算缩水**（2026-10-13 实踩，见 `isHidden`）：那是
 * **用户的选择**，不是读残 —— 不豁免的话，勾掉一批模型会被护栏原样拦回
 * （「比上一份少 31 行 → 不写盘、继续用上一份」），用户看到的是
 * **勾了完全没反应**（而且保存是成功的，所以更像功能坏了）。
 *
 * @param previous - 上一份成功快照（行 id + 行归属）。
 * @param next - 这一轮算出来的行 id。
 * @param nextChannelOf - 这一轮的行归属（认不出归属的行不参与比较）。
 * @param allowedChannels - 允许合法缩水的渠道（本轮被跳过 / 凭据不可用）。
 * @param isHidden - 「这个（渠道, 裸名）是不是被用户藏了」；藏了的行**不参与比较**。
 * @returns 被拦下的行 id；**空数组 = 放行**。
 */
export function shrunkRows(
  previous: {
    readonly ids: readonly string[]
    readonly channelOf: ReadonlyMap<string, string>
  },
  next: readonly string[],
  nextChannelOf: ReadonlyMap<string, string>,
  allowedChannels: ReadonlySet<string>,
  isHidden?: ((channel: string, bare: string) => boolean) | undefined,
): string[] {
  const have = new Set<string>()
  for (const id of next) {
    const channel = nextChannelOf.get(id)
    if (channel !== undefined) have.add(guardKeyOf(id, channel))
  }
  /**
   * 认不出归属的旧行（老缓存）只能用**行 id 本身**比。
   *
   * ⚠️ 这里必须先判「还在不在」：`dfmodel` 这类裸名行没变，只是基线认不出它的
   * 渠道 —— 一律当缩水会把**每一次启动**都拦下（而它其实一个字都没少）。
   */
  const nextIds = new Set(next)
  const blocked: string[] = []
  for (const id of previous.ids) {
    const channel = previous.channelOf.get(id)
    if (channel === undefined) {
      if (!nextIds.has(id)) blocked.push(id)
      continue
    }
    if (have.has(guardKeyOf(id, channel))) continue
    if (allowedChannels.has(channel)) continue
    /**
     * ⚠️ **用户藏掉的行也放行**：裸名从行 id 剥前缀得到（与 `guardKeyOf` 同一个
     * 口径），所以别名形态（`wb/glm-4.6`）与裸名（`glm-4.6`）都能对上 ——
     * 用行 id 直接比会漏掉带别名的那一半。
     */
    if (isHidden?.(channel, stripChannelPrefix(id)) === true) continue
    blocked.push(id)
  }
  return blocked
}

/**
 * `attachRouteRegistry` 交出来的刷新函数。
 *
 * 它是一个**可调用对象**（不是裸函数）：多出来的 {@link RouteRefresher.settled}
 * 与 {@link RouteRefresher.candidatesOf} 让调用方能在需要时问它别的事。
 */
export interface RouteRefresher {
  (trigger?: string): Promise<SyncResult>
  /**
   * 等**当前**正在跑的重读链收场；没有链在跑时立刻返回。
   *
   * 为什么需要这个口子：重读链是**后台**跑的（不许把调用方卡在 52 秒上），
   * 于是「重读之后到底推了哪一份」没法只 `await refresh()` 就断言 ——
   * 判据只能靠 `tick()` 猜时间，那就是**不稳定的判据**。
   */
  settled(): Promise<void>
  /**
   * 某个渠道**现在会被推送的全部行**（**不含隐藏过滤**）—— 面板的勾选清单用它。
   *
   * ## 为什么不让面板自己算（2026-10-13 实踩）
   *
   * 原先面板从「渠道插件的模型目录」（`/models`）列清单，而**推给宿主的是路由侧的
   * 行** —— 两者不是同一个集合：trae 实测目录报 20 个裸名（`glm-5.2`、
   * `kimi-k2.6`…），而路由侧的行 id 是 `trae/glm-5.2`、`Trae/trae/glm-5.2`
   * 这种形态，**一个都对不上**。于是维护者勾了 18 个，选择器里那 9 行**一个都没少**，
   * 而且**零报错**（勾选保存成功、清单也真的重推了，只是没有一个键命中）。
   *
   * 所以勾选清单的来源必须是**推送侧同一份数据、同一个键**：这里是那一份。
   * 空数组 = 还没有成功算过一轮（调用方按「还不知道」处理，别当成「没有模型」）。
   */
  candidatesOf(channel: string): readonly CandidateRow[]
}

/** 一个「会被推送」的候选行（面板勾选清单要的形态）。 */
export interface CandidateRow {
  /** 行列 id（推给宿主的那个，可能带别名）。 */
  readonly id: string
  /** 裸名 —— **隐藏表的键**，也是面板提交回来的东西。 */
  readonly bare: string
  /**
   * 展示名 —— **与推给选择器的 `name` 逐字相同**（`glm-5.3`，即裸名）。
   *
   * ⚠️ **不是渠道名**（2026-10-14 实踩）：曾经这里给的是渠道名，于是勾选弹窗里
   * 每一行都显示「WorkBuddy」，几十行长得一模一样，用户分不清在勾哪个模型 ——
   * 零报错。两侧同源见 {@link displayNameOf}。
   */
  readonly label: string
  /** 上下文窗口（来自校准表或运行时补丁；没有出处时缺省，面板显示「—」）。 */
  readonly contextWindow?: number
}

/** 进程内流传的候选行：比交出去的多一个渠道（分组要用）。 */
interface RowCandidate extends CandidateRow {
  readonly channel: string
}

/** 同一（渠道, 裸名）的几行里谁更该留下（负数 = `a` 更该留）。 */
function preferRow(
  a: { id: string; bare: string; channel: string },
  b: { id: string; bare: string; channel: string },
): number {
  /** 我们自己的别名形态最优先：它是写进 CPA 配置的那一份（稳定、可预期）。 */
  const rankOf = (row: { id: string; bare: string; channel: string }): number => {
    if (row.id === aliasFor(row.bare, row.channel)) return 0
    if (!row.id.includes('/')) return 1
    return 2
  }
  const ra = rankOf(a)
  const rb = rankOf(b)
  if (ra !== rb) return ra - rb
  return a.id.localeCompare(b.id)
}

/**
 * 候选行按渠道分组（面板是**按渠道**问的：`candidatesOf(plugin)`）。
 *
 * ⚠️ 认不出归属的行（`channel === ''`）**丢掉**：面板要按渠道列清单，
 * 而认不出归属的行本来也不会出现在任何渠道的页签下
 * （`buildCpaRouteProfile` 对它们同样不产出行，见那里的注释）。
 */
function groupCandidates(rows: readonly RowCandidate[]): Map<string, CandidateRow[]> {
  const grouped = new Map<string, CandidateRow[]>()
  for (const row of rows) {
    if (row.channel === '') continue
    const list = grouped.get(row.channel)
    const item: CandidateRow = {
      id: row.id,
      bare: row.bare,
      label: row.label,
      ...(row.contextWindow === undefined ? {} : { contextWindow: row.contextWindow }),
    }
    if (list === undefined) grouped.set(row.channel, [item])
    else list.push(item)
  }
  return grouped
}

/**
 * 「上一份成功推上去的清单」+ **每行属于哪个渠道**。
 *
 * 行归属只服务目录护栏的**按渠道放行**（见 {@link shrunkRows}），
 * 不推给宿主、也不写盘（从磁盘缓存恢复的那一份没有它，见 `attachRouteRegistry`）。
 */
interface GoodSnapshot {
  /** 按渠道分好组的清单（每个有模型的渠道一组）—— 推送时整组落成 `providers.<id>`。 */
  readonly groups: readonly ChannelGroupProfile[]
  readonly channelOf: ReadonlyMap<string, string>
}

/** 一份快照里**所有组**的行数（日志与「清单条数」这类对外读数用）。 */
function modelCountOf(snapshot: GoodSnapshot): number {
  return snapshot.groups.reduce((sum, group) => sum + group.profile.models.length, 0)
}

/** 一份快照里**所有组**的行 id（目录护栏比较用）。 */
function modelIdsOf(snapshot: GoodSnapshot): string[] {
  return snapshot.groups.flatMap((group) => group.profile.models.map((model) => model.id))
}

/**
 * 重读退避序列（毫秒）：`2s → 5s → 15s → 30s`，**四次封顶**。
 *
 * 长度是按实测取的：供给面一轮只要 ~140ms，而**凭据注册是秒级的**
 * （DSH → CPA 进程差 7.6 秒，见[决策记录](../.agents/notes/2026-10-06-startup-does-not-wait.md)），
 * 所以前两档覆盖「刚起还没加载完」，后两档覆盖「加载得特别慢」。
 *
 * ⚠️ **不许改成无上限轮询**：那会把仓库既有的「恢复逻辑挂事件、不挂时机」
 * 这条口径反过来。这里能成立，是因为它**由迹象触发**（本轮读到了残缺）、
 * **次数有上限**、且**不常驻** —— 三条缺一不可。
 */
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000] as const

/**
 * 只有**会改 CPA 模型注册表**的时机才排重读。
 *
 * | 时机 | 排不排 | 为什么 |
 * | ---- | ------ | ------ |
 * | `boot` | 排 | 首次装 / CPA 刚起，凭据还在分批加载 |
 * | `setup` | 排 | 刚重新生成配置、拉起 CPA —— 就是它引起的 |
 * | `oauth` | 排 | 加号 / 删号，会改注册表 |
 * | `config-reload` | **不排** | 只改 DSH 自己的配置（切语言等），CPA 一个字都不会变 |
 *
 * ⚠️ 别把 `config-reload` 加进来：它**每次设置写入**都会到，
 * 挂上它就是无脑轮询 —— 与「由迹象触发」直接矛盾。
 */
const RETRYABLE_TRIGGERS = new Set(['boot', 'setup', 'oauth'])

/**
 * 挂载路由注册表：注入 loader、订阅宿主重载事件，返回一个幂等的刷新函数。
 *
 * 订阅 `app-boot/config-reload` 是**修复的关键**：宿主每次重建 profile 都会发它，
 * 而重建会抹掉运行时注入的 volatile 值。不订阅 = 路由在第一次设置写入后永久消失
 * （2026-10-04 实测，见 issue #9）。
 */
export function attachRouteRegistry(
  host: RouteRegistryHost,
  deps: RouteRegistryDeps,
): RouteRefresher {
  const clock = deps.clock ?? systemClock
  let loaderRef: LoaderLike | undefined
  host.inject(['loader'], (scope) => {
    loaderRef = (scope as { loader?: LoaderLike }).loader
  })

  /**
   * 最近一次**成功推上去**的清单 + 推清单的序号。
   *
   * 为什么要留这份：重载会把 volatile 清单从条目里抹掉，而「重新算一份」要读 CPA
   * （最坏几十秒）。留着它就能**零读**先把空窗补回，再慢慢核对。
   *
   * 序号防倒灌：慢路径可能比快路径后落，旧清单不许覆盖新清单。
   *
   * ## 它同时是**磁盘缓存的运行时镜像**（2026-10-06）
   *
   * 磁盘缓存存在的理由：CPA 端口一通 `/v1/models` 就**已经有内容**
   * （读的是内存注册表，与凭据无关），而**凭据注册是秒级的** ——
   * 于是插件会在「目录齐了、归属没齐」的窗口里推出一批 `CPA · xxx`。
   * 实测「点一下两秒就好」正好对上那个窗口。
   *
   * 修法不是「判断供给面好了没」（「还在长」与「永远长不出来」在时间上
   * 不可区分），而是**启动就不等**：直接推上次完整成功过的那份。
   *
   * ⚠️ 于是 `lastGood` 与磁盘缓存**只在完整快照时更新** —— 一处赋值管住两件事：
   * 「重载空窗回推什么」与「下次启动用什么」。半成品进不来，
   * 也就不会出现「兜底把坏数据永久化」。
   *
   * ⚠️ 从 0.8.0 起它多带一张**行归属表**（见 {@link GoodSnapshot}），
   * 目录护栏靠它按渠道放行。那张表**不写盘**：从磁盘缓存恢复的这一份没有它，
   * 于是护栏对恢复来的基线走保守路径（认不出归属 = 按缩水处理）。
   */
  let lastGood: GoodSnapshot | undefined
  let lastGoodSeq = 0
  let pushedSeq = 0
  let computeSeq = 0
  /**
   * 最近一轮算出来的**候选行**（按渠道分组）—— 面板勾选清单读它。
   *
   * ⚠️ **只在算成功时更新**：读残了还留着上一轮的清单，面板至少还能显示
   * 「上次知道的那些」，而不是空列表（空列表会让用户以为「一个模型都没有」）。
   */
  let candidates: ReadonlyMap<string, readonly CandidateRow[]> = new Map()

  /**
   * 被护栏拦下的那一份 + 它的序号 —— **等重试用完就放行它**。
   *
   * 为什么必须留一份：「重试用完就放行」是**不许永久卡死**的落点。
   * 没有它的话，一份真的（非暂时）缩水过的清单会让护栏永远拦住，
   * 用户看到的是**已经删掉的模型**一直在选择器里 —— 比少显示更糟。
   *
   * ⚠️ 每一轮重读都会覆盖它（留**最新**那份），所以放行的是最后一次读到的，
   * 不是第一次的。
   */
  let pendingShrink: { snapshot: GoodSnapshot; seq: number; writeCache: boolean } | undefined

  /**
   * 正在跑的重读链。`undefined` = 没有链。
   *
   * 它同时承担「**不叠加两条链**」这条判据：重读期间来了新触发时，
   * 那个触发照常读一轮（它的结果仍然参与裁决），但**不许再排一条链** ——
   * 否则每次设置写入都会叠一条 52 秒的链。
   */
  let chainPromise: Promise<void> | undefined

  /** inject 是异步解析的，boot 可能先跑到这里 —— 最多等 10 秒。 */
  const findEntry = async (): Promise<LoaderEntryLike | undefined> => {
    const deadline = clock.now() + 10000
    while (loaderRef === undefined && clock.now() < deadline) {
      await clock.sleep(250)
    }
    return [...(loaderRef?.entries() ?? [])].find(
      (candidate) => candidate.options.name === '@deepseek-ai/dsh-llm-pi-ai',
    )
  }

  /**
   * 把一份清单写回 `llm-pi-ai` 条目 —— **零 CPA 读**，快路径与慢路径共用。
   *
   * 「便宜」是前提：`providers` 在 `llm-pi-ai` 的 config schema 里是 `.volatile()`
   * （`z.dict(profile).default({}).volatile()`），只改 config 且除 volatile 外全等的更新
   * 走宿主热更新分支（`cordis-plugin-loader` 的 `volatileOnly`）——**不 dispose、不重建**，
   * 代价只是一次 update 往返。所以「先把旧清单推回去」不该有任何犹豫。
   */
  const pushProfile = async (
    snapshot: GoodSnapshot,
    seq: number,
    trigger: string,
  ): Promise<SyncResult> => {
    const groups = snapshot.groups
    const total = modelCountOf(snapshot)
    const entry = await findEntry()

    /**
     * ⚠️ **序号要判在「等到条目之后」**（2026-10-07）。
     *
     * 判据是「旧清单不许覆盖新清单」，而**等待本身**就会让手里这份变旧：
     * 装配即推（见下）与 `boot` / `config-reload` 的推送会并发，前者若卡在
     * `findEntry` 上（`inject` 是异步解析的），醒来时后者早已推了一份更新的上去。
     * 判在等待**之前**的话，那次醒来会把新清单盖回旧的，还把 `pushedSeq` 一起倒退。
     *
     * 代价只是「被顶掉的那次不再省下等待」，换来的是判据与它的字面意思一致。
     */
    if (seq < pushedSeq) {
      deps.logger?.info?.(
        'cpa-panel: 旧清单不覆盖新清单（%s: seq %d < %d）',
        trigger,
        seq,
        pushedSeq,
      )
      return { ok: true, models: total, reason: 'superseded' }
    }
    if (loaderRef === undefined) return { ok: false, reason: 'loader-unavailable' }
    if (entry === undefined || entry.fiber === undefined) {
      return { ok: false, reason: 'llm-pi-ai-not-loaded' }
    }
    const current = (entry.options.config ?? {}) as Record<string, unknown>
    const providers = {
      ...((current.providers as Record<string, unknown>) ?? {}),
    }
    /**
     * ⚠️ **先清掉「我们的」旧键，再写新的**（2026-10-12 拆分组）。
     *
     * 两件事都靠这一步：
     * 1. **旧的 `cpa` 键**：升级上来的机器上它挂着**上一版**的整份清单 ——
     *    不清就是选择器里多一个永远不更新的「幽灵组」（挂满陈旧模型）；
     * 2. **本轮没有模型的渠道**：它的组必须消失，而不是留着空骨架 ——
     *    否则删号之后那组还挂着旧模型。
     *
     * 判据是「键属不属于我们」：**只删前缀命中的 + 那个历史键**，
     * `providers` 是插件共用的一张 dict（实测同 dict 里有 `cliproxy`），
     * 整体覆盖别人 = 静默打断别人。
     */
    for (const key of Object.keys(providers)) {
      if (key === LEGACY_PROVIDER_ID || key.startsWith(`${PROVIDER_PREFIX}-`)) delete providers[key]
    }
    /**
     * 缓存 / lastGood 里的 profile 可能是上次启动时写的：其 baseURL 焊着旧地址。
     * 推给宿主前统一套用**此刻**生效的 baseURL —— 启动缓存、重载快路径与降级回推
     * 都必须跟随当前环境变量（改值、撤掉都立即生效），模型目录仍取快照里的。
     */
    const baseURL = routeBaseUrl(deps.gateway.port)
    for (const group of groups) providers[group.id] = { ...group.profile, baseURL }
    /**
     * ⚠️⚠️ **不许为「本轮没有模型」的渠道补一行空骨架**（2026-10-19 血泪）。
     *
     * 曾经在这里写过一个「托管渠道永远留一行、没有模型就写 `models: []`」的补丁，
     * 想解决「重启后 `no adapter registered`」。**它让情况变成「一个渠道都没有」**：
     * 宿主 `dsh-llm-pi-ai` 的 `resolveRouteModels` 对空清单是硬错误
     * （`resolves no models; the installed catalog does not describe this route`），
     * 而 `assertServiceable` 走的是 **strict** 校验 ⇒ 只要有一个 provider 非法，
     * **整次 update 被拒**、`providers` 一个都注册不上（连本来好的渠道一起消失）。
     *
     * 所以「provider 行」与「模型的非空性」在宿主那边是**绑死的**：
     * 一个渠道一旦真的没有模型，它的行就**必须**消失。适配器丢失是那条约束的
     * 必然结果，不是可以在这里绕过的东西 —— 要守住适配器，只能在
     * 「别让清单变空」那一侧下手（用户把某渠道模型全藏掉时给出提示）。
     */
    try {
      await entry.update({ config: { ...current, providers } })
    } catch (error) {
      deps.logger?.warn?.('cpa-panel: push model routes failed (%s): %o', trigger, error)
      return { ok: false, reason: 'push-failed' }
    }
    lastGood = snapshot
    lastGoodSeq = seq
    pushedSeq = seq
    deps.logger?.info?.(
      'cpa-panel: model routes %s: %d 组 / %d models（%s）',
      trigger,
      groups.length,
      total,
      groups.map((group) => `${group.id}:${String(group.profile.models.length)}`).join(' '),
    )
    return { ok: true, models: total }
  }

  /**
   * **装配即推**：插件挂上来的这一刻，就把磁盘缓存里那份完整清单推给宿主。
   *
   * ## 为什么必须在这里推，不能等 `boot` 那条链
   *
   * `boot` 的顺序是「(补装环境) → `ensure()` 等 CPA 起来 → 恢复账号意图 →
   * 开机补签 → 推清单」，**每一步都可能很久、也可能根本走不到**：
   * `ensure()` 的预算（`startTimeoutSeconds`，默认 30s）用尽时 `state.running`
   * 为假，而旧写法只在为真时才推 —— 于是「上次完整成功过的那份清单」明明
   * 就躺在磁盘上，用户却要等到某次设置写入触发 `config-reload` 才看得到模型。
   *
   * 实机症状（2026-10-07）：开机后第一条消息必报
   * `pi-ai provider "cpa" has no configured model "wb/…"`（`UNKNOWN_MODEL`），
   * 重开 dsh web 就好 —— 因为那一次是**新的启动**，这次 CPA 起得够快。
   * 模型选择器读的就是 `providers.cpa.models`，而它此刻是**空骨架**。
   *
   * 推这份缓存的代价是**零 CPA 读**（一次 volatile update 往返），所以没有任何
   * 理由让它排在 CPA 后面 —— 这里推完，DSH 一能用就有模型可选。
   *
   * ## 为什么失败不抛、但要记
   *
   * 推不上去只有两种可能：`llm-pi-ai` 的条目还没挂上（装配期，正常）、或
   * `entry.update` 失败（异常）。两者都不该影响插件装配，所以只记日志；
   * 而**必须记** —— 否则「模型清单没推上去」在日志里毫无痕迹。
   * 这里推失败还有两次补救：`boot` 末尾那次（见 `boot.ts`）与
   * `app-boot/config-reload`。
   *
   * ⚠️ **`lastGood` 只在完整快照时更新**：它是磁盘缓存的运行时镜像，
   * 而这里是它唯一的「启动来源」。形状校验（非空 / 形状 / 版本 / 端口）在
   * {@link readCachedRoutes} 里，坏缓存进不来。
   */
  const restored = readCachedRoutes(deps.gateway.port)
  if (restored !== undefined) {
    /**
     * ⚠️ `channelOf` **从缓存里读回**（2026-10-07）。它决定护栏对这份基线
     * 按不按渠道放行：没有它时「删号 / 禁用账号」这类**合法缩水**会被
     * 一律拦下（要等重试用完才放行，约 52 秒）。
     *
     * 老缓存没有这个字段 ⇒ 解析成空表 ⇒ 退化成保守路径，
     * 语义仍然安全（宁可多跑一轮重读，也不放过一次真的读残）。
     */
    /**
     * ⚠️ 这里的 `as` 与旧代码处理单份 profile 时同理：形状由
     * `readCachedRoutes` 里的**结构性校验**保证（`parseCachedGroups`），
     * 它验的是「够不够格进缓存」，不复制 provider schema 的字面量类型。
     */
    /**
     * ⚠️ 缓存可能来自升级前的版本，里面还挂着**已经退出注册表**的渠道组
     * （例如 `cpa-cpa-workbuddy`，0.27.0 已删除 WorkBuddy（CPA）渠道）。
     * 不按当前注册表过滤就会把退役 provider 原样推回宿主；若它恰是唯一缓存组，
     * 读渠道时又认不出它，`degrade` 会永远回推这份幽灵清单。
     * 只保留当前仍在役的 provider id；行归属也只留仍在役的渠道。
     */
    const activeProviders = new Set(CHANNEL_IDS.map((id) => providerIdOf(id)))
    const cachedGroups = restored.groups as readonly ChannelGroupProfile[]
    const activeGroups = cachedGroups.filter((group) => activeProviders.has(group.id))
    const activeChannelOf = new Map(
      [...restored.channelOf].filter(([, channel]) => channelOf(channel) !== undefined),
    )
    if (activeGroups.length !== cachedGroups.length) {
      const retired = cachedGroups
        .filter((group) => !activeProviders.has(group.id))
        .map((group) => group.id)
      deps.logger?.info?.(
        'cpa-panel: 启动缓存忽略已退出注册表的渠道组（%d）：%s',
        retired.length,
        retired.join(', '),
      )
    }
    const restoredSnapshot: GoodSnapshot = {
      groups: activeGroups,
      channelOf: activeChannelOf,
    }
    lastGood = restoredSnapshot
    deps.logger?.info?.(
      'cpa-panel: 启动用磁盘缓存清单（%d 组 / %d models，存于 %s）',
      restoredSnapshot.groups.length,
      modelCountOf(restoredSnapshot),
      restored.savedAt,
    )
    void pushProfile(restoredSnapshot, lastGoodSeq, 'boot:cache')
      .then((result) => {
        deps.logger?.info?.('cpa-panel: 装配即推缓存清单 → %o', result)
      })
      .catch((error: unknown) => {
        deps.logger?.warn?.('cpa-panel: 装配即推缓存清单失败: %o', error)
      })
  }

  /**
   * 拿不到完整清单时的收场：**绝不推降级清单**。
   *
   * - 有历史 → 原样回推（顺手自愈：别的路径把它冲掉了也补回来）；
   * - 没有历史 → **保持空**，绝不发明（`idle` 不算失败：CPA 没跑本来就该是空的）。
   *
   * 为什么不是「先把手里的读数推上去」：半截读数里同名模型会退化成裸名，
   * 目录里那一项当场变样、用户选中的标识失效，而报错只有一句 4xx。
   */
  const degrade = async (trigger: string, reason: string): Promise<SyncResult> => {
    const cached = lastGood
    if (cached === undefined) {
      if (reason === 'idle') {
        deps.logger?.info?.('cpa-panel: model routes %s: CPA 未运行，无历史清单 → 保持空', trigger)
        return { ok: true, models: 0, reason }
      }
      deps.logger?.warn?.(
        'cpa-panel: model routes %s: 未取到完整清单（%s），无历史清单 → 保持空',
        trigger,
        reason,
      )
      return { ok: false, models: 0, reason }
    }
    deps.logger?.warn?.(
      'cpa-panel: model routes %s: 未取到完整清单（%s），回推上一份（%d 组 / %d models）',
      trigger,
      reason,
      cached.groups.length,
      modelCountOf(cached),
    )
    const pushed = await pushProfile(cached, lastGoodSeq, `${trigger}:stale`)
    return {
      ok: pushed.ok,
      models: modelCountOf(cached),
      reason: pushed.ok ? reason : (pushed.reason ?? reason),
      stale: true,
    }
  }

  /**
   * 可选目录补齐（非阻塞）：只查当前 ready snapshot 里实际有供给的渠道。
   *
   * - 声明了 `modelCapsPath` 的托管渠道（如小浣熊用 freetier 的 `/models` 取
   *   `context_length`）与历史两个可选渠道目录；都不在 snapshot → 一个请求都不发；
   * - 同一时刻只跑一条同步链；期间又有刷新需要补，合并成下一轮 targets；
   * - 同步 changed>0 才 `refresh('caps-sync')`，下一轮用上新 caps；之后重复同步返回 0，
   *   不会自激成刷新循环。`caps-sync` 不在 `RETRYABLE_TRIGGERS`，不会顺手排重读链。
   */
  type CatalogCapsTargets = {
    freeModelHub: boolean
    freetierPlugin: boolean
    managed: string[]
  }
  let capsSyncRunning = false
  const capsSyncTargets: CatalogCapsTargets = {
    freeModelHub: false,
    freetierPlugin: false,
    managed: [],
  }
  const queueCatalogCapsSync = (snapshot: ReadySnapshot): void => {
    const has = (channel: string): boolean =>
      Object.prototype.hasOwnProperty.call(snapshot.channels, channel)
    const wantsFreeModelHub = has('free-model-hub')
    const wantsFreetierPlugin = has('freetier-plugin')
    const wantsManaged = CHANNEL_SPECS.filter(
      (spec) => spec.modelCapsPath !== undefined && has(spec.id),
    ).map((spec) => spec.id)
    if (!wantsFreeModelHub && !wantsFreetierPlugin && wantsManaged.length === 0) return
    capsSyncTargets.freeModelHub ||= wantsFreeModelHub
    capsSyncTargets.freetierPlugin ||= wantsFreetierPlugin
    for (const channel of wantsManaged) {
      if (!capsSyncTargets.managed.includes(channel)) capsSyncTargets.managed.push(channel)
    }
    if (capsSyncRunning) return
    capsSyncRunning = true
    void (async () => {
      try {
        while (
          capsSyncTargets.freeModelHub ||
          capsSyncTargets.freetierPlugin ||
          capsSyncTargets.managed.length > 0
        ) {
          const targets: CatalogCapsTargets = {
            ...capsSyncTargets,
            managed: [...capsSyncTargets.managed],
          }
          capsSyncTargets.freeModelHub = false
          capsSyncTargets.freetierPlugin = false
          capsSyncTargets.managed = []
          const filled = await syncPluginCatalogCaps(deps, targets)
          if (filled > 0) {
            deps.logger?.info?.(
              'cpa-panel: 从新渠道目录补了 %d 条模型能力（窗口/输出上限/思考档位），安排一次刷新',
              filled,
            )
            await refresh('caps-sync')
          }
        }
      } catch (error) {
        deps.logger?.warn?.('cpa-panel: syncPluginCatalogCaps failed: %o', error)
      } finally {
        capsSyncRunning = false
      }
    })()
  }

  /**
   * 由**已就绪的快照**算一份清单（纯计算，不再读任何东西）。
   *
   * ⚠️ **别名表在这里才建**（不在 `refresh` 里）：识别别名要用**目录里的实际 id**
   * —— 别名是写进 CPA 配置的持久状态，上游供给面一变就不再重名，
   * 只看重叠会认不出自己写过的别名（2026-10-06 双重前缀）。
   * 所以顺序必须是「先读目录 → 再建表」。
   *
   * **本函数不读 CPA**：读全部收进 {@link readReadySnapshot}，
   * 于是「读到的两份数据是否互相自洽」在唯一一处裁决 —— 见 {@link agreeOnOwnership}。
   */
  const buildProfileFrom = (
    trigger: string,
    snapshot: ReadySnapshot,
  ):
    | {
        groups: readonly ChannelGroupProfile[]
        channelOf: ReadonlyMap<string, string>
        aliases: AliasTable
        candidates: readonly RowCandidate[]
      }
    | { reason: string } => {
    try {
      const { catalog, channels } = snapshot
      const ids = catalogIds(catalog)
      const aliases = aliasTableOf(channels, ids)
      const built = buildCpaRouteProfile(catalog, channels, aliases, deps)
      return {
        groups: built.groups,
        channelOf: built.channelOf,
        aliases,
        candidates: built.candidates,
      }
    } catch (error) {
      /**
       * ⚠️ **用户全藏了不算「读失败」**（2026-10-13）：那个状态下重试、退避、
       * 重读链全是白跑（重试一百次还是全藏），而用户看到的是「面板一直在刷新」。
       * 所以单独给它一个 reason，由调用方按「用户的选择」处理 —— 不排重读链、不报错。
       */
      if (error instanceof HiddenAllModelsError) {
        deps.logger?.info?.(
          'cpa-panel: 所有模型都被用户隐藏了（%s，共 %d 行）→ 不推任何模型',
          trigger,
          error.hiddenCount,
        )
        return { reason: 'all-models-hidden' }
      }
      deps.logger?.warn?.('cpa-panel: build model routes failed (%s): %o', trigger, error)
      return { reason: 'catalog-unavailable' }
    }
  }

  /**
   * **一轮**：快路径 → 读 → 算 → 目录护栏 → 写别名 / 写盘 → 推。
   *
   * 抽出来是为了让**重读链**与触发那一轮走**逐字相同**的裁决 ——
   * `verdict` 让链知道该继续还是收场，而「怎么算一份清单」只有一处实现。
   */
  const runRound = async (
    trigger: string,
  ): Promise<{
    result: SyncResult
    verdict: 'accepted' | 'blocked' | 'unavailable'
  }> => {
    /** 序号在**读之前**取：慢读算出来的清单不许盖掉后来的新清单。 */
    const seq = ++computeSeq

    /**
     * **快路径**：先把手上这份清单零读推回去，再去读目录核对。
     *
     * 这份清单有两个来源，**同一个机制**：
     * - 本进程内上次成功的（重载空窗：重建把 volatile 值抹掉了）；
     * - 磁盘缓存预填的（启动：不等读，立刻可用）。
     *
     * ⚠️ **只推、不改 `lastGood`**：它是「上一份」，不是这一轮的事实。
     * 序号也用 `lastGoodSeq` 而不是新 `seq` —— 否则这次快推会把自己
     * 标记成「最新」，随后慢路径算出来的清单反而被序号挡掉。
     */
    if (lastGood !== undefined) {
      const previous = lastGood
      void (async () => {
        const quick = await pushProfile(previous, lastGoodSeq, `${trigger}:fast`)
        deps.logger?.info?.(
          'cpa-panel: 快路径推回（%s）：%s',
          trigger,
          quick.ok ? `${String(quick.models ?? 0)} models` : (quick.reason ?? 'failed'),
        )
      })().catch((error: unknown) => {
        deps.logger?.warn?.('cpa-panel: 快路径失败（%s）: %o', trigger, error)
      })
    }

    /**
     * **一份统一的「就绪」读**：模型目录与渠道供给面都读到，且归属已经算得出来
     * （见 {@link readReadySnapshot} 与 {@link agreeOnOwnership}）。
     *
     * ⚠️ 这里**不许**再拆成两个各读各的调用 —— 那正是「id 齐了、归属没齐」
     * 推出 `CPA · xxx` 的成因（2026-10-06 实机两次症状同根）。
     * 读不全就什么都不推：`degrade` 会回推上一份成功清单，没有历史则保持空。
     */
    const ready = await readReadySnapshot(deps)
    if (!ready.ok) {
      return {
        result: await degrade(trigger, ready.reason),
        verdict: 'unavailable',
      }
    }

    /**
     * 可选插件目录（窗口 / 输出上限 / 思考档位）只做**后台**补齐：
     * 不 await，先按当前运行时补丁 build + push 已经就绪的清单；
     * 同步真有更新时再安排一次后续刷新，让下一轮用上新 caps。
     * 只在 snapshot 里出现相关渠道时才发请求，避免无关/卡死的可选目录拖住全部渠道。
     */
    queueCatalogCapsSync(ready.snapshot)

    const outcome = buildProfileFrom(trigger, ready.snapshot)
    if (!('groups' in outcome)) {
      /**
       * ⚠️ **「用户全藏了」与「读不到」必须分开处置**（2026-10-13）：
       * 前者重试一百次也还是全藏 —— 排重读链只会让面板一直转；
       * 而且它**不是**「上一份清单仍然有效」，所以也不能回推上一份
       * （那样用户勾了「全藏」，选择器里照旧有模型）。
       * 所以这里**推一份空清单**（撤下我们那几个 provider）并正常收场。
       */
      if (outcome.reason === 'all-models-hidden') {
        const cleared = await pushProfile({ groups: [], channelOf: new Map() }, seq, trigger)
        return { result: cleared, verdict: 'accepted' }
      }
      return {
        result: await degrade(trigger, outcome.reason),
        verdict: 'unavailable',
      }
    }

    const built: GoodSnapshot = {
      groups: outcome.groups,
      channelOf: outcome.channelOf,
    }

    /**
     * 候选行在这里落地（**过滤之前**的那批，见 {@link RouteRefresher.candidatesOf}）。
     *
     * ⚠️ 放在护栏**之前**：护栏拦下这一轮只说明「不敢推清单」，与「用户能勾哪些模型」
     * 无关 —— 放在后面的话，一次被拦就顺带把候选行也冻住了，面板会显示旧清单。
     */
    candidates = groupCandidates(outcome.candidates)

    /**
     * ## 目录护栏：**写盘与推送之前**的最后一道闸
     *
     * 问的不是「齐了吗」（答不了），而是「**比上一份差吗**」（答得了）——
     * 见 {@link shrunkRows} 与[决策记录](../.agents/notes/2026-10-07-catalog-shrink-guard.md)。
     *
     * ⚠️ 它必须**在写别名段与写盘之前**：那两步都是**持久**的副作用，
     * 一旦写下去，下次启动就**未经任何读**把它推给用户，没有东西能纠正。
     *
     * ⚠️ 放行名单来自**两个**来源，缺一不可：
     * - `skipped`（永久读失败，404 / 凭据失效）—— 读不出来；
     * - `dropped`（凭据被禁用 / 报错 / 不可用）—— 读得出来但不该供给。
     *
     * 两者都让清单**合法地**变小；只认其中一个，另一个场景就会把删号 / 禁用
     * 永久卡在旧清单上。
     */
    if (lastGood !== undefined) {
      const previous = lastGood
      const allowedChannels = new Set<string>([
        ...ready.snapshot.skipped.map((f) => f.provider),
        ...ready.snapshot.dropped.map((d) => d.provider),
      ])
      const blocked = shrunkRows(
        { ids: modelIdsOf(previous), channelOf: previous.channelOf },
        modelIdsOf(built),
        built.channelOf,
        allowedChannels,
        /**
         * ⚠️ **必须传**：不传的话，用户勾掉一批模型会被护栏原样拦回
         * （2026-10-13 真机实踩：藏 31 个 → 「比上一份少 31 行 → 不写盘」→
         * 用户看到的是「勾了完全没反应」，而保存本身是成功的）。
         */
        deps.isHiddenModel,
      )
      if (blocked.length > 0) {
        /**
         * 记下来等**重试用完就放行** —— 见 `runRetryChain` 与 `pendingShrink`。
         * 不留这一份的话，一次**真的**缩水（用户删了号、且没留下任何 skip 信号）
         * 会让护栏永远拦住，用户看到的是**已经删掉的模型**一直在选择器里。
         */
        pendingShrink = {
          snapshot: built,
          seq,
          writeCache: ready.snapshot.skipped.length === 0,
        }
        deps.logger?.warn?.(
          'cpa-panel: 目录护栏拦下这一轮（%s）：比上一份少 %d 行（%s）→ 不写盘、继续用上一份',
          trigger,
          blocked.length,
          blocked.slice(0, 3).join(','),
        )
        const pushed = await pushProfile(previous, lastGoodSeq, `${trigger}:guarded`)
        return {
          result: {
            ok: pushed.ok,
            models: modelCountOf(previous),
            reason: pushed.ok ? 'catalog-shrunk' : (pushed.reason ?? 'catalog-shrunk'),
            stale: true,
          },
          verdict: 'blocked',
        }
      }
    }

    /**
     * 走到这里说明这一轮**可信** —— 清掉待放行的那份（若有）。
     *
     * ⚠️ 必须清：否则重读链跑到最后一轮时，会拿一份**已经被更新的事实取代**
     * 的旧清单去放行。
     */
    pendingShrink = undefined

    /**
     * 把别名段补进托管配置。骨架虽已在 bundle patch 里，但同名模型清单
     * 只有实算得出，而 CPA 重启后目录会变 —— 这一步让**下次**重载仍有别名。
     *
     * 顺序在 `buildProfileFrom` 之后：别名表要用目录里的实际 id 才能认出
     * **已存在**的别名。
     *
     * ⚠️ **有渠道被跳过时不写别名段**（`skipped` 非空）。别名段是**整段替换**
     * （`patchModelAlias`），而跳过的渠道名下的模型这一轮**没参与**同名判定 ——
     * 写下去等于把 CPA 里那些别名**删掉**（正是「渠道读不全时不写别名段」
     * 那条既有判据的理由，这里把它扩展到「永久失败被跳过」这一新情形）。
     *
     * 跳过不影响**清单**：那是自愈的（下次轮次补齐），而别名是持久状态，删了要重写。
     */
    if (ready.snapshot.skipped.length > 0) {
      deps.logger?.warn?.(
        'cpa-panel: %d 个渠道永久读不到（%s）→ 本轮不写别名段（清单照常推）',
        ready.snapshot.skipped.length,
        ready.snapshot.skipped.map((f) => f.provider).join(','),
      )
    } else {
      try {
        if (Object.keys(outcome.aliases.overlaps).length > 0 && patchModelAlias(outcome.aliases)) {
          deps.logger?.info?.(
            'cpa-panel: model aliases written (%s models)',
            Object.keys(outcome.aliases.overlaps).length,
          )
        }
      } catch (error) {
        deps.logger?.warn?.('cpa-panel: model alias write failed: %o', error)
      }
    }

    /**
     * **完整快照 → 写盘**（下次启动就不必等读）。
     *
     * ⚠️ **这里是唯一的写盘点**，且**必须**在「读全 + 算得出清单 + 过了护栏」之后：
     * - 放在 `pushProfile` 里不行 —— 那个函数**快路径与 degrade 也会调**，
     *   会把「上一份」反复写回去（甚至一开始就没写过盘）；
     * - 跳过的渠道非空时也不写：那份清单的归属判定**丢了一个渠道**，
     *   比完整清单更可能已经过时（见下）。
     *
     * 为什么跳过渠道时保守不写：决策是「**宁可少显示，不可显示已删除的模型**」。
     * 少一个渠道的清单里，同名模型可能已经退化成裸名 —— 缓存下来，
     * 下次启动**未经任何读**就把它推给用户，而那时没有东西能纠正它。
     * 代价只是「这次没更新缓存」，下次读全了自然会更新。
     */
    if (ready.snapshot.skipped.length === 0) {
      writeCachedRoutes(built.groups, deps.gateway.port, built.channelOf)
      /**
       * ## 顺手体检校准表（2026-11-05）
       *
       * 位置就是「读全 + 算得出清单 + 过了护栏」这一处 —— 与写盘同一个判据，
       * 因为**只有完整快照**能当体检的输入：渠道读不全时，目录里少掉的模型
       * 会被误判成「表里有、目录里没有」，而那种误判没有任何报错。
       *
       * 查出「表里没有、渠道侧有出处」的模型就**自动补进运行时补丁表**
       * （`caps-overrides.ts`），**下一次推送**起窗口就对了 ——
       * 不必等发版。当前这一轮仍用旧值（表在 `buildProfileFrom` 里已经读过），
       * 这是有意的：本轮不为了一个刚刚才知道的数字去重算整份清单。
       *
       * ⚠️ 整段 `try` 包住：体检失败绝不能影响推清单 ——
       * 它是**附加**能力，坏了最多「新模型继续走兜底」。
       */
      try {
        const outcome = syncCapsFromCatalog(ready.snapshot.channels)
        if (outcome.applied.length > 0) {
          deps.logger?.info?.(
            'cpa-panel: 校准表补了 %d 条窗口（下次推送生效）：%s',
            outcome.applied.length,
            outcome.applied.map((row) => `${row.channel}/${row.model}`).join(', '),
          )
        }
        if (outcome.report.mismatch.length > 0) {
          deps.logger?.warn?.(
            'cpa-panel: 校准表与渠道出处不一致 %d 条：%s',
            outcome.report.mismatch.length,
            outcome.report.mismatch
              .map((row) => `${row.channel}/${row.model} 表=${row.table} 出处=${row.source}`)
              .join(', '),
          )
        }
        /**
         * 看图能力漏标：**只报，不自动补**（`input: ['text','image']` 标错会让
         * 会话卡死，且不可逆）。这条日志就是给人的。
         */
        if (outcome.imagesToFill.length > 0) {
          deps.logger?.info?.(
            'cpa-panel: %d 个模型渠道侧支持看图、表里没标（可补 supportsImages: true）：%s',
            outcome.imagesToFill.length,
            outcome.imagesToFill.map((row) => `${row.channel}/${row.model}`).join(', '),
          )
        }
      } catch (error) {
        deps.logger?.warn?.('cpa-panel: 校准表体检失败（不影响清单）: %o', error)
      }
    }

    return {
      result: await pushProfile(built, seq, trigger),
      verdict: 'accepted',
    }
  }

  /**
   * ## 有限重读链
   *
   * 被护栏拦下之后的补偿：按 {@link RETRY_DELAYS_MS} 再读几次，**四次封顶**。
   *
   * ## 三条硬约束（缺一不可）
   *
   * 1. **由迹象触发，不由时间触发** —— 只有「本轮读到了残缺」才排链；
   *    没有迹象时一次都不多读（见 `refresh`）。
   * 2. **次数有上限、不常驻** —— 四次之后无论好坏都收场，不留定时器。
   * 3. **不许叠加两条链** —— `chainPromise` 非空时直接返回（见 `refresh`）。
   *
   * 这三条合起来才使它不违反仓库既有的「恢复逻辑挂事件、不挂时机」口径：
   * 它是**一次有界的补偿**，不是轮询。
   *
   * ## 收场只有两种
   *
   * - **重读拿到更好的** → `runRound` 已经推了新的、覆盖了缓存 → 立刻收场；
   * - **四次都没读到更好的** → **放行**最后一次读到的那份（连缓存一起写）。
   *
   * ⚠️ 放行是**必需**的：没有它，一次真的缩水会让护栏永远拦住，
   * 用户看到的是**已经删掉的模型**一直在选择器里 —— 比少显示更糟。
   *
   * ⚠️ 放行时**不写别名段**：这一份**按定义**是可疑的（护栏拦过它），
   * 而别名段是整段替换 —— 写下去可能把 CPA 里还活着的别名删掉。
   * 清单是自愈的（下次读全就补回来），别名不是。
   */
  const runRetryChain = async (trigger: string): Promise<void> => {
    try {
      for (const delayMs of RETRY_DELAYS_MS) {
        await clock.sleep(delayMs)
        const round = await runRound(`${trigger}:retry`)
        /** 拿到更好的 → 使命结束；读残 / 读失败 → 继续等下一档。 */
        if (round.verdict === 'accepted') return
      }
      const pending = pendingShrink
      if (pending === undefined) return
      deps.logger?.warn?.(
        'cpa-panel: 目录护栏重试用完（%s）→ 放行这一份（%d models）',
        trigger,
        modelCountOf(pending.snapshot),
      )
      if (pending.writeCache) {
        writeCachedRoutes(pending.snapshot.groups, deps.gateway.port, pending.snapshot.channelOf)
      }
      await pushProfile(pending.snapshot, pending.seq, `${trigger}:retry-exhausted`)
    } finally {
      pendingShrink = undefined
    }
  }

  /**
   * 对外的那一个刷新入口。
   *
   * ⚠️ 快路径**不在**这里 —— 它在 `runRound` 内部（同一个机制同时服务
   * 「重载空窗」与「启动用缓存」）。这里只负责「这一轮被护栏拦下了，
   * 那就按时机决定要不要排一条有限重读链」。
   */
  const refresh = async (trigger = 'manual'): Promise<SyncResult> => {
    const round = await runRound(trigger)

    /**
     * ⚠️ **只有会改 CPA 注册表的时机才排链**（见 {@link RETRYABLE_TRIGGERS}）：
     * `config-reload` 每次设置写入都会到，挂上它就是无脑轮询。
     *
     * ⚠️ `chainPromise !== undefined` 时**不排第二条**：重读期间来的新触发
     * 照常读一轮（它的结果照样参与裁决），但不许再叠一条链。
     */
    if (
      round.verdict === 'blocked' &&
      RETRYABLE_TRIGGERS.has(trigger) &&
      chainPromise === undefined
    ) {
      deps.logger?.info?.(
        'cpa-panel: 排有限重读（%s）：%s ms × %d',
        trigger,
        RETRY_DELAYS_MS.join('/'),
        RETRY_DELAYS_MS.length,
      )
      chainPromise = runRetryChain(trigger)
        .catch((error: unknown) => {
          deps.logger?.warn?.('cpa-panel: 目录护栏重读链失败（%s）: %o', trigger, error)
        })
        .finally(() => {
          chainPromise = undefined
        })
    }

    return round.result
  }

  /** 等当前重读链收场（见 {@link RouteRefresher.settled}）。 */
  const settled = async (): Promise<void> => {
    while (chainPromise !== undefined) await chainPromise
  }

  /**
   * 订阅宿主重载。`app-boot/config-reload` 在 profile 重建末尾 emit
   * （`app-boot/src/index.ts:300`），此刻 `llm-pi-ai` 的 fiber 刚换新，
   * 我们推的 volatile 值已随旧 fiber 一起消失 —— 这是唯一能把它补回去的时机。
   *
   * **两条路一起走**：先零读推回上一份（补空窗），再去读目录核对（保新鲜）。
   *
   * ⚠️ **订阅失败必须响**。曾经这里写成「`host.on` 不存在就静默降级」，
   * 结果订阅没注册也毫无痕迹，排查时完全看不出发生过什么
   * （2026-10-04 实踩）。现在三条路径各自留日志：
   * 注册、事件到达、重推完成 —— 一次重启 + 切语言就能定性是哪一环断了。
   */
  const emitter = host as unknown as Partial<EventEmitterLike>
  if (typeof emitter.on !== 'function') {
    // 宁可炸也不要静默退化：取不到 on() 就意味着重载后路由不会恢复，
    // 而那正是本模块存在的理由。
    throw new Error(
      'cpa-panel: 宿主上下文没有 on()，无法订阅 app-boot/config-reload —— ' +
        'profile 重载后模型路由不会被恢复。宿主版本不兼容？',
    )
  }
  /**
   * **自愈**：我们的 provider 行还在不在？不在就零读推回上一份。
   *
   * ## 为什么必须有这条（2026-10-19 实机事故）
   *
   * 实测发现 profile 层里有一行 `- id: llm-pi-ai`（用户的 `cordis.patch.yml`，
   * 声明了别的 provider），而**后层整行替换、不做深合并** ⇒ 启动时组合出来的
   * `providers` 里**根本没有**我们那四个 `cpa-*` 骨架行，
   * `cordis.patch.yml` 里那份静态骨架被用户的同 id 行整体盖掉。
   *
   * 于是「推上去」成了唯一的注册来源，而推有三个空窗：
   *
   * 1. 装配那一刻 `llm-pi-ai` 条目可能还没在 loader 里（`findEntry` 等 10 秒后放弃）；
   * 2. `boot` 那条链要等 CPA 起来、恢复意图、补签，可能几十秒；
   * 3. 任何设置写入都会重建 fiber，把 volatile 值**再抹一次**。
   *
   * 用户症状就是「重启后第一条消息报 `no adapter registered for provider
   * "cpa-workbuddy"`，拨一下插件开关又好了」—— 拨开关只是重推了一次。
   *
   * ## 为什么判据是「行在不在」而不是「推了没推」
   *
   * 只有宿主那份 config 是事实。**已经在 = 什么都不做**（零代价，可高频调用）；
   * 不在 = 用 `lastGood`（磁盘缓存或上次成功）零读推回，**不读 CPA**。
   * 没有 `lastGood` 时也**推一次空骨架**：`groups: []` 的那条路会让四个托管渠道
   * 各留一行空 `models`（见 `pushProfile`），至少适配器在，报错会落在
   * 「没有配模型」而不是「没有适配器」。
   */
  const ensureProviders = async (trigger: string): Promise<void> => {
    try {
      const entry = await findEntry()
      if (entry === undefined || entry.fiber === undefined) return
      const current = (entry.options.config ?? {}) as {
        providers?: Record<string, unknown>
      }
      const providers = current.providers ?? {}
      /**
       * 判据要问的是「**本来该在的那些行**还在不在」，所以期望集合取自
       * `lastGood` 的分组，而不是「全部托管渠道」。
       * 没有历史时退回骨架清单：那时要保证的只是「适配器在」，
       * 具体哪些渠道有模型还不知道。
       */
      const expected =
        lastGood === undefined
          ? CHANNEL_IDS.map((channel) => providerIdOf(channel))
          : lastGood.groups.map((group) => group.id)
      const missing = expected.filter(
        (id): id is string => id !== undefined && providers[id] === undefined,
      )
      if (missing.length === 0) return
      deps.logger?.warn?.('cpa-panel: 我们的 provider 行不见了（%s）: %s → 重推', trigger, missing)
      const snapshot: GoodSnapshot = lastGood ?? {
        groups: [],
        channelOf: new Map(),
      }
      await pushProfile(snapshot, lastGoodSeq, `${trigger}:ensure`)
    } catch (error) {
      deps.logger?.warn?.('cpa-panel: provider 自愈失败（%s）: %o', trigger, error)
    }
  }

  emitter.on('app-boot/config-reload', () => {
    const startedAt = clock.now()
    deps.logger?.info?.('cpa-panel: host config-reload received, repushing models')
    /**
     * ⚠️ 快路径**不在这里** —— 它已经在 `refresh` 内部（同一个机制同时服务
     * 「重载空窗」与「启动用缓存」）。这里只负责「记下空窗补了多久」。
     *
     * 曾经这里单独写着一份 `pushProfile(cached, lastGoodSeq, 'config-reload:fast')`，
     * 与 `refresh` 里那份**逻辑相同、实现两份** —— 于是给 `boot` 加快路径时
     * 极易只改一处。收进 `refresh` 之后，两个时机共用一套。
     */
    void refresh('config-reload')
      .then((result) => {
        deps.logger?.info?.(
          'cpa-panel: 重载空窗补回（%d ms）与重推完成: %o',
          clock.now() - startedAt,
          result,
        )
      })
      .catch((error: unknown) => {
        deps.logger?.warn?.('cpa-panel: config-reload repush failed: %o', error)
      })
  })
  deps.logger?.info?.('cpa-panel: subscribed to app-boot/config-reload')

  /**
   * 另外两个「行可能不在」的时刻，各补一次自愈检查（都只读宿主 config，零 CPA 读）：
   *
   * - `llm/adapters-updated`：适配器拓扑刚变（`llm-pi-ai` 挂上 / 重建完成）——
   *   这正好覆盖「装配那一刻条目还没出现，`findEntry` 放弃了」那个空窗；
   * - `agent/created`：**一条会话被唤醒、准备发消息之前**。这是最后一道保险：
   *   用户报的就是「重启后第一条消息就炸」，而会话创建一定早于那次请求。
   *
   * ⚠️ 两个都必须**幂等且便宜**（行在就直接返回），否则 `agent/created` 会在每次
   * 开新会话时多发一次 update 往返。
   */
  emitter.on('llm/adapters-updated', () => {
    void ensureProviders('adapters-updated')
  })
  emitter.on('agent/created', () => {
    void ensureProviders('agent-created')
  })
  deps.logger?.info?.('cpa-panel: subscribed to llm/adapters-updated and agent/created (self-heal)')

  /**
   * 交出去的是**可调用对象**：`refresh` 本体 + `settled` + `candidatesOf`。
   *
   * 为什么不把后两个塞进 deps：它们是**调用方**（判据、面板的勾选清单）要的，
   * 不是本函数要的依赖。加在返回面上，现有调用点 `ensureRoutesFresh(trigger)`
   * 逐字不变。
   */
  const refresher = refresh as RouteRefresher
  refresher.settled = settled
  refresher.candidatesOf = (channel: string): readonly CandidateRow[] =>
    candidates.get(channel) ?? []
  return refresher
}

/**
 * 从新渠道插件的模型目录同步上下文/输出上限/思考档位（运行时补丁）。
 * 两个目录都可能不存在（插件没装/版本不同）→ 各自 try/catch，失败不影响推路由。
 */
async function syncPluginCatalogCaps(
  deps: RouteRegistryDeps,
  targets: {
    readonly freeModelHub: boolean
    readonly freetierPlugin: boolean
    readonly managed: readonly string[]
  },
): Promise<number> {
  let changed = 0
  if (targets.freeModelHub) {
    try {
      const fm = (await deps.gateway.fetch('/v0/management/plugins/free-model-hub/models')) as {
        models?: Record<string, unknown>[]
      }
      const entries = []
      for (const m of Array.isArray(fm?.models) ? fm.models : []) {
        const id = String(m.id ?? '')
        const contextWindow = Number(m.context_length)
        if (id === '' || !Number.isInteger(contextWindow) || contextWindow <= 0) continue
        const efforts = Array.isArray(m.efforts) ? (m.efforts as unknown[]).map(String) : null
        // 只有「关」词 none 与 high 都在目录词表里才声明档位；没有 efforts 词表或词表不兼容 → 不挂 Effort 行。
        const canDeclare = efforts !== null && efforts.includes('none') && efforts.includes('high')
        const maxOut = Number(m.max_output_tokens)
        entries.push({
          id,
          contextWindow,
          ...(Number.isInteger(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
          ...(m.supports_images === true ? { supportsImages: true } : {}),
          ...(canDeclare ? {} : { reasoningEfforts: false as const }),
        })
      }
      changed += syncChannelCatalogCaps('free-model-hub', entries)
    } catch {
      /* ignore */
    }
  }
  if (targets.freetierPlugin) {
    try {
      const fp = (await deps.gateway.fetch(
        '/v0/resource/plugins/cpa-freetier-plugin/api/status',
      )) as {
        models?: Record<string, unknown>[]
      }
      const entries = []
      for (const m of Array.isArray(fp?.models) ? fp.models : []) {
        const id = String(m.id ?? '')
        const contextWindow = Number(m.context)
        if (id === '' || !Number.isInteger(contextWindow) || contextWindow <= 0) continue
        const maxOut = Number(m.max)
        entries.push({
          id,
          contextWindow,
          ...(Number.isInteger(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
          ...(m.reasoning === false ? { reasoningEfforts: false as const } : {}),
        })
      }
      changed += syncChannelCatalogCaps('freetier-plugin', entries)
    } catch {
      /* ignore */
    }
  }
  for (const channel of targets.managed) {
    const spec = channelOf(channel)
    const path = spec?.modelCapsPath
    if (spec === undefined || path === undefined) continue
    try {
      const payload = (await deps.gateway.fetch(path)) as {
        models?: Record<string, unknown>[]
      }
      const entries = catalogCapsFromModels(
        Array.isArray(payload?.models) ? payload.models : [],
        spec.modelCapsFilter,
      )
      changed += syncChannelCatalogCaps(channel, entries)
    } catch {
      /* ignore */
    }
  }
  return changed
}
