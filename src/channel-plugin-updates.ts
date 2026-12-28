/**
 * 各托管渠道**自己的上游插件**（不是本插件）的更新来源。
 *
 * 为什么不是 `setup/paths.ts` 的 `SOURCES`：那里的 `plugins` 是旧的**合集包**
 * （`mmqz/cpa-multi-plugins`，仓库已 404），一次解压替换整个 `plugins/`。
 * 现在各渠道是各自独立的插件仓库，更新必须**一个插件一个包**、只替换它自己
 * 的 DLL；混用旧合集包会把其它渠道一起删掉。
 *
 * 这里只放「渠道 → 插件 id / 仓库 / 资产模式」这一份静态知识；查询、校验、
 * 下载与替换在 `setup/` 与 `ops/plugin-update` 里。
 */

/** 一个可自动检查更新的渠道插件来源。 */
export interface ChannelPluginUpdateSource {
  /** 托管渠道 id（与 channel registry 一致）。 */
  readonly channel: string
  /** CPA 插件 id（也是 DLL 文件名去掉 `.dll`）。 */
  readonly pluginId: string
  /** 上游仓库（便于展示 / 排查）。 */
  readonly repo: string
  readonly latestApi: string
  readonly mirrors: readonly []
  readonly assetPattern: RegExp
  /**
   * 这个插件没有可用的上游更新源（仓库已 404 等）。
   * 不查询、不显示更新按钮，也不把它算作「检查失败」。
   */
  readonly unavailable?: true
}

function githubLatest(repo: string): string {
  return `https://api.github.com/repos/${repo}/releases/latest`
}

export const CHANNEL_PLUGIN_UPDATE_SOURCES: readonly ChannelPluginUpdateSource[] = [
  {
    channel: 'workbuddy',
    pluginId: 'cpa-workbuddy',
    repo: 'ygq-future/cpa-workbuddy',
    latestApi: githubLatest('ygq-future/cpa-workbuddy'),
    mirrors: [],
    assetPattern: /^cpa-workbuddy_[\d.]+_windows_amd64\.zip$/u,
  },
  {
    channel: 'trae',
    pluginId: 'trae',
    repo: 'mmqz/cpa-multi-plugins',
    latestApi: githubLatest('mmqz/cpa-multi-plugins'),
    mirrors: [],
    /**
     * Trae 插件来自已封号删除的合集仓库；目前没有可用的独立上游仓库。
     * `Sliverkiss/cpa-plugin` 也不可用，其它搜索到的 fork 是 Magpie 移植版而非 CPA DLL。
     */
    unavailable: true,
    assetPattern: /^cpa-multi-plugins-windows-amd64\.zip$/u,
  },
  {
    channel: 'loomy',
    pluginId: 'loomy',
    repo: 'MYSTERY2019/Loomy2api-CPAMC',
    latestApi: githubLatest('MYSTERY2019/Loomy2api-CPAMC'),
    mirrors: [],
    assetPattern: /^loomy_[\d.]+_windows_amd64\.zip$/u,
  },
  {
    channel: 'minimax-oauth',
    pluginId: 'cpa-minimax-oauth',
    repo: 'enihsyou/cpa-minimax-oauth',
    latestApi: githubLatest('enihsyou/cpa-minimax-oauth'),
    mirrors: [],
    assetPattern: /^cpa-minimax-oauth_[\d.]+_windows_amd64\.zip$/u,
  },
  {
    /**
     * 小浣熊复用 freetier 聚合插件（不是独立 DLL）。更新 freetier 会影响该插件里
     * 其它厂商，但这是唯一带小浣熊 OAuth / 额度 / 模型目录的实现。
     */
    channel: 'raccoon',
    pluginId: 'freetier',
    repo: 'cxy2730/CLIProxyAPI-freetier2api-plugin',
    latestApi: githubLatest('cxy2730/CLIProxyAPI-freetier2api-plugin'),
    mirrors: [],
    assetPattern: /^freetier_[\d.]+_windows_amd64\.zip$/u,
  },
]
