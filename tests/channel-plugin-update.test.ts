/**
 * 按渠道检查/更新上游插件的判据。
 *
 * 各渠道各有上游（cpa-workbuddy / loomy / cpa-minimax-oauth / freetier）；Trae 的旧
 * 上游仓库已 404。这里钉住：版本从 CPA 元数据读、tag 的 `v` 前缀不影响比较、单个渠道
 * 查询失败不拖垮其它渠道、更新只替换有更新的 DLL 且不动其它渠道、失败要还原旧件。
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { CpaGateway } from '../src/gateway.ts'
import { createPluginUpdateOps } from '../src/ops/plugin-update.ts'
import type { CpaRuntime } from '../src/runtime.ts'
import { installChannelPlugin } from '../src/setup/install.ts'
import type { InstallDeps } from '../src/setup/install.ts'
import type { SetupSession } from '../src/setup/index.ts'

let home = ''
let pluginsDir = ''

const PLUGINS_PAYLOAD = {
  plugins: [
    { id: 'cpa-workbuddy', metadata: { version: '0.2.2' } },
    { id: 'trae', metadata: { version: '0.12.82' } },
    { id: 'loomy', metadata: { version: '1.0.12' } },
    { id: 'cpa-minimax-oauth', metadata: { version: '0.8.0' } },
    { id: 'freetier', metadata: { version: '0.1.85' } },
  ],
}

function fakeGateway(
  payload: unknown | (() => unknown) = PLUGINS_PAYLOAD,
  failure?: Error,
): CpaGateway {
  return {
    async fetch(path: string): Promise<unknown> {
      if (path !== '/v0/management/plugins') throw new Error(`unexpected CPA call: ${path}`)
      if (failure !== undefined) throw failure
      return typeof payload === 'function' ? payload() : payload
    },
  } as unknown as CpaGateway
}

function fakeRuntime(
  status: unknown,
  stop: unknown = { stopped: true },
  counts?: { stop: number },
): CpaRuntime {
  return {
    status: async () => status,
    stop: async () => {
      if (counts !== undefined) counts.stop += 1
      return stop
    },
  } as unknown as CpaRuntime
}

interface AssetSpec {
  readonly name: string
  readonly content: string
}

const ASSETS: Record<string, AssetSpec> = {
  'cpa-workbuddy_0.2.3_windows_amd64.zip': {
    name: 'cpa-workbuddy_0.2.3_windows_amd64.zip',
    content: 'new-cpa-workbuddy',
  },
  'cpa-minimax-oauth_0.8.1_windows_amd64.zip': {
    name: 'cpa-minimax-oauth_0.8.1_windows_amd64.zip',
    content: 'new-cpa-minimax-oauth',
  },
  'loomy_1.0.12_windows_amd64.zip': {
    name: 'loomy_1.0.12_windows_amd64.zip',
    content: 'new-loomy',
  },
  'freetier_0.1.86_windows_amd64.zip': {
    name: 'freetier_0.1.86_windows_amd64.zip',
    content: 'new-freetier',
  },
}

function dllForZip(name: string): string | undefined {
  if (name.startsWith('cpa-workbuddy_')) return 'cpa-workbuddy.dll'
  if (name.startsWith('cpa-minimax-oauth_')) return 'cpa-minimax-oauth.dll'
  if (name.startsWith('loomy_')) return 'loomy.dll'
  if (name.startsWith('freetier_')) return 'freetier.dll'
  return undefined
}

/** 假下载 + 假解压：解压时只把对应的 DLL 写进 staging（模拟真实 zip 里的 `*.dll`）。 */
function fakeInstall(overrides: InstallDeps = {}): InstallDeps {
  return {
    /** 隔离开发机的真实 `vendor/`（见 `InstallDeps.bundleDir`）。 */
    bundleDir: '',
    findAsset: async (source: { latestApi: string }) => {
      const byRepo: Record<string, { tag: string; name: string }> = {
        'ygq-future': {
          tag: 'v0.2.3',
          name: ASSETS['cpa-workbuddy_0.2.3_windows_amd64.zip']!.name,
        },
        MYSTERY2019: {
          tag: 'v1.0.12',
          name: ASSETS['loomy_1.0.12_windows_amd64.zip']!.name,
        },
        enihsyou: {
          tag: 'v0.8.1',
          name: ASSETS['cpa-minimax-oauth_0.8.1_windows_amd64.zip']!.name,
        },
        cxy2730: {
          tag: 'v0.1.86',
          name: ASSETS['freetier_0.1.86_windows_amd64.zip']!.name,
        },
      }
      const repo = Object.keys(byRepo).find((key) => source.latestApi.includes(key))
      const hit = repo === undefined ? undefined : byRepo[repo]
      if (hit === undefined) throw new Error('release 查询失败：404')
      return {
        tag: hit.tag,
        name: hit.name,
        url: `https://example.invalid/${hit.name}`,
        size: 1,
        digest: 'sha256:deadbeef',
      }
    },
    download: async (asset: { name: string }) => ({
      path: join(home, asset.name),
      sha256: 'deadbeef',
      size: 1,
    }),
    extract: async (zipPath: string, destDir: string) => {
      const name = basename(zipPath)
      const spec = ASSETS[name]
      const dll = dllForZip(name)
      if (spec === undefined || dll === undefined) return { ok: false, error: 'unknown zip' }
      writeFileSync(join(destDir, dll), spec.content, 'utf8')
      return { ok: true }
    },
    ...overrides,
  }
}

function makeOps(options: {
  gateway?: CpaGateway
  install?: InstallDeps
  runtime?: CpaRuntime
  setup?: SetupSession
}): ReturnType<typeof createPluginUpdateOps> {
  return createPluginUpdateOps({
    runtime: options.runtime ?? fakeRuntime({ running: false, owned: false, foreign: false }),
    setup: options.setup ?? ({} as SetupSession),
    gateway: options.gateway ?? fakeGateway(),
    install: options.install ?? fakeInstall(),
    // 复检重试在生产等 2 秒（插件注册是异步的），判据不等。
    verifyDelayMs: 0,
  })
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cpa-channel-update-'))
  pluginsDir = join(home, '.dsh', 'cpa-panel', 'runtime', 'cpa', 'plugins')
  mkdirSync(pluginsDir, { recursive: true })
  process.env.DSH_HOME = join(home, '.dsh')
})

afterEach(() => {
  delete process.env.DSH_HOME
  rmSync(home, { recursive: true, force: true })
})

describe('checkChannels：按渠道读已装版本并查上游', () => {
  it('读 CPA 元数据；WorkBuddy/MiniMax/小浣熊有更新，Loomy 已最新，Trae 无上游源且不查询', async () => {
    const queried: string[] = []
    const inner = fakeInstall()
    const ops = makeOps({
      install: {
        ...inner,
        findAsset: async (source) => {
          queried.push(source.latestApi)
          return await inner.findAsset!(source)
        },
      },
    })
    const result = await ops.checkChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(result.entries.map((entry) => entry.channel)).toEqual([
      'workbuddy',
      'trae',
      'loomy',
      'minimax-oauth',
      'raccoon',
    ])
    const byChannel = Object.fromEntries(result.entries.map((entry) => [entry.channel, entry]))
    expect(byChannel['workbuddy']).toMatchObject({
      installed: '0.2.2',
      latest: 'v0.2.3',
      hasUpdate: true,
    })
    expect(byChannel['loomy']).toMatchObject({
      installed: '1.0.12',
      latest: 'v1.0.12',
      hasUpdate: false,
    })
    expect(byChannel['minimax-oauth']).toMatchObject({
      installed: '0.8.0',
      latest: 'v0.8.1',
      hasUpdate: true,
    })
    expect(byChannel['raccoon']).toMatchObject({
      label: '商汤小浣熊',
      pluginId: 'freetier',
      installed: '0.1.85',
      latest: 'v0.1.86',
      hasUpdate: true,
    })
    expect(byChannel['trae']).toMatchObject({ installed: '0.12.82', unavailable: true })
    expect(byChannel['trae']?.error).toBeUndefined()
    expect(queried).toHaveLength(4)
    expect(queried.some((url) => url.includes('mmqz'))).toBe(false)
  })

  it('单个渠道查不到上游只写在自己的 error 上，其它渠道照常', async () => {
    const inner = fakeInstall()
    const ops = makeOps({
      install: {
        ...inner,
        findAsset: async (source) => {
          if (source.latestApi.includes('MYSTERY2019')) throw new Error('release 查询失败：403')
          return await inner.findAsset!(source)
        },
      },
    })
    const result = await ops.checkChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    const loomy = result.entries.find((entry) => entry.channel === 'loomy')
    expect(loomy?.error).toContain('403')
    expect(loomy?.latest).toBeUndefined()
    expect(loomy?.hasUpdate).toBeUndefined()
    expect(result.entries.find((entry) => entry.channel === 'workbuddy')?.hasUpdate).toBe(true)
  })

  it('CPA 插件清单读不到 → 整条检查失败，不瞎猜已装版本', async () => {
    const ops = makeOps({ gateway: fakeGateway(undefined, new Error('connect ECONNREFUSED')) })
    const result = await ops.checkChannels()
    expect(result.ok).toBe(false)
    if (result.ok !== false) throw new Error('unreachable')
    expect(result.reason).toBe('plugin-list-failed')
    expect(result.error).toContain('ECONNREFUSED')
  })

  it('清单里缺某插件时 installed=null、hasUpdate 缺失（不知道）', async () => {
    const ops = makeOps({
      gateway: fakeGateway({ plugins: [{ id: 'cpa-workbuddy', metadata: { version: '0.2.2' } }] }),
    })
    const result = await ops.checkChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    const loomy = result.entries.find((entry) => entry.channel === 'loomy')
    expect(loomy?.installed).toBeNull()
    expect('hasUpdate' in (loomy ?? {})).toBe(false)
  })
})

describe('updateChannels：只更新有更新且已查到的插件', () => {
  beforeEach(() => {
    for (const dll of [
      'cpa-workbuddy.dll',
      'loomy.dll',
      'cpa-minimax-oauth.dll',
      'trae.dll',
      'freetier.dll',
    ]) {
      writeFileSync(join(pluginsDir, dll), `old-${dll}`, 'utf8')
    }
  })

  it('停一次 CPA；只换 WorkBuddy、MiniMax 与 freetier 的 DLL，其它渠道不动，并把结果报出来', async () => {
    const counts = { stop: 0 }
    const ops = makeOps({
      runtime: fakeRuntime(
        { running: true, owned: true, foreign: false },
        { stopped: true },
        counts,
      ),
    })
    const result = await ops.updateChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(counts.stop).toBe(1)
    expect(result.stopped).toBe(true)
    expect(result.updated.map((item) => item.channel).sort()).toEqual([
      'minimax-oauth',
      'raccoon',
      'workbuddy',
    ])
    expect(result.updated.find((item) => item.channel === 'workbuddy')?.tag).toBe('v0.2.3')
    expect(result.failed).toEqual([])
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe('new-cpa-workbuddy')
    expect(readFileSync(join(pluginsDir, 'cpa-minimax-oauth.dll'), 'utf8')).toBe(
      'new-cpa-minimax-oauth',
    )
    expect(readFileSync(join(pluginsDir, 'freetier.dll'), 'utf8')).toBe('new-freetier')
    // 已最新的 Loomy 与无上游的 Trae 原样保留
    expect(readFileSync(join(pluginsDir, 'loomy.dll'), 'utf8')).toBe('old-loomy.dll')
    expect(readFileSync(join(pluginsDir, 'trae.dll'), 'utf8')).toBe('old-trae.dll')
    // 解压包里的其它文件（LICENSE/VERSION…）不落进 plugins
    expect(existsSync(join(pluginsDir, 'LICENSE'))).toBe(false)
  })

  it('只更新指定渠道（channels 过滤）；已最新的渠道不触发停 CPA', async () => {
    const counts = { stop: 0 }
    const ops = makeOps({
      runtime: fakeRuntime(
        { running: true, owned: true, foreign: false },
        { stopped: true },
        counts,
      ),
    })
    const result = await ops.updateChannels(['loomy'])
    expect(result).toEqual({ ok: true, stopped: false, updated: [], failed: [] })
    expect(counts.stop).toBe(0)
    expect(readFileSync(join(pluginsDir, 'loomy.dll'), 'utf8')).toBe('old-loomy.dll')
  })

  it('一个插件更新失败 → 旧 DLL 还原，另一个成功，failed 里点名原因', async () => {
    const base = fakeInstall()
    const ops = makeOps({
      runtime: fakeRuntime({ running: true, owned: true, foreign: false }),
      install: {
        ...base,
        extract: async (zipPath: string, destDir: string) => {
          if (basename(zipPath).startsWith('cpa-minimax-oauth')) {
            return { ok: false, error: 'tar 退出码 2' }
          }
          return await base.extract!(zipPath, destDir)
        },
      },
    })
    const result = await ops.updateChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(result.updated.map((item) => item.channel)).toEqual(['workbuddy', 'raccoon'])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.channel).toBe('minimax-oauth')
    expect(result.failed[0]?.error).toContain('解压失败')
    expect(readFileSync(join(pluginsDir, 'cpa-minimax-oauth.dll'), 'utf8')).toBe(
      'old-cpa-minimax-oauth.dll',
    )
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe('new-cpa-workbuddy')
  })

  it('外部 CPA 实例：拒绝且不尝试停它', async () => {
    const counts = { stop: 0 }
    const ops = makeOps({
      runtime: fakeRuntime(
        { running: true, owned: false, foreign: true },
        { stopped: false },
        counts,
      ),
    })
    const result = await ops.updateChannels()
    expect(result.ok).toBe(false)
    if (result.ok !== false) throw new Error('unreachable')
    expect(result.reason).toBe('foreign-instance')
    expect(counts.stop).toBe(0)
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe(
      'old-cpa-workbuddy.dll',
    )
  })

  it('更新后给已有 config.yaml 补上新插件的 enabled 块（否则 CPA 默认不加载 freetier）', async () => {
    const configPath = join(home, '.dsh', 'cpa-panel', 'runtime', 'cpa', 'config.yaml')
    writeFileSync(
      configPath,
      [
        'config-version: 8',
        'plugins:',
        '  enabled: true',
        '  dir: plugins',
        '  configs:',
        '    cpa-workbuddy:',
        '      enabled: true',
        '    cpa-minimax-oauth:',
        '      enabled: true',
        '',
      ].join('\n'),
      'utf8',
    )
    const ops = makeOps({
      runtime: fakeRuntime({ running: true, owned: true, foreign: false }),
    })
    const result = await ops.updateChannels(['raccoon'])
    expect(result.ok).toBe(true)
    const after = readFileSync(configPath, 'utf8')
    expect(after).toContain('    freetier:\n      enabled: true')
    // 已有块保留原样
    expect(after).toContain('    cpa-workbuddy:\n      enabled: true')
    expect(after).toContain('    cpa-minimax-oauth:\n      enabled: true')
    expect(after.match(/freetier:/gu)).toHaveLength(1)
  })
})

describe('installChannelPlugin：单插件替换的失败边界', () => {
  const source = {
    channel: 'workbuddy',
    pluginId: 'cpa-workbuddy',
    repo: 'ygq-future/cpa-workbuddy',
    latestApi: 'https://api.github.com/repos/ygq-future/cpa-workbuddy/releases/latest',
    mirrors: [] as const,
    assetPattern: /^cpa-workbuddy_[\d.]+_windows_amd64\.zip$/u,
  }

  it('sha256 不匹配时一个字节都不动，也不解压', async () => {
    writeFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'old', 'utf8')
    let extracted = false
    const outcome = await installChannelPlugin(source, {
      asset: {
        tag: 'v0.2.3',
        name: 'cpa-workbuddy_0.2.3_windows_amd64.zip',
        url: 'https://example.invalid/x.zip',
        size: 1,
        digest: 'sha256:expected',
      },
      download: async () => ({ path: join(home, 'x.zip'), sha256: 'actual', size: 1 }),
      extract: async () => {
        extracted = true
        return { ok: true }
      },
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toContain('sha256')
    expect(extracted).toBe(false)
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe('old')
  })

  it('压缩包里没有目标 DLL 时失败，旧 DLL 保留', async () => {
    writeFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'old', 'utf8')
    const outcome = await installChannelPlugin(source, {
      asset: {
        tag: 'v0.2.3',
        name: 'cpa-workbuddy_0.2.3_windows_amd64.zip',
        url: 'https://example.invalid/x.zip',
        size: 1,
        digest: 'sha256:deadbeef',
      },
      download: async () => ({ path: join(home, 'x.zip'), sha256: 'deadbeef', size: 1 }),
      extract: async (_zip, dest) => {
        writeFileSync(join(dest, 'README.md'), 'no dll here', 'utf8')
        return { ok: true }
      },
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toContain('cpa-workbuddy.dll')
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe('old')
  })
})

describe('repairChannels：404 的渠道自愈（停 CPA → 补环境/换旧 DLL → 重启 CPA）', () => {
  const configPath = (): string => join(home, '.dsh', 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  beforeEach(() => {
    for (const dll of [
      'cpa-workbuddy.dll',
      'loomy.dll',
      'cpa-minimax-oauth.dll',
      'trae.dll',
      'freetier.dll',
    ]) {
      writeFileSync(join(pluginsDir, dll), `old-${dll}`, 'utf8')
    }
  })

  function runtimeWith(order: string[]): CpaRuntime {
    return {
      status: async () => ({ running: true, owned: true, foreign: false }),
      stop: async () => {
        order.push('stop')
        return { stopped: true }
      },
      ensure: async () => {
        order.push('ensure')
        return { running: true, owned: true }
      },
    } as unknown as CpaRuntime
  }

  it('停 CPA → setup.run 补环境 → 换过旧 DLL 并补 enabled → 重新拉起 CPA', async () => {
    writeFileSync(
      configPath(),
      [
        'config-version: 8',
        'plugins:',
        '  enabled: true',
        '  dir: plugins',
        '  configs:',
        '    cpa-workbuddy:',
        '      enabled: true',
        '    loomy:',
        '      enabled: true',
        '    cpa-minimax-oauth:',
        '      enabled: true',
        '',
      ].join('\n'),
      'utf8',
    )
    const order: string[] = []
    const ops = makeOps({
      runtime: runtimeWith(order),
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(result.started).toBe(true)
    expect(order).toEqual(['stop', 'setup.run', 'ensure'])
    expect(result.updated.map((item) => item.channel).sort()).toEqual([
      'minimax-oauth',
      'raccoon',
      'workbuddy',
    ])
    expect(result.failed).toEqual([])
    expect(readFileSync(join(pluginsDir, 'cpa-workbuddy.dll'), 'utf8')).toBe('new-cpa-workbuddy')
    expect(readFileSync(join(pluginsDir, 'freetier.dll'), 'utf8')).toBe('new-freetier')
    // 已最新的 Loomy 与无上游的 Trae 不动
    expect(readFileSync(join(pluginsDir, 'loomy.dll'), 'utf8')).toBe('old-loomy.dll')
    expect(readFileSync(join(pluginsDir, 'trae.dll'), 'utf8')).toBe('old-trae.dll')
    // 新装/更新的 freetier 补上了 enabled（否则 CPA 不加载它，继续 404）
    expect(readFileSync(configPath(), 'utf8')).toContain('    freetier:\n      enabled: true')
  })

  it('CPA 清单里没有该插件（DLL 在但没被加载/认出）：按上游重装最新版，重启后加载即算修好', async () => {
    const order: string[] = []
    let restarted = false
    const ops = makeOps({
      // 重启前 loomy 不在 CPA 清单里；重装 + 重启后回到完整清单（修复的终态判据）。
      gateway: fakeGateway(() =>
        restarted
          ? PLUGINS_PAYLOAD
          : { plugins: PLUGINS_PAYLOAD.plugins.filter((plugin) => plugin.id !== 'loomy') },
      ),
      runtime: {
        status: async () => ({ running: true, owned: true, foreign: false }),
        stop: async () => {
          order.push('stop')
          return { stopped: true }
        },
        ensure: async () => {
          restarted = true
          order.push('ensure')
          return { running: true, owned: true }
        },
      } as unknown as CpaRuntime,
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(result.updated.map((item) => item.channel)).toContain('loomy')
    expect(readFileSync(join(pluginsDir, 'loomy.dll'), 'utf8')).toBe('new-loomy')
    expect(order).toEqual(['stop', 'setup.run', 'ensure'])
  })

  it('⚠️ CPA 没跑 + prepare 里渠道下载失败：failed 带出原因（不把无信息成功留给界面）', async () => {
    // 全新机器 GitHub 下载不通正是这个形状：exe 在、渠道 dll 一个都没装上，
    // evaluated 读不到（CPA 没跑）—— prepare 的 downloaded 是失败原因的唯一出处。
    const order: string[] = []
    const ops = makeOps({
      runtime: {
        status: async () => ({ running: false, owned: false, foreign: false }),
        stop: async () => {
          order.push('stop')
          return { stopped: true }
        },
        ensure: async () => {
          order.push('ensure')
          return { running: true, owned: true }
        },
      } as unknown as CpaRuntime,
      setup: {
        run: async () => ({
          ok: true,
          downloaded: {
            cpa: { reused: true },
            plugins: { fallback: 'per-channel' },
            workbuddy: { failed: true, error: '下载失败：connect timeout' },
            'minimax-oauth': { failed: true, error: 'release 查询失败：503' },
            loomy: { reused: true },
            raccoon: { reused: true },
            trae: { skipped: 'unavailable' },
          },
        }),
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    expect(order).toEqual(['ensure'])
    expect(result.updated).toEqual([])
    expect(result.failed.map((item) => [item.channel, item.error])).toEqual([
      ['workbuddy', '下载失败：connect timeout'],
      ['minimax-oauth', 'release 查询失败：503'],
    ])
  })

  it('CPA 在跑且重装也失败：同渠道只报重装那条，不重复', async () => {
    const order: string[] = []
    const ops = makeOps({
      runtime: runtimeWith(order),
      install: fakeInstall({
        download: async () => {
          throw new Error('下载失败：EOF')
        },
      }),
      setup: {
        run: async () => ({
          ok: true,
          downloaded: { workbuddy: { failed: true, error: '下载失败：prepare-timeout' } },
        }),
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(true)
    if (result.ok !== true) throw new Error('unreachable')
    const workbuddy = result.failed.filter((item) => item.channel === 'workbuddy')
    expect(workbuddy).toHaveLength(1)
    expect(String(workbuddy[0]?.error)).toContain('EOF')
  })

  it('⚠️ DLL 就位但 CPA 清单没有：报 plugin-not-loaded（修复不许把无反馈留给界面）', async () => {
    // 2026-12-29 实机：对方点修复后没有任何提示、页签照旧 404 —— dll 与 enabled
    // 都就位，CPA 却不加载（多半是本体太旧）。流程跑完 ≠ 修好了。
    const order: string[] = []
    const ops = makeOps({
      // 重启后清单依旧为空 —— 这就是对方机器的形态。
      gateway: fakeGateway({ plugins: [] }),
      runtime: {
        status: async () => ({ running: true, owned: true, foreign: false }),
        stop: async () => {
          order.push('stop')
          return { stopped: true }
        },
        ensure: async () => {
          order.push('ensure')
          return { running: true, owned: true }
        },
      } as unknown as CpaRuntime,
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
        update: async () => {
          order.push('update:cpa')
          return { ok: false, error: '下载失败：EOF' }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(false)
    if (result.ok === true) throw new Error('unreachable')
    expect(result.reason).toBe('plugin-not-loaded')
    expect(String(result.error)).toContain('CPA 没有加载')
    /**
     * ⚠️ 回归判据（2026-12-30 实机「tar 退出码 1」）：`ensure()` 之后 CPA 又在跑了，
     * 替换本体 exe 前**必须再停一次** —— 序列里第二个 `stop` 必须排在 `update:cpa` 前面。
     */
    expect(order).toEqual(['stop', 'setup.run', 'ensure', 'stop', 'update:cpa'])
  })

  it('⚠️ dll 就位但 CPA 清单没有 → 自动升级本体后加载成功，算修好', async () => {
    // 2026-12-29 实机形态：loomy / freetier 正常，只有较新的 cpa-workbuddy /
    // cpa-minimax-oauth 不被旧本体加载 —— 修复要自己把本体升上去，不能只报错。
    const order: string[] = []
    let coreUpgraded = false
    const loadedIds = ['cpa-workbuddy', 'trae', 'loomy', 'cpa-minimax-oauth', 'freetier']
    const ops = makeOps({
      // 旧本体只认旧合集包时代的插件；升级后全部加载。
      gateway: fakeGateway(() => ({
        plugins: PLUGINS_PAYLOAD.plugins.filter(
          (plugin) => coreUpgraded || !['cpa-workbuddy', 'cpa-minimax-oauth'].includes(plugin.id),
        ),
      })),
      runtime: {
        status: async () => ({ running: true, owned: true, foreign: false }),
        stop: async () => {
          order.push('stop')
          return { stopped: true }
        },
        ensure: async () => {
          order.push('ensure')
          return { running: true, owned: true }
        },
      } as unknown as CpaRuntime,
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
        update: async (key: string) => {
          order.push(`update:${key}`)
          coreUpgraded = true
          return { ok: true, tag: 'v8.1.40' }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(true)
    expect(order).toContain('update:cpa')
    expect(loadedIds.length).toBeGreaterThan(0)
  })

  it('⚠️ 启动自检：DLL 在盘上却没加载 → 自动走渠道自愈（升级本体）；齐了不动', async () => {
    // 齐：零动作 —— 不许每次 boot 都停用户正在用的 CPA。
    const orderIdle: string[] = []
    const idle = makeOps({ runtime: runtimeWith(orderIdle) })
    const r1 = await idle.upgradeCoreIfPluginsNotLoaded()
    expect(r1).toMatchObject({ ok: true, skipped: 'all-loaded' })
    expect(orderIdle).toEqual([])

    // 缺：beforeEach 已把 5 个 dll 写进 plugins/，清单却没有 cpa-workbuddy。
    let loaded = false
    const order: string[] = []
    const ops = makeOps({
      gateway: fakeGateway(() => ({
        plugins: PLUGINS_PAYLOAD.plugins.filter(
          (plugin) => loaded || plugin.id !== 'cpa-workbuddy',
        ),
      })),
      runtime: runtimeWith(order),
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
        update: async () => {
          order.push('update:cpa')
          loaded = true
          return { ok: true, tag: 'v8.1.40' }
        },
      } as unknown as SetupSession,
    })
    const r2 = await ops.upgradeCoreIfPluginsNotLoaded()
    expect(r2.ok).toBe(true)
    expect((r2 as { repaired?: string[] }).repaired).toContain('workbuddy')
    expect(order).toContain('stop')
    expect(order).toContain('update:cpa')
  })

  it('⚠️ 有准备 / 自愈在跑：修复直接让路（setup-busy），不去抢锁撞 already-running', async () => {
    // 2026-12-30 实机：boot 的启动自检正在升级本体，用户同时点修复 ——
    // 撞出来的「CPA 本体升级失败：already-running」没人看得懂。
    const ops = makeOps({
      setup: {
        running: true,
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(false)
    if (result.ok === true) throw new Error('unreachable')
    expect(result.reason).toBe('setup-busy')
    expect(String(result.error)).toContain('自动修复')
  })

  it('外部 CPA 实例：拒绝自愈，不停它、不跑 setup、不拉进程', async () => {
    const order: string[] = []
    const ops = makeOps({
      runtime: {
        status: async () => ({ running: true, owned: false, foreign: true }),
        stop: async () => {
          order.push('stop')
          return { stopped: true }
        },
        ensure: async () => {
          order.push('ensure')
          return { running: true, owned: false }
        },
      } as unknown as CpaRuntime,
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: true }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(false)
    if (result.ok !== false) throw new Error('unreachable')
    expect(result.reason).toBe('foreign-instance')
    expect(order).toEqual([])
  })

  it('准备环境失败：如实报原因，不再去启动 CPA', async () => {
    const order: string[] = []
    const ops = makeOps({
      runtime: runtimeWith(order),
      setup: {
        run: async () => {
          order.push('setup.run')
          return { ok: false, error: '下载失败：HTTP 503' }
        },
      } as unknown as SetupSession,
    })
    const result = await ops.repairChannels()
    expect(result.ok).toBe(false)
    if (result.ok !== false) throw new Error('unreachable')
    expect(result.reason).toBe('prepare-failed')
    expect(result.error).toContain('HTTP 503')
    expect(order).toEqual(['stop', 'setup.run'])
  })
})

describe('GitHub 查询缓存与全部查询失败', () => {
  it('同一实例短时间内重复 checkChannels 复用 release 缓存（不打第二遍 GitHub）', async () => {
    const queried: string[] = []
    const inner = fakeInstall()
    const ops = makeOps({
      install: {
        ...inner,
        findAsset: async (source) => {
          queried.push(source.latestApi)
          return await inner.findAsset!(source)
        },
      },
    })
    await ops.checkChannels()
    const afterFirst = queried.length
    await ops.checkChannels()
    expect(afterFirst).toBeGreaterThan(0)
    expect(queried).toHaveLength(afterFirst)
  })

  it('所有上游都查不到时更新返回失败（不冒充“没有可更新”），且不尝试停 CPA', async () => {
    const counts = { stop: 0 }
    const ops = makeOps({
      runtime: fakeRuntime(
        { running: true, owned: true, foreign: false },
        { stopped: true },
        counts,
      ),
      install: {
        ...fakeInstall(),
        findAsset: async () => {
          throw new Error('release 查询失败：HTTP 403')
        },
      },
    })
    const result = await ops.updateChannels()
    expect(result.ok).toBe(false)
    if (result.ok !== false) throw new Error('unreachable')
    expect(result.reason).toBe('check-failed')
    expect(result.error).toContain('WorkBuddy')
    expect(result.error).toContain('403')
    expect(counts.stop).toBe(0)
  })
})
