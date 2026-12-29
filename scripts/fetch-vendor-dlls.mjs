#!/usr/bin/env node
/**
 * 把各托管渠道的上游插件 DLL **打进包内**（`vendor/plugins/`），供安装链路在
 * GitHub 不可达时离线兜底。
 *
 * 为什么需要它（2026-12-29 实机）：受限网络（典型如国内直连）下
 * `api.github.com` 查询通、release 二进制下载不通 —— 全新机器装得上 npm 包、
 * 装不上渠道插件，所有渠道页签 404，而「修复 / 更新」同样要下载、同样失败。
 * 用户能装上 `dsh-cpa-switch` 这个 npm 包，说明 npm（含国内镜像）是通的 ——
 * 把 dll 随包发布，就把「装插件」和「访问 GitHub」解耦了。
 *
 * 口径：
 * - **兜底不是首选**：运行时永远先试上游最新，拿不到才用包内置的（见
 *   `src/setup/install.ts` 的 `installChannelPlugin`）。内置版本会随时间变旧，
 *   用它时装载结果必须标 `offline`，界面说清「这是内置版本，不是刚从上游拿的」。
 * - **不进 git**：约 67 MB 二进制进历史不可逆。`vendor/` 由 `.gitignore` 挡掉，
 *   只在 `prepack`（npm pack / publish 前）生成 —— 发布方能访问 GitHub，
 *   消费方不需要。
 * - 校验：manifest 记 sha256，运行时复制前再验一次，包损坏不会静默装坏件。
 *
 * 用法：`node scripts/fetch-vendor-dlls.mjs`（幂等；`--force` 无视 tag 相同重下）。
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const vendorDir = join(root, 'vendor', 'plugins')
const manifestPath = join(vendorDir, 'manifest.json')
/** CPA 本体的内置归档（zip 原样存，`installSource` 直接解）—— 本体升级也要下 GitHub，
 *  受限网络下同样注定失败；唯一不依赖用户网络的办法是随包发（2026-12-30 实机）。 */
const vendorCpaDir = join(root, 'vendor', 'cpa')
const cpaManifestPath = join(vendorCpaDir, 'manifest.json')
const force = process.argv.includes('--force')

/** 与 `src/channel-plugin-updates.ts` 同一份事实源（直接 import，不再抄表）。 */
const { CHANNEL_PLUGIN_UPDATE_SOURCES } = await import('../src/channel-plugin-updates.ts')
const { SOURCES } = await import('../src/setup/paths.ts')

/** 递归找文件名（zip 里可能带一层目录）。 */
function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const hit = findFile(full, name)
      if (hit !== '') return hit
    } else if (entry.name === name) {
      return full
    }
  }
  return ''
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** GitHub Release 形状的最新一条（只取需要的字段）。 */
async function latestRelease(latestApi) {
  const res = await fetch(latestApi, {
    headers: {
      'user-agent': 'dsh-cpa-switch-vendor',
      accept: 'application/vnd.github+json',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
  return await res.json()
}

/** 下载带重试：GitHub 大资产偶发连接重置（实测 minimax / freetier 首发即断），
 *  一次失败就整包阻断发布太脆。 */
async function downloadTo(url, dest) {
  let lastError
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
      return
    } catch (error) {
      lastError = error
      console.error(`  重试 ${attempt}/3：${error.message}`)
    }
  }
  throw new Error(`下载失败（三次）：${lastError.message}`)
}

let manifest = {}
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
} catch {
  /* 首次生成 */
}
mkdirSync(vendorDir, { recursive: true })
let changed = false

for (const source of CHANNEL_PLUGIN_UPDATE_SOURCES) {
  if (source.unavailable === true) {
    console.log(`skip ${source.pluginId}（无可用上游）`)
    continue
  }
  let release
  try {
    release = await latestRelease(source.latestApi)
  } catch (error) {
    console.error(`FAIL ${source.pluginId}: 查询 latest 失败：${error.message}`)
    process.exitCode = 1
    continue
  }
  const asset = (release.assets ?? []).find((a) => source.assetPattern.test(a.name))
  if (asset === undefined) {
    console.error(`FAIL ${source.pluginId}: release ${release.tag_name} 没有 windows_amd64 资产`)
    process.exitCode = 1
    continue
  }
  const known = manifest[source.pluginId]
  if (
    !force &&
    known?.tag === release.tag_name &&
    existsSync(join(vendorDir, `${source.pluginId}.dll`))
  ) {
    console.log(`reuse ${source.pluginId} ${release.tag_name}（--force 重下）`)
    continue
  }

  const staging = mkdtempSync(join(tmpdir(), 'cpa-vendor-'))
  try {
    const zip = join(staging, asset.name)
    console.log(`fetch ${source.pluginId} ${release.tag_name} ← ${asset.name}`)
    await downloadTo(asset.browser_download_url, zip)
    // 与 src/setup/download.ts 的 extract 同口径：Windows 上用 System32 的 bsdtar，
    // 不碰 PATH —— Git 自带的 GNU tar 排在前面时解 zip 会「tar 退出码 1」。
    const bsdtar =
      process.platform === 'win32'
        ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
        : 'tar'
    const out = spawnSync(existsSync(bsdtar) ? bsdtar : 'tar', ['-xf', zip, '-C', staging], {
      stdio: 'inherit',
    })
    if (out.status !== 0) throw new Error(`tar 解压失败（退出码 ${out.status}）`)
    const dll = findFile(staging, `${source.pluginId}.dll`)
    if (dll === '') throw new Error(`压缩包里找不到 ${source.pluginId}.dll`)
    copyFileSync(dll, join(vendorDir, `${source.pluginId}.dll`))
    manifest[source.pluginId] = {
      tag: release.tag_name,
      sha256: sha256(join(vendorDir, `${source.pluginId}.dll`)),
      size: statSync(join(vendorDir, `${source.pluginId}.dll`)).size,
      repo: source.repo,
      fetchedAt: new Date().toISOString(),
    }
    changed = true
  } catch (error) {
    console.error(`FAIL ${source.pluginId}: ${error.message}`)
    process.exitCode = 1
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (changed || !existsSync(manifestPath)) {
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}
const packed = Object.keys(manifest).filter((id) => existsSync(join(vendorDir, `${id}.dll`)))
console.log(`vendor: ${packed.length} 个 dll → vendor/plugins/（${packed.join(', ')}）`)
if (packed.length === 0) {
  console.error('没有任何内置件 —— 发布被阻断（否则用户拿到的是没有兜底的包）')
  process.exitCode = 1
}

/**
 * ── CPA 本体归档（zip 原样存，`installSource` 直接解）──
 * 升级本体同样要下 GitHub：受限网络下「自动升级本体」注定失败（2026-12-30 实机），
 * 唯一不依赖用户网络的办法是随包发。只保留最新一份，包不滚雪球。
 */
const cpaSource = SOURCES.cpa
let cpaManifest = {}
try {
  cpaManifest = JSON.parse(readFileSync(cpaManifestPath, 'utf8'))
} catch {
  /* 首次生成 */
}
mkdirSync(vendorCpaDir, { recursive: true })
try {
  const release = await latestRelease(cpaSource.latestApi)
  const asset = (release.assets ?? []).find((a) => cpaSource.assetPattern.test(a.name))
  if (asset === undefined) throw new Error(`release ${release.tag_name} 没有 windows_amd64 资产`)
  const known = cpaManifest[asset.name]
  if (known?.tag === release.tag_name && existsSync(join(vendorCpaDir, asset.name))) {
    console.log(`reuse cpa ${release.tag_name}`)
  } else {
    console.log(`fetch cpa core ${release.tag_name} ← ${asset.name}`)
    await downloadTo(asset.browser_download_url, join(vendorCpaDir, asset.name))
    for (const stale of Object.keys(cpaManifest)) {
      if (stale !== asset.name) {
        rmSync(join(vendorCpaDir, stale), { force: true })
        delete cpaManifest[stale]
      }
    }
    cpaManifest[asset.name] = {
      tag: release.tag_name,
      sha256: sha256(join(vendorCpaDir, asset.name)),
      size: statSync(join(vendorCpaDir, asset.name)).size,
      repo: cpaSource.repo,
      fetchedAt: new Date().toISOString(),
    }
    writeFileSync(cpaManifestPath, `${JSON.stringify(cpaManifest, null, 2)}\n`, 'utf8')
  }
} catch (error) {
  console.error(`FAIL cpa core: ${error.message}`)
  process.exitCode = 1
}
