/**
 * 宿主的 HTTP 路由表 —— **声明式数据**，一行一条路由。
 *
 * 从 `index.ts` 搬出来：装配层不该同时装着一张 16 条路由的表。
 * 搬出来之后它还能被**判据**读（见 `tests/route-table.test.ts`）：path 唯一、方法合法、
 * 与 [README.md](README.md) 那张可读索引一致 —— 这三条原先都靠人眼。
 *
 * ⚠️ 路由 handler 只做三件事：**解码请求 → 调用例 → `json()`**。
 * 业务规则写进 `operations.ts`，装配写进 `index.ts`。
 *
 * ⚠️ **同一 path 只能注册一次**、方法只有 `GET`/`HEAD`/`POST` —— 违反任一条会让
 * 整个注册中断、所有路由都注册不上（见 `routes.ts` 的说明）。
 *
 * @module dsh-cpa-switch/route-table
 */

import { json } from './cpa.ts'
import {
  CHANNEL_IDS,
  CHANNELS,
  dailyCreditsUrlOf,
  channelOf,
  loginConsolePathOf,
  loginViaOf,
  nativeLoginKindOf,
  providerIdOf,
  quotaNoticeOf,
} from './channels/registry.ts'
import { CONFIG_VERSION } from './setup/index.ts'
import type { PluginConfig } from './config.ts'
import type { AdminKeyStore } from './credentials.ts'
import type { Operations } from './ops/index.ts'
import type { CpaRuntime } from './runtime.ts'
import type { RouteSpec } from './routes.ts'
import type { SetupSession } from './setup/index.ts'
import { readAccountIntent } from './state.ts'

/** `buildRoutes` 的依赖。 */
export interface RouteDeps {
  readonly ops: Operations
  readonly adminKey: AdminKeyStore
  readonly readConfig: () => PluginConfig
  readonly setup: SetupSession
  /** 「CPA 在不在跑」与「要它跑起来」都只经它，路由不直接碰进程。 */
  readonly runtime: CpaRuntime
}

/** 读请求体，失败当空对象（前端有时不带 body）。 */
async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json()
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 组装路由表。 */
export function buildRoutes(deps: RouteDeps): RouteSpec[] {
  const { ops, adminKey, readConfig, setup } = deps

  return [
    {
      /**
       * 环境准备。
       *
       * - `GET` —— 查托管目录里 CPA 和渠道插件装了没、缺什么（给引导页用）；
       * - `POST` —— 一键准备：下载 + 校验 + 解压 + 写配置。
       *
       * ⚠️ **GET 和 POST 必须在同一个条目里**（方法合并），不能写成两个同 path
       * 的条目：注册实现按 pathname 精确匹配，同一 path 注册第二次会**抛异常**，
       * 进而让整个注册中断、**所有路由都注册不上**。曾因此让插件完全不可用。
       *
       * POST 要下载约 40 MB、耗时实测 96 秒，所以同步跑完再返回；进度靠
       * `setup.running` / `setup.progress` 让前端轮询 `GET` 看到。
       */
      path: '/api/v1/cpa/setup',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method !== 'POST') {
          const inspection = setup.inspect()
          return json({
            running: setup.running,
            progress: setup.progress,
            ...inspection,
            /**
             * ⚠️ `inspect()` 自己带一个同名的 `ok`（表示「环境齐不齐」），
             * 所以在展开之后再显式写一次 —— 这个字段的语义是「这次查询成功了没」，
             * 与环境齐不齐是两件事。前端按 `missing` 数组判断缺什么。
             */
            ok: true,
          })
        }

        return json(await setup.run())
      },
    },
    {
      /**
       * 渠道插件的**版本查询与更新**。
       *
       * - `GET` —— 查「已装的 tag」与「上游最新的 tag」（打 GitHub，不碰 CPA）；
       * - `POST` —— 更新：停 CPA → 覆盖替换 → 报告。
       *
       * ⚠️ **与 `/setup` 分开是有意的**：查版本要打一次 GitHub API，而 `/setup`
       * 在面板挂载、进度轮询里被反复调用 —— 合在一起等于每次轮询都去问一次上游
       * （未认证限流 60 次/小时），既不礼貌也会让面板偶尔无故报错。
       *
       * ⚠️ **更新是覆盖替换、不是补缺件**：`/setup` 的 POST 永远不会重下已有的东西，
       * 这条会。它只由用户显式点击触发，从不自动跑。
       *
       * `?key=` 空着取默认来源（渠道插件）。CPA 本体**不在界面暴露**，但机制通用 ——
       * 见 `ops/plugin-update.ts` 的 `DEFAULT_KEY`。
       */
      path: '/api/v1/cpa/plugins-update',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'POST') {
          const body = await readBody(request)
          return json(await ops.pluginUpdate.update(typeof body.key === 'string' ? body.key : ''))
        }
        const url = new URL(request.url)
        return json(await ops.pluginUpdate.check(url.searchParams.get('key') ?? ''))
      },
    },
    {
      /**
       * 按渠道检查/更新上游插件（WorkBuddy / Trae / Loomy / MiniMax 各自独立的仓库）。
       *
       * - `GET`：读 CPA 插件清单拿已装版本，再查各自 GitHub latest；返回 entries[]；
       * - `POST {channels?}`：停 CPA 后只替换「有更新」的那几个 DLL（不清空 plugins/）。
       *
       * 与旧的 `/plugins-update`（旧合集包，上游已 404）分开：旧路径保留，面板改用本路径。
       */
      path: '/api/v1/cpa/channel-plugins-update',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'POST') {
          const body = await readBody(request)
          if (body.action === 'repair') return json(await ops.pluginUpdate.repairChannels())
          return json(await ops.pluginUpdate.updateChannels(body.channels))
        }
        return json(await ops.pluginUpdate.checkChannels())
      },
    },
    {
      /**
       * **显式取回本机 CPA 管理密钥**（面板「密钥」按钮点击才发）。
       *
       * 为什么开这条：首次自动安装的密钥是随机生成的，用户根本不知道自己机器的
       * 密钥是什么 —— 排查外部 CPA 实例、手动配控制台都要它。默认不摊在界面上
       * （它能改 CPA 全部配置，截图与日志会把它带出去），所以：只在**用户显式点击**
       * 时现读返回；宿主不缓存、不写日志；界面默认脱敏、再点一次即收起。
       */
      path: '/api/v1/cpa/admin-key/reveal',
      methods: ['POST'],
      handle: async () => {
        if (adminKey.value === '') {
          return json({ ok: false, error: 'no-admin-key' })
        }
        return json({ ok: true, key: adminKey.value, source: adminKey.source })
      },
    },
    {
      path: '/api/v1/cpa/status',
      methods: ['GET'],
      handle: async () => {
        const config = readConfig()
        /**
         * 走 {@link CpaRuntime.status} —— **只读探活，绝不起进程**。
         *
         * 面板挂载时 `/status` 与 `/accounts` 几乎同时到达，两者都要回答
         * 「CPA 在不在跑」。共用 `CpaProcess` 的探活记忆后只探一次，
         * 两条路径必然一致（不会出现状态条说「运行中」、列表报
         * `cpa-unavailable`），也不会白付一次 TCP 握手。
         *
         * ⚠️ 别在这里换 `ensure()`：那会在「只是想知道」的时候把 CPA 拉起来。
         * 记忆是短的（1.5 秒）且有显式失效点，所以不会把「刚停掉的 CPA」
         * 继续报成运行中。
         */
        const state = await deps.runtime.status()
        return json({
          /**
           * ⚠️ **`ok: true` 不是可选字段。** 浏览器半边的 `useResource` 用
           * `result.ok` 判成败（`transport.ts` 把响应体原样当 `ApiResult`）。
           * 缺了它 `result.ok` 是 `undefined` ⇒ 这条路由的数据在界面上**恒为空**，
           * 而宿主这边 HTTP 200、`runtime.status()` 也正常 —— 症状是
           * 「状态条与告警都不出现」，控制台与宿主日志都没有报错。
           *
           * ⚠️ 这条路由是**唯一**决定「画不画状态条」的，所以它一坏，挂在下面的
           * 提示块（端口被外部实例占用 / 配置代际不符）也跟着一起静默消失。
           * 判据：`tests/route-table.test.ts` 的「GET 路由的响应体都带 ok: true」。
           */
          ok: true,
          running: state.running,
          owned: state.owned,
          /**
           * 端口被插件以外的实例占用 —— 面板据此在状态条上报出来，
           * 而不是让用户对着「运行中」却全空的账号列表猜。
           */
          foreign: state.foreign,
          /** 上次启动失败的**具体原因**（配置代际被拒 / 端口被占 / 配置加载失败）。 */
          issue: state.issue,
          issueExpectedConfigVersion: state.issueExpectedConfigVersion,
          /**
           * 本插件生成配置时声明的代际。界面上要把话说具体（「它要 v8，你是 v7」）
           * 就得让这一侧知道插件写的是哪一代 —— 别让浏览器自己抄一个常量。
           */
          configVersion: CONFIG_VERSION,
          port: config.port,
          hasAdminKey: adminKey.value !== '',
          adminKeySource: adminKey.source,
          exePath: config.exePath,
          manageLifecycle: config.manageLifecycle,
          autoCheckinOnStart: config.autoCheckinOnStart,
          openControlPanel: config.openControlPanel,
        })
      },
    },
    {
      /**
       * 已装渠道列表与能力（面板的渠道页签读它）。
       *
       * ⚠️ **每项多一个派生字段 `providerId`**（2026-10-17）：渠道在模型选择器里的
       * **分组身份**是 `cpa-<渠道>`（见 `providerIdOf`），而分组身份是**已保存的
       * 模型选择**的一部分（行键 `providerId/modelId`）—— 少了它，浏览器半边只能
       * 自己抄一份映射（或拼 `cpa-` 前缀），抄错就是**静默**的「找不到这个渠道的模型」。
       * 所以从宿主这一份派生出去，别处不许再算一遍。
       *
       * ⚠️ 其余字段（`id` / `label` / `unit` / `capabilities`）与 `order` **一字不动**：
       * 这是**纯新增**字段，老客户端不看它也不受影响。
       */
      path: '/api/v1/cpa/plugins',
      methods: ['GET'],
      handle: async () => {
        /* 同上：DSH_CPA_SWITCH_DISABLED_CHANNELS 里的渠道不出现在面板页签里。 */
        const disabled = new Set(
          (process.env.DSH_CPA_SWITCH_DISABLED_CHANNELS ?? '')
            .split(',')
            .map((id) => id.trim())
            .filter((id) => id !== ''),
        )
        return json({
          ok: true,
          order: CHANNEL_IDS.filter((id) => !disabled.has(id)),
          plugins: CHANNELS.filter((channel) => !disabled.has(channel.id)).map((channel) => ({
            id: channel.id,
            label: channel.label,
            unit: channel.unit,
            capabilities: channel.capabilities,
            /** `providerIdOf` 是那份映射的唯一 home，**不在 route-table 里另写一份**。 */
            providerId: providerIdOf(channel.id),
            /**
             * 登录走哪条路（`cpa` / `gateway` / `none`）。
             *
             * ⚠️ 让浏览器半边**不必**按渠道名分叉就能选对流程：
             * 猜错的两种症状都是**静默**的 —— 打到 CPA 的 OAuth 会得到
             * `provider_not_found`，打到网关会得到 `ECONNREFUSED`。
             */
            loginVia: loginViaOf(channel.id),
            /** DSH 原生弹窗的登录流程；没有它才按 loginVia / 控制台处理。 */
            loginKind: nativeLoginKindOf(channel.id),
            /** 免费池没有余额可显示：返回稳定 id，面板按界面语言取机制说明。 */
            quotaNotice: quotaNoticeOf(channel.id),
            /**
             * 渠道级布尔开关的定义（面板按它画开关）。
             *
             * 只下发 **id**：文案归浏览器半边（`PluginPanel` 的 `SWITCH_TEXT`）——
             * 文案表要求每个键都在 `src/client/**` 里以字面量出现，把键名从宿主传过来
             * 会让「这条文案有没有引用」变成零信号。未知 id 在客户端**不渲染**。
             */
            switches: (channelOf(channel.id)?.switches ?? []).map((sw) => ({ id: sw.id })),
            /** 官方每日积分领取入口；面板渲染为外链，只负责跳转，不代领。 */
            dailyCreditsUrl: dailyCreditsUrlOf(channel.id),
            /**
             * 有它 = 「添加账号」去这个插件自己的控制台页面（新渠道各有各的登录方式：
             * 开发商 OAuth、密码/SMS、人机验证……，通用的 CPA auth-url 流程不通用）。
             * 前端拿它 window.open 新标签。
             */
            loginConsoleUrl: (() => {
              const p = loginConsolePathOf(channel.id)
              return p === undefined
                ? undefined
                : `http://127.0.0.1:${String(readConfig().port)}${p}`
            })(),
          })),
          /* 另外 7 个渠道插件：没有 dsh-cpa-switch 的 ChannelSpec（各自接口不同），
             先以「控制台页签」形式挂进面板：点开就是它们自己的 console。 */
        })
      },
    },
    {
      /**
       * 某渠道的账号列表 + 余额。
       *
       * `?fresh=1` 绕过宿主侧的读缓存（用户点了「刷新」）。没有它，刷新会命中
       * 几秒内刚写过的缓存，表现为「点了没反应」。
       */
      path: '/api/v1/cpa/accounts',
      methods: ['GET'],
      handle: async (request) => {
        const url = new URL(request.url)
        const plugin = url.searchParams.get('plugin') ?? 'workbuddy'
        const fresh = url.searchParams.get('fresh') === '1'
        return json(await ops.accounts.list(plugin, fresh))
      },
    },
    {
      path: '/api/v1/cpa/models',
      methods: ['GET'],
      handle: async (request) => {
        const url = new URL(request.url)
        return json(await ops.accounts.models(url.searchParams.get('plugin') ?? 'workbuddy'))
      },
    },
    {
      path: '/api/v1/cpa/school',
      methods: ['GET'],
      handle: async () => json(await ops.accounts.school()),
    },
    {
      path: '/api/v1/cpa/routing',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'GET') return json(await ops.scheduling.getRouting())
        const body = await readBody(request)
        return json(await ops.scheduling.setRouting(String(body.strategy ?? '')))
      },
    },
    {
      /**
       * 把所有渠道的 `scheduler_mode` 归一到 `off`。
       *
       * 这是「账号优先级生效」的前置条件：插件处于 `credits` 模式时自己按剩余
       * 额度选号，会把 `priority` 完全架空。
       */
      path: '/api/v1/cpa/scheduler-mode',
      methods: ['POST'],
      handle: async () => json(await ops.scheduling.normalizeSchedulerMode()),
    },
    {
      /**
       * 添加账号（OAuth 登录）。
       *
       * - `GET ?plugin=<渠道>` —— 起一次登录，返回 `{state, url}`；
       * - `GET ?state=<state>` —— 查进度（`wait` / 完成 / 过期）；
       * - `POST {state}` —— 取消。
       *
       * ⚠️ 取消**不能用 DELETE**：`ConnectionFetchMethod` 只有 `GET` / `HEAD` /
       * `POST` 三档，注册一个 DELETE 会**抛异常**，进而让整个注册中断、
       * 所有路由都注册不上。曾因此让插件完全不可用。
       *
       * 前端拿到 `url` 后引导用户在浏览器完成授权即可 —— **不需要用户手动
       * 粘贴回调 URL**（本机模式下 CPA 自己收回调并保存凭据）。
       */
      path: '/api/v1/cpa/auth',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'POST') {
          const body = await readBody(request)
          const action = typeof body.action === 'string' ? body.action : 'cancel'
          if (action === 'loomy-send-code') return json(await ops.login.loomySendCode(body.phone))
          if (action === 'loomy-password')
            return json(await ops.login.loomyPassword(body.phone, body.password))
          if (action === 'loomy-sms-login')
            return json(await ops.login.loomySms(body.flowId, body.code))
          return json(
            await ops.oauth.cancel(
              typeof body.state === 'string' ? body.state : '',
              typeof body.plugin === 'string' ? body.plugin : undefined,
            ),
          )
        }
        const url = new URL(request.url)
        const state = url.searchParams.get('state')
        if (state !== null) {
          return json(await ops.oauth.status(state, url.searchParams.get('plugin') ?? undefined))
        }
        return json(await ops.oauth.start(url.searchParams.get('plugin') ?? ''))
      },
    },
    {
      path: '/api/v1/cpa/priority',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        const url = new URL(request.url)
        const plugin = url.searchParams.get('plugin') ?? 'workbuddy'
        if (request.method === 'GET') return json(await ops.enable.getPriority(plugin))
        const body = await readBody(request)
        return json(await ops.enable.setPriority(plugin, body.order))
      },
    },
    {
      path: '/api/v1/cpa/action',
      methods: ['POST'],
      handle: async (request) => {
        const body = await readBody(request)
        return json(
          await ops.actions.run(
            String(body.plugin ?? ''),
            String(body.kind ?? ''),
            typeof body.authIndex === 'string' ? body.authIndex : undefined,
          ),
        )
      },
    },
    {
      /**
       * 启用 / 禁用账号。
       *
       * body: `{plugin, authIndex, enabled}`。这是「只有一个账号消耗积分」的
       * 可靠手段（禁用 = 根本不参与调度）。
       */
      path: '/api/v1/cpa/account-enabled',
      methods: ['POST'],
      handle: async (request) => {
        const body = await readBody(request)
        return json(
          await ops.enable.setEnabled(
            String(body.plugin ?? ''),
            body.authIndex,
            body.enabled === true,
          ),
        )
      },
    },
    {
      /**
       * 「选择」账号：启用它，并禁用**同一渠道**的其余所有账号。
       *
       * 一次调用把整个渠道收敛到单账号 —— 用户不必逐个点禁用。
       */
      path: '/api/v1/cpa/account-select',
      methods: ['POST'],
      handle: async (request) => {
        const body = await readBody(request)
        return json(await ops.enable.select(String(body.plugin ?? ''), body.authIndex))
      },
    },
    {
      /**
       * 读 / 重新应用「用户上次的账号选择」。
       *
       * - `GET` —— 返回记录下来的意图（给界面展示「记住的是哪些」）；
       * - `POST` —— 立即按意图恢复一次（正常情况下启动时已自动做过）。
       */
      path: '/api/v1/cpa/account-intent',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'POST') return json(await ops.enable.restoreIntent())
        const intent = readAccountIntent()
        return json({
          ok: true,
          enabled: intent.enabled ?? {},
          updatedAt: (intent as { updatedAt?: unknown }).updatedAt,
        })
      },
    },
    {
      /**
       * **删除**一个账号的凭据（不可逆）。
       *
       * body: `{plugin, authIndex}`。
       *
       * ⚠️ 与 `/account-enabled` 是**两件事**：那条只把号从调度里拿掉
       * （文件还在，改回来就恢复），这条**删文件** —— 拿回来必须重新授权。
       * 所以界面上它带着二次确认，且只在该号确实没救时出现。
       *
       * ⚠️ 判据（定位 / 回读确认 / 清意图）全在 `ops/remove.ts`，
       * 这里只解码请求。
       */
      path: '/api/v1/cpa/account-remove',
      methods: ['POST'],
      handle: async (request) => {
        const body = await readBody(request)
        return json(await ops.remove.remove(String(body.plugin ?? ''), body.authIndex))
      },
    },
    {
      /**
       * 把**被上游重新启用**的用户禁用号禁回去（`GET ?plugin=` 只探不写，`POST` 执行恢复）。
       *
       * 为什么需要 POST 那一条：渠道插件自带的额度生命周期（`lifecycle_auto`，默认开）会在
       * 09:00 / 21:00 的定时任务之后，把「CN 号 + 被禁用 + 额度未耗尽」的号写回
       * `disabled: false` —— 它分不清这个禁用是用户点的还是它自己因耗尽禁的。
       * 用户看到的是「我没动它，号全亮起来了」，「设为唯一」按钮整排消失。
       *
       * 为什么还要一条 GET：面板需要**便宜的看门狗**（每分钟问一次「有没有漂移」）。
       * 这条只读本地 `auth-files`，**不碰上游计费接口**；而能发现漂移的另一条读
       * （`/accounts`）会连带取一遍余额 —— 拿它做分钟级轮询等于拿限流换体验。
       *
       * ⚠️ **只往禁用方向、只对意图里记过禁用的号**（判定见 `intent-drift.ts`）：
       * 反向会把上游因额度耗尽禁掉的号重新启用，那是**上游的判断**，不是用户的选择。
       *
       * ⚠️ 发现漂移的那条读（`/accounts` 的 `intentDrift`）**只报告不动手** ——
       * 写只发生在 POST 这一条上。
       */
      path: '/api/v1/cpa/account-drift',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'GET') {
          const url = new URL(request.url)
          return json(await ops.enable.driftOf(url.searchParams.get('plugin') ?? 'workbuddy'))
        }
        const body = await readBody(request)
        return json(await ops.enable.restoreDisabled(String(body.plugin ?? '')))
      },
    },
    {
      /**
       * 某渠道的**候选行**：不隐藏的话会被推送的那些行（面板勾选清单读它）。
       *
       * ⚠️ **与 `/models` 是两件事**，别看名字像就合并：
       * - `/models`（渠道插件的模型目录）= **渠道自己的**名字（`glm-5.2`），
       *   用来展示「这个渠道有哪些模型」；
       * - 本路由 = **推送侧的行** —— 勾选**必须**用这份，否则勾了完全没用，
       *   且零报错（2026-10-13 实踩：目录 20 个名字 vs 推送 9 行，一个都对不上）。
       *
       * ⚠️ 每行的 `label` 是**展示名**（`glm-5.3`，与推给选择器的
       * `name` 同源，渠道由分组标题承载），**不是渠道名** ——
       * 给渠道名的话弹窗里几十行全长一样（2026-10-14 实踩）。
       */
      path: '/api/v1/cpa/model-rows',
      methods: ['GET'],
      handle: async (request) => {
        const url = new URL(request.url)
        return json(ops.modelVisibility.rows(url.searchParams.get('plugin')))
      },
    },
    {
      /**
       * 模型可见性：哪些模型出现在 **DSH 的模型选择器**里
       * （`GET` 读被隐藏的、`POST` 改某个渠道的隐藏列表）。
       *
       * body: `{channel, names: string[]}` —— `names` 是**要隐藏的**模型
       * （面板提交的是行裸名，宿主仍规范化一次作双保险）。
       *
       * ⚠️ 它**不改 CPA 的账号状态**，但会**重推一次模型清单** ——
       * 不重推的话用户勾完要等下一次目录变化才生效（可能几小时）。
       */
      path: '/api/v1/cpa/model-visibility',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'GET') return json(ops.modelVisibility.get())
        const body = await readBody(request)
        return json(ops.modelVisibility.set(body.channel, body.names))
      },
    },
    {
      /**
       * 模型健康探测：**用户点这个模型，会不会白跑一次**。
       *
       * - `GET ?plugin=` —— 只回「这个渠道能探哪些模型」，**不发任何请求**；
       * - `POST {plugin}` —— 真跑一轮，逐个模型发一句 `hi`，看回的是不是空壳。
       *
       * ⚠️ **它会发真实推理请求、消耗额度**，所以必须是显式 `POST`：
       * 把探测挂在 `GET` 上（或挂到某次刷新里）等于每次打开面板都烧一遍额度。
       *
       * ⚠️ 判据是「**什么都没有产出**」而不是「正文为空」：带思考链的模型
       * （`wb/step-5-preview`）正经回复也可能正文为空，那种必须算健康。
       * 判定只有一处：`src/health-probe.ts` 的 `emptyCompletionOf`（有判据）。
       */
      path: '/api/v1/cpa/model-health',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'GET') {
          const url = new URL(request.url)
          return json(ops.modelHealth.candidates(url.searchParams.get('plugin')))
        }
        const body = await readBody(request)
        return json(await ops.modelHealth.probe(body.plugin))
      },
    },
    {
      /**
       * 显示偏好：侧栏入口显示不显示。
       *
       * body: `{sidebarEntry: boolean}`；`GET` 读、`POST` 写。
       *
       * ⚠️ 它**不碰 CPA**（不唤醒进程、不改账号），所以不走 `requireRunning`
       * 那套前置 —— 开关该在 CPA 没跑的时候也能改。
       */
      path: '/api/v1/cpa/panel-prefs',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (request.method === 'GET') return json(ops.prefs.get())
        const body = await readBody(request)
        return json(ops.prefs.setSidebarEntry(body.sidebarEntry))
      },
    },
    {
      path: '/api/v1/cpa/auto-checkin',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        const url = new URL(request.url)
        const plugin = url.searchParams.get('plugin') ?? 'workbuddy'
        if (request.method === 'GET') return json(await ops.scheduling.getAutoCheckin(plugin))
        const body = await readBody(request)
        return json(await ops.scheduling.setAutoCheckin(plugin, body.enabled === true))
      },
    },
    {
      /**
       * 渠道级布尔开关（如 Loomy 的「用完每日积分即停」）。
       *
       * 面板通常**不用读** —— 值随 `/accounts` 一起回来；这条给独立诊断与
       * 直接兜底用。写路径与自动签到同形：写完回读、以回读值回复。
       */
      path: '/api/v1/cpa/channel-switch',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        const url = new URL(request.url)
        const plugin = url.searchParams.get('plugin') ?? ''
        const id = url.searchParams.get('id') ?? ''
        if (request.method === 'GET') return json(await ops.scheduling.getSwitch(plugin, id))
        const body = await readBody(request)
        return json(
          await ops.scheduling.setSwitch(
            plugin,
            typeof body.id === 'string' ? body.id : id,
            body.enabled === true,
          ),
        )
      },
    },
    {
      path: '/api/v1/cpa/start',
      methods: ['POST'],
      handle: async () => {
        const state = await deps.runtime.ensure()
        return json({
          ok: state.running,
          owned: state.owned,
          reason: state.reason,
          /** 起不来的**具体原因**；认不出时为 `undefined`（界面退回只说超时）。 */
          issue: state.issue,
        })
      },
    },
  ]
}
