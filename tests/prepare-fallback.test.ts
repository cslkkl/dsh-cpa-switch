/**
 * `prepare` 的按渠道补装判据。
 *
 * 旧合集包 `mmqz/cpa-multi-plugins` 已 404；全新机器没有离线归档时，原先的
 * 「plugins 来源失败 = 整个准备失败」会让首次安装永远起不来。现在旧来源失败
 * 后按渠道装各自的上游插件（含 freetier→小浣熊），并在**已有配置**上只给本次
 * 新出现的 DLL 补 `plugins.configs.<id>.enabled: true`。
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createHash } from 'node:crypto'
import { renderConfig } from '../src/setup/config.ts'
import type { Asset } from '../src/setup/download.ts'
import type { InstallDeps } from '../src/setup/install.ts'
import { fillMissingChannelDlls, prepare } from '../src/setup/prepare.ts'

const REPOS: readonly { match: string; tag: string; name: string }[] = [
  {
    match: 'router-for-me/CLIProxyAPI',
    tag: 'v8.1.18',
    name: 'CLIProxyAPI_8.1.18_windows_amd64.zip',
  },
  { match: 'CLIProxyAPI-freetier2api', tag: 'v0.1.86', name: 'freetier_0.1.86_windows_amd64.zip' },
  { match: 'cpa-workbuddy', tag: 'v0.2.3', name: 'cpa-workbuddy_0.2.3_windows_amd64.zip' },
  { match: 'Loomy2api', tag: 'v1.0.12', name: 'loomy_1.0.12_windows_64.zip' },
  { match: 'cpa-minimax-oauth', tag: 'v0.8.1', name: 'cpa-minimax-oauth_0.8.1_windows_amd64.zip' },
]

function fakeInstall(
  options: { failRepo?: string; failFreetier?: boolean; failChannels?: boolean } = {},
): InstallDeps {
  return {
    /** 隔离开发机的真实 `vendor/`（见 `InstallDeps.bundleDir`）。 */
    bundleDir: '',
    /** 同理隔离真实 `vendor/cpa/` 本体归档。 */
    bundledCpa: () => undefined,
    findAsset: async (source) => {
      if (source.latestApi.includes('mmqz')) throw new Error('404 Not Found')
      if (
        options.failChannels === true &&
        !source.latestApi.includes('router-for-me/CLIProxyAPI')
      ) {
        throw new Error('release 查询失败：503')
      }
      if (options.failRepo !== undefined && source.latestApi.includes(options.failRepo)) {
        throw new Error('release 查询失败：503')
      }
      if (options.failFreetier === true && source.latestApi.includes('freetier2api')) {
        throw new Error('release 查询失败：503')
      }
      const hit = REPOS.find((repo) => source.latestApi.includes(repo.match))
      if (hit === undefined) throw new Error(`unexpected repo: ${source.latestApi}`)
      return {
        tag: hit.tag,
        name: hit.name,
        url: `https://example.invalid/${hit.name}`,
        size: 1,
        digest: 'sha256:deadbeef',
      } satisfies Asset
    },
    download: async (asset) => ({
      path: join(tmpdir(), 'dsh-cpa-switch-prepare-test', asset.name),
      sha256: 'deadbeef',
      size: 1,
    }),
    extract: async (zipPath, destDir) => {
      mkdirSync(destDir, { recursive: true })
      const name = basename(zipPath)
      const write = (file: string): void => {
        writeFileSync(join(destDir, file), `content:${file}`, 'utf8')
      }
      if (name.startsWith('CLIProxyAPI_')) write('cli-proxy-api.exe')
      else if (name.startsWith('cpa-workbuddy_')) write('cpa-workbuddy.dll')
      else if (name.startsWith('loomy_')) write('loomy.dll')
      else if (name.startsWith('cpa-minimax-oauth_')) write('cpa-minimax-oauth.dll')
      else if (name.startsWith('freetier_')) write('freetier.dll')
      else return { ok: false, error: `unknown zip: ${name}` }
      return { ok: true }
    },
  }
}

let home = ''
let previousHome: string | undefined

const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')
const pluginsDir = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'plugins')

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cpa-prepare-fallback-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
})

afterEach(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

describe('prepare：旧合集包 404 时按渠道补装', () => {
  it('全新机器：CPA + 可用渠道都装上（含 freetier），Trae 无上游跳过，配置启用清单含 freetier', async () => {
    const result = await prepare({
      port: 8317,
      secretKey: 'secret',
      apiKey: 'call-key',
      install: fakeInstall(),
    })
    expect(result.ok).toBe(true)
    expect(result.state).toMatchObject({ ok: true, missing: [] })
    expect(existsSync(join(pluginsDir(), 'cpa-workbuddy.dll'))).toBe(true)
    expect(existsSync(join(pluginsDir(), 'loomy.dll'))).toBe(true)
    expect(existsSync(join(pluginsDir(), 'cpa-minimax-oauth.dll'))).toBe(true)
    expect(existsSync(join(pluginsDir(), 'freetier.dll'))).toBe(true)
    expect(existsSync(join(pluginsDir(), 'trae.dll'))).toBe(false)

    const config = readFileSync(configPath(), 'utf8')
    expect(config).toContain('freetier:\n      enabled: true')
    expect(config).toContain('cpa-minimax-oauth:\n      enabled: true')
    expect(result.downloaded?.raccoon).toMatchObject({ tag: 'v0.1.86' })
    expect(result.downloaded?.trae).toEqual({ skipped: 'unavailable' })
    // 旧来源失败已被按渠道补装接住，不再作为整体失败原因
    expect(result.downloaded?.plugins).toEqual({ fallback: 'per-channel' })
  })

  it('已有配置 + 已有其它渠道 DLL：只补缺的 freetier，并只给它补 enabled（不动其它段）', async () => {
    mkdirSync(pluginsDir(), { recursive: true })
    for (const dll of ['cpa-workbuddy.dll', 'loomy.dll', 'cpa-minimax-oauth.dll']) {
      writeFileSync(join(pluginsDir(), dll), 'existing', 'utf8')
    }
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
    writeFileSync(
      configPath(),
      [
        '# 用户手改过的配置',
        'config-version: 8',
        'server:',
        '  host: "127.0.0.1"',
        '  port: 8317',
        '  custom_flag: true',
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

    const result = await prepare({
      port: 8317,
      secretKey: 'secret',
      apiKey: 'call-key',
      install: fakeInstall(),
    })
    expect(result.ok).toBe(true)
    expect(existsSync(join(pluginsDir(), 'freetier.dll'))).toBe(true)

    const config = readFileSync(configPath(), 'utf8')
    expect(config).toContain('  custom_flag: true')
    expect(config).toContain('    freetier:\n      enabled: true')
    expect(config.match(/freetier:/gu)).toHaveLength(1)
    // 原本就在磁盘上的渠道：配置块不重复、不重写
    expect(config.match(/cpa-workbuddy:/gu)).toHaveLength(1)
    expect(config.match(/loomy:/gu)).toHaveLength(1)
  })

  it('已有 DLL 但配置里没写这个插件块：补上 enabled（不是本次新装也要补）；显式 false 不动', async () => {
    mkdirSync(pluginsDir(), { recursive: true })
    for (const dll of ['cpa-workbuddy.dll', 'loomy.dll', 'cpa-minimax-oauth.dll', 'freetier.dll']) {
      writeFileSync(join(pluginsDir(), dll), 'existing', 'utf8')
    }
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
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
        // loomy 与 freetier 都没写 enabled（升级后才出现在配置里的渠道）
        '    cpa-minimax-oauth:',
        '      enabled: false',
        '',
      ].join('\n'),
      'utf8',
    )

    const result = await prepare({
      port: 8317,
      secretKey: 'secret',
      install: fakeInstall(),
    })
    expect(result.ok).toBe(true)
    const config = readFileSync(configPath(), 'utf8')
    expect(config).toContain('    loomy:\n      enabled: true')
    expect(config).toContain('    freetier:\n      enabled: true')
    // 用户显式关掉的渠道：不替用户打开
    expect(config).toContain('    cpa-minimax-oauth:\n      enabled: false')
    expect(config.match(/loomy:/gu)).toHaveLength(1)
    expect(config.match(/freetier:/gu)).toHaveLength(1)
  })

  it('已有配置但新装插件失败：不把整个准备拖垮（保留已有 DLL / 配置）', async () => {
    mkdirSync(pluginsDir(), { recursive: true })
    for (const dll of ['cpa-workbuddy.dll', 'loomy.dll', 'cpa-minimax-oauth.dll']) {
      writeFileSync(join(pluginsDir(), dll), 'existing', 'utf8')
    }
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
    writeFileSync(
      configPath(),
      renderConfig({
        port: 8317,
        secretKey: 'secret',
        pluginIds: ['cpa-workbuddy', 'loomy', 'cpa-minimax-oauth'],
      }),
      'utf8',
    )

    const result = await prepare({
      port: 8317,
      secretKey: 'secret',
      install: fakeInstall({ failFreetier: true }),
    })
    expect(result.ok).toBe(true)
    expect(existsSync(join(pluginsDir(), 'freetier.dll'))).toBe(false)
    expect(result.downloaded?.raccoon).toMatchObject({ failed: true })
    expect(readFileSync(configPath(), 'utf8')).not.toContain('freetier:')
  })

  it('CPA 也没装成且所有渠道都失败：如实失败，不写配置', async () => {
    const result = await prepare({
      port: 8317,
      secretKey: 'secret',
      install: fakeInstall({ failChannels: true }),
    })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('plugins')
    expect(result.key).toBe('workbuddy')
    expect(result.error).toContain('503')
    expect(existsSync(configPath())).toBe(false)
  })
})

/**
 * CPA 正在跑时的另一半自愈（2026-12-29 实机：用户更新插件后没完全重启 DSH，
 * `autoInstall` 挂在「没在跑」上，内置兜底一次都跑不到）。
 */
describe('fillMissingChannelDlls：不停进程的渠道补缺', () => {
  it('上游失败 → 复制内置件 + 补 enabled；磁盘已有的一个字节不动', async () => {
    mkdirSync(dirname(configPath()), { recursive: true })
    writeFileSync(
      configPath(),
      renderConfig({ port: 8317, secretKey: 'secret', pluginIds: ['loomy'] }),
      'utf8',
    )
    mkdirSync(pluginsDir(), { recursive: true })
    writeFileSync(join(pluginsDir(), 'loomy.dll'), 'old-loomy', 'utf8')
    const bundle = join(home, 'bundle')
    mkdirSync(bundle, { recursive: true })
    const dllBytes = 'bundled-wb'
    writeFileSync(join(bundle, 'cpa-workbuddy.dll'), dllBytes, 'utf8')
    writeFileSync(
      join(bundle, 'manifest.json'),
      JSON.stringify({
        'cpa-workbuddy': {
          tag: 'v0.2.3',
          sha256: createHash('sha256').update(dllBytes).digest('hex'),
        },
      }),
      'utf8',
    )

    const result = await fillMissingChannelDlls({
      install: {
        findAsset: async () => {
          throw new Error('simulated: GitHub blocked')
        },
        bundleDir: bundle,
      },
    })

    expect(result.filled.map((item) => item.channel)).toContain('workbuddy')
    expect(result.filled.find((item) => item.channel === 'workbuddy')).toMatchObject({
      offline: true,
      tag: 'v0.2.3',
    })
    expect(readFileSync(join(pluginsDir(), 'cpa-workbuddy.dll'), 'utf8')).toBe(dllBytes)
    expect(readFileSync(join(pluginsDir(), 'loomy.dll'), 'utf8')).toBe('old-loomy')
    expect(readFileSync(configPath(), 'utf8')).toContain('cpa-workbuddy:\n      enabled: true')
  })

  it('磁盘已有且配置已表态：零动作（每次 boot 都跑得起）', async () => {
    mkdirSync(dirname(configPath()), { recursive: true })
    writeFileSync(
      configPath(),
      renderConfig({ port: 8317, secretKey: 'secret', pluginIds: ['loomy'] }),
      'utf8',
    )
    mkdirSync(pluginsDir(), { recursive: true })
    writeFileSync(join(pluginsDir(), 'loomy.dll'), 'old-loomy', 'utf8')

    const result = await fillMissingChannelDlls({
      install: {
        findAsset: async () => {
          throw new Error('should not be called')
        },
        bundleDir: '',
      },
    })

    // 其余渠道缺 dll 会尝试安装 —— 这里只钉 loomy 没被动过、没有重复写配置
    expect(readFileSync(join(pluginsDir(), 'loomy.dll'), 'utf8')).toBe('old-loomy')
    expect(result.filled.map((item) => item.channel)).not.toContain('loomy')
  })
})
