/**
 * 渠道适配器的形状，与上游原始数据的搬运 —— **不含任何具体渠道**。
 *
 * 每个渠道一个文件（`workbuddy.ts` / `trae.ts` / `qoder.ts` / `zcode.ts`），
 * 各实现一份 {@link ChannelSpec}；上层（路由、面板、模型路由）只认这个接口，
 * 于是「新增一个渠道」= 新增一个文件 + 在注册表里挂上，不改别处。
 *
 * 渠道差异的实测记录见 [README.md](README.md)。
 *
 * @module dsh-cpa-switch/channels/spec
 */

import type {
  Capabilities,
  CheckinEntry,
  CreditEntry,
  CreditPackage,
  CreditUnit,
  NativeLoginKind,
  QuotaNoticeId,
} from '../contracts/domain.ts'

/** `/accounts` 返回里单个账号的形状（各渠道字段不完全一致）。 */
export interface AccountPayload {
  auth_index?: string
  auth_id?: string
  nickname?: string
  label?: string
  disabled?: boolean
  exhausted?: boolean
  plan?: unknown
  region?: unknown
  status?: unknown
  /** 上游直接给的「还剩几天」（Loomy 的 `days_left`，可以是小数）。 */
  session_days_left?: unknown
  /** 上游给的会话到期时间（WorkBuddy 的 `expires_at`，ISO 串），由宿主换算成天数。 */
  session_expires_at?: unknown
  checkin?: {
    today_checked_in?: boolean
    streak_days?: number
    total_credits?: number
    activity_name?: unknown
  }
}

/** workbuddy / qoder / zcode 共用的余额结构。 */
export interface CreditsPayload {
  accounts?: {
    auth_index?: string
    credits?: {
      packages?: RawPackage[]
      pack_count?: number
      total_remain?: number
      total_used?: number
      total_size?: number
      fetched_at?: unknown
    }
  }[]
}

/** 上游额度包的原样形状（三个嵌套渠道共用；zcode 没有周期字段）。 */
export interface RawPackage {
  name?: string
  remain?: number
  used?: number
  size?: number
  cycle_start?: unknown
  cycle_end?: unknown
}

/**
 * 自动签到开关的路径定义。
 *
 * ⚠️ **读和写不一定是同一个接口，字段名和方法也因渠道而异**：
 * - WorkBuddy / cpa-workbuddy：读 `settings.config.auto_checkin_enabled`，写 `PUT settings`；
 * - Trae / MiniMax：读 `/config`（字段缺省时取插件默认值），写 PATCH `/config`；
 * - Loomy：读 `activities.auto_checkin`，写 POST `/settings`。
 *
 * 写方法缺省 PATCH，`readPath` 用于从嵌套响应里读布尔值。
 */
export interface AutoCheckinPath {
  /** 读：从该路径的响应取自动签到值（路径见 {@link AutoCheckinPath.readPath}）。 */
  readonly readFrom: string
  readonly write: string
  /** 写请求体的字段名；读的默认顶层字段名也用它。 */
  readonly field: string
  /** 读嵌套字段时的键路径；缺省 `[field]`（如 cpa-workbuddy: `['config', 'auto_checkin_enabled']`）。 */
  readonly readPath?: readonly string[]
  /** 写方法；缺省 PATCH（cpa-workbuddy 用 PUT，loomy 用 POST）。 */
  readonly method?: 'PATCH' | 'POST' | 'PUT'
  /** 响应里没有该字段时的默认值（Trae / MiniMax 的开关默认开）。 */
  readonly defaultEnabled?: boolean
}

/**
 * 面板上的一个**渠道级布尔开关**（自动签到之外的设置，走同一套读写形状）。
 *
 * 为什么与 {@link AutoCheckinPath} 同形而不合并：自动签到在每个渠道都有专属的
 * 路径与语义（还带开机补签），而这类开关是「渠道自己的一份布尔设置」——
 * 读写机制一样，**含义不同**，混在一个概念里以后谁也说不清哪个是哪个。
 */
export interface ChannelSwitch extends AutoCheckinPath {
  /** 稳定 id：写请求、界面状态与开机补写都用它。改名等于换一个开关。 */
  readonly id: string
  /**
   * 我们要求的默认行为：**开机时若用户从没手动改过，就把它写成 `true`**。
   *
   * ⚠️ 与 {@link AutoCheckinPath.defaultEnabled} 是两件事 —— 那位说的是
   * 「上游响应里缺这个键时按什么值显示」；这里是「上游明明给了 false，
   * 但我们要默认开」，只能**写一次**去落实，不能靠显示层撒谎。
   * 用户手动关过就记进意图，之后永不再自动打开。
   */
  readonly bootstrapEnabled?: true
}

/**
 * 从自动签到读接口的响应里取布尔值。
 *
 * - 响应不是对象 / 读接口失败 → `undefined`（不知道，不编默认值）；
 * - 响应里没有该字段 → `defaultEnabled`（只有插件文档明确「默认开」的渠道才设）；
 * - 字段不是布尔 → `defaultEnabled`。
 */
export function autoCheckinValueOf(path: AutoCheckinPath, payload: unknown): boolean | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  let current: unknown = payload
  for (const key of path.readPath ?? [path.field]) {
    if (current === null || typeof current !== 'object' || !(key in current)) {
      return path.defaultEnabled
    }
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === 'boolean' ? current : path.defaultEnabled
}

/** 一个模型分组（`ops/accounts` 的 `models()` 交给面板的形状）。 */
export interface ModelGroup {
  readonly label?: unknown
  readonly count?: number
  readonly models: { id?: unknown; name?: unknown }[]
}

/**
 * 渠道插件自管的 OAuth 流程（不是 CPA 标准的 `/v8/management/oauth/*`）。
 *
 * 有的渠道复用聚合插件，登录由插件自己的宿主管理接口负责：起授权拿
 * `{url, state}`，再按 `state` 轮询 `{status}`。路径都是相对 CPA 根的完整
 * 管理接口（带查询串）；`statusPath` / `cancelPath` 里的 `{state}` 会被替换为
 * URL 编码后的 state。
 */
export interface OauthFlowSpec {
  readonly startPath: string
  readonly statusPath: string
  /**
   * 取消接口；省略表示该流程没有服务端取消（前端停止轮询即可），
   * `ops/oauth` 不会向 CPA 发 DELETE。
   */
  readonly cancelPath?: string
  /**
   * 本机授权回调由本插件代收时，交给渠道插件完成换票的管理接口。
   *
   * 设了它，`ops/oauth` 会把 `startPath` 返回的授权 URL 里的回调地址改到
   * 自己的临时本机端口；收到回调后 `POST {state, url}` 到这里（即渠道插件
   * 自带的「粘贴本机回调链接」入口）。有些插件的本机回调监听是固定端口的
   * 单例，取消/失败后会留下旧 state，重试必报 state 校验失败；由本插件代收
   * 就不受它影响。
   */
  readonly callbackSubmitPath?: string
  /** 授权 URL 里回调地址的查询参数名；缺省 `redirect`。 */
  readonly callbackRedirectParam?: string
}

/** 一个渠道的适配器。 */
export interface ChannelSpec {
  /** 渠道 id，同时也是上游插件与 dll 的名字。 */
  readonly id: string
  readonly label: string
  /** 余额单位。zcode 是 token，**不能与其它渠道混算总额**。 */
  readonly unit: CreditUnit
  readonly capabilities: Capabilities
  /**
   * 同名模型的别名前缀（`wb/glm-5.3` 里的 `wb`）。
   *
   * 为什么不放在模型路由那一层：它属于「这个渠道叫什么短名」，
   * 与渠道的其它知识同源；分开放就会出现两处渠道清单。
   */
  readonly aliasPrefix: string
  /** 「添加账号」在插件自己的控制台页面里完成时，给那个页面路径（相对 CPA 根，如 /v0/resource/plugins/x/console）。 */
  readonly loginConsolePath?: string
  /** DSH 原生登录弹窗的流程类型；设了它就不再打开 `loginConsolePath`。 */
  readonly loginKind?: NativeLoginKind
  /**
   * 走 CPA 标准 OAuth 时，`auth-url` 要用的 provider 名；缺省等于渠道 id。
   * 例如 MiniMax 插件的登录 provider 是 `minimax-code`，不是渠道 id `minimax-oauth`。
   */
  readonly oauthProvider?: string
  /**
   * 非 CPA 标准 OAuth：改走渠道插件自己的起授权 / 查进度接口。
   * 设了它就不再使用 `oauthProvider` 与 `/v8/management/oauth/*`。
   */
  readonly oauthFlow?: OauthFlowSpec
  /**
   * 免费池的额度/限流机制说明 id。文案按语言放在 `src/client/locales.ts`，
   * 只写机制与通用规则，不写某台机器此刻的额度或登录状态。
   */
  readonly quotaNotice?: QuotaNoticeId
  /**
   * 需要到官方页面完成的领取入口（如小浣熊每日积分）。
   *
   * 面板只在机制说明下方渲染一个外链（新标签页打开），**不会代领，也不绕过
   * 上游验证码**。省略表示该渠道没有这样的官方入口。
   */
  readonly dailyCreditsUrl?: string
  /** auth-files 里这个渠道凭据的 provider 名和渠道 id 不一样时的别名（如 freehub / cpa-freetier-plugin）。 */
  readonly providerAliases?: readonly string[]
  /** 覆盖默认的 `/v0/management/plugins/<id>/accounts`（新插件不一定同构）。 */
  readonly accountsPath?: string
  /** 覆盖默认的 `/v0/management/plugins/<id>/config`（聚合插件共用上游插件的配置页）。 */
  readonly configPath?: string
  /** 有的渠道账号字段不同（如 loomy 用 file 而不是 auth_id）：可在这里先改名。 */
  readonly mapAccount?: (raw: Record<string, unknown>) => AccountPayload
  /** 从共享的 auth-files 列表里只留本渠道的凭证。 */
  readonly accountFilter?: (raw: Record<string, unknown>) => boolean
  /**
   * 从 CPA 的 `/auth-files` 列表里只留本渠道的凭据。
   *
   * 与 {@link ChannelSpec.accountFilter} 分开：前者过滤的是渠道自己的
   * `/accounts`（或 `/status`）账号，这里过滤的是宿主统一的 auth-files 元数据。
   * 两者字段形状不同，共用一个 provider 的聚合插件（如 freetier）必须按文件名 /
   * vendor 字段再认领一次，否则同插件其它厂商的号会被算进本渠道。
   */
  readonly authFileFilter?: (file: Record<string, unknown>) => boolean
  /**
   * 余额接口（不带 auth_index 时一次给全部）。
   *
   * ⚠️ **省略 = 这个渠道没有余额端点**。省略时必须同时声明
   * `capabilities.credits === false` —— 否则面板会渲染余额格却永远填不上，
   * 那是「没给」与「读失败」同形的静默状态。
   */
  readonly creditsPath?: string
  /** 额度接口要逐账号调用时置 true；`creditsPath` 里的 `{auth_index}` 会被替换。 */
  readonly creditsPerAccount?: boolean
  /** 逐账号额度响应的解析；返回 undefined 表示该账号额度未知。 */
  readonly parseAccountCredits?: (
    payload: unknown,
    account: { readonly authIndex?: string | undefined },
  ) => CreditEntry | undefined
  /** 模型目录从 auth-files/models 逐凭据读取（插件没有自己的模型管理路由时用）。 */
  readonly modelsFromCredentials?: boolean
  /**
   * 逐凭据模型目录读完后，对 id 列表再收一道（可选）。
   *
   * 用在「同一个模型上游同时列两个 id」的渠道：omc-trae-oauth 的
   * `auth-files/models` 对每个模型都给裸名与 `Trae/` 前缀两份，Trae 的适配在这里
   * 只留裸名一份（见 `channels/trae.ts` 的 `mapModelIds`）。省略 = 只按字符串去重。
   */
  readonly mapModelIds?: (ids: readonly string[]) => readonly string[]
  /**
   * 渠道插件的模型能力目录（响应 `{models:[…]}`，每条可带 `context_length` /
   * `max_output_tokens` / `supports_images`）。
   *
   * 路由侧在运行时用它给人工校准表里没有的模型补上下文窗口等（写进
   * `cpa-model-caps-overrides.json`），补完下一轮推送/面板勾选清单就用上；
   * 人工校准表已有的条目永不被它覆盖。省略表示该渠道没有这样的目录。
   */
  readonly modelCapsPath?: string
  /** 模型能力目录里只保留本渠道的条目（聚合插件如 freetier 同目录混其它厂商）。 */
  readonly modelCapsFilter?: (model: Record<string, unknown>) => boolean
  /** 余额接口要 POST 时（如 freetier 的 /quotas）给方法和请求体；省略默认 GET。 */
  readonly creditsRequest?: { readonly method: 'POST'; readonly body: string }
  /**
   * **逐账号补充额度**的接口（与 {@link ChannelSpec.creditsPath} 各读一次）。
   *
   * 用在「主额度接口不给某个数、另一个接口给」的渠道：实测 Loomy 的 `/overview`
   * 给 `permanent` / `daily` 但**不给今日已用**，而 `/usage` 从上游积分流水给出
   * `today_daily`。
   *
   * ⚠️ 这条读是**附加**的：读失败 / 没有该号时**不合并**（那格退回「上游没给」
   * 的状态显示 `—`），绝不能因为它把整份账号列表拖垮（同 `auth-files` 那条口径）。
   */
  readonly creditsExtraPath?: string
  /** 把 {@link ChannelSpec.creditsExtraPath} 的响应折成 `auth_index` → 要并进的字段。 */
  readonly parseCreditsExtra?: (payload: unknown) => Map<unknown, Partial<CreditEntry>>
  /**
   * 模型目录接口。
   *
   * ⚠️ 各渠道**不同构**：zcode 是 `/models`，其余是 `/models/groups?refresh=1`
   * （不带 `refresh=1` 时读的是内存快照，未预热会返回空列表）。
   */
  readonly modelsPath: string
  /** 写操作路径；缺哪个键就表示该渠道不支持那个动作。 */
  readonly actions: Readonly<Record<string, string>>
  /** 动作的请求体构造器（有的插件要 `{account_ids:[...]}` 而不是 `{auth_index}`）；省略 = 默认。 */
  readonly actionBody?: (kind: string, authIndex: string | undefined) => string
  /**
   * 该渠道批量模型探测的并发上限（域默认 4，封顶 8）。
   *
   * 为什么按渠道：上游的容忍度不同 —— Loomy 高峰时段本就返回 429（见 `loomy.ts`），
   * 4 路并发真实推理会自己把渠道压挂，所以它声明 1。
   */
  readonly probeConcurrency?: number
  /** 自动签到开关；没有这个能力的渠道省略。 */
  readonly autoCheckin?: AutoCheckinPath
  /**
   * 该渠道面板上的**其它布尔开关**（如 Loomy 的「用完每日积分即停」）。
   *
   * 面板按这张表画开关 —— 没有的渠道一个都不画，**不在浏览器按渠道名分叉**。
   */
  readonly switches?: readonly ChannelSwitch[]
  /**
   * 上游自带**额度生命周期**的开关字段名（workbuddy / qoder / zcode 是
   * `lifecycle_auto`，trae 没有）。
   *
   * 它会撤销用户的禁用（见 `intent-drift.ts`），所以本插件启动时把它关掉 ——
   * 关掉之后 `disabled` 这个布尔**只由用户和本插件写**，于是「禁用的号不会被调度」
   * 才成立。取值说明与代价见 `ops/enable.ts` 的 `claimDisabledOwnership`。
   */
  readonly autoLifecycleField?: string
  /** 成长中心券码接口；没有这个能力的渠道省略。 */
  readonly schoolPath?: string
  parseCredits: (payload: unknown) => Map<unknown, CreditEntry>
  parseCheckin: (
    account: AccountPayload,
    creditEntry: CreditEntry | undefined,
  ) => CheckinEntry | undefined
}

/**
 * 数值字段的搬运：**非有限数一律当作「没给」**。
 *
 * 上游偶尔给 `null` / 字符串 / 缺字段。`Number(null)` 是 0，
 * 那又变回「编一个 0」—— 所以这里显式排除。
 */
export function numberOrUndefined(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/**
 * 把一个上游额度包转成统一形状。
 *
 * 只搬运**上游真的给了**的字段 —— 不给就留 `undefined`，
 * 不在这一层编默认值（`?? 0` 会把「没有」变成「是 0」）。
 */
export function toPackage(raw: RawPackage): CreditPackage {
  return {
    name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : undefined,
    remain: numberOrUndefined(raw.remain),
    used: numberOrUndefined(raw.used),
    size: numberOrUndefined(raw.size),
    cycleStart: raw.cycle_start,
    cycleEnd: raw.cycle_end,
  }
}

/** 解析 `{accounts:[{credits:{...}}]}` 形状的余额（workbuddy / qoder / zcode 共用）。 */
export function parseNestedCredits(payload: unknown): Map<unknown, CreditEntry> {
  const map = new Map<unknown, CreditEntry>()
  const list = (payload as CreditsPayload | undefined)?.accounts ?? []
  for (const item of list) {
    if (item.credits === undefined || item.credits === null) continue
    const credits = item.credits
    map.set(item.auth_index, {
      remain: Number(credits.total_remain ?? 0),
      used: numberOrUndefined(credits.total_used),
      size: numberOrUndefined(credits.total_size),
      packages: (credits.packages ?? []).map(toPackage),
      fetchedAt: credits.fetched_at,
    })
  }
  return map
}
