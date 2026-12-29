/**
 * 账号域：读一个渠道的账号 + 余额、它的模型目录、开学季券码。
 *
 * 全是**读路径** —— 只经 `gateway.fetch` 与 `gateway.read`，不写任何东西、
 * 不作废任何缓存。写路径在 [enable.ts](enable.ts) 与 [actions.ts](actions.ts)。
 *
 * @module dsh-cpa-switch/ops/accounts
 */

import { accountsPathOf, channelIdOfAuthFile, channelOf, loginViaOf } from '../channels/registry.ts'
import { disabledDriftOf } from '../intent-drift.ts'
import { bareModelNameOf } from '../model-alias.ts'
import { normalizeAccounts } from '../channels/normalize.ts'
import { autoCheckinValueOf, type ModelGroup } from '../channels/spec.ts'
import { applyLedger } from '../checkin-ledger.ts'
import { needsReloginOf } from '../relogin.ts'
import { cacheKeys, type CpaGateway } from '../gateway.ts'
import { pluginsOnDiskButNotLoaded } from '../setup/index.ts'
import { localDay, readAccountIntent, readCheckinLedger } from '../state.ts'
import { messageOf, type OpsResult, requireRunning } from './result.ts'

/** `auth-files` 里一条凭据的最小形状（只取这里用得到的字段）。 */
interface AuthFileRef {
  name?: unknown
  provider?: unknown
  note?: unknown
}

/**
 * 从 `/auth-files` 的返回里取出「凭据名 → 是否需要重登」。
 *
 * ## 为什么另打一条接口
 *
 * 「需要重新登录」这个事实**只在 `auth-files` 的 `note` 里**：渠道插件自己的
 * `/accounts` 把同一个号报成 `status: active` + `disabled: false`，看不出差别
 * （实测 2026-10-23：七个号里六个被判死，`/accounts` 那一份**一个字段都没变**）。
 *
 * ## 为什么失败就是「不知道」
 *
 * 这条读只是为了**界面上一句话**。为它让整份账号列表读失败，是把一个提示
 * 升级成一次 outage —— 所以调用方 `.catch(() => undefined)`，失败时
 * 整条提示不出现（`needsRelogin` 保持 `undefined`，界面不渲染）。
 *
 * @returns 凭据名 → `true`（需要重登）/ `false`（不需要）；
 *   读不到 / 形状不对时返回 `undefined`（= 不知道）。
 */
function reloginLookup(
  data: unknown,
  plugin: string,
): ((authId: string) => boolean | undefined) | undefined {
  const files = (data as { files?: unknown } | undefined)?.files
  if (!Array.isArray(files)) return undefined

  const byName = new Map<string, boolean>()
  for (const raw of files as AuthFileRef[]) {
    if (typeof raw?.name !== 'string' || raw.name === '') continue
    // 只认本渠道的号：`auth-files` 一次给全部渠道（聚合插件再按 authFileFilter 分厂商）
    if (channelIdOfAuthFile(raw) !== plugin) continue
    byName.set(raw.name, needsReloginOf(raw.note))
  }

  /** 本渠道一个号都没在里面 → 这份数据与本渠道无关，等于不知道。 */
  if (byName.size === 0) return undefined

  return (authId: string): boolean | undefined => {
    // 缺 `auth_id` 的账号（上游可能不给）→ 不知道它对应哪条凭据，不猜
    if (authId === '') return undefined
    return byName.get(authId)
  }
}

/** 只读账号域需要的依赖：**只有通道**（不写、也不通知任何人）。 */
export interface AccountsDeps {
  readonly gateway: CpaGateway
}

/** 账号域的对外方法。 */
export interface AccountsOps {
  /** 取某渠道的账号列表（已归一化）。`fresh` 绕过宿主侧读缓存。 */
  list(plugin: string, fresh?: boolean): Promise<OpsResult>
  /** 某渠道的模型目录（只读，用于展示）。 */
  models(plugin: string): Promise<OpsResult>
  /** 开学季券码状态（只有 workbuddy 有这个能力）。 */
  school(): Promise<OpsResult>
}

/** 组装账号域。 */
export function createAccountsOps(deps: AccountsDeps): AccountsOps {
  /**
   * 取某个渠道的账号列表（已按统一形状归一化）。
   *
   * @param plugin - 渠道 id。
   * @param fresh - `true` 时**绕过缓存**（用户点了「刷新」）。
   *   不这么做的话，写操作后紧跟的那次 `load()` 会读到写之前的缓存，
   *   表现为「签到了但余额没变」。
   */
  async function list(plugin: string, fresh = false): Promise<OpsResult> {
    const channel = channelOf(plugin)
    if (channel === undefined) return { ok: false, error: 'unknown-plugin' }

    if (fresh) return await loadAccounts(plugin)
    return await deps.gateway.read<OpsResult>(
      cacheKeys.accounts(plugin),
      async () => await loadAccounts(plugin),
    )
  }

  /**
   * 真正去 CPA 取一个渠道的账号 + 余额。
   *
   * 拆出来是为了让 {@link accountsOf} 能把「取」与「缓存」分开：
   * 缓存层需要一个不递归的取数函数。
   */
  async function loadAccounts(plugin: string): Promise<OpsResult> {
    const channel = channelOf(plugin)
    if (channel === undefined) return { ok: false, error: 'unknown-plugin' }

    const state = await requireRunning(deps.gateway)
    if (state !== undefined) return state

    try {
      const accountsPath = accountsPathOf(plugin)
      /**
       * ⚠️ 余额端点**可能不存在**。
       * 判据是「`capabilities.credits` 为真**且** spec 给了路径」，两条都成立才算有 ——
       * 只看能力位会 fetch `undefined`，只看路径会漏掉「有端点但界面不该显示」的渠道。
       */
      const creditsPath = channel.creditsPath
      const hasCredits = channel.capabilities.credits && creditsPath !== undefined
      const [base, creditData, authFilesData, creditsExtraData] = await Promise.all([
        deps.gateway.fetch(accountsPath),
        hasCredits && channel.creditsPerAccount !== true
          ? deps.gateway
              .fetch(
                creditsPath,
                channel.creditsRequest === undefined
                  ? undefined
                  : { method: channel.creditsRequest.method, body: channel.creditsRequest.body },
              )
              .catch(() => undefined)
          : Promise.resolve(undefined),
        /**
         * ⚠️ **失败就当没读到**（`.catch`）：它只服务界面上一句
         * 「这个号要重登」。让它把整份账号列表拖垮，是把一个提示
         * 升级成一次 outage（见 {@link reloginLookup}）。
         */
        deps.gateway.fetch('/v0/management/auth-files').catch(() => undefined),
        /**
         * 逐账号补充额度（Loomy 的「今日每日池已扣」）。
         *
         * ⚠️ 同样**失败就当没读到**：那一格退回「上游没给」显示 `—`，
         * 不能因为一个附加读数把整份列表拖垮。
         */
        channel.creditsExtraPath === undefined
          ? Promise.resolve(undefined)
          : deps.gateway.fetch(channel.creditsExtraPath).catch(() => undefined),
      ])
      const autoReadPath = channel.autoCheckin?.readFrom
      const autoData =
        autoReadPath === undefined || autoReadPath === accountsPath
          ? undefined
          : ((await deps.gateway.fetch(autoReadPath).catch(() => undefined)) as
              Record<string, unknown> | undefined)
      /**
       * 渠道级布尔开关的当前值（面板据此画开关，值随账号一起回来，
       * 不必每个开关单发一次请求 —— 与 `autoCheckin` 同一套做法）。
       *
       * ⚠️ 读不到时**不给值**（响应里就没有这一格），界面据此**不画那个开关** ——
       * 把「不知道」画成「关」，用户会以为自己关掉了它（F40 / F33 同一条口径）。
       */
      const switchDefs = channel.switches ?? []
      const switchPaths = switchDefs
        .map((sw) => sw.readFrom)
        .filter((path, index, all) => path !== accountsPath && all.indexOf(path) === index)
      const switchReads = await Promise.all(
        switchPaths.map((path) => deps.gateway.fetch(path).catch(() => undefined)),
      )
      const switches: Record<string, boolean> = {}
      for (const sw of switchDefs) {
        const source =
          sw.readFrom === accountsPath
            ? base
            : (switchReads[switchPaths.indexOf(sw.readFrom)] as Record<string, unknown> | undefined)
        if (source === undefined || source === null) continue
        const value = autoCheckinValueOf(sw, source)
        if (value === undefined) continue
        switches[sw.id] = value
      }
      const normalized = normalizeAccounts(
        plugin,
        base,
        creditData,
        reloginLookup(authFilesData, plugin),
      )
      const creditByAuth = new Map<string, (typeof normalized)[number]['credits']>()
      /** 补充接口的逐账号补丁；没有该接口 / 没读到 → 不合并。 */
      const extraByAuth =
        channel.parseCreditsExtra === undefined || creditsExtraData === undefined
          ? undefined
          : channel.parseCreditsExtra(creditsExtraData)
      if (hasCredits && channel.creditsPerAccount === true && creditsPath !== undefined) {
        await Promise.all(
          normalized.map(async (account) => {
            const authIndex = account.authIndex ?? ''
            if (authIndex === '') return
            try {
              const payload = await deps.gateway.fetch(
                creditsPath.replace('{auth_index}', encodeURIComponent(authIndex)),
                { timeoutMs: 30000 },
              )
              const entry = channel.parseAccountCredits?.(payload, account)
              if (entry !== undefined) creditByAuth.set(authIndex, entry)
            } catch {
              /* 单个账号额度读不到就留空，不拖垮整份账号列表 */
            }
          }),
        )
      }

      /**
       * 叠上**今日签到账本**。
       *
       * 上游 CPA 自己缓存 `credits`（签到态随它回来），实测数分钟不刷新 ——
       * 于是「今天签过了」可能显示成没签，非得再点一次签到才出现
       * （2026-10-05 维护者实机发现）。签到是**按天、不可逆**的事实，
       * 所以本机记一份今天签过的账号，在这里补上上游**没说**的那一格。
       *
       * ⚠️ **只补不覆盖** —— 上游明确说「没签到」时以上游为准
       * （见 `applyLedger` 的三段表）。
       */
      const day = localDay()
      const ledger = readCheckinLedger()
      const accounts = normalized.map((account) => {
        const merged = creditByAuth.get(account.authIndex ?? '') ?? account.credits
        const patch = extraByAuth?.get(account.authIndex ?? '')
        /**
         * ⚠️ 只在**该号真有额度条目**时并补丁：`credits` 为 `null` 表示
         * 「取不到余额」，往 `null` 上并字段等于凭空造一份余额。
         */
        const credits =
          patch === undefined || merged === null || merged === undefined
            ? merged
            : { ...merged, ...patch }
        /**
         * 签到账本只叠给**支持签到**的渠道。
         *
         * 能力位为 false 的渠道（Trae 迁 omc 后、MiniMax、小浣熊）根本没有签到：
         * 旧账本若还留着今天的记录（如 Trae 旧插件时代），叠上去会让卡片重新出现
         * 「今日已签到」—— 而界面上已经没有签到入口，那是一条无法解释的假状态。
         */
        const checkin =
          channel.capabilities.checkin === true
            ? (applyLedger(
                account.checkin,
                ledger,
                plugin,
                account.authIndex ?? '',
                day,
              ) as typeof account.checkin)
            : undefined
        return {
          ...account,
          credits,
          checkin,
        }
      })
      const baseRecord = base as
        { server_time?: unknown; schedule?: unknown; checkin_auto?: unknown } | undefined

      /**
       * 用户禁用过、**现在却启用了**的账号（凭据文件名）。
       *
       * ⚠️ **这是读路径，只报告不动手**：发现漂移的写操作由 `enable.restoreDisabled`
       * 承担，面板读到非空清单才会去调它。在这里顺手 PATCH 会让「读」变成「写」——
       * 而这条读有缓存、会被预取、会在多处消费，谁都不该因为「看了一眼」就改账号。
       *
       * 判定（含为什么只能单向）在 `intent-drift.ts`。
       */
      const intentDrift = disabledDriftOf(
        readAccountIntent().enabled,
        accounts.map((account) => ({ name: account.authId, disabled: account.disabled })),
      )

      return {
        ok: true,
        data: {
          plugin,
          label: channel.label,
          unit: channel.unit,
          capabilities: channel.capabilities,
          /**
           * 这个渠道能不能自己发起登录（`cpa` / `none`）—— 面板据此给不给入口。
           *
           * ⚠️ 从**注册表**派生（`loginViaOf`），不在浏览器半边按渠道名分叉：
           * 猜错时的症状是静默的（`provider_not_found`）。
           */
          loginVia: loginViaOf(channel.id),
          serverTime: baseRecord?.server_time,
          schedule: baseRecord?.schedule,
          autoCheckin:
            channel.autoCheckin === undefined
              ? baseRecord?.checkin_auto
              : autoData === undefined
                ? undefined
                : autoCheckinValueOf(channel.autoCheckin, autoData),
          ...(switchDefs.length === 0 ? {} : { switches }),
          accounts,
          intentDrift,
        },
      }
    } catch (error) {
      /**
       * CPA 管理接口回 404 = 这个渠道的插件没就绪（没装 / 没启用 / 太旧）。
       *
       * 翻成**稳定的错误码**交给面板：让界面按「渠道插件未就绪 + 修复按钮」渲染，
       * 而不是猜 CPA 返回的原文（gin 的 404 是纯文本，换成 JSON 错误体时原文就变了）。
       */
      if ((error as { status?: unknown }).status === 404) {
        /**
         * 进一步区分两种「未就绪」（2026-12-30 维护者要求标注清楚）：
         * - DLL 在盘上却没被加载 → **本机 CPA 本体版本过旧**，给独立错误码，
         *   界面直接说这个（含糊的「没装好」会把人引去重装本来就好着的东西）；
         * - 盘上没有 / 清单读不到 → 退回笼统码，不编结论。
         */
        try {
          const data = (await deps.gateway.fetch('/v0/management/plugins')) as {
            plugins?: { id?: unknown }[]
          }
          const loaded = new Set(
            (data.plugins ?? []).map((item) => String(item.id ?? '')).filter((id) => id !== ''),
          )
          if (pluginsOnDiskButNotLoaded(loaded).includes(plugin)) {
            return { ok: false, error: 'cpa-core-too-old', reason: 'plugin-not-loaded' }
          }
        } catch {
          /* 清单读不到就退回笼统码 */
        }
        return { ok: false, error: 'channel-plugin-missing', reason: 'http-404' }
      }
      return { ok: false, error: messageOf(error) }
    }
  }

  async function models(plugin: string): Promise<OpsResult> {
    const channel = channelOf(plugin)
    if (channel === undefined) return { ok: false, error: 'unknown-plugin' }

    const state = await requireRunning(deps.gateway)
    if (state !== undefined) return state

    try {
      if (channel.modelsFromCredentials === true) {
        const fileData = (await deps.gateway.fetch('/v0/management/auth-files')) as
          { files?: Record<string, unknown>[] } | undefined
        /** 与路由/重登同一判据：provider 映射之外，聚合插件还要按文件名分厂商。 */
        const files = (fileData?.files ?? []).filter(
          (raw) => channelIdOfAuthFile(raw) === channel.id,
        )
        const lists = await Promise.all(
          files.map(async (raw) => {
            const name = String(raw.name ?? '')
            if (name === '') return []
            const data = (await deps.gateway.fetch(
              `/v0/management/auth-files/models?name=${encodeURIComponent(name)}`,
              { timeoutMs: 30000 },
            )) as { models?: unknown[] } | undefined
            return (data?.models ?? [])
              .map((item) =>
                typeof item === 'string'
                  ? item
                  : String((item as { id?: unknown } | undefined)?.id ?? ''),
              )
              .filter((id) => id !== '')
          }),
        )
        const rawIds = [...new Set(lists.flat())]
        /**
         * 同模型可能有两个 id（裸名 + 带前缀形态）；去重口径由 spec 的
         * `mapModelIds` 给 —— 省略时只按字符串去重（见 `channels/trae.ts`）。
         */
        const ids =
          channel.mapModelIds === undefined ? rawIds : [...new Set(channel.mapModelIds(rawIds))]
        return {
          ok: true,
          groups: [
            {
              label: channel.label,
              count: ids.length,
              models: ids.map((id) => ({ id, name: id, bare: bareModelNameOf(plugin, id) })),
            },
          ],
        }
      }
      const payload = await deps.gateway.fetch(channel.modelsPath)
      /**
       * ⚠️ `{groups:[…]}` 只是 `/models/groups?refresh=1` 那一套的形状 ——
       * 形状对不上时静默得到空列表，而面板上「一个模型都不列」与
       * 「这渠道确实没模型」完全同形。
       *
       * 新渠道（freetier / free-model-hub / omc-free-tier / loomy / freetier-plugin）各有
       * 自己的模型清单形状：`{models:[]}`、`{providers:[{name,models}]}`、`{items:[]}`。
       * 这里统一折成 `groups` —— 否则它们的「模型」按钮点开永远是空的。
       */
      const groups: ModelGroup[] = modelGroupsOf(payload)
      return {
        ok: true,
        groups: groups.map((group) => ({
          label: group.label,
          count: Number(group.count ?? (group.models ?? []).length),
          models: (group.models ?? []).map((model) => ({
            id: model.id,
            name: model.name,
            /**
             * ⚠️ **裸名由宿主算好给界面**（2026-10-13）：面板要拿它跟「被隐藏的模型」
             * 比（那张表按裸名存），而规范化逻辑在 `model-alias.ts` ——
             * 浏览器半边**不许**引宿主模块，所以不能让界面自己算一遍。
             * 让界面算的后果是两处口径漂开，表现为「勾了隐藏但那个模型还在选择器里」，
             * 且**没有任何报错**。
             */
            bare: bareModelNameOf(plugin, String(model.id ?? '')),
          })),
        })),
      }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /** 开学季券码状态（只有 workbuddy 有这个能力）。 */
  async function school(): Promise<OpsResult> {
    const schoolPath = channelOf('workbuddy')?.schoolPath
    if (schoolPath === undefined) return { ok: false, error: 'unsupported' }

    const state = await requireRunning(deps.gateway)
    if (state !== undefined) return state

    try {
      const data = (await deps.gateway.fetch(schoolPath)) as { accounts?: unknown } | undefined
      return { ok: true, accounts: data?.accounts ?? [] }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  return { list, models, school }
}

/** 把各渠道的模型清单响应折成统一的 `groups` 形状（新渠道形状不同构）。 */
function modelGroupsOf(payload: unknown): ModelGroup[] {
  const p = (payload ?? {}) as {
    groups?: unknown
    models?: unknown
    items?: unknown
    count?: unknown
    providers?: unknown
  }
  if (Array.isArray(p.groups)) return p.groups as ModelGroup[]
  if (Array.isArray(p.models)) {
    return [{ count: Number(p.count ?? p.models.length), models: p.models as ModelGroup['models'] }]
  }
  if (Array.isArray(p.items)) {
    return [{ count: Number(p.count ?? p.items.length), models: p.items as ModelGroup['models'] }]
  }
  if (Array.isArray(p.providers)) {
    return (p.providers as { id?: unknown; name?: unknown; models?: unknown }[]).map((pr) => {
      const list = Array.isArray(pr.models) ? (pr.models as ModelGroup['models']) : []
      return { label: pr.name ?? pr.id, count: list.length, models: list }
    })
  }
  return []
}
