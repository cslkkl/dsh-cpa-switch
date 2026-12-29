/**
 * 把一个来源（CPA 本体 / 渠道插件）**装到磁盘上** —— 下载、校验、解压、记录。
 *
 * 从 `prepare.ts` 抽出来。原先「要不要跳过」这条**策略**写在流程的 for 循环体里
 * （`alreadyPresent` 内联），于是「强制更新某一个来源」无法表达 —— 只能在外面
 * 重写一遍「查 release → 下载 → 校验 sha256 → 解压」。那是第二份实现，
 * 而且第一件被漏掉的通常就是 sha256 校验。
 *
 * 现在策略是参数：`force: false` 只补缺件（`prepare` 走这条），`force: true`
 * 覆盖替换（面板的「更新」走这条）。
 *
 * ## 替换为什么要先备份、先清空
 *
 * - **先备份**：替换是「旧件挪走 → 新件落地」，中途任何一步失败都必须能把旧件放回，
 *   否则一次网络抖动就换来一个空目录 —— 用户看到的是「渠道全没了」。
 * - **先清空**（只对独占目录的来源）：直接覆盖解压会留下上游已撤掉的 dll，
 *   而启用清单按「磁盘上有什么就启用什么」生成（见 `listPluginIds`）。
 *
 * ⚠️ **本层不碰 CPA 进程** —— Windows 上被加载的 dll 无法改名/删除，所以
 * 「先把 CPA 停下来」由调用方（`ops/plugin-update.ts`）负责；本文件只在下手
 * 失败时**如实报错**，不自己想办法绕过（层约束见 [AGENTS.md](AGENTS.md)）。
 *
 * @module dsh-cpa-switch/setup/install
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { rememberInstall } from '../state.ts'
import {
  SOURCES,
  managedCpaDir,
  managedExePath,
  managedOverridesDir,
  managedPluginsDir,
} from './paths.ts'
import type { SourceKey } from './paths.ts'
import {
  download,
  extract,
  findAsset,
  findFile,
  readOfflineArchive,
  removeDir,
  sourcePresent,
  verify,
} from './download.ts'
import type { Asset, Downloaded, ReleaseSource } from './download.ts'

/** 一个安装步骤（宿主 `onStep` 回传它给面板）。 */
export interface SetupStep {
  readonly phase: string
  readonly key?: string
  readonly label?: string
  readonly name?: string
  readonly size?: number
  readonly received?: number
  readonly total?: number
  readonly state?: unknown
}

/** 一次安装的结果。 */
export interface InstallOutcome {
  readonly ok: boolean
  /** 磁盘上已有、这次没动它。 */
  readonly reused?: boolean
  /** 这次装的 tag（`reused` 时为 `undefined`）。 */
  readonly tag?: string
  readonly name?: string
  /** sha256 校验跑过没有（老 release 没给 digest 时是 `false`）。 */
  readonly verified?: boolean
  /** 渠道安装后从 `overrides/` 叠回 `plugins/` 的本地补丁件（文件名）。 */
  readonly overrides?: string[]
  /**
   * 这次装的是**离线归档**（上游不可达）。
   *
   * ⚠️ 界面必须据此说明「这不是新版」—— 把它当普通更新报，用户会以为上游还活着。
   */
  readonly offline?: boolean
  /** 失败时的阶段。 */
  readonly phase?: string
  readonly error?: string
}

/**
 * 安装用的外部依赖 —— **可注入**。
 *
 * 理由与 `process.ts` 的 `spawn` 注入相同：这三件事都要联网与落盘，注入之后
 * 判据可以覆盖「校验失败会不会留下半份」「替换失败会不会把旧件放回」，
 * 而不必真的下 17 MB。
 */
export interface InstallDeps {
  readonly findAsset?: typeof findAsset
  readonly download?: typeof download
  readonly extract?: typeof extract
  /**
   * 包内置渠道 DLL 目录的注入点（判据用）。默认 {@link bundledPluginsDir}。
   *
   * ⚠️ **判据必须显式传空串**：开发机上 `vendor/plugins/` 是真实存在的（发布前
   * 跑过 `fetch-vendor-dlls`），不隔离的话「上游全失败」的用例会静默回退到
   * 真实内置件 —— 本机绿、CI 红（CI 没有 vendor）反过来的形态同样危险。
   */
  readonly bundleDir?: string | undefined
  /**
   * 包内置本体归档的查找注入点（判据用）。默认查 {@link bundledCpaArchive}。
   * ⚠️ 测试必须传 `() => undefined` 隔离开发机真实 `vendor/cpa/`，理由同 `bundleDir`。
   */
  readonly bundledCpa?: ((source: ReleaseSource) => Asset | undefined) | undefined
}

/** 备份落点。 */
function backupPath(key: SourceKey): string {
  return key === 'cpa'
    ? join(managedCpaDir(), 'cli-proxy-api.exe.bak')
    : join(managedCpaDir(), 'plugins.bak')
}

/**
 * 把现有产物挪到备份位。
 *
 * - 独占目录的来源（`wipeOnReplace`）：整目录改名 —— 快，且是原子的；
 * - 与配置同层的来源（cpa）：**只复制 exe** —— 不能动同层的 `config.yaml` 与 `plugins/`。
 *
 * @returns 备份成功了没有（来源本来就不在时算成功，没什么可丢的）。
 */
function makeBackup(key: SourceKey): boolean {
  const backup = backupPath(key)
  try {
    removeDir(backup)
    if (SOURCES[key].wipeOnReplace) {
      if (!existsSync(SOURCES[key].targetDir())) return true
      renameSync(SOURCES[key].targetDir(), backup)
      return true
    }
    const exe = managedExePath()
    if (!existsSync(exe)) return true
    copyFileSync(exe, backup)
    return true
  } catch {
    // 改名失败最常见的原因是**文件被占用**（CPA 还在跑）—— 报出来，别静默
    return false
  }
}

/** 失败时把备份放回原位。 */
function restoreBackup(key: SourceKey): void {
  const backup = backupPath(key)
  try {
    if (!existsSync(backup)) return
    if (SOURCES[key].wipeOnReplace) {
      removeDir(SOURCES[key].targetDir())
      renameSync(backup, SOURCES[key].targetDir())
      return
    }
    copyFileSync(backup, managedExePath())
  } catch {
    /* 放不回去已经是最坏情况，这里再抛也改变不了什么；留备份在磁盘上供手工处理 */
  }
}

/** 装成功了就把备份丢掉 —— 只有**失败**才需要它（见模块头）。 */
function discardBackup(key: SourceKey): void {
  try {
    removeDir(backupPath(key))
  } catch {
    /* 删不掉只是留个文件，不该让一次成功的安装报失败 */
  }
}

/**
 * 渠道插件解压成功后，把 `overrides/` 里的本地补丁件覆盖进 `plugins/`。
 *
 * 用途是**临时覆盖**：上游偶尔有问题（未修 / 修复未发版）时，补丁 dll 手放进
 * {@link managedOverridesDir}，每次「更新」清空 `plugins/` 后由这里叠回官方包
 * 之上；上游修好后删文件 + 再点一次「更新」即退役。
 *
 * - 只在 `key === 'plugins'` 且**解压已成功**时跑 —— 本体来源没有这层关系；
 * - 每覆盖一个文件记一步 `override`（面板能看到，也是「override 还压着官方」的
 *   提醒 —— 忘了删它会一直盖住上游修复）;
 * - 失败**不算安装失败**：官方包已就位，补丁没叠上只是回到「上游原样」，
 *   如实报在返回值里，由调用方决定怎么提示。
 */
function replayOverrides(
  key: SourceKey,
  step: (phase: string, detail?: Record<string, unknown>) => void,
): string[] {
  if (key !== 'plugins') return []
  const overridesDir = managedOverridesDir()
  let names: string[]
  try {
    names = readdirSync(overridesDir).filter((name) => name.toLowerCase().endsWith('.dll'))
  } catch {
    return [] // 目录不存在 = 没有任何本地补丁，常态
  }
  const replayed: string[] = []
  for (const name of names) {
    try {
      /**
       * ⚠️ 回放自己保证落点目录存在：正常流程里 `extract()` 刚建好它，但回放
       * 不该依赖那个先后 —— 目录缺了就建，少一个隐式时序依赖。
       */
      mkdirSync(SOURCES.plugins.targetDir(), { recursive: true })
      copyFileSync(join(overridesDir, name), join(SOURCES.plugins.targetDir(), name))
      replayed.push(name)
      step('override', { name })
    } catch {
      /* 单个失败不影响其余；最常见原因是 CPA 还在跑、dll 被占用 —— 安装本身已成功 */
    }
  }
  return replayed
}

/**
 * 把某个来源装到磁盘上。
 *
 * @param key - 来源类别。
 * @param options - `force` 覆盖替换；`onStep` 进度回调；其余是测试用的注入点。
 */
export async function installSource(
  key: SourceKey,
  options: { force?: boolean; onStep?: (step: SetupStep) => void } & InstallDeps = {},
): Promise<InstallOutcome> {
  const source = SOURCES[key]
  const step = (phase: string, detail: Record<string, unknown> = {}): void => {
    options.onStep?.({ phase, key, label: source.label, ...detail })
  }

  if (options.force !== true && sourcePresent(key)) {
    step('reuse')
    return { ok: true, reused: true }
  }

  const query = options.findAsset ?? findAsset
  const fetchTo = options.download ?? download
  const unzip = options.extract ?? extract

  step('query')
  let asset: Asset
  /**
   * 网络侧全失败时回退到**离线归档**（`runtime/offline/`）。
   *
   * 为什么回退放在这里而不是 `findAsset` 里：回退需要 `key`（每个来源各有自己的
   * 归档），而 `findAsset` 的签名只有 `source`。放在这一层还顺便保住了
   * 「`findAsset` 只回答网络问题」这条分工。
   *
   * ⚠️ 回退成功必须**如实标记 `offline`**：装上去的是**已知的旧版本**，
   * 界面要说明「这不是新版」。把它报成一次普通更新，就是让用户以为上游还活着。
   */
  let offline = false
  try {
    asset = await query(source)
  } catch (error) {
    /**
     * ⚠️ 回退**不受注入点影响**：`readOfflineArchive` 读的是磁盘上的真实归档，
     * `bundledCpaArchive` 读的是**包内置**的本体 zip（2026-12-30：升级本体也要下
     * GitHub，受限网络下同样失败 —— 内置件让「重装本体」不依赖用户网络）。
     * 注入点（`options.findAsset`）换的只是「怎么问网络」。判据里两处归档默认
     * 都是空的（`DSH_HOME` 指临时目录、包根向上找不到 vendor），自然空转。
     */
    const archived = readOfflineArchive(source) ?? (options.bundledCpa ?? bundledCpaArchive)(source)
    if (archived === undefined) {
      return { ok: false, phase: 'query', error: (error as Error).message }
    }
    step('offline', { name: archived.name, size: archived.size })
    asset = archived
    offline = true
  }
  step('download', { name: asset.name, size: asset.size })

  let downloaded: Downloaded
  /**
   * ⚠️ 离线那条**必须用真的 `download`**：它会读 `asset.localPath` 做本地拷贝，
   * 而任何注入的假实现都只会盯着 `url`（离线包根本没有可用的 url）。
   */
  const fetcher = offline ? download : fetchTo
  try {
    downloaded = await fetcher(asset, (received, total) => {
      step('progress', { name: asset.name, size: asset.size, received, total })
    })
  } catch (error) {
    /**
     * 查询通、下载断（受限网络的典型形态：`api.github.com` 可达而 release CDN 不可达）
     * —— 同样先退归档 / 内置件，再退报错。
     */
    const archived = offline
      ? undefined
      : (readOfflineArchive(source) ?? (options.bundledCpa ?? bundledCpaArchive)(source))
    if (archived === undefined) {
      return { ok: false, phase: 'download', error: (error as Error).message }
    }
    step('offline', { name: archived.name, size: archived.size })
    asset = archived
    offline = true
    try {
      downloaded = await download(asset)
    } catch (localError) {
      return { ok: false, phase: 'download', error: (localError as Error).message }
    }
  }

  const check = verify(downloaded, asset.digest)
  if (!check.ok) {
    step('verify')
    return {
      ok: false,
      phase: 'verify',
      error: `sha256 不匹配（期望 ${check.expected}，实际 ${check.actual}）`,
    }
  }

  /**
   * ⚠️ 备份只做**覆盖替换**时。首次安装（目录里什么都没有）没有可丢的东西，
   * 备份只会白复制一份 17 MB。
   */
  const replacing = options.force === true && sourcePresent(key)
  if (replacing) {
    step('backup')
    if (!makeBackup(key)) {
      return {
        ok: false,
        phase: 'backup',
        error: '旧件挪不开（多半是 CPA 还在运行、dll 被占用）',
      }
    }
  }

  /**
   * 解压落点由来源自己声明（`SOURCES[key].targetDir`）—— 原先这里是
   * `key === 'cpa' ? managedCpaDir() : managedPluginsDir()`，同一个判断散在流程里，
   * 新增来源时必然漏改一处。建目录由 `extract()` 自己负责。
   */
  const dest = source.targetDir()
  step('extract')
  const extracted = await unzip(downloaded.path, dest)
  if (!extracted.ok) {
    if (replacing) restoreBackup(key)
    return { ok: false, phase: 'extract', error: String(extracted.error) }
  }

  if (replacing) discardBackup(key)
  /** 渠道解压完成后叠回本地补丁件（目录空 = 空数组，无动作）。 */
  const overrides = replayOverrides(key, step)
  rememberInstall(key, {
    tag: asset.tag,
    ...(asset.name === '' ? {} : { name: asset.name }),
  })
  return {
    ok: true,
    tag: asset.tag,
    name: asset.name,
    verified: check.skipped !== true,
    ...(overrides.length > 0 ? { overrides } : {}),
    ...(offline ? { offline: true } : {}),
  }
}

/** 一个按渠道更新的单插件来源（仓库、资产模式、插件 id）。 */
export interface ChannelPluginInstallSource extends ReleaseSource {
  /** 插件 id，也是压缩包里要找的 DLL 文件名（去掉 `.dll`）。 */
  readonly pluginId: string
}

/** 单插件更新的结果。 */
export interface ChannelPluginInstallOutcome {
  readonly ok: boolean
  readonly tag?: string
  readonly name?: string
  readonly verified?: boolean
  readonly error?: string
  /**
   * 装的是**包内置**的 DLL（GitHub 拿不到时的兜底），不是刚从上游下的。
   * 界面必须据此说明「内置版本、可能比上游旧」—— 与 {@link InstallOutcome.offline}
   * 同一条口径：把内置件报成普通更新，就是替不存在的上游撒谎。
   */
  readonly offline?: boolean
}

/** 单插件更新的选项（复用安装注入点；可传入已经查到的资产，避免重复打 GitHub）。 */
export interface ChannelPluginInstallOptions extends InstallDeps {
  readonly asset?: Asset | undefined
  readonly onStep?: (step: SetupStep) => void
}

/**
 * 包根（含 `package.json` 且 name 为本包）—— 开发态（`src/`）、产物（`lib/`）
 * 与 profile symlink 三种形态的相对深度不同，从模块目录向上找，别写死 `..`。
 */
function packageRoot(): string {
  let dir = import.meta.dirname
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name?: unknown
      }
      if (pkg.name === 'dsh-cpa-switch') return dir
    } catch {
      /* 该层没有 package.json，继续向上 */
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return ''
}

/**
 * 包内置渠道 DLL 的目录（`<包根>/vendor/plugins`，随 npm 包发布）。
 *
 * 为什么存在（2026-12-29 实机）：受限网络下 `api.github.com` 查询通、release 二进制
 * 下载不通 —— 全新机器装得上 npm 包、装不上任何渠道插件，所有页签 404，而
 * 「修复 / 更新」同样要下载、同样失败。npm（含国内镜像）通而 GitHub 不通是这类
 * 机器的常态，所以把 dll 随包发布就能兜住。
 */
export function bundledPluginsDir(): string {
  const root = packageRoot()
  return root === '' ? '' : join(root, 'vendor', 'plugins')
}

/**
 * 包内置的 CPA 本体归档（`<包根>/vendor/cpa/`）。
 *
 * 为什么连本体也要内置（2026-12-30 实机）：渠道 dll 兜底后，「本体太旧不加载新插件」
 * 的修复路径是升级本体 —— 而升级本体同样要下 GitHub，受限网络下注定失败。
 * 唯一不依赖用户网络的办法就是随包发。manifest 只保留最新一份 zip。
 */
export function bundledCpaArchive(source: ReleaseSource): Asset | undefined {
  const root = packageRoot()
  if (root === '') return undefined
  const dir = join(root, 'vendor', 'cpa')
  let manifest: Record<string, { tag?: unknown; sha256?: unknown; size?: unknown }>
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return undefined
  }
  for (const [name, entry] of Object.entries(manifest)) {
    if (!source.assetPattern.test(name)) continue
    const path = join(dir, name)
    if (!existsSync(path)) continue
    const sha256 =
      typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(entry.sha256)
        ? entry.sha256
        : undefined
    return {
      tag: typeof entry.tag === 'string' ? entry.tag : '',
      name,
      url: `file:${path}`,
      size: typeof entry.size === 'number' ? entry.size : statSync(path).size,
      digest: sha256 === undefined ? '' : `sha256:${sha256}`,
      localPath: path,
    }
  }
  return undefined
}

/** 内置件的一条记录（manifest 缺失时 tag 为空、不校验 —— 仍然可装，如实报未校验）。 */
interface BundledDll {
  readonly path: string
  readonly tag: string
  readonly sha256: string | undefined
}

function readBundledDll(bundleDir: string, pluginId: string): BundledDll | undefined {
  if (bundleDir === '') return undefined
  const dll = join(bundleDir, `${pluginId}.dll`)
  if (!existsSync(dll)) return undefined
  let entry: { tag?: unknown; sha256?: unknown } = {}
  try {
    const manifest = JSON.parse(readFileSync(join(bundleDir, 'manifest.json'), 'utf8')) as Record<
      string,
      unknown
    >
    const raw = manifest[pluginId]
    if (raw !== null && typeof raw === 'object') entry = raw as typeof entry
  } catch {
    /* 没有 manifest：内置件仍在，只是没有版本与校验值 */
  }
  const sha256 =
    typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(entry.sha256)
      ? entry.sha256
      : undefined
  return {
    path: dll,
    tag: typeof entry.tag === 'string' ? entry.tag : '',
    sha256,
  }
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/**
 * 安装（或更新）**单个渠道插件**：下载 → 校验 → 解压到临时目录 → 只替换该插件的 DLL。
 *
 * 与 {@link installSource} 的 `plugins` 来源不同：那个来源是旧合集包，替换时会清空
 * 整个 `plugins/` 再解压；现在四个渠道是各自独立的插件，清空会把其它渠道一起删掉。
 *
 * 不变量：
 * - 校验不过一个字节不动；
 * - 只动 `<pluginId>.dll`，其它 DLL 原样保留；
 * - 写入失败把旧 DLL 放回（先备份到临时目录）；
 * - 压缩包里的其它文件（README / LICENSE / .h）不落入 `plugins/`，避免脏目录。
 *
 * 本层仍然**不碰 CPA 进程** —— 停 CPA 由调用方（`ops/plugin-update.ts`）负责。
 */
export async function installChannelPlugin(
  source: ChannelPluginInstallSource,
  options: ChannelPluginInstallOptions = {},
): Promise<ChannelPluginInstallOutcome> {
  const query = options.findAsset ?? findAsset
  const fetchTo = options.download ?? download
  const unzip = options.extract ?? extract
  const bundleDir = options.bundleDir ?? bundledPluginsDir()
  const step = (phase: string, detail: Record<string, unknown> = {}): void => {
    options.onStep?.({ phase, key: source.pluginId, ...detail })
  }

  /**
   * 上游拿不到时的**包内置兜底**：复制随 npm 包发布的 DLL。
   *
   * - 只在上游侧失败（查询 / 下载）时调用；校验不过不兜（那是包损坏，要报出来）；
   * - manifest 有 sha256 就验（防包被截断 / 篡改），没有就装但如实 `verified: false`；
   * - 成功必须标 `offline: true` —— 内置版本可能比上游旧，界面要说清。
   * 没有内置件时返回 `undefined`，由调用方给出原来的上游失败原因。
   */
  function installFromBundle(upstreamError: string): ChannelPluginInstallOutcome | undefined {
    const bundled = readBundledDll(bundleDir, source.pluginId)
    if (bundled === undefined) return undefined
    step('bundled', { tag: bundled.tag, upstream: upstreamError })
    if (bundled.sha256 !== undefined && sha256File(bundled.path) !== bundled.sha256) {
      return {
        ok: false,
        error: `内置 ${source.pluginId}.dll 校验失败（上游也拿不到：${upstreamError}）—— 包可能损坏`,
      }
    }
    const destDir = managedPluginsDir()
    mkdirSync(destDir, { recursive: true })
    const dest = join(destDir, `${source.pluginId}.dll`)
    try {
      copyFileSync(bundled.path, dest)
    } catch (error) {
      return {
        ok: false,
        error: `内置 dll 写入失败：${error instanceof Error ? error.message : String(error)}`,
      }
    }
    return {
      ok: true,
      tag: bundled.tag,
      name: `${source.pluginId}.dll（内置）`,
      verified: bundled.sha256 !== undefined,
      offline: true,
    }
  }

  let asset: Asset
  if (options.asset !== undefined) {
    asset = options.asset
  } else {
    step('query')
    try {
      asset = await query(source)
    } catch (error) {
      const upstreamError = `release 查询失败：${error instanceof Error ? error.message : String(error)}`
      return installFromBundle(upstreamError) ?? { ok: false, error: upstreamError }
    }
  }
  step('download', { name: asset.name, size: asset.size })

  let downloaded: Downloaded
  try {
    downloaded = await fetchTo(asset)
  } catch (error) {
    const upstreamError = `下载失败：${error instanceof Error ? error.message : String(error)}`
    return installFromBundle(upstreamError) ?? { ok: false, error: upstreamError }
  }

  const check = verify(downloaded, asset.digest)
  if (!check.ok) {
    return {
      ok: false,
      error: `sha256 不匹配（期望 ${check.expected}，实际 ${check.actual}）`,
    }
  }

  const staging = mkdtempSync(join(tmpdir(), 'dsh-cpa-switch-plugin-'))
  try {
    step('extract')
    const extracted = await unzip(downloaded.path, staging)
    if (!extracted.ok) {
      return { ok: false, error: `解压失败：${String(extracted.error)}` }
    }
    const dll = findFile(staging, `${source.pluginId}.dll`)
    if (dll === '') {
      return { ok: false, error: `压缩包里找不到 ${source.pluginId}.dll` }
    }

    const destDir = managedPluginsDir()
    mkdirSync(destDir, { recursive: true })
    const dest = join(destDir, `${source.pluginId}.dll`)
    const backup = join(staging, 'previous.dll')
    const hadPrevious = existsSync(dest)
    if (hadPrevious) copyFileSync(dest, backup)
    try {
      copyFileSync(dll, dest)
    } catch (error) {
      if (hadPrevious) {
        try {
          copyFileSync(backup, dest)
        } catch {
          /* 放不回去已经是最坏情况，下面如实报错，旧件仍在临时目录被清理前存在 */
        }
      }
      return {
        ok: false,
        error: `写入 ${source.pluginId}.dll 失败：${error instanceof Error ? error.message : String(error)}`,
      }
    }
    return {
      ok: true,
      tag: asset.tag,
      name: asset.name,
      verified: check.skipped !== true,
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
