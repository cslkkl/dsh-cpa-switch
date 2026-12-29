/**
 * 面板根组件：状态条 + 环境准备引导 + 渠道页签 + 渠道面板 + 路由区。
 *
 * @module dsh-cpa-switch/client/Panel
 */

import type { ReactNode } from 'react'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Button, Pill, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { cacheKeys } from './cache-keys.ts'
import {
  paths,
  repairChannelPlugins,
  revealAdminKey,
  runChannelPluginsUpdate,
  runSetup,
  startCpa,
} from './endpoints.ts'
import { prefetch } from './read-cache.ts'
import { PluginPanel } from './PluginPanel.tsx'
import { progressLine } from './progress-text.ts'
import type { PluginMeta } from './PluginPanel.tsx'
import { RoutingSection } from './RoutingSection.tsx'
import { SidebarPref } from './SidebarPref.tsx'
import { SkeletonPanel } from './Skeleton.tsx'
import { connectionUnavailableOf, statusView } from './status-text.ts'
import type { StatusInput, StatusView } from './status-text.ts'
import {
  channelUpdatesResultLine,
  channelUpdatesView,
  channelRepairResultLine,
  type ChannelPluginsUpdateInfo,
  type ChannelPluginsUpdateOutcome,
} from './channel-update-text.ts'
import { useResource } from './use-resource.ts'
import type { Translate } from './locales.ts'
import css from './panel.module.css'

/**
 * 宿主 `GET /status` 的返回。
 *
 * ⚠️ 认不出的字段一律 `undefined`，界面按「不知道」处理 —— 不编默认值
 * （与 `SetupInfo` 同一条口径）。
 */
interface StatusInfo extends StatusInput {
  readonly hasAdminKey?: boolean | undefined
}

/**
 * 宿主 `GET /setup` 的返回形状。
 *
 * `missing` 缺什么、`running` 装没装完、`progress` 到了哪一步 —— 三个字段都由
 * 宿主给，这里**只做展示**，不自己推断（缺字段就是 `undefined`，不编默认值）。
 */
interface SetupInfo {
  readonly ok?: boolean
  readonly missing?: readonly string[]
  readonly running?: boolean
  readonly progress?: unknown
  /**
   * 配置代际不符。判据在宿主（读对端 exe 自带的 `config.example.yaml` 与
   * 将要加载的 `config.yaml`），浏览器这一侧只负责说 —— 见 `status-text.ts`。
   */
  readonly configVersionMismatch?: { readonly expected: number; readonly actual: number }
}

/**
 * 一键准备的**本地乐观状态**。
 *
 * - `null` —— 没有在飞的动作，界面以服务端为准
 * - `{phase:'working'}` —— 刚点下去，等宿主回应（那 96 秒里替服务端说话）
 * - `{phase:'error', error}` —— 宿主报了失败
 */
type SetupAction =
  { readonly phase: 'working' } | { readonly phase: 'error'; readonly error: string } | null

/**
 * 更新渠道插件的**本地状态**：跑完那一次的结果（成败 + CPA 有没有被停）。
 *
 * 与 `SetupAction` 分开：那个描述的是「环境还没装好」这条引导流程，
 * 这个描述的是「装好了、但想换一批渠道插件」——两件事的界面位置也不同。
 */
type PluginUpdateAction =
  | { readonly phase: 'working' }
  | {
      readonly phase: 'done'
      readonly stopped: boolean
      readonly updated: readonly { readonly label?: unknown; readonly tag?: unknown }[]
      readonly failed: readonly { readonly label?: unknown; readonly error?: unknown }[]
    }
  | { readonly phase: 'error'; readonly error: string }
  | null

/** `Panel` 的入参。 */
export interface PanelProps {
  readonly t: Translate
  /**
   * 是否在底部画那条**显示偏好**（侧栏入口开关）。
   *
   * 只有插件页那一份是 `true`：侧栏那页自己就是被开关控制的东西，
   * 在它里面放「关掉我」会让用户点了之后原地消失。
   */
  readonly showSidebarPref?: boolean
}

/** 面板根组件。 */
export function Panel(props: PanelProps): ReactNode {
  const { t, showSidebarPref = false } = props

  const [active, setActive] = useState('workbuddy')
  /** 页签 id 必须按 Panel 实例分开：侧栏页与插件页可能同时挂载。 */
  const channelTabsId = useId()
  const channelPanelId = `${channelTabsId}-panel`

  /**
   * 一键准备的**乐观状态**：点下去到宿主报回结果之间的那一段。
   *
   * 为什么本地留一格而不是直接写进资源：`POST /setup` 要同步下载约 40 MB、
   * 实测 96 秒才返回，期间服务端的 `running` 才是权威 —— 但用户需要**立刻**
   * 看到「开始装了」。所以这一段由本地替服务端说话，服务端一有回应就让位。
   */
  const [setupAction, setSetupAction] = useState<SetupAction>(null)

  /** 宿主 `GET /status`。`select` 原样透传，保持对象引用稳定（省一次无谓重渲染）。 */
  const statusResource = useResource<StatusInfo>({
    key: cacheKeys.status,
    path: paths.status,
    select: (result) => result as StatusInfo,
  })
  const status = statusResource.data
  /**
   * CPA 明确不可达：数据区直接说「无法连接」，不挂骨架。
   *
   * 宿主 `/accounts` 会尝试拉起 CPA 并等满启动超时；若 CPA 因配置错误起不来，
   * 卡片骨架会一直停在页面上。顶部状态条已经把「未运行 / 为什么起不来」说清了，
   * 下面再摆一片 shimmer 只会让人以为还在读（2026-12-29 用户反馈）。
   */
  const cpaUnavailable = connectionUnavailableOf(status, statusResource.error)

  /** 宿主 `GET /setup`。 */
  const setupResource = useResource<SetupInfo>({
    key: cacheKeys.setup,
    path: paths.setup,
    select: (result) => result as SetupInfo,
    /**
     * 下载中轮询进度。
     *
     * 为什么需要：`POST /setup` 那 96 秒里前端只有一句「正在下载」，用户看不出
     * 是在动还是卡死了。宿主把每一步写进 `setup.progress`，这里每秒拉一次
     * （`useResource` 的轮询会绕开缓存，否则读到的永远是上一轮那份）。
     *
     * 只在**本面板刚点过**一键准备时轮询 —— 装完立刻停，避免空转。
     */
    pollMs: setupAction?.phase === 'working' ? 1000 : undefined,
  })

  /**
   * 服务端说在装就显示进度，否则看本地那一段乐观状态。
   *
   * ⚠️ 顺序不能反：服务端的 `running` 是权威（F33），本地只在它开口之前顶一会儿。
   */
  const setupPhase =
    setupResource.data?.running === true
      ? 'working'
      : setupAction?.phase === 'working'
        ? 'working'
        : setupAction !== null
          ? 'error'
          : undefined
  const setupError = setupAction?.phase === 'error' ? setupAction.error : undefined

  /** 一键准备环境：下载 + 校验 + 解压 + 写配置。 */
  const prepare = useCallback(async (): Promise<void> => {
    setSetupAction({ phase: 'working' })
    const result = await runSetup()
    setSetupAction(result.ok ? null : { phase: 'error', error: String(result.error ?? 'failed') })
    // 服务端已经落地了新状态，重读一次拿真值（不拿 POST 的返回猜）
    await setupResource.reload({ force: true })
    /**
     * 准备完顺手把 CPA 拉起来。
     *
     * 为什么：环境齐了但进程没起，面板会停在「未运行」——用户还得再点一次
     * 「启动」。而 `prepare` 只写磁盘（[src/setup/README.md](../../setup/README.md)），
     * 拉起进程是 ops 层的事（`start` 走 `runtime.ensure()`）。
     * 失败不阻断：状态条会如实显示没起来的原因，与「准备失败」是两条独立的反馈。
     */
    await startCpa().catch(() => undefined)
    await statusResource.reload({ force: true })
  }, [setupResource, statusResource])

  /**
   * 各渠道插件（WorkBuddy / Trae / Loomy / MiniMax）的上游版本查询。
   *
   * ⚠️ **不轮询**：它最多要打三个 GitHub API（未认证限流 60 次/小时）。
   * 宿主先从 CPA 的插件管理接口读已装版本，CPA 没跑时会直接报错、不查 GitHub。
   * 只在面板挂载时读一次，用户点「重新检测」才再读。
   */
  const updateResource = useResource<ChannelPluginsUpdateInfo>({
    key: cacheKeys.pluginUpdate('channels'),
    path: paths.channelPluginsUpdate,
    select: (result) => result as ChannelPluginsUpdateInfo,
  })
  const [updateAction, setUpdateAction] = useState<PluginUpdateAction>(null)

  /**
   * 展开显示的本机管理密钥（`undefined` = 没展开）。
   *
   * ⚠️ 只活在组件状态里：不进读缓存、不预取、不持久化 —— 收起即没有。
   */
  const [adminKey, setAdminKey] = useState<string | undefined>(undefined)

  const update = channelUpdatesView(updateResource.data, t)
  const updateOutcome: ChannelPluginsUpdateOutcome | null =
    updateAction?.phase === 'done'
      ? {
          ok: true,
          stopped: updateAction.stopped,
          updated: updateAction.updated,
          failed: updateAction.failed,
        }
      : updateAction?.phase === 'error'
        ? { ok: false, error: updateAction.error }
        : null
  const updateResult = channelUpdatesResultLine(updateOutcome, t)

  /**
   * 更新渠道插件：宿主先停 CPA，再只替换有更新的那几个 DLL（不清空其它渠道）。
   *
   * ⚠️ 期间轮询 **`/setup`**（不是这条）：长活（约 17 MB）的进度挂在
   * `SetupSession` 上，宿主两条路共用同一把运行态锁与同一份 progress。
   */
  const updatePlugins = useCallback(async (): Promise<void> => {
    setUpdateAction({ phase: 'working' })
    const result = await runChannelPluginsUpdate()
    const data = result as {
      stopped?: unknown
      updated?: unknown
      failed?: unknown
      error?: unknown
    }
    setUpdateAction(
      result.ok
        ? {
            phase: 'done',
            stopped: data.stopped === true,
            updated: Array.isArray(data.updated)
              ? (data.updated as readonly { label?: unknown; tag?: unknown }[])
              : [],
            failed: Array.isArray(data.failed)
              ? (data.failed as readonly { label?: unknown; error?: unknown }[])
              : [],
          }
        : { phase: 'error', error: typeof data.error === 'string' ? data.error : '' },
    )
    // F33：写成功后真去读一次，不拿 POST 的返回猜
    await setupResource.reload({ force: true })
    await statusResource.reload({ force: true })
    // CPA 被停掉时它已不在跑，版本查询会在「启动」后重读（见 start）。
    if (result.ok && data.stopped !== true) await updateResource.reload({ force: true })
  }, [updateResource, setupResource, statusResource])

  /** 渠道清单。它是**静态**的（四条渠道写死在 `channels/registry.ts`）。 */
  const pluginsResource = useResource<readonly PluginMeta[]>({
    key: cacheKeys.plugins,
    path: paths.plugins,
    select: (result) => {
      const list = result.plugins
      const base = Array.isArray(list) ? (list as PluginMeta[]) : []
      const external = (result as { externalPlugins?: unknown }).externalPlugins
      if (!Array.isArray(external)) return base
      const none = {
        credits: false,
        checkin: false,
        tasks: false,
        autoCheckin: false,
        school: false,
        import: false,
        login: false,
        modelProbe: false,
      }
      return [
        ...base,
        ...external.map((e) => {
          const x = e as { id: string; label: string; consolePath: string }
          return {
            id: x.id,
            label: x.label,
            unit: 'credits' as const,
            capabilities: none,
            external: true,
            consolePath: x.consolePath,
          }
        }),
      ]
    },
  })

  const plugins = pluginsResource.data ?? []

  /**
   * **四个渠道同时加载。**
   *
   * 原来是「点哪个页签才加载哪个」—— 用户要先看一帧加载态才能看到内容，
   * 切到没去过的渠道必然等一次。渠道只有四条、每条两个接口，一次性取完的成本
   * 与「刚好要用的那一条」相差无几，却换来了「每个页签都是秒开」。
   *
   * 触发点是**渠道清单到位之后**：清单本身是静态的（写在 `channels/registry.ts`），
   * 它到位才知道有哪几条。
   *
   * 依赖 `pluginsResource.data` 而不是 `plugins`（后者每帧新数组）。
   */
  useEffect(() => {
    /**
     * CPA 没在跑时**不要预取账号**：每条 `/accounts` 都会让宿主再试一次拉起
     * CPA 并等启动超时；四个渠道就是四次无谓的等待与启动日志。
     */
    if (status?.running !== true) return
    const list = pluginsResource.data
    if (list === undefined) return
    for (const channel of list) {
      if (channel.external === true) continue
      prefetch('accounts:' + channel.id, paths.accounts(channel.id))
    }
  }, [pluginsResource.data, status?.running])

  /**
   * 渠道清单到位后校正默认页签。
   *
   * 依赖 `pluginsResource.data` 而不是 `plugins`：`plugins` 每次渲染都是新
   * 数组（`?? []`），放进依赖会把这个 effect 变成每帧都跑。
   */
  useEffect(() => {
    const list = pluginsResource.data
    if (list === undefined || list.length === 0) return
    // `active` 在依赖里：用陈旧的闭包会导致「点完页签又被拉回去」
    if (!list.some((p) => p.id === active)) setActive(list[0]?.id ?? 'workbuddy')
  }, [pluginsResource.data, active])

  /**
   * 渠道页签 404 时的「修复」：宿主停 CPA → 重跑准备（补 DLL / enabled）→
   * 换掉过旧 DLL → 重启 CPA。随后三处读数一起刷新。
   *
   * @returns 失败时给人看的原因；成功返回 undefined。
   */
  const repairChannel = useCallback(async (): Promise<string | undefined> => {
    const result = await repairChannelPlugins()
    await Promise.all([
      setupResource.reload({ force: true }),
      statusResource.reload({ force: true }),
      updateResource.reload({ force: true }),
    ])
    if (result.ok) {
      /**
       * ⚠️ `ok: true` 只说明「流程跑完、CPA 已重启」—— 单个渠道没装上挂在
       * `failed` 里，不读它就是「修复成功但页签照旧 404」的无反馈死循环。
       */
      const partial = channelRepairResultLine(result, t)
      return partial === '' ? undefined : partial
    }
    const reason = typeof result.error === 'string' ? result.error : ''
    return reason === ''
      ? t('loadFailed')
      : t('failedWith', { action: t('channelPluginFix'), reason })
  }, [statusResource, setupResource, updateResource, t])

  /** 手动拉起 CPA；成功与否都**回读**状态，不拿 POST 的 `ok` 当运行态。 */
  const start = async (): Promise<void> => {
    await startCpa()
    await statusResource.reload({ force: true })
    // 按渠道的插件版本检查依赖 CPA 元数据；CPA 起来后自动重查一次。
    await updateResource.reload({ force: true })
  }

  /**
   * 「重新检测」：状态、环境与**渠道插件版本**一起重读。
   *
   * 提示块上那个按钮用它。三处都要读 —— 端口占用、代际不符、以及「上游发了新版」
   * 都可能在用户去处理（停掉外部实例、换掉 exe）之后变好，只看一处会显示半新半旧的结论。
   */
  const recheck = useCallback(async (): Promise<void> => {
    await Promise.all([
      statusResource.reload({ force: true }),
      setupResource.reload({ force: true }),
      updateResource.reload({ force: true }),
    ])
  }, [statusResource, setupResource, updateResource])

  /**
   * 状态条该怎么画 —— 圆点语义、主句、要不要挂提示块，全在 `status-text.ts`
   * 里判（那边不含 JSX，所以 Node 侧测得到）。
   */
  const view: StatusView | undefined = status === undefined ? undefined : statusView(t, status)
  const activeMeta = plugins.find((p) => p.id === active)
  const port = String(status?.port)
  /** 环境准备进度那一行（拿不到就为空串，退回只显示通用文案）。 */
  const setupProgress = progressLine(setupResource.data?.progress, t)
  const missing = Array.isArray(setupResource.data?.missing)
    ? (setupResource.data?.missing ?? [])
    : []
  /** 配置代际不符（装**之前**就能判出来的那个，见宿主 `inspect()`）。 */
  const mismatch = setupResource.data?.configVersionMismatch
  /** 还没查到时 `undefined`：那块引导区不渲染，不打扰已经装好的用户。 */
  const setupReady = setupResource.data !== undefined

  /**
   * 页签的 `options` 固定住引用。
   *
   * 原来每次渲染都 `plugins.map(...)` 生成新数组。`SegmentedControl` 是**受控**
   * 组件，新数组会让它认为选项变了 —— 顺带也让下面那条校正默认页签的 effect
   * 拿到一个每次都不同的 `list`。`useMemo` 把它钉在 `plugins` 上。
   */
  const channelOptions = useMemo(
    () => plugins.filter((p) => p.external !== true).map((p) => ({ value: p.id, label: p.label })),
    [plugins],
  )

  /** 渠道页签按「一行 5 个」分行（当前五个托管渠道恰好一行）；再多再换行。 */
  const channelRows = useMemo(() => {
    const rows: (typeof channelOptions)[] = []
    for (let i = 0; i < channelOptions.length; i += 5) rows.push(channelOptions.slice(i, i + 5))
    return rows
  }, [channelOptions])

  /** 渠道页签键盘：←/→/Home/End 在全部渠道间移动（跨行也算一条线性顺序）。 */
  const onChannelKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(event.key) || channelOptions.length === 0) return
    const current = channelOptions.findIndex((o) => o.value === active)
    if (current < 0) return
    let next = current
    if (event.key === 'ArrowRight') next = (current + 1) % channelOptions.length
    else if (event.key === 'ArrowLeft')
      next = (current - 1 + channelOptions.length) % channelOptions.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = channelOptions.length - 1
    event.preventDefault()
    const target = channelOptions[next]
    if (target === undefined) return
    setActive(target.value)
    document.getElementById(`${channelTabsId}-tab-${target.value}`)?.focus()
  }

  /** 「其他插件」：单独一行按钮，不塞进 segmented（9 个太长会把渠道页签框挤坏）。 */
  const externalOptions = useMemo(() => plugins.filter((p) => p.external === true), [plugins])
  /** 当前页签的标签元素 —— 内部渠道与外部插件共用一个内容区，但只有前者是 tablist。 */
  const activeTabElementId = channelOptions.some((o) => o.value === active)
    ? `${channelTabsId}-tab-${active}`
    : externalOptions.some((p) => p.id === active)
      ? `${channelTabsId}-ext-${active}`
      : undefined

  return (
    <div className={css.wrap}>
      {status !== undefined && view !== undefined && (
        <div className={css.status}>
          {/*
           * 圆点语义由 `status-text.ts` 判：正常绿、端口被外部实例占用是**琥珀**
           * （「需注意」而不是「坏了」—— 确实有东西在监听，只是不是我们的）、
           * 起不来才是红。三档都在官方 `StateDot` 的取值里，不自绘。
           */}
          <StateDot state={view.dot} />
          <span className={css.statusText}>{view.text}</span>
          {status.running !== true && (
            <Button variant="outline" size="sm" onClick={() => void start()}>
              {t('start')}
            </Button>
          )}
          {status.hasAdminKey !== true && <Tag tone="warning">{t('noAdminKey')}</Tag>}
          {/*
           * 本机管理密钥：默认**不显示**（它能改 CPA 全部配置，截图与日志会把它带出去），
           * 点了才现读一次、再点收起。随机生成的首装密钥用户本来不知道，
           * 排查外部实例 / 手配控制台都需要它 —— 显式动作 + 警示文案承接风险。
           */}
          {status.hasAdminKey === true && (
            <Button
              variant="ghost"
              size="sm"
              title={t('adminKeyHint')}
              onClick={() => {
                if (adminKey !== undefined) {
                  setAdminKey(undefined)
                  return
                }
                void revealAdminKey().then((result) => {
                  const key = typeof result.key === 'string' ? result.key : ''
                  setAdminKey(key === '' ? t('adminKeyUnavailable') : key)
                })
              }}
            >
              {adminKey === undefined ? t('adminKeyShow') : t('adminKeyHide')}
            </Button>
          )}
          {adminKey !== undefined && (
            <>
              <span className={css.statusText} title={t('adminKeyHint')}>
                {adminKey}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(adminKey)
                }}
              >
                {t('adminKeyCopy')}
              </Button>
            </>
          )}
          {/*
           * 渠道插件版本这一段读数，与上面的状态读数**同一行**。
           *
           * 为什么并进状态条而不是单起一行：它原先是独立的 `.status`，而这一行是
           * **加载后才出现**的（版本查询是第二次独立读，比主读更晚），于是到达那一刻
           * 下方整块被顶高一格（2026-10-14 真机反馈）。同一件事的两条读数摆两行，就是
           * 自己制造位移。
           *
           * 并进来的代价/收益：`.status` 已是 `flex-wrap` 的读数行，追加一段只是多一个
           * `.statusText` + 按钮，**不新增行、也不新增几何** —— 段落缺席时高度不变，所以
           * 「加载后才出现」不再造成任何下移。
           *
           * 位置：放在管理控制台链接**之前** —— 那个链接用 `margin-left: auto` 顶到最右，
           * 放进它前面才不会把两段读数挤开。
           *
           * ⚠️ 仍只在**环境已就绪**时出现：环境缺东西时这一行没有意义，那条路由
           * 「一键准备环境」负责（与原先一致）。
           */}
          {setupReady && update.line !== '' && (
            <>
              <span className={css.statusText}>{update.line}</span>
              {update.action === 'update' && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={updateAction?.phase === 'working'}
                  onClick={() => void updatePlugins()}
                >
                  {t('pluginUpdateRun')}
                </Button>
              )}
              {update.action === 'retry' && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={updateAction?.phase === 'working'}
                  onClick={() => void updateResource.reload({ force: true })}
                >
                  {t('pluginUpdateRetry')}
                </Button>
              )}
            </>
          )}
          {/*
           * CPA 自带管理控制台的入口。
           *
           * 本插件启动 CPA 时带了 `-no-browser`（否则每次拉起都会自动弹浏览器），
           * 所以控制台不再自己冒出来 —— 需要时从这里点开。只在 CPA 运行时才渲染：
           * 没跑的时候点开是死链。
           */}
          {status.running === true && (
            <a
              className={css.link}
              href={'http://127.0.0.1:' + port + '/management.html'}
              target="_blank"
              rel="noreferrer noopener"
              title={t('consoleHint')}
            >
              {t('console')}
            </a>
          )}
        </div>
      )}

      {/*
       * 更新跑完那一次的结果。
       *
       * ⚠️ 文案里**不提**「点哪个按钮」：那种交叉引用会让这句模板反过来依赖
       * 状态条上按钮的文案键（两处对不上，用户就会去找一个不存在的按钮）。
       * 那个「启动」按钮本来就在上面一行，说清事实就够。
       */}
      {updateResult !== '' && <div className={css.hint}>{updateResult}</div>}

      {/*
       * 提示块：状态条说「是什么状态」，这里说「那意味着什么、能做什么」。
       *
       * 为什么是**常驻块**而不是 `Toast`：端口被外部实例占用、配置代际被拒，
       * 两者都是**持续成立的事实**，不是「用户刚点了一下」的结果。
       * Toast 三秒就消失，等于没报。
       */}
      {view?.notice !== undefined && (
        <div
          className={
            css.notice + ' ' + (view.notice.tone === 'warning' ? css.noticeWarn : css.noticeError)
          }
        >
          <div className={css.noticeTitle}>{view.notice.text}</div>
          {view.notice.hint !== undefined && (
            <div className={css.noticeHint}>{view.notice.hint}</div>
          )}
          {view.notice.action === 'recheck' && (
            <div className={css.noticeActions}>
              <Button variant="outline" size="sm" onClick={() => void recheck()}>
                {t('setupRefresh')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/*
       * 环境准备引导。
       *
       * 出现条件有两个，各自的理由不同：
       * - **托管目录缺东西**（`ok !== true`）—— 用户还没装，需要引导；
       * - **配置代际不符** —— 东西齐了，但这份 CPA 会拒绝启动。
       *   它必须在**装/起之前**说出来，用户才不必先撞上「起不来」再看不出为什么。
       */}
      {setupReady && (setupResource.data?.ok !== true || mismatch !== undefined) && (
        <div className={css.setup}>
          <div className={css.setupTitle}>{t('setupTitle')}</div>
          {/*
           * 介绍段只在**真的缺东西**时出现：它讲的是「本插件不含 CPA 本体」，
           * 而代际不符时本体早就在了 —— 照旧显示会答非所问。
           */}
          {missing.length > 0 && <div className={css.hint}>{t('setupIntro')}</div>}

          {missing.length > 0 && (
            <div className={css.hint}>
              {t('missingList', {
                prefix: t('setupMissing'),
                /**
                 * 分隔符是**标点**，不是词 —— 所以它属于文案，不属于布局。
                 * 中文用「、」，英文用 `, `，两条都由各自的表给。
                 */
                items: missing
                  .map((k: string) =>
                    k === 'cpa'
                      ? t('setupCpa')
                      : k === 'plugins'
                        ? t('setupPlugins')
                        : t('setupConfig'),
                  )
                  .join(t('listSeparator')),
              })}
            </div>
          )}

          {mismatch !== undefined && (
            <div className={css.error}>
              {t('setupVersionMismatch', {
                expected: String(mismatch.expected),
                actual: String(mismatch.actual),
              })}
            </div>
          )}

          {setupPhase === 'working' && (
            <div className={css.hint}>
              {t('setupWorking')}
              {/* 有具体进度就附在后面 */}
              {setupProgress !== '' && <div className={css.hint}>{setupProgress}</div>}
            </div>
          )}
          {setupPhase === 'error' && (
            <div className={css.hint + ' ' + css.error}>
              {t('setupFailedWith', { reason: setupError ?? '' })}
            </div>
          )}
          {setupPhase !== 'working' && setupPhase !== 'error' && (
            <div className={css.setupActions}>
              <Button variant="primary" size="sm" onClick={() => void prepare()}>
                {t('setupRun')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void setupResource.reload({ force: true })}
              >
                {t('setupRefresh')}
              </Button>
            </div>
          )}

          <div className={css.hint}>{t('setupNote')}</div>
        </div>
      )}

      {/*
       * 渠道页签。
       *
       * 用官方 `SegmentedControl` 而不是一排 `Pill`：页签要能左右键移动、
       * 要有「tablist」语义、要跟随主题的选中态。自绘的 Pill 排只能点，
       * 键盘用户拿不到。
       */}
      {channelOptions.length > 0 && (
        <div
          id="cpa-panel-channel"
          className={css.channelTabs}
          role="tablist"
          aria-label={t('tab')}
        >
          {channelRows.map((row, rowIndex) => (
            <div className={css.channelRow} role="presentation" key={rowIndex}>
              {row.map((option) => {
                const selected = option.value === active
                return (
                  <Pill
                    key={option.value}
                    id={`${channelTabsId}-tab-${option.value}`}
                    active={selected}
                    data-selected={selected || undefined}
                    role="tab"
                    aria-selected={selected}
                    aria-controls={channelPanelId}
                    tabIndex={selected ? 0 : -1}
                    className={css.channelTab}
                    onClick={() => setActive(option.value)}
                    onKeyDown={onChannelKeyDown}
                  >
                    <span className={css.channelTabLabel}>{option.label}</span>
                  </Pill>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {externalOptions.length > 0 && (
        <div className={css.extTabs}>
          {externalOptions.map((p) => (
            <Button
              key={p.id}
              id={`${channelTabsId}-ext-${p.id}`}
              variant={active === p.id ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActive(p.id)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      )}

      <div
        id={channelPanelId}
        role="tabpanel"
        aria-labelledby={activeTabElementId}
        className={css.tabPanel}
      >
        {/*
         * 还没有渠道面板可渲染的那一段（渠道清单未到 / 页签尚未校正）—— 用骨架占位。
         *
         * ⚠️ 原来是**两条分支**各渲染同一句「读取中…」：`pluginsResource.loading`
         * 一条、`activeMeta === undefined && !loading` 再一条。而 `plugins` 是
         * `?? []`，清单没到时 `activeMeta` 必然是 `undefined`，所以两条的并集就是
         * `activeMeta === undefined`。合成一条既少一处重复，也不会让同一句文案
         * 分居两地、将来各改一半。
         */}
        {/*
         * CPA 明确不可达：数据区只给一句「无法连接」。
         *
         * 不挂 `PluginPanel` 也不挂 `RoutingSection` —— 它们挂载即请求账号/路由，
         * 而宿主那侧每条请求都会尝试拉起 CPA、等满启动超时；骨架因此永远等不到
         * 内容。顶部状态条已经说明「未运行 / 配置错误」，下面直接说结果即可。
         * `/status` 还在加载时（`cpaUnavailable === false`）保持原来的骨架流程。
         */}
        {cpaUnavailable && <div className={css.failed}>{t('cannotConnect')}</div>}
        {!cpaUnavailable && activeMeta === undefined && (
          <SkeletonPanel plugin={active} label={t('loading')} />
        )}

        {/*
         * ⚠️ **这里刻意没有 `key={activeMeta.id}`。**
         *
         * 加 key 会让切渠道变成「卸载重挂」，于是：所有 `useState` 归零，
         * 缓存里明明有值却要等挂载后的 effect 才生效 —— 用户必然看到一帧
         * 「读取中…」（2026-10-04 实机「一直刷」的原因之一）。
         *
         * 取消重挂载的代价：渠道间的局部状态会留下来。`PluginPanel` 在
         * `plugin` 变化时自己重置那些状态（见该文件），比整屏闪一下划算。
         * 决策见
         * [`.agents/notes/2026-10-04-channel-switch-read-strategy.md`](../../.agents/notes/2026-10-04-channel-switch-read-strategy.md)。
         */}
        {!cpaUnavailable &&
          activeMeta !== undefined &&
          activeMeta.external === true &&
          activeMeta.consolePath !== undefined && (
            <div className={css.extConsole}>
              <p>下面是该插件的原生控制台（账号、签到、余额都在里面操作）。</p>
              <iframe
                title={activeMeta.label}
                src={`http://127.0.0.1:${port}${activeMeta.consolePath}`}
                className={css.extFrame}
              />
              <a
                href={`http://127.0.0.1:${port}${activeMeta.consolePath}`}
                target="_blank"
                rel="noreferrer"
              >
                在新窗口打开
              </a>
            </div>
          )}

        {!cpaUnavailable && activeMeta !== undefined && activeMeta.external !== true && (
          <PluginPanel
            plugin={activeMeta.id}
            meta={activeMeta}
            t={t}
            /*
             * 即时反馈的出口。账号列表在 `PluginPanel` 里，所以覆盖层也在那里；
             * 这一层目前没有别的订阅者，但**契约先立住**：谁拥有数据，谁负责通知，
             * 卡片不直接改父级的 props。
             */
            onAccountDisabled={() => {}}
            /*
             * 404 的「修复」：走宿主自愈（停 CPA → 重跑准备/换旧 DLL → 重启 CPA），
             * 不在这里另拼一条安装流程。
             */
            onChannelPluginMissing={repairChannel}
          />
        )}

        {/* 路由区：跟随当前渠道（每个渠道有各自的账号池） */}
        {!cpaUnavailable && activeMeta !== undefined && activeMeta.external !== true && (
          <RoutingSection t={t} />
        )}

        {/*
         * 最底部：显示偏好（侧栏入口开关，2026-10-20）。
         *
         * ⚠️ **只在插件页那一份面板里出现**（`showSidebarPref`）。侧栏那一页
         * 自己是同一个组件，但那一页把它关掉的后果是「你正站着的这一行消失了」——
         * 开关要放在能看见结果的地方（插件页），而不是放在结果里。
         */}
        {showSidebarPref && <SidebarPref t={t} />}
      </div>
    </div>
  )
}
