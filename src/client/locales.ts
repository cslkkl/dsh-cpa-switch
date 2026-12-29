/**
 * 浏览器半端的文案字典。
 *
 * 两条形状规则，缺一条英文界面就会露出中文：
 *
 * 1. **占位符用 `{名字}`，标点写在字符串里。** 界面上不拼 `'：' +`、
 *    `'（' +` —— 那是中文标点，英文下就成了 `Current strategy：Round robin`。
 *    需要分隔就用 `:`（两边都认的半角冒号）或干脆换个排版。
 * 2. **没有 Emoji。** 警告三角、箭头这类一律用官方 icon 组件
 *    （`IconWarningOutlineRegular` 等），由调用方放进 `icon` / 文案槽位。
 *    Emoji 在不同系统上是不同的字形，且在 13px 下糊成一团。
 *
 * 用 `as const` 保留字面量类型 —— {@link LocaleKey} 由中文表推导，
 * 英文表用 `Record<LocaleKey, string>` 约束，**漏一条编译就报错**
 * （原 JS 版漏一条只在界面上显示 `undefined`）。
 *
 * @module dsh-cpa-switch/client/locales
 */

/** 中文文案（键的权威来源）。 */
export const zh = {
  /**
   * ⚠️ 七个**已删除**的键（2026-10-05，边界重构 P6d）：`disableThis` / `selected` /
   * `selectedHint` / `setupFailed` / `noAccounts` / `noCredits` / `remainUnknown`。
   *
   * 它们**没有任何引用**，是历次界面改版的遗留 —— 留着只会让人以为
   * 「界面上应该有这句话」，改文案时白改一遍：
   *
   * - `selected` / `selectedHint`：「使用中」标签已被**选中绿环**取代（开关即选择）；
   * - `disableThis`：开关文案固定用 `enableThis` + `enableHint` / `disableHint`；
   * - `setupFailed`：被带原因的 `setupFailedWith` 取代；
   * - `noAccounts`：空列表时**照样渲染添加卡片**，不需要空态文案；
   * - `noCredits` / `remainUnknown`：余量未知由卡片用 `remain` + `?` 表达。
   *
   * 别因为「键少了不对称」把任何一个加回来 —— 判据 `tests/locales.test.ts`
   * 钉住「**每个键都必须有引用**」，加了无引用的键那条就红。
   */
  /**
   * 面板名 —— **真源是 `locale/zh.json` 的 `meta.title`**，这里是它的副本。
   *
   * 侧栏那一行、插件页卡片摘要、页签的无障碍名都显示它，所以必须与插件列表里
   * 那个名字同一个词 —— 否则同一件东西在界面上有两个名字（2026-10-19 维护者指出：
   * 侧栏曾显示「CPA 面板」、插件列表里叫「CPA 切换器」）。
   *
   * ⚠️ 为什么不直接 `import` 那个 JSON：分层规则 `client-no-host` 只放行
   * `../contracts/`，而浏览器包也不该跨目录取文件。所以这里是**手抄的副本**，
   * 由 `tests/locales.test.ts` 钉住两者逐字相等 —— 与 `cordis.patch.yml` 那五行
   * 骨架同一个口径（YAML 无法 import TS，就用判据钉）。
   */
  tab: 'CPA 切换器',
  /**
   * 中央面板页那一行返回按钮（侧栏行点开后的落点，2026-10-19）。
   *
   * 与 `plugins.bundle.config` 那份面板是同一个 `<Panel>`，只是外面多一层
   * 页面外壳 —— 那个外壳在中央列里没有别的回对话入口，所以这行返回是必需的。
   */
  back: '返回',
  /**
   * 面板最底部那个开关（2026-10-20）：侧栏那一行显示不显示。
   *
   * 文案口径：**标题只说「是什么」，描述只说「关掉之后什么样」**。
   * 不写「点击以…」（开关自己会说话），也不解释实现（用户不需要知道它落在哪个文件）。
   */
  sidebarEntry: '侧栏入口',
  /**
   * ⚠️ 提示必须**说出它落在哪里**（2026-11-13 收短）：一句话说完「在哪」与
   * 「关掉之后从哪进」，不解释实现、不描述宿主控件的位置。
   *
   * ⚠️ **不写「左侧栏顶部 / 底部」**：那一列在折叠态与展开态下的位置随宿主版本
   * 变，写死了迟早错。「插件图标」是用户看得见的东西，说到这一层就够。
   */
  sidebarEntryHint: '在左侧栏的插件图标里显示入口',

  stopped: '未运行',
  /**
   * 状态条那一句：`<状态> · 127.0.0.1:<端口>`。
   *
   * 分隔符与 `127.0.0.1:` 都写在文案里，不在代码里拼 —— 与 `colon` 同一个理由
   * （界面上拼标点，英文下就成了中文标点混排）。
   *
   * ⚠️ 曾经有一个单独的 `running: '运行中'` 键，**已删除**：状态条文案改成带端口
   * 的整句之后它就没有引用了（`stopped` 留着 —— `report.tsx` 的
   * `cpa-unavailable` 还映射到它）。别因为「与 `stopped` 不对称」把它加回来。
   */
  statusRunning: '运行中 · 127.0.0.1:{port}',
  statusStopped: '未运行 · 127.0.0.1:{port}',
  /**
   * 端口被**别人**占着。用 `warning` 而不是 `error`：确实有东西在监听，
   * 只是那个东西不是本插件的 —— 说成「坏了」是误报。
   */
  statusForeign: '端口被其他 CPA 占用 · 127.0.0.1:{port}',
  /** 提示块主句。状态条已经说了「被谁占」，这里说「那意味着什么」。 */
  foreignNotice: '这个实例不是本插件启动的',
  foreignNoticeHint:
    '插件停不掉它，也用不上它的管理密钥，所以下面的账号列表可能读不出来。要用它，就在插件设置里把 exePath 指过去并填上它的管理密钥；要用插件自带的那份，先停掉它。',
  /**
   * 起不来的三种具体原因（宿主从子进程输出里认出来）。
   *
   * 从前只有一句「未运行」，用户分不出是配置错了还是端口被占了 ——
   * 两者的处置完全不同，所以分成三条独立文案。
   */
  issueVersionRejected: 'CPA 因配置代际不符拒绝启动',
  issueVersionRejectedHint:
    '这份 CPA 要求配置代际 v{expected}，插件生成的是 v{actual}。两者不同代，CPA 会直接拒绝启动。',
  /** 两个数字缺一个时的退路：不提数字，也不编一个。 */
  issueVersionRejectedHintBare: '这份 CPA 与插件生成的配置代际不同，它会直接拒绝启动。',
  issueConfigLoad: 'CPA 因配置错误拒绝启动',
  issueConfigLoadHint:
    '它的配置加载失败了。删掉托管目录里的 config.yaml，再点「一键准备环境」，插件会重新生成一份。',
  issuePortInUse: 'CPA 起不来：端口已被占用',
  issuePortInUseHint: '127.0.0.1:{port} 上已经有别的服务在监听，CPA 绑不上它。',
  /**
   * 装**之前**就能判出来的代际不符（判据见 `src/setup/download.ts` 的
   * `detectConfigVersionMismatch`）。提前说的意义：用户不必先撞上「起不来」。
   */
  setupVersionMismatch:
    '配置代际不符：这份 CPA 要求 v{expected}，而将要加载的配置是 v{actual}，它会拒绝启动。',
  start: '启动',
  noAdminKey: '未配置管理密钥',
  adminKeyShow: '密钥',
  adminKeyHide: '收起密钥',
  adminKeyCopy: '复制',
  adminKeyUnavailable: '取不到密钥',
  adminKeyHint:
    '本机 CPA 的管理密钥（它能改 CPA 的全部配置）。仅在需要时查看，不要截图或发给陌生人。',
  console: '打开 CPA 控制台',
  consoleHint: 'CPA 自带的管理控制台（加账号、改供应商等高级操作在这里）',
  refresh: '刷新',
  checkin: '签到',
  checkinAll: '全部签到',
  tasksAll: '全部任务',
  tasks: '任务',
  disabled: '已禁用',
  /**
   * 这个号的凭据被上游判死，只有重新授权才能恢复。
   *
   * 措辞刻意说「需要」而不是「已失效」：账号本身没被封、额度也没丢
   * （token 的 `exp` 往往还有几周），失效的只是**那一份会话**。
   * 说「账号失效」会让用户以为余额没了。
   */
  needsRelogin: '需重新登录',
  /** 卡片标签：登录态还剩几天（只有上游给了来源的渠道才出现）。 */
  sessionDays: '登录态剩 {days} 天',
  sessionDaysHint: '距离凭据过期、需要重新登录还有几天（按上游给的到期时间换算）',
  /**
   * 标签行那一排里放不下时的完整解释（`title`）。
   *
   * ⚠️ **必须说清「要做什么」**：用户看到「需重新登录」的第一反应是
   * 「在哪登」—— 所以直接指到「添加账号」那个入口。
   */
  needsReloginHint:
    '这个账号的登录会话已被上游判定失效，签到和任务都不会生效。点这张卡片下方的「重新登录」重新授权一次，余额不会丢。',
  /**
   * 单卡上的重登按钮。
   *
   * ⚠️ 与工具栏的「添加账号」是**两条不同的路**（那条是加一个新号）：
   * 这条只重新授权**这一个**已存在的号，文件名按 uid 覆盖，不会多出一个号。
   */
  relogin: '重新登录',
  /**
   * 删除账号（不可逆）。
   *
   * ⚠️ 按钮文案**不带**「彻底」「永久」这类形容词 —— 那读起来像营销辞令；
   * 真正要说清的话在确认弹窗里（见 {@link removeConfirmHint}）。
   */
  remove: '删除',
  /**
   * 删除确认弹窗的标题。
   *
   * ⚠️ 带账号名（`{name}`）：这个动作不可逆，用户必须能核对自己点的是哪一个。
   * 泛泛一句「确定删除吗」在最需要具体信息的那一刻什么都没说。
   */
  removeConfirmTitle: '删除账号「{name}」？',
  /**
   * 删除确认弹窗的正文。
   *
   * ⚠️ **必须同时说清三件事**：删的是什么（凭据文件）、后果（要重新登录一次、
   * 余额不受影响）、以及**替代方案**（只想让它不参与调度的话用「禁用」）。
   * 只说「不可撤销」是**不完整**的 —— 用户不知道还有别的选择，
   * 于是会拿一个不可逆的动作去解决一个可逆的问题。
   *
   * ⚠️ **两句就够**（2026-10-26 维护者：「这里的文字也啰嗦了」）：原来是一长句
   * 加一个从句，三件事被「才能拿回来」「的话」「即可」这些填充词拖长。
   * 三件事一件都没少，只是每件只给一个短句 —— 逐字比对的判据见
   * `tests/locales.test.ts`（三件事的关键词必须都在）。
   */
  removeConfirmHint:
    '删掉它的凭据文件，余额不受影响，之后要重新登录一次。只想暂停调度，用卡片上的开关禁用即可。',
  removeConfirmAction: '确认删除',
  /** 删除成功后的提示（带账号名，让用户核对删的是哪一个）。 */
  removed: '已删除「{name}」',
  /**
   * ⚠️ 曾经有个 `enabled: '已启用'` 键，**已删除**（2026-10-05）：
   * 它唯一的用途是账号卡右上角开关旁边那行「已启用」文字，而那行文字
   * 已被删掉（开关本身就是最直接的信号，写出来是重复）。
   * 别因为「键少了对称」就把它加回来 —— 那会让那行文字复活。
   */
  enable: '启用',
  disable: '禁用',
  enableThis: '启用这个账号',
  enableHint: '启用后它才会参与请求调度（启用不代表现在可用，被限流时照样会失败）',
  disableHint: '禁用后它完全不参与调度',
  select: '设为唯一',
  selectHint: '只用这个账号，同渠道其余自动禁用',
  /**
   * 上游把用户禁用的号重新启用之后，面板按用户的选择恢复一句。
   *
   * ⚠️ **不写「上游定时任务」**：撤销可能来自 09:00 / 21:00 的定时任务、
   * 上游的强制刷新、或别处对凭据的操作 —— 我们只知道「它变成了启用」，
   * 不知道是谁干的。报一个我们并不知道的原因，就是把猜测说成事实。
   */
  driftRestored: '恢复你禁用的 {count} 个账号',
  addAccount: '添加账号',
  startLogin: '开始登录',
  cancel: '取消',
  /**
   * 空渠道的说明。⚠️ 只在**读成功且确实是 0 个账号**时出现 ——
   * 读失败时不许说这两句（我们并不知道），判定见 `empty-hint.ts`。
   */
  emptyNoAccounts: '这个渠道还没有账号',
  emptyNoAccountsHint: '点下面的「{action}」，在浏览器里完成登录即可',
  emptyNoAccountsHintNative: '点下面的「{action}」，在弹出的登录框里完成登录即可',
  loginIntro: '点「开始登录」会打开授权页，在浏览器里完成登录即可，不用手动复制链接。',
  loginHint: '已打开授权页。若没自动打开，用这个链接：',
  loginWaiting: '等待授权完成…（完成后会自动刷新）',
  loginFailed: '起登录失败',
  setupTitle: '还没准备好运行环境',
  setupIntro: '本插件不含 CPA 本体和渠道插件。点下面的按钮会自动下载、校验并解压，大约 40 MB。',
  setupMissing: '缺少',
  setupCpa: 'CPA 本体',
  setupPlugins: '渠道插件',
  setupConfig: '配置文件',
  setupRun: '一键准备环境',
  setupRefresh: '重新检测',
  setupWorking: '正在下载并解压…',
  setupStepQuery: '正在查询最新版本',
  setupStepDownload: '正在下载',
  setupStepProgress: '正在下载',
  setupStepVerify: '正在校验完整性',
  setupStepExtract: '正在解压',
  setupNote: '不会覆盖你自己装的 CPA。想用它，就在插件设置里把 exePath 指过去。',
  /**
   * 渠道插件版本那一行。
   *
   * ⚠️ 三句**互不替代**，因为三种事实不同：
   * `pluginUpdateCurrent` = 知道装的是哪版且与上游相同；
   * `pluginUpdateAvailable` = 知道差多少（显示两个号，谁新谁旧由人看）；
   * `pluginUpdateUnknown` = **磁盘上没有安装记录**（老机器升上来的就是这样）——
   * 「不知道」不许说成「有新版」，也不许说成「已是最新」。
   */
  pluginUpdateCurrent: '渠道插件 {tag} 已是最新',
  pluginUpdateAvailable: '渠道插件 {installed} → {latest}',
  pluginUpdateUnknown: '渠道插件已装版本未知（本版未记录）· 上游当前 {latest}',
  pluginUpdateCheckFailedWith: '查不到上游版本：{reason}',
  /**
   * ⚠️ 查不到上游、但本地有离线归档 —— 与上面那句**不是一回事**：
   * 这条路装得动（装的是归档里的 {tag}，不是新版），所以给「更新」按钮。
   * 说成「查不到」就会把它藏起来，而用户对着一个明明能自救的界面只会反复重试。
   */
  pluginUpdateOfflineAvailable:
    '查不到上游版本：{reason}。本地有离线归档 {tag}，可重装该版本（不是新版）',
  pluginUpdateRun: '更新渠道插件',
  /**
   * ⚠️ **是「重试」不是「重新检测」**：后者是提示块上那个按钮的词，它重读的是
   * `/status` + `/setup`；这里重查的是上游版本。两者会在同一屏出现，
   * 同名不同义用户没法分辨（2026-10-12 实机截图）。
   */
  pluginUpdateRetry: '重试',
  pluginUpdateDone: '渠道插件已更新到 {tag}',
  pluginUpdateDoneStopped: '渠道插件已更新到 {tag}。CPA 已停止，需要时手动重新启动',
  /**
   * ⚠️ **离线兜底专用**，与上面两句不是一回事：上游查不到时用的是
   * `runtime/offline/` 里的归档，装上去的是**已知的旧版本**。
   * 说成「已更新到 {tag}」会让用户以为上游还活着。
   */
  pluginUpdateDoneOffline: '上游不可达，已从本地离线归档重装 {tag}（不是新版）',
  pluginUpdateDoneOfflineStopped:
    '上游不可达，已从本地离线归档重装 {tag}（不是新版）。CPA 已停止，需要时手动重新启动',
  pluginUpdateRunFailed: '更新失败，已还原到上一版',
  channelPluginsCurrent: '渠道插件已是最新（{detail}）',
  channelPluginsAvailable: '渠道插件可更新（{detail}）',
  channelPluginsCheckFailed: '渠道插件更新检查失败：{detail}',
  channelPluginsEntryUpdate: '{label} {installed} → {latest}',
  channelPluginsEntryUnknown: '{label} 已装版本未知 · 上游 {latest}',
  channelPluginsEntryCurrent: '{label} {tag}',
  channelPluginsEntryFailed: '{label} 查不到上游版本：{reason}',
  channelPluginsUnavailable: '{label} 无可用上游更新源',
  channelPluginsRunDone: '渠道插件已更新到 {tags}',
  channelPluginsRunDoneStopped: '渠道插件已更新到 {tags}。CPA 已停止，需要时手动重新启动',
  channelPluginsRunPartial: '部分渠道插件更新失败：{detail}',
  channelPluginsRepairPartial: '部分渠道插件没修好：{detail}',
  channelPluginsBundledTag: '（内置版本）',
  channelPluginsRunFailed: '渠道插件更新失败：{reason}',
  exhausted: '已耗尽',
  remain: '可用',
  used: '已用',
  /** 双池渠道（Loomy）的第二格：上游给的是「今日已从每日池扣掉」，不是累计已用。 */
  usedDaily: '每日已用',
  /** trae 的 `credits_pool_unlimited` —— 无限量时剩余数没有意义，标签也跟着换。 */
  unlimited: '剩余',
  totalRemain: '剩余',
  totalUsed: '已用',
  /** 额度池。单位并进这一格显示（`13,683 积分`），所以不再有独立的「单位」格。 */
  totalPool: '额度池',
  /** 双池渠道（Loomy）的汇总格：上游不给「已用 / 额度池」，这两格改显示两个池。 */
  totalPermanent: '永久积分',
  totalDaily: '每日积分',
  autoCheckin: '自动签到',
  autoCheckinHint: '开启后由对应渠道插件按自己的时间表自动签到',
  /** 渠道级布尔开关：Loomy 的「用完每日积分即停」。 */
  dailyOnly: '用完每日积分即停',
  dailyOnlyHint:
    '开启后：当日积分用完就拦住付费模型的请求，不去动一次性的永久积分（免费模型照常放行）',
  checkinMechanismWorkbuddy:
    '签到：默认每天 09:00（本机时区）±3 小时随机错开；CN 每号 +100 积分，国际站 Free 25 / Pro 50 / Pro+ 100 / Ultra 200。套餐额度按周期重置，额外积分包按各自到期日失效。',
  checkinMechanismTrae:
    'Trae 由 omc-trae-oauth 插件提供（Trae CN 的 v5 通道）：余额来自其配额接口（剩余 / 总额 / 已用），模型走 CPA 的 auth-files。本插件不提供签到与自动签到，请在 Trae 官方客户端或网页签到。',
  checkinMechanismLoomy:
    '签到：默认每天 00:10 后自动签到，领取当日每日额度（每天发放、先扣这里、用不完不结转，约 00:05 清零）。每日额度按上游账号的注册政策分档：较早注册的号 5000/天，2026 年 12 月 11 日之后注册的新号 2000/天。\n永久积分 = 初始永久（同样按注册政策分档：老号 5000、12 月 11 日后的新号 2000）+ 新手任务 10000 + 邀请码双方各 5000（每号限填一次），不清零、不过期、用完即止；当日池用完才扣永久积分；当前 prefer_daily 开启时，每日额度用完的号暂停到次日。\n`days_left` 是短信登录会话剩余（14 天硬过期），与积分无关；存了密码的账号自动续期。',
  checkinMechanismMinimax:
    '签到：默认每天北京时间 00:00 自动签到，+400 积分/天（免费积分），按批次 30 天有效；无手动签到、不参与启动补签。DeepSeek-Flash 即 DeepSeek-Flash-1214（DeepSeek V4.1 Flash 1214）。',
  loading: '读取中…',
  refreshing: '刷新中…',
  loadFailed: '读取失败',
  loadFailedWith: '读取失败：{reason}',
  cannotConnect: '无法连接',
  /**
   * 渠道插件未就绪（CPA 回 404）—— 这不是「读取失败」，是**能修好的环境缺件**。
   *
   * 文案只说事实 + 给动作：为什么 404 是猜不出来的（插件没装 / 没启用 / 版本旧），
   * 所以不写「插件坏了」，写「这个渠道的插件没就绪」，并把修复按钮摆在旁边。
   */
  channelPluginMissing: '这个渠道的插件还没就绪（CPA 找不到该渠道的接口）',
  channelPluginMissingHint:
    '通常是渠道插件没装好、没启用，或版本太旧。点「修复」会重新准备环境并启动 CPA，修好后刷新页面即可。',
  cpaCoreTooOld: '本机 CPA 本体版本过旧，加载不了这个渠道的插件（插件文件已就位）',
  cpaCoreTooOldHint:
    '不是渠道插件没装好 —— 是 CPA 本体太旧认不了它。点「修复」会自动重装 / 升级 CPA 本体并重启 CPA，修好后刷新页面即可。',
  channelPluginFix: '修复',
  /**
   * 汇总三格在**额度读不到**时的那两句话。
   *
   * ⚠️ **不说原因** —— 我们并不知道为什么（网络 / 凭据 / 上游抖动都可能），
   * 编一个就是在把猜测当事实。判定与「什么时候不许说」见 `summary-hint.ts`。
   *
   * ⚠️ 「部分读不到」与「全部读不到」是**两句不同的话**：前者要提醒
   * 上面的合计**不含**那几个号（否则那个偏小的数是假数）。
   */
  creditsUnreadable: '额度读不到',
  creditsUnreadableHint: '点工具栏的「{action}」重试；若一直如此，去 CPA 里看该渠道的账号状态',
  creditsPartlyUnreadable: '有 {count} 个账号的额度读不到',
  creditsPartlyUnreadableHint: '上面的合计不含它们；点「{action}」可重试',
  /**
   * 「模型」入口（工具栏按钮 + 弹窗）：勾选哪些模型出现在 **DSH 的模型选择器**里
   * （2026-10-13）。
   *
   * ⚠️ `modelsHint` 是本功能**唯一会造成误解**的地方：用户会以为「不勾 = 把模型删了 /
   * 不能用了」，其实只是不在选择器里出现 —— 模型在 CPA 那边照常在、接口也照常能调。
   *
   * 两句分工（2026-10-26 维护者定案：原来的单句「又长又没说出好处」）：
   * - `modelsLead` 是弹窗标题下那句（宿主 `Modal` 的 `description` 槽位），
   *   **只说价值** —— 选择器会变短，其余收起来。机制不在这里讲。
   * - `modelsHint` 只留机制那一句（不勾 ≠ 删掉 / 不能用）+ 生效时机。
   *
   * ⚠️ **不写 `**`**：界面不渲染 Markdown，星号会原样显示成两个星号
   * （旧句里就有，真机截图一眼看见）。判据 `tests/locales.test.ts` 钉住。
   */
  modelsTitle: '模型',
  modelsLead: '只把常用的模型留在选择器里，其余收起。',
  modelsHint: '没勾的模型照常可用，只是不出现在选择器里；点「保存」生效。',
  modelContext: '上下文 {window}',
  modelContextUnknown: '上下文 —',
  modelContextHint: '该模型的上下文窗口；“—”表示上游未给出或未校准',
  modelIdentityHint: '上游模型显示名/对应关系',
  modelsEmpty: '这个渠道还没有模型，先在 CPA 里加一个号。',
  modelsSelectAll: '全选',
  modelsSelectNone: '全不选',
  /**
   * 模型健康探测（`/api/v1/cpa/model-health`）。
   *
   * ⚠️ **必须说清它花钱**：它会给每个模型真发一句 `hi`。文案里点明「会消耗少量额度」，
   * 而按钮本身也做成 `ghost` + 放在弹窗底部 —— 不给它和「保存」同等的份量。
   * ⚠️ 结果三类要能一眼分开：`healthy` / `empty`（200 但没产出）/ `failed`（请求就失败）。
   */
  modelsHealth: '探测一下',
  modelsHealthHint: '给每个模型真发一句「hi」，看回的是不是空壳。会消耗少量额度。',
  modelsHealthDisabled:
    '这个渠道对批量请求敏感（非官方接入容易被上游判为异常调用），所以不提供「探测一下」。要验证模型，请在一次对话里单独发一句。',
  modelsHealthRunning: '正在探测…',
  modelsHealthSummary: '正常 {healthy} · 空回复 {empty} · 失败 {failed}',
  modelsHealthEmpty: '回了 200，但正文和思考都是空的 —— 用户选它只会得到一片空白',
  modelsHealthFailed: '请求失败',
  save: '保存',
  failedWith: '{action}失败：{reason}',
  checkedIn: '已签到',
  notCheckedIn: '未签到',
  streak: '连签',
  days: '天',
  packs: '包',
  cycleUpcoming: '{count} 个额度包的周期将在 {days} 天内结束',
  cycleUnnamed: '未命名额度包',
  cycleRemaining: '剩余 {amount} {unit}',
  cycleHint: '这是上游提供的周期结束时间，不代表未用额度一定失效',
  unitCredits: '积分',
  unitTokens: 'token',
  /**
   * 对话界面那个**余额读数**的悬停说明（`CreditReadout.tsx`）。
   *
   * ⚠️ 读数本身只有一个字形 + 一个数字（28px 那行放不下一句话），
   * 所以「这是哪个渠道的、哪些号、什么单位」全靠这一句 ——
   * 少了它那个数字就是无主的（`{channel}` 与 `{unit}` 都从宿主的渠道清单来）。
   */
  balanceReadoutTitle: '{channel} · 已启用账号可用{unit}合计',
  /**
   * 启用号里**有不限额的**时，读数改说这个词（旁边不写数字）。
   *
   * ⚠️ 不限额**不是一个数**：旁边写一个合计读起来像「你还有这么多」，而上游说的是
   * 「这份没有上限」。本仓面板上另有一个 `unlimited` 键（「可用」那格的标签），
   * 两处语境不同、措辞也就不同，别合并。
   */
  balanceUnlimited: '不限',
  /** 不限额时的悬停说明 —— 上面那句说的是「合计」，这里不是合计。 */
  balanceUnlimitedTitle: '{channel} · 有启用中的不限额账号',
  routing: '调度',
  strategyLabel: '当前策略',
  strategyValue: '{label}: {value}',
  strategyFillFirst: '用满再用下一个',
  strategyRoundRobin: '轮询',
  /** 加权轮询：选下一个号的**方式**不同（按权重），代价与 `round-robin` 一样。 */
  strategyWeightedRoundRobin: '加权轮询',
  /**
   * 轮询的代价说明。
   *
   * ⚠️ **必须点明前提**：「同渠道开了多个号」才会轮询。只说「每个请求换号」
   * 会让人以为这是渠道的固有行为 —— 而只开一个号时根本不会换，缓存反而是好的
   * （2026-10-05 维护者指出：「让人感觉不到这个意思」）。
   *
   * 所以分两句：第一句说**什么情况**会轮询，第二句说**代价**。
   * 用户能自己对上「我是不是开了多个号」。
   */
  strategyWarn: '同渠道启用多个账号时，每个请求都会换号。上游缓存因此几乎不命中，会明显多花额度。',
  /**
   * ⚠️ 曾经有个 `noTotal: '无总额度，仅显示剩余'` 键，**已删除**（2026-10-05）：
   * 它填在进度条槽位里解释「为什么没有条」，但那个槽位的语义被钉死为
   * **只放进度条**（2026-10-05 维护者定案：无分母时**完全空白、只保留高度**）。
   * 写字会让同一槽位一会儿是条、一会儿是句子，切换 Tab 时视线踩空。
   */
  /**
   * 上游返回的套餐名，经 `plan-text.ts` 的 `PLAN_LABEL` 映射后取这些键。
   *
   * ⚠️ **三个档位名都要一眼看出是「档位名」**：`免费` 曾经与「2 包」同处说明行，
   * 读起来像在说「这个号是免费的」，而它其实是上游的档位（Free）。带「版」对齐
   * `基础版` / `专业版`（2026-10-06）。
   */
  planFree: '免费版',
  planBasic: '基础版',
  planPro: '专业版',
  /**
   * 档位在说明行里的前缀：`套餐：免费版`。
   *
   * 为什么需要：说明行同时放「N 包」与档位，光有值分不清哪个是包数、哪个是档位名。
   * 标点取现成的 `colon`（不在代码里拼 `：`，见 F28）。
   */
  planLabel: '套餐',
  panelCrashed: '{panel}这一块无法显示',
  panelRetry: '重试',
  /**
   * 批量动作的反馈。数字由 `report.tsx` 的 `actionReport` 填。
   *
   * 四个分支覆盖四种**用户需要区分**的情况：真做了 / 已经做过 / 部分失败 / 全败。
   * 原来只有「签到 ✓」，这四种显示完全一样（2026-10-04 实机反馈）。
   */
  actionDoneWithCredits: '签到 {count} 个账号，+{credits} {unit}',
  actionDone: '签到 {count} 个账号',
  actionAlready: '全部已签到',
  actionPartial: '签到 {ok} 个，{failed} 个失败',
  actionAllFailed: '签到失败',
  /** 失败明细：`{name}（{reason}）`，多个用 `actionListSep` 连起来。 */
  actionFailureItem: '{name}（{reason}）',
  actionListSep: '、',
  /** 冒号：中文全角、英文半角。**不要在代码里写死** `：`（见 F28）。 */
  colon: '：',
  /**
   * ⚠️ 曾经有第二对单位文案 `unitLabelCredits` / `unitLabelTokens`
   * （动作反馈与卡片各用一套，两对的值**逐字相同**、各自独立，改一处另一处
   * 静默漂）。2026-10-06 合并成上面那对 `unitCredits` / `unitTokens`，
   * 「单位 → 文案」只剩 `credit-text.ts` 的 `unitTextOf` 一处判定，
   * 旧键已列入 `tests/locales.test.ts` 的已删除清单。
   */
  /** 下载进度：`12.3 / 40.0 MB (31%)` —— 中英共用，数字与单位都无需翻译。 */
  progressBytes: '{received} / {total} MB ({percent}%)',
  setupStepWithLabel: '{step}: {label}',
  missingList: '{prefix}: {items}',
  /** 列表分隔符属于**标点**，所以跟文案一起翻译，不在代码里写死。 */
  listSeparator: '、',
  setupFailedWith: '准备失败：{reason}',
  /** 免费池的额度/限流机制（只说机制，不写某台机器此刻的状态）。 */
  quotaNoticeFreeModelHub:
    '「免费模型中心」额度机制（不是积分，没有余额格可看）：\n· Kilo 免费池（kilo/kilo-auto/free 等）：匿名免登录，按出口 IP 共享请求额度。官方没有公布具体次数或剩余次数查询接口；第三方提到的匿名约 200 请求/小时/IP 仅作参考。以实际返回 429（error.code=PROMOTION_MODEL_LIMIT_REACHED，x-should-retry:false）为准，用完等它自行恢复。\n· OpenCode Zen 免费池（big-pickle 等 *-free）：按网络限免；用尽返回 429 FreeUsageLimitError，等额度恢复后重试。\n· 免费池可能记录 prompt 用于改进服务，别发敏感内容。这些模型花费恒为 ¥0。',
  quotaNoticeFreetierPlugin:
    '「免费模型（Free Tier）」额度机制（不是积分）：\n· Kilo 免费池（kilo-auto/free、openrouter/free、nvidia/*:free 等）：匿名免登录，按出口 IP 共享请求额度；官方没公布具体次数或剩余次数查询接口，第三方提到的约 200 请求/小时/IP 仅作参考；以实际返回 429 为准。\n· OpenCode Zen 免费模型（*-free 等）：按网络限免，用尽返回 429 FreeUsageLimitError。\n· OmniRush 那批（gpt-6-sol / gpt-6-astra 等）：需要先在控制台配置可用的 OmniRush 账号；能不能用取决于你的账号与上游本次响应。\n· 免费池可能记录 prompt 用于改进服务，别发敏感内容。这些模型花费恒为 ¥0。',
  quotaNoticeRaccoon:
    '「商汤小浣熊」非官方接入说明（请先读完再登录）：\n· 账号风险：本渠道由第三方 CPA 插件 freetier 模拟官方客户端调用，并非商汤官方支持。商汤可能把外部调用判为异常：轻则临时限制（HTTP 429 / 200109，通常数小时后自行解除），重则账号所有对话被拒（403 / 200114，连官方桌面端与网页也一样）。请使用可承受风险的账号，不要用主号或重要账号；每个用户各自登录自己的账号，不要共享凭据，风险由使用者自行承担。\n· 添加账号：点「添加账号」会直接拉起小浣熊的 OAuth 授权页，在浏览器完成授权即可（不经过 FreeTier 2API 控制台）；登录成功后才会有账号与模型。\n· 每日积分：每天 00:00 发放（免费版 300 积分/天，Pro 500，企业 1000/人/天；以账号套餐与上游当日实际发放为准）；需在当天 24:00 前到官方网页（xiaohuanxiong.com/work）或官方客户端的「资源用量 › 积分明细」点「每日积分领取」，并完成阿里云验证码。领取后到账，有效期 7 天；当天未领取的额度在 24:00 作废。面板下方的「去官方领取每日积分」只打开官方网页，领取和验证码仍需你手动完成。freetier 的「小浣熊每日积分」任务（默认开、每天 08:00）只会读取 setting_info 尝试触发并检查 point_grant_popups；实测当前账号只返回可领取 300 积分、弹窗为空，不会自动入账，不能代替官方端手动领取和验证码。\n· 一次性登录奖励：桌面端登录奖励每号只能领一次，不是每日积分也不是每日签到；本面板不代领，可由 freetier 自己的任务流程处理。\n· 本面板不提供签到/一键任务，也没有自动签到开关：freetier 对小浣熊没有每日签到（/checkin 会跳过）。\n· 防风控：不要用脚本或并发任务同时点名多个小浣熊模型（2026-12-29 一次并发点名 10 个模型即被 429 / 200109 临时限制）；本渠道已关闭批量「探测一下」，其余使用也请尽量一次只用一个模型、串行低频。\n· 调用消耗账号积分；可用模型与额度以上游实际返回为准。',
  quotaNoticeLoomy:
    '「讯飞 Loomy」说明：白天 / 高峰时段上游可能因服务器繁忙而暂不可用（返回 429「模型服务当前繁忙，请稍候」，多个模型可能一起进入冷却）。这不是你的账号或插件出错，稍后恢复后重试即可。',
  claimDailyOfficial: '去官方领取每日积分',
  claimDailyOfficialHint:
    '打开官方网页 xiaohuanxiong.com/work；登录后在「资源用量 › 积分明细」点「每日积分领取」，并完成验证码（本面板不会自动领取）。',
  loomyMethodPassword: '密码登录',
  loomyMethodSms: '短信验证码',
  loomyPhone: '手机号',
  loomyPhonePlaceholder: '11 位手机号',
  loomyPassword: '密码',
  loomyCode: '验证码',
  loomySendCode: '发送验证码',
  loomyLoginSubmit: '登录并添加账号',
  loomyCodeSent: '验证码已发送，请查看手机短信',
  loomyBadPhone: '请输入 11 位手机号',
  loomyBadCode: '请输入短信验证码',
  loomyBadPassword: '请输入密码',
  loomyWorking: '处理中…',
} as const

/** 文案键。 */
export type LocaleKey = keyof typeof zh

/** 英文文案。`Record<LocaleKey, string>` 保证与中文表键键对齐。 */
export const en: Record<LocaleKey, string> = {
  /**
   * See the Chinese table: a copy of `locale/en.json`'s `meta.title`, pinned equal by
   * `tests/locales.test.ts` (the client bundle cannot import files outside `src/`).
   */
  tab: 'CPA Switch',
  /** See the Chinese table: the standalone panel page's back control. */
  back: 'Back',
  /** See the Chinese table: the bottom-of-panel switch for the sidebar row. */
  sidebarEntry: 'Sidebar entry',
  /** See the Chinese table: the hint must say *where* the entry lands, in one line. */
  sidebarEntryHint: 'Show the entry in the sidebar plugin icons',

  stopped: 'Stopped',
  statusRunning: 'Running · 127.0.0.1:{port}',
  statusStopped: 'Stopped · 127.0.0.1:{port}',
  statusForeign: 'Port held by another CPA · 127.0.0.1:{port}',
  foreignNotice: 'That instance was not started by this plugin',
  foreignNoticeHint:
    'The plugin cannot stop it and does not have its admin key, so the account list below may come back empty. To use it, point exePath at it in settings and fill in its admin key; to use the plugin\u2019s own copy, stop it first.',
  issueVersionRejected: 'CPA refused to start: config generation mismatch',
  issueVersionRejectedHint:
    'This CPA expects config generation v{expected}, but the plugin generates v{actual}. They differ, so CPA refuses to start.',
  issueVersionRejectedHintBare:
    'This CPA and the config the plugin generates are of different generations, so CPA refuses to start.',
  issueConfigLoad: 'CPA refused to start: bad config',
  issueConfigLoadHint:
    'It failed to load its config. Delete config.yaml in the managed directory, then run Set up again to regenerate it.',
  issuePortInUse: 'CPA could not start: port already in use',
  issuePortInUseHint:
    'Something else is already listening on 127.0.0.1:{port}, so CPA cannot bind it.',
  setupVersionMismatch:
    'Config generation mismatch: this CPA expects v{expected} but the config being loaded is v{actual}, so it will refuse to start.',
  start: 'Start',
  noAdminKey: 'No admin key',
  adminKeyShow: 'Key',
  adminKeyHide: 'Hide key',
  adminKeyCopy: 'Copy',
  adminKeyUnavailable: 'Key unavailable',
  adminKeyHint:
    'This machine’s CPA admin key (it can change all CPA configuration). Reveal it only when needed; never screenshot it or send it to strangers.',
  console: 'Open CPA console',
  consoleHint: "CPA's own console (advanced settings and account imports live there)",
  refresh: 'Refresh',
  checkin: 'Check in',
  checkinAll: 'Check in all',
  tasksAll: 'Run tasks',
  tasks: 'Tasks',
  disabled: 'Disabled',
  /** See the Chinese table: the account itself is fine — only that session is dead. */
  needsRelogin: 'Sign in again',
  /** 见中文表：登录态剩余天数标签。 */
  sessionDays: '{days}d until re-login',
  sessionDaysHint:
    'Days before the credential expires and you need to sign in again (from the expiry the upstream reports)',
  needsReloginHint:
    'The upstream invalidated this account\u2019s sign-in session, so check-ins and tasks do not take effect. Use the "Sign in again" button on this card to authorize it once more; the balance is not lost.',
  relogin: 'Sign in again',
  /** See the Chinese table: details live in the confirmation dialog. */
  remove: 'Delete',
  removeConfirmTitle: 'Delete the account "{name}"?',
  removeConfirmHint:
    'Deletes the credential file; the balance stays, but you sign in again. To pause it, use the switch.',
  removeConfirmAction: 'Delete',
  removed: 'Deleted "{name}"',
  enable: 'Enable',
  disable: 'Disable',
  enableThis: 'Enable this account',
  enableHint:
    'It only takes requests while enabled (enabled is not usable: a rate-limited account still fails)',
  disableHint: 'A disabled account never takes requests',
  select: 'Use only this',
  selectHint: 'Use only this account and disable the rest of the channel',
  driftRestored: 'Restore {count} account(s) you disabled',
  addAccount: 'Add account',
  startLogin: 'Sign in',
  cancel: 'Cancel',
  /** See the Chinese table's note: shown only when the read succeeded and there really are zero accounts. */
  emptyNoAccounts: 'No accounts in this channel yet',
  emptyNoAccountsHint: 'Click "{action}" below and finish signing in your browser',
  emptyNoAccountsHintNative: 'Click "{action}" below and finish signing in the dialog',
  loginIntro: 'Signing in opens the provider page. Finish there — no link copying needed.',
  loginHint: 'Opened the authorization page. If it did not open, use this link:',
  loginWaiting: 'Waiting for authorization… the list refreshes by itself',
  loginFailed: 'Could not start sign-in',
  setupTitle: 'Runtime not set up',
  setupIntro:
    'This plugin does not bundle CPA or the channel plugins. The button below downloads, verifies and extracts them — about 40 MB.',
  setupMissing: 'Missing',
  setupCpa: 'CPA binary',
  setupPlugins: 'channel plugins',
  setupConfig: 'config file',
  setupRun: 'Set up',
  setupRefresh: 'Re-check',
  setupWorking: 'Downloading and extracting…',
  setupStepQuery: 'Looking up the latest release',
  setupStepDownload: 'Downloading',
  setupStepProgress: 'Downloading',
  setupStepVerify: 'Verifying checksum',
  setupStepExtract: 'Extracting',
  setupNote:
    'An existing CPA install is never overwritten. To use one, point exePath at it in settings.',
  pluginUpdateCurrent: 'Channel plugins {tag} are up to date',
  pluginUpdateAvailable: 'Channel plugins {installed} → {latest}',
  pluginUpdateUnknown: 'Installed version unknown (not recorded) · upstream has {latest}',
  pluginUpdateCheckFailedWith: 'Could not check upstream: {reason}',
  /** ⚠️ 与上一句不是一回事：这条路装得动（装的是归档，不是新版），见中文表。 */
  pluginUpdateOfflineAvailable:
    'Could not check upstream: {reason}. A local offline archive of {tag} is available — it can reinstall that version (not a new one)',
  pluginUpdateRun: 'Update channel plugins',
  /** ⚠️ 「重试」与提示块那个「重新检测」不是一件事，见中文表。 */
  pluginUpdateRetry: 'Retry',
  pluginUpdateDone: 'Channel plugins updated to {tag}',
  pluginUpdateDoneStopped:
    'Channel plugins updated to {tag}. CPA is stopped — start it again when you need it',
  /** ⚠️ 离线兜底专用，见中文表：装的是已知的旧版本，不能说成「已更新」。 */
  pluginUpdateDoneOffline:
    'Upstream unreachable — reinstalled {tag} from the local offline archive (not a new version)',
  pluginUpdateDoneOfflineStopped:
    'Upstream unreachable — reinstalled {tag} from the local offline archive (not a new version). CPA is stopped — start it again when you need it',
  pluginUpdateRunFailed: 'Update failed; the previous version was restored',
  channelPluginsCurrent: 'Channel plugins are up to date ({detail})',
  channelPluginsAvailable: 'Channel plugins can be updated ({detail})',
  channelPluginsCheckFailed: 'Could not check channel plugins: {detail}',
  channelPluginsEntryUpdate: '{label} {installed} → {latest}',
  channelPluginsEntryUnknown: '{label} installed version unknown · upstream {latest}',
  channelPluginsEntryCurrent: '{label} {tag}',
  channelPluginsEntryFailed: '{label}: could not check upstream ({reason})',
  channelPluginsUnavailable: '{label} has no usable upstream update source',
  channelPluginsRunDone: 'Channel plugins updated to {tags}',
  channelPluginsRunDoneStopped:
    'Channel plugins updated to {tags}. CPA is stopped — start it again when you need it',
  channelPluginsRunPartial: 'Some channel plugins failed to update: {detail}',
  channelPluginsRepairPartial: 'Some channel plugins were not repaired: {detail}',
  channelPluginsBundledTag: ' (bundled)',
  channelPluginsRunFailed: 'Channel plugin update failed: {reason}',
  exhausted: 'Exhausted',
  remain: 'Available',
  used: 'Used',
  /** 见中文表：双池渠道的第二格是「今日已从每日池扣掉」。 */
  usedDaily: 'Daily used',
  unlimited: 'Available',
  totalRemain: 'Remaining',
  totalUsed: 'Used',
  totalPool: 'Pool',
  /** 双池渠道（Loomy）的汇总格，见中文表。 */
  totalPermanent: 'Permanent',
  totalDaily: 'Daily',
  autoCheckin: 'Auto check-in',
  autoCheckinHint: 'Runs the channel plugin’s own automatic check-in schedule',
  /** 渠道级布尔开关，见中文表。 */
  dailyOnly: 'Stop when daily credits run out',
  dailyOnlyHint:
    'When on: paid-model requests are blocked once today’s credits are spent, so the one-off permanent credits are never touched (free models still pass through)',
  checkinMechanismWorkbuddy:
    'Check-in: daily around 09:00 local time, randomized within ±3h per account; CN +100 credits per account, international Free 25 / Pro 50 / Pro+ 100 / Ultra 200. Plan credits reset per cycle; extra credit packs expire on their own dates.',
  checkinMechanismTrae:
    'Trae is served by the omc-trae-oauth plugin (Trae CN v5 channel): credits come from its quota API (remaining / total / used) and models from CPA auth-files. This plugin offers no manual or automatic check-in — check in from the official Trae app or website.',
  checkinMechanismLoomy:
    'Check-in: automatic after 00:10 daily, granting the daily pool for the day (granted daily, spent first, no roll-over, reset around 00:05). The daily pool is tiered by the upstream account registration policy: 5,000/day for accounts registered earlier, 2,000/day for accounts registered on or after 2026-12-11.\nPermanent credits = initial permanent (also tiered by registration policy: 5,000 for earlier accounts, 2,000 for accounts registered on or after 2026-12-11) + 10,000 one-time starter tasks + 5,000 from each side of an invite code (one use per account); they never expire and are used only after the daily pool. With prefer_daily on, an account whose daily pool is spent is parked until the next day.\n`days_left` is the SMS login session lifetime, not credits; password accounts auto-renew.',
  checkinMechanismMinimax:
    'Check-in: automatic daily at 00:00 Beijing time; +400 free credits/day, valid for 30 days per batch; no manual check-in and excluded from startup catch-up. DeepSeek-Flash is DeepSeek-Flash-1214 (DeepSeek V4.1 Flash 1214).',
  loading: 'Loading…',
  refreshing: 'Refreshing…',
  loadFailed: 'Could not load',
  loadFailedWith: 'Could not load: {reason}',
  cannotConnect: 'Unable to connect',
  channelPluginMissing: 'This channel’s plugin isn’t ready yet (CPA has no endpoint for it)',
  channelPluginMissingHint:
    'Usually the channel plugin is missing, disabled, or too old. “Fix” re-prepares the environment and starts CPA; refresh the page when it finishes.',
  cpaCoreTooOld:
    'This machine’s CPA core is too old to load this channel’s plugin (the plugin file is in place)',
  cpaCoreTooOldHint:
    'The channel plugin is not what’s missing — the CPA core is too old to recognize it. “Fix” reinstalls/upgrades the CPA core and restarts it; refresh the page when it finishes.',
  channelPluginFix: 'Fix',
  creditsUnreadable: 'Credits unavailable',
  creditsUnreadableHint:
    'Click "{action}" in the toolbar to retry; if it keeps happening, check the account status for this channel in CPA',
  creditsPartlyUnreadable: 'Credits unavailable for {count} account(s)',
  creditsPartlyUnreadableHint: 'The totals above exclude them; click "{action}" to retry',
  modelsTitle: 'Models',
  /** See the Chinese table: value first, mechanism in `modelsHint`. */
  modelsLead: 'Keep the chat model picker down to the models you actually use.',
  modelsHint: 'Unchecked models still work; they just stay out of the picker. Applies on Save.',
  modelContext: 'Context {window}',
  modelContextUnknown: 'Context —',
  modelContextHint:
    'Context window for this model; “—” means the upstream does not state one or it is uncalibrated',
  modelIdentityHint: 'Upstream model display name / identity',
  modelsEmpty: 'This channel has no models yet — add an account in CPA first.',
  modelsSelectAll: 'Select all',
  modelsSelectNone: 'Select none',
  /** See the Chinese table: say plainly that probing costs credits. */
  modelsHealth: 'Probe models',
  modelsHealthHint:
    'Sends one "hi" to every model to see whether it answers with an empty shell. Uses a little credit.',
  modelsHealthDisabled:
    'This channel is sensitive to batch requests (unofficial access can be flagged as abnormal usage), so “Probe models” is unavailable. To verify a model, send a single message in a chat instead.',
  modelsHealthRunning: 'Probing…',
  modelsHealthSummary: '{healthy} healthy · {empty} empty · {failed} failed',
  modelsHealthEmpty:
    'Returned 200 with empty content and empty reasoning — picking it gets you a blank answer',
  modelsHealthFailed: 'Request failed',
  save: 'Save',
  failedWith: '{action} failed: {reason}',
  checkedIn: 'Checked in',
  notCheckedIn: 'Not checked in',
  streak: 'Streak',
  days: 'd',
  packs: 'packs',
  cycleUpcoming: '{count} quota package cycles end within {days} days',
  cycleUnnamed: 'Unnamed package',
  cycleRemaining: '{amount} {unit} remaining',
  cycleHint: 'Cycle end dates come from the provider; unused quota may not expire then',
  unitCredits: 'credits',
  unitTokens: 'tokens',
  /** ⚠️ 读数只有字形 + 数字，这句话是它唯一的解释，见中文表。 */
  balanceReadoutTitle: '{channel} · {unit} available across enabled accounts',
  /** ⚠️ 不限额不是一个数，读数旁边不写数字，见中文表。 */
  balanceUnlimited: 'Unlimited',
  balanceUnlimitedTitle: '{channel} · an enabled account is unlimited',
  routing: 'Routing',
  strategyLabel: 'Strategy',
  strategyValue: '{label}: {value}',
  strategyFillFirst: 'Fill first',
  strategyRoundRobin: 'Round robin',
  strategyWeightedRoundRobin: 'Weighted round robin',
  strategyWarn:
    'With several accounts enabled in one channel, every request switches accounts. The upstream cache almost never hits, so you spend noticeably more quota.',
  planFree: 'Free',
  planBasic: 'Basic',
  planPro: 'Pro',
  planLabel: 'Plan',
  panelCrashed: 'The {panel} section could not be displayed',
  panelRetry: 'Retry',
  actionDoneWithCredits: 'Checked in {count} accounts, +{credits} {unit}',
  actionDone: 'Checked in {count} accounts',
  actionAlready: 'All accounts already checked in today',
  actionPartial: 'Checked in {ok}, {failed} failed',
  actionAllFailed: 'Check-in failed',
  actionFailureItem: '{name} ({reason})',
  actionListSep: ', ',
  colon: ': ',
  progressBytes: '{received} / {total} MB ({percent}%)',
  setupStepWithLabel: '{step}: {label}',
  missingList: '{prefix}: {items}',
  listSeparator: ', ',
  setupFailedWith: 'Setup failed: {reason}',
  quotaNoticeFreeModelHub:
    'Free Model Hub quota rules (not credits; there is no balance meter):\n· Kilo free pool (kilo, kilo-auto/free, etc.): anonymous, no sign-in; one request allowance is shared per egress IP. The operator publishes no exact request limit or remaining-quota endpoint. Third-party figures around 200 requests/hour/IP are only a reference. Treat an actual 429 (error.code=PROMOTION_MODEL_LIMIT_REACHED, x-should-retry:false) as the limit and wait for recovery.\n· OpenCode Zen free pool (big-pickle and other *-free models): allowance depends on the network; exhaustion returns 429 FreeUsageLimitError, so retry after it recovers.\n· Free pools may log prompts to improve their service; do not send sensitive content. These models cost ¥0.',
  quotaNoticeFreetierPlugin:
    'Free Tier quota rules (not credits):\n· Kilo free pool (kilo-auto/free, openrouter/free, nvidia/*:free, etc.): anonymous, no sign-in; the request allowance is shared per egress IP. No official request limit or remaining-quota endpoint is published. Third-party figures around 200 requests/hour/IP are only a reference; an actual 429 is authoritative.\n· OpenCode Zen free models (*-free, etc.): allowance depends on the network; exhaustion returns 429 FreeUsageLimitError.\n· OmniRush models (gpt-6-sol, gpt-6-astra, etc.): configure a working OmniRush account in the console first; availability depends on your account and the current upstream response.\n· Free pools may log prompts to improve their service; do not send sensitive content. These models cost ¥0.',
  quotaNoticeRaccoon:
    'SenseTime Raccoon (商汤小浣熊) — unofficial integration, read before signing in:\n· Account risk: this channel uses the third-party CPA plugin freetier to call Raccoon while pretending to be the official client. It is not supported by SenseTime. Raccoon may treat external calls as abuse: a temporary restriction (HTTP 429 / 200109, usually lifted within hours) or, worse, all conversations rejected (403 / 200114, including in the official desktop and web clients). Use an account you can afford to lose, never your main or important account; each user must sign in with their own account and must not share credentials. You bear the risk.\n· Adding an account: “Add account” launches Raccoon’s OAuth authorization page directly in your browser (no FreeTier 2API console needed); accounts and models appear only after sign-in succeeds.\n· Daily credits: issued daily at 00:00 (free: 300 credits/day, Pro: 500, enterprise: 1,000/user/day; the account plan and the amount actually returned by upstream that day prevail). Claim them before 24:00 the same day under “Usage › Credit details” → “Claim daily credits” in the official client or at xiaohuanxiong.com/work, passing the Aliyun CAPTCHA. Claimed credits arrive immediately and remain valid for 7 days; unclaimed credits expire at the end of the day. The “Claim daily credits on the official site” button below only opens the official page; claiming and the CAPTCHA still require you to act there. freetier’s “Raccoon daily credits” task (on by default, runs at 08:00) only reads setting_info and checks point_grant_popups; on this account it returned 300 claimable credits with no grant popup, so it does not auto-credit and cannot replace the manual claim and CAPTCHA in the official client.\n· One-off sign-in reward: the desktop sign-in reward can be claimed only once per account; it is neither daily credits nor a daily check-in. This panel does not claim it for you; freetier’s own task flow may handle the one-off reward.\n· This panel has no check-in or run-tasks button for Raccoon, and no auto check-in switch: freetier has no daily check-in for Raccoon (/checkin skips it).\n· Anti-throttling: do not use scripts or parallel tasks to hit multiple Raccoon models at once (on 2026-12-29, 10 models probed concurrently were all rejected with 429 / 200109 and the account was temporarily restricted). Batch “Probe models” is disabled for this channel; otherwise use one model at a time, serially, and at a low rate.\n· Calls spend the account’s credits; available models and balances depend on the upstream response.',
  quotaNoticeLoomy:
    'iFlytek Loomy notice: during daytime / peak hours the upstream service may be too busy to use (HTTP 429 "model service busy, please retry later"; several models may cool down together). This is not an account or plugin error; retry after it recovers.',
  claimDailyOfficial: 'Claim daily credits on the official site',
  claimDailyOfficialHint:
    'Opens xiaohuanxiong.com/work; after signing in, click “Claim daily credits” under Usage › Credit details and pass the CAPTCHA (this panel does not claim automatically).',
  loomyMethodPassword: 'Password',
  loomyMethodSms: 'SMS code',
  loomyPhone: 'Phone number',
  loomyPhonePlaceholder: '11-digit phone number',
  loomyPassword: 'Password',
  loomyCode: 'Verification code',
  loomySendCode: 'Send code',
  loomyLoginSubmit: 'Sign in and add account',
  loomyCodeSent: 'Code sent; check your SMS',
  loomyBadPhone: 'Enter an 11-digit phone number',
  loomyBadCode: 'Enter the SMS verification code',
  loomyBadPassword: 'Enter your password',
  loomyWorking: 'Working…',
}

/**
 * 本地化函数：把 `{名字}` 替换成给定的值。
 *
 * 为什么不直接给一个函数而是交给宿主：宿主的 `locale.bind` 给出的是
 * `(key) => string`，而我们需要**带参数**的调用。插值放在本地做，
 * 就只需要宿主提供 key → 模板字符串这一件事。
 *
 * 未提供的占位符原样留下（`{reason}`），而不是显示成 `undefined` ——
 * 后者会让「原因未知」看起来像「原因是一段 undefined」。
 */
export type Translate = (key: LocaleKey, params?: Record<string, string>) => string

/** 宿主 `locale.bind` 给出的原函数（不插值）。 */
export type RawTranslate = (key: LocaleKey) => string

/** 把字典与宿主的 key→字符串函数绑成一个带插值的 `t`。 */
export function makeTranslate(raw: RawTranslate): Translate {
  return (key, params) => {
    const template = raw(key)
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/gu, (whole, name: string) => params[name] ?? whole)
  }
}
