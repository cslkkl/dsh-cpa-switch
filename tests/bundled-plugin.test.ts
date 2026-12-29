/**
 * 包内置渠道 DLL 的兜底判据（2026-12-29 实机：受限网络下 GitHub 查询通、
 * release 二进制下载不通 —— 全新机器装得上 npm 包、装不上任何渠道插件，
 * 所有页签 404，「修复 / 更新」同样要下载、同样失败）。
 *
 * 钉住四条：
 * 1. 上游查询 / 下载失败 → 复制 `vendor/plugins/<pluginId>.dll`，结果标 `offline`；
 * 2. 没有内置件 → 原样报上游失败（不静默、不编成功）；
 * 3. 内置件 sha256 不匹配 → 报「包可能损坏」，**不装**（坏 dll 落盘比 404 更难查）；
 * 4. 上游成功时内置件完全不参与（兜底不是首选，不改变「先试最新」的口径）。
 *
 * ⚠️ 不碰网络、不碰真实目录：`DSH_HOME` 指临时目录，内置件是测试自己摆的假 dll。
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { installChannelPlugin } from '../src/setup/install.ts'
import { installSource } from '../src/setup/install.ts'
import type { ChannelPluginInstallSource } from '../src/setup/install.ts'
import type { Asset } from '../src/setup/download.ts'

const SOURCE: ChannelPluginInstallSource = {
  pluginId: 'cpa-workbuddy',
  latestApi: 'https://api.github.com/repos/ygq-future/cpa-workbuddy/releases/latest',
  mirrors: [],
  assetPattern: /^cpa-workbuddy_[\d.]+_windows_amd64\.zip$/u,
}

const DLL_CONTENT = 'fake-dll-bytes'
const DLL_SHA256 = createHash('sha256').update(DLL_CONTENT).digest('hex')

let home = ''
let bundleDir = ''
let pluginsDir = ''

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cpa-bundled-'))
  process.env.DSH_HOME = home
  bundleDir = join(home, 'bundle')
  pluginsDir = join(home, 'cpa-panel', 'runtime', 'cpa', 'plugins')
  mkdirSync(bundleDir, { recursive: true })
})

afterEach(() => {
  delete process.env.DSH_HOME
  rmSync(home, { recursive: true, force: true })
})

function writeBundle(sha256: string = DLL_SHA256): void {
  writeFileSync(join(bundleDir, 'cpa-workbuddy.dll'), DLL_CONTENT, 'utf8')
  writeFileSync(
    join(bundleDir, 'manifest.json'),
    JSON.stringify({ 'cpa-workbuddy': { tag: 'v0.2.3', sha256, size: DLL_CONTENT.length } }),
    'utf8',
  )
}

const queryFails = {
  findAsset: async () => {
    throw new Error('connect ETIMEDOUT')
  },
}

/** 落点必须在 `beforeEach` 之后求值（顶层求值会拿到空的 `pluginsDir`）。 */
const destDll = (): string => join(pluginsDir, 'cpa-workbuddy.dll')

describe('installChannelPlugin：包内置兜底', () => {
  it('上游查询失败 → 复制内置 dll，标 offline，tag 取 manifest', async () => {
    writeBundle()
    const result = await installChannelPlugin(SOURCE, { ...queryFails, bundleDir })
    expect(result).toMatchObject({ ok: true, offline: true, tag: 'v0.2.3', verified: true })
    expect(readFileSync(destDll(), 'utf8')).toBe(DLL_CONTENT)
  })

  it('上游下载失败 → 同样回退内置', async () => {
    writeBundle()
    const asset: Asset = {
      tag: 'v0.2.3',
      name: 'cpa-workbuddy_0.2.3_windows_amd64.zip',
      url: 'https://example.invalid/a.zip',
      size: 1,
      digest: `sha256:${DLL_SHA256}`,
    }
    const result = await installChannelPlugin(SOURCE, {
      findAsset: async () => asset,
      download: async () => {
        throw new Error('socket hang up')
      },
      bundleDir,
    })
    expect(result).toMatchObject({ ok: true, offline: true })
    expect(readFileSync(destDll(), 'utf8')).toBe(DLL_CONTENT)
  })

  it('没有内置件 → 原样报上游失败（不静默、不编成功）', async () => {
    const result = await installChannelPlugin(SOURCE, { ...queryFails, bundleDir })
    expect(result.ok).toBe(false)
    expect(String(result.error)).toContain('release 查询失败')
    expect(existsSync(destDll())).toBe(false)
  })

  it('⚠️ 内置件 sha256 不匹配 → 报包损坏且不装（坏 dll 落盘比 404 更难查）', async () => {
    writeBundle('0'.repeat(64))
    const result = await installChannelPlugin(SOURCE, { ...queryFails, bundleDir })
    expect(result.ok).toBe(false)
    expect(String(result.error)).toContain('校验失败')
    expect(existsSync(destDll())).toBe(false)
  })

  it('上游成功时内置件不参与（兜底不是首选）', async () => {
    writeBundle('0'.repeat(64))
    const asset: Asset = {
      tag: 'v0.9.9',
      name: 'cpa-workbuddy_0.9.9_windows_amd64.zip',
      url: 'https://example.invalid/new.zip',
      size: 1,
      digest: `sha256:${DLL_SHA256}`,
    }
    const result = await installChannelPlugin(SOURCE, {
      findAsset: async () => asset,
      download: async () => ({
        path: join(home, 'dl.zip'),
        sha256: DLL_SHA256,
        size: 1,
      }),
      extract: async (_zip, dest) => {
        mkdirSync(dest, { recursive: true })
        writeFileSync(join(dest, 'cpa-workbuddy.dll'), 'fresh-from-upstream', 'utf8')
        return { ok: true }
      },
      bundleDir,
    })
    expect(result).toMatchObject({ ok: true, tag: 'v0.9.9' })
    expect(result.offline).toBeUndefined()
    expect(readFileSync(destDll(), 'utf8')).toBe('fresh-from-upstream')
  })
})

/**
 * 包内置 **CPA 本体**归档的兜底（2026-12-30 实机：渠道 dll 兜底后，「升级本体」
 * 这一步同样要下 GitHub —— 受限网络下照样失败，本体必须随包发）。
 */
describe('installSource：包内置本体归档', () => {
  function fakeZipAsset(): Asset {
    const zip = join(home, 'CLIProxyAPI_9.9.9_windows_amd64.zip')
    writeFileSync(zip, 'fake-zip-bytes', 'utf8')
    return {
      tag: 'v9.9.9',
      name: 'CLIProxyAPI_9.9.9_windows_amd64.zip',
      url: `file:${zip}`,
      size: 13,
      digest: '',
      localPath: zip,
    }
  }

  it('上游查询失败 → 解包内置 zip，标 offline', async () => {
    const result = await installSource('cpa', {
      findAsset: async () => {
        throw new Error('simulated: GitHub blocked')
      },
      bundledCpa: () => fakeZipAsset(),
      extract: async (_zip, dest) => {
        mkdirSync(dest, { recursive: true })
        writeFileSync(join(dest, 'cli-proxy-api.exe'), 'bundled-core', 'utf8')
        return { ok: true }
      },
    })
    expect(result).toMatchObject({ ok: true, offline: true, tag: 'v9.9.9' })
    expect(
      readFileSync(join(home, 'cpa-panel', 'runtime', 'cpa', 'cli-proxy-api.exe'), 'utf8'),
    ).toBe('bundled-core')
  })

  it('查询通但下载中断 → 同样退内置件（典型形态：api 可达、release CDN 不可达）', async () => {
    const result = await installSource('cpa', {
      findAsset: async () => ({
        tag: 'v9.9.9',
        name: 'CLIProxyAPI_9.9.9_windows_amd64.zip',
        url: 'https://example.invalid/x.zip',
        size: 1,
        digest: '',
      }),
      download: ((asset: Asset) => {
        if (asset.localPath === undefined) throw new Error('socket hang up')
        return Promise.resolve({ path: asset.localPath, sha256: '', size: asset.size })
      }) as typeof import('../src/setup/download.ts').download,
      bundledCpa: () => fakeZipAsset(),
      extract: async (_zip, dest) => {
        mkdirSync(dest, { recursive: true })
        writeFileSync(join(dest, 'cli-proxy-api.exe'), 'bundled-core', 'utf8')
        return { ok: true }
      },
    })
    expect(result).toMatchObject({ ok: true, offline: true })
  })
})
