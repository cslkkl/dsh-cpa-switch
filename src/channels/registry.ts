/**
 * 渠道注册表 —— **渠道知识的唯一来源**。
 *
 * 原先同一份知识登记在四处且互相矛盾（面板只认四个渠道、别名表认六个、
 * 生成配置的启用清单少一个），漂了不报错。现在只有这里一处：
 * 其余（顺序、展示名、别名前缀、写操作路径、配置路径）全部**派生**。
 *
 * ## 托管渠道与非托管渠道
 *
 * - **托管渠道**：有 spec、进面板、进模型路由，本插件能管它的账号
 *   （{@link CHANNELS} 里的四个，**这是本插件的全部职责范围**）。
 * - **非托管渠道**：CPA 侧可能动态出现本插件不认识的渠道（实测 kimi / mimo）。
 *   它们**不进面板、不进模型路由** —— 判据是「有没有 spec」，
 *   所以 CPA 以后新增渠道不用改这里的代码。
 *
 * 判据见 `tests/channels.test.ts`：托管渠道的每条能力都必须有对应路径。
 *
 * @module dsh-cpa-switch/channels/registry
 */

import type { NativeLoginKind, QuotaNoticeId } from '../contracts/domain.ts'
import type { AutoCheckinPath, ChannelSpec, ChannelSwitch } from './spec.ts'
import { TRAE } from './trae.ts'
import { WORKBUDDY } from './workbuddy.ts'
import { LOOMY } from './loomy.ts'
import { MINIMAXOAUTH } from './minimax-oauth.ts'
import { RACCOON } from './raccoon.ts'

/**
 * 托管渠道，按面板与路由的展示顺序。
 *
 * ⚠️ **新渠道只往末尾追加**：`channelOrder` 就是这张表的顺序，
 * 而组顺序决定选择器里分组的先后。插在中间不会报错，只会让用户已经记住的位置
 * 整体挪一格 —— 那是纯噪音的变更。
 */
export const CHANNELS = [WORKBUDDY, TRAE, LOOMY, MINIMAXOAUTH, RACCOON] as const

/** 渠道 id 的联合类型 —— **由清单推导**，不再手写一遍。 */
export type ChannelId = (typeof CHANNELS)[number]['id']

/**
 * 同一份清单的**宽化视图**：需要读可选字段（`autoCheckin` / `schoolPath`）时用它。
 *
 * 为什么有两个名字：{@link CHANNELS} 是字面量元组（为了让 {@link ChannelId} 能从中推导），
 * 而元组里各元素的可选字段不同 —— 直接遍历取可选字段会报编译错误。
 * 注册表内部与判据走这一份；只读必有字段的地方（面板 / 路由）用 `CHANNELS`。
 */
export const CHANNEL_SPECS: readonly ChannelSpec[] = CHANNELS

/** 托管渠道的 id，按展示顺序。 */
export const CHANNEL_IDS: readonly ChannelId[] = CHANNELS.map((channel) => channel.id)

/**
 * 模型选择器里 provider id 的前缀。
 *
 * ⚠️ **它是「已保存的模型选择」的一部分**：选择器的行键是
 * `providerId/modelId`，会话里存的就是这两个字段。改这个前缀
 * ⇒ **用户所有会话已保存的选择一次性失效**（界面退化成显示保存的
 * `provider/model` 并停用输入框，直到重选一次）。所以要改就得当移民事办。
 */
export const PROVIDER_PREFIX = 'cpa'

/**
 * 某渠道在模型选择器里的 **provider id**（分组身份）。
 *
 * 为什么一个渠道一个 provider：选择器**按 provider 分组**，而四个渠道的模型
 * 原先全挂在同一个 provider 下 —— 实测 96 个模型平铺成一层，翻起来很长。
 * 拆开之后组数 = 渠道数，组顺序与面板页签一致（见 {@link channelOrder}）。
 *
 * ⚠️ **不含 `/`**：选择器的行键是 `${providerId}/${modelId}` 拼的，
 * provider id 带斜杠会让边界分不清（模型 id 本身就有斜杠，如 `wb/glm-5.3`）。
 *
 * ⚠️ **非托管渠道返回 `undefined`，不编 id**：provider 是**路由身份**，
 * 而 kimi / mimo 这类渠道根本不进模型路由（见 {@link ROUTE_PREFIXES}）——
 * 给它们编 id 只会造出空组，或让别的渠道的模型挂错组。
 * 用 `undefined` 逼调用方显式处理，而不是静默落进某个兜底组。
 */
export function providerIdOf(channel: string): string | undefined {
  const spec = channelOf(channel)
  return spec === undefined ? undefined : `${PROVIDER_PREFIX}-${spec.id}`
}

/**
 * CPA 配置 / auth 里实际使用的 **provider 键**（`oauth.model-alias` 的顶层键）。
 *
 * 渠道 id 是本插件内部规范名，CPA 的 `OAuthModelAliasChannel()` 只把 auth 的
 * `provider` 小写化后直接当键，并不认这些规范名；所以有 `providerAliases` 时
 * 必须按上游实际名（freehub / cpa-freetier-plugin / minimax-code[-global]）写，
 * 否则同名模型在 CPA 眼里从没被别名钉住，会继续跨渠道轮询。
 */
export function cpaProviderNamesOf(channel: string): readonly string[] {
  const spec = channelOf(channel)
  const aliases = spec?.providerAliases
  return aliases !== undefined && aliases.length > 0 ? aliases : [spec?.id ?? channel]
}

/**
 * 某渠道的 provider **展示名**（选择器里的组标题）。
 *
 * 组名取「插件名 · 渠道展示名」而不是只写插件名：四个组若只写插件名则全同名，
 * 渠道区分不开。**渠道现在只由这里承载** —— 推送的模型名是裸名（见
 * `route-registry.ts` 的 `displayNameOf`），组标题是下拉里唯一出现渠道的位置。
 */
export function providerLabelOf(channel: string): string | undefined {
  const spec = channelOf(channel)
  return spec === undefined ? undefined : `${PROVIDER_NAME} · ${spec.label}`
}

/** provider 展示名里的插件名部分（与 `cordis.patch.yml` 的骨架同名）。 */
export const PROVIDER_NAME = 'CPA Switch'

/**
 * 非托管渠道的展示名。
 *
 * 这些渠道不由本插件管理（没有 spec、没有面板、没有能力声明）。
 *
 * ⚠️ **它们不进模型路由**（2026-10-07）：`readChannelModels` 只收托管渠道的供给面，
 * 所以 CPA 侧动态出现的非托管渠道（实测有 kimi / mimo）**不会出现在模型选择器里** ——
 * 不靠特判渠道名，而是「没有 spec 就不算渠道」这条规则自动生效。
 *
 * 这里保留它们只为**面板文案**（例如把上游返回的 provider 串翻译成展示名）。
 */
const UNMANAGED_LABELS: Readonly<Record<string, string>> = {
  kimi: 'Kimi',
  mimo: 'MiMo',
}

/** 非托管渠道的 id，按 {@link channelOrder} 的顺序。 */
const UNMANAGED_IDS: readonly string[] = Object.keys(UNMANAGED_LABELS)

/**
 * 模型 id 前缀里可能出现哪些渠道写法。
 *
 * = 托管渠道 id。
 *
 * ⚠️ **只有托管渠道**（2026-10-07）：非托管渠道的模型根本不进路由清单，
 * 前缀匹配也就无须认它们。第三方自带的 `vendor/xxx` 同样不在表里，
 * 由 `channelOfPrefix` 的「认不出就当第三方」兜底。
 */
export const ROUTE_PREFIXES: readonly string[] = [...CHANNEL_IDS]

/** 按 id 找一个托管渠道；非托管或未知返回 `undefined`。 */
export function channelOf(id: string): ChannelSpec | undefined {
  return CHANNEL_SPECS.find((channel) => channel.id === id)
}

/**
 * 这个渠道能不能自己发起登录 —— 面板据此决定给不给那个入口。
 *
 * | 值 | 含义 | 面板该做什么 |
 * | --- | --- | --- |
 * | `'cpa'` | CPA 是 OAuth provider | 起会话 + 打开授权页 + 轮询 `state` |
 * | `'none'` | 没有登录能力 | 不给登录入口 |
 *
 * ⚠️ **不许在浏览器半边硬编渠道名去分叉**：漏一处的后果是「点了没反应」，
 * 而且不报错。
 */
/** 新渠道「添加账号」的控制台页面路径；旧的四渠道没有（走 CPA OAuth 流程）。 */
export function loginConsolePathOf(id: string): string | undefined {
  return channelOf(id)?.loginConsolePath
}

export function quotaNoticeOf(id: string): QuotaNoticeId | undefined {
  return channelOf(id)?.quotaNotice
}

/** 某渠道需要到官方页面完成的领取入口（如小浣熊每日积分）；没有则 undefined。 */
export function dailyCreditsUrlOf(id: string): string | undefined {
  return channelOf(id)?.dailyCreditsUrl
}

export function nativeLoginKindOf(id: string): NativeLoginKind | undefined {
  return channelOf(id)?.loginKind
}

/** auth-files 里的 provider 名 → 本插件的渠道 id（先精确匹配 id，再查 providerAliases）。 */
export function channelIdOfProvider(provider: unknown): string | undefined {
  const raw = String(provider ?? '')
  if (raw === '') return undefined
  const direct = channelOf(raw)
  if (direct !== undefined) return direct.id
  return CHANNEL_SPECS.find((c) => c.providerAliases?.includes(raw) === true)?.id
}

/**
 * 一条 auth-files 凭据是否属于某渠道。
 *
 * 聚合插件（freetier）的所有厂商共用 provider 键，只有 `provider` 认不出具体渠道；
 * 渠道 spec 用 `authFileFilter` 按文件名/vendor 再筛一次。没有该过滤器的渠道沿用
 * `accountFilter`（MiniMax 用它按 provider 前缀认领自己的凭据）。
 */
export function authFileMatchesChannel(channel: string, file: object): boolean {
  const spec = channelOf(channel)
  if (spec === undefined) return false
  const filter = spec.authFileFilter ?? spec.accountFilter
  return filter === undefined ? true : filter(file as Record<string, unknown>)
}

/**
 * auth-files 里一条凭据 → 托管渠道 id。
 *
 * **先看渠道显式声明的 `authFileFilter`**，再按 provider 映射（叠加渠道自己的
 * `authFileFilter ?? accountFilter`）。认不出或不属于任何托管渠道返回 `undefined`
 * —— 这些凭据既不能进模型路由，也不能被启用/删除/重登识别操作。
 *
 * ⚠️ 为什么不能先要求 provider 映射得上：聚合插件写出的 auth-files `provider`
 * 不一定等于声明的别名。实测（2026-12-29，freetier v0.1.86 的真实 OAuth 账号）
 * 小浣熊账号在 `/auth-files` 里是 `provider: "freehub"`（旧 free-model-hub 的
 * provider 键），文件内 `vendor: "raccoon"`、文件名为 `raccoon-<uid>.json`。
 * 若先过 provider 映射，这类账号会被整条漏掉 —— 表现为模型列表为空、模型不进
 * 路由、启用/删除/重登都找不到它（且没有任何报错）。`authFileFilter` 是渠道
 * 自己声明的一手归属证据，命中即认领；没有该过滤器的渠道仍只走 provider 映射。
 */
export function channelIdOfAuthFile(
  file: { provider?: unknown; name?: unknown; vendor?: unknown } | undefined,
): string | undefined {
  if (file === undefined) return undefined
  for (const spec of CHANNEL_SPECS) {
    if (spec.authFileFilter !== undefined && spec.authFileFilter(file as Record<string, unknown>)) {
      return spec.id
    }
  }
  const id = channelIdOfProvider(file?.provider)
  if (id === undefined) return undefined
  return authFileMatchesChannel(id, file) ? id : undefined
}

export function loginViaOf(id: string): 'cpa' | 'none' {
  const spec = channelOf(id)
  if (spec === undefined) return 'none'
  // 没有登录能力就没有入口 —— 先看这一位，避免「有流程但界面不给你按」
  return spec.capabilities.login ? 'cpa' : 'none'
}

/** 展示名：托管渠道取 spec，非托管取登记表，都不认识就**原样透传**（不猜）。 */
export function channelLabel(id: string): string {
  return channelOf(id)?.label ?? UNMANAGED_LABELS[id] ?? id
}

/**
 * 排序用的序号：托管渠道按 {@link CHANNELS} 的顺序。
 *
 * 模型路由用它把四个托管渠道排成稳定顺序；非托管渠道走同一个入口时
 * 排在托管之后（它们本不该出现在路由清单里，排序只是兜底）。
 */
export function channelOrder(id: string): number {
  const managed = CHANNEL_IDS.indexOf(id as ChannelId)
  if (managed >= 0) return managed
  const unmanaged = UNMANAGED_IDS.indexOf(id)
  return unmanaged < 0 ? CHANNEL_IDS.length + UNMANAGED_IDS.length : CHANNEL_IDS.length + unmanaged
}

/**
 * 同名模型的别名前缀。
 *
 * 兜底是**原样小写** —— 不能被猜一个缩写出来。
 */
export function aliasPrefixOf(id: string): string {
  return channelOf(id)?.aliasPrefix ?? id.trim().toLowerCase()
}

/**
 * {@link aliasPrefixOf} 的反查：别名前缀 → 渠道 id，认不出返回 `undefined`。
 *
 * 为什么需要它：别名里的前缀是 **`wb` 而不是 `workbuddy`**，所以「剥前缀」这件事
 * 不能靠前缀字符串等于渠道 id 来判断。目录里那条 `wb/glm-5.3` 要能反查回 workbuddy，
 * 否则插件会认不出**自己写进 CPA 配置的别名**（2026-10-06 双重前缀的根因）。
 *
 * **不做兜底猜测**：前缀不在托管渠道里就返回 `undefined`，让调用方按裸名处理 ——
 * 第三方自带的 `vendor/xxx` 这类斜杠 id 不该被当成我们的别名。
 */
export function channelOfPrefix(prefix: string): string | undefined {
  const key = prefix.trim().toLowerCase()
  if (key === '') return undefined
  return CHANNEL_SPECS.find((channel) => channel.aliasPrefix.toLowerCase() === key)?.id
}

/** 某渠道的 `/accounts` 路径（四个渠道插件同构，所以模板属于注册表而不是每个 spec）。 */
export function accountsPathOf(id: string): string {
  return channelOf(id)?.accountsPath ?? `/v0/management/plugins/${id}/accounts`
}

/** 某渠道的 `/config` 路径（默认按渠道 id 拼；聚合插件用 `configPath` 覆盖）。 */
export function configPathOf(id: string): string {
  return channelOf(id)?.configPath ?? `/v0/management/plugins/${id}/config`
}

/** 写操作路径表：`渠道 -> 动作 -> 路径`。缺失的动作表示该渠道不支持。 */
export const ACTION_PATHS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  Object.fromEntries(CHANNEL_SPECS.map((channel) => [channel.id, channel.actions]))

/** 自动签到开关的路径表；不支持的渠道不在表里。 */
export const AUTO_CHECKIN_PATHS: Readonly<Record<string, AutoCheckinPath>> = Object.fromEntries(
  CHANNEL_SPECS.flatMap((channel) =>
    channel.autoCheckin === undefined ? [] : [[channel.id, channel.autoCheckin] as const],
  ),
)

/**
 * 各渠道面板上的其它布尔开关（`id` → 定义）。
 *
 * 由 {@link CHANNELS} 派生 —— 新增一个开关只改那个 spec，注册表、路由与界面
 * 都跟着走，不在别处再列一份渠道名。
 */
export const CHANNEL_SWITCHES: Readonly<Record<string, readonly ChannelSwitch[]>> =
  Object.fromEntries(CHANNEL_SPECS.map((channel) => [channel.id, channel.switches ?? []]))

/** 按 `渠道 + 开关 id` 找定义；找不到返回 `undefined`（调用方如实报「不支持」）。 */
export function channelSwitchOf(plugin: string, id: string): ChannelSwitch | undefined {
  return CHANNEL_SWITCHES[plugin]?.find((item) => item.id === id)
}

/**
 * 渠道应设的调度模式。
 *
 * ⚠️ **`scheduler_mode` 是让账号优先级生效的前提**：
 * - `off` → 交给 CPA 内置调度器（`fill-first` + `priority` 生效）✅
 * - `credits` → **插件自己选号**，挑剩余额度最多的，**完全无视 priority** ❌
 *
 * 实测：`credits` 模式下四号优先级 100/90/80/70 形同虚设，请求一直落在
 * 余量最多的那个号上（新号），而不是优先级最高的。
 *
 * 改完**必须重启 CPA** 才生效（配置不热加载）。
 */
export const SCHEDULER_MODE = 'off'
