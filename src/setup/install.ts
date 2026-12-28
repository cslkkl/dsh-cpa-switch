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
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
     * 而注入点（`options.findAsset`）换的只是「怎么问网络」。判据里归档目录
     * 默认是空的（`DSH_HOME` 指临时目录），所以这条回退在测试中自然为空转。
     */
    const archived = readOfflineArchive(source)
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
    return { ok: false, phase: 'download', error: (error as Error).message }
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
}

/** 单插件更新的选项（复用安装注入点；可传入已经查到的资产，避免重复打 GitHub）。 */
export interface ChannelPluginInstallOptions extends InstallDeps {
  readonly asset?: Asset | undefined
  readonly onStep?: (step: SetupStep) => void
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
  const step = (phase: string, detail: Record<string, unknown> = {}): void => {
    options.onStep?.({ phase, key: source.pluginId, ...detail })
  }

  let asset: Asset
  if (options.asset !== undefined) {
    asset = options.asset
  } else {
    step('query')
    try {
      asset = await query(source)
    } catch (error) {
      return {
        ok: false,
        error: `release 查询失败：${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }
  step('download', { name: asset.name, size: asset.size })

  let downloaded: Downloaded
  try {
    downloaded = await fetchTo(asset)
  } catch (error) {
    return {
      ok: false,
      error: `下载失败：${error instanceof Error ? error.message : String(error)}`,
    }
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
