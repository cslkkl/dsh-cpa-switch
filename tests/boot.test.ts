import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runBoot } from '../src/boot.ts'
import type { BootDeps } from '../src/boot.ts'
import type { PluginConfig } from '../src/config.ts'
import type { CredentialsService, LoggerLike } from '../src/credentials.ts'
import type { Operations } from '../src/ops/index.ts'
import type { CpaRuntime } from '../src/runtime.ts'
import type { SetupSession } from '../src/setup/index.ts'
import type { SyncResult } from '../src/route-registry.ts'

/**
 * 启动流程的**顺序**与**该不该做**是行为契约，不是实现细节 ——
 * 这里钉两条，都是真机上踩出来过的：
 *
 * 1. **推模型路由不许挂在「CPA 此刻在不在跑」上**（2026-10-07 实机）：
 *    `ensure()` 的预算用尽时 `state.running` 为假，旧写法就一句 warn 结束、
 *    永不推清单 —— 于是开机第一条消息报
 *    `pi-ai provider "cpa" has no configured model "wb/…"`，用户只能靠
 *    「重开 dsh web」或写一次设置来撞上一轮重推。
 *    `refresh` 内部本来就处理「CPA 没跑」（回退上一份、没有历史才保持空），
 *    所以无条件调它才是对的语义。
 * 2. **「没推上去」必须留痕**：返回值从前被丢掉，于是「模型清单空着」这件事
 *    在日志里零痕迹，只能靠用户抱怨来发现。
 *
 * 账号意图恢复 / 开机补签**仍然只在 CPA 在跑时做**（它们要读写 CPA 的调度面），
 * 这一条与上面那条方向相反，所以两面都要有判据。
 */
describe('runBoot', () => {
  let home = ''
  /** 调用轨迹：断言「做了什么」与「按什么顺序」都看它。 */
  let calls: string[]
  let logs: { level: string; text: string }[]

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'cpa-boot-'))
    process.env.DSH_HOME = home
    calls = []
    logs = []
  })

  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  const config = (): PluginConfig => ({
    adminKey: '',
    adminKeyRef: 'CPA_ADMIN_KEY',
    port: 8317,
    exePath: '',
    manageLifecycle: true,
    autoCheckinOnStart: true,
    openControlPanel: false,
    reasoningEfforts: true,
    maxOutputTokens: 384000,
    startTimeoutSeconds: 30,
    context1mChannels: '',
  })

  /** 日志面：按 printf 渲染后留下，好断言「这句话说了没有」。 */
  const logger = (): LoggerLike => {
    const render = (format: string, args: unknown[]): string => {
      let index = 0
      return format.replace(/%[dso]/g, () => String(args[index++] ?? ''))
    }
    const record =
      (level: string) =>
      (format: string, ...args: unknown[]): void => {
        logs.push({ level, text: render(format, args) })
      }
    return { info: record('info'), warn: record('warn') }
  }

  /** 一份最小可用的依赖；`running` 决定 CPA 此刻在不在跑。 */
  function depsOf(running: boolean, pushed: SyncResult = { ok: true, models: 3 }): BootDeps {
    return {
      readConfig: config,
      credentials: {
        resolve: async () => ({ value: 'test-key' }),
        set: async () => undefined,
      } as unknown as CredentialsService,
      runtime: {
        status: async () => ({ running, owned: false, foreign: false }),
        ensure: async () => ({
          running,
          owned: false,
          reason: running ? undefined : 'start-timeout',
        }),
      } as unknown as CpaRuntime,
      ops: {
        enable: {
          /** 收回 `disabled` 所有权：记进序列，判据据此钉顺序。 */
          claimDisabledOwnership: async (plugin: string) => {
            calls.push(`claim:${plugin}`)
            return { ok: true }
          },
          restoreIntent: async () => {
            calls.push('restoreIntent')
            return { ok: true }
          },
        },
        actions: {
          startupCheckin: async () => {
            calls.push('startupCheckin')
            return { ok: true }
          },
        },
        scheduling: {
          /** 落实「要求默认开」的渠道开关：记进序列，判据据此钉它排在补签之后。 */
          applySwitchDefaults: async () => {
            calls.push('switchDefaults')
            return { ok: true, results: {} }
          },
        },
        pluginUpdate: {
          /** 本体自检：boot 起 CPA 后先跑它（有缺口才走渠道自愈）。 */
          upgradeCoreIfPluginsNotLoaded: async () => {
            calls.push('coreCheck')
            return { ok: true, skipped: 'all-loaded' }
          },
        },
      } as unknown as Operations,
      setup: {
        autoInstall: async () => {
          calls.push('autoInstall')
          return false
        },
        fillMissingDlls: async () => {
          calls.push('fillMissingDlls')
          return { filled: [], failed: [] }
        },
      } as unknown as SetupSession,
      ensureRoutesFresh: async (trigger: string) => {
        calls.push(`push:${trigger}`)
        return pushed
      },
      logger: logger(),
      isCancelled: () => false,
    }
  }

  /**
   * **启动自愈**：只要 CPA 没在跑且生命周期开着，就调一次 `autoInstall()` ——
   * 即使 `inspect().missing` 为空（exe / 某个 dll / config 都在）。
   *
   * 为什么：升级后新加的渠道在旧机器上缺的是「单个渠道的 DLL / enabled」，
   * `inspect` 看不到这个缺口；不调 autoInstall 就会一直 404。
   * 「齐不齐」由 `autoInstall` 自己判，它在全齐时不下载任何东西。
   */
  it('CPA 没在跑时总会调 autoInstall 做渠道自愈（哪怕整体环境看起来齐）', async () => {
    seedConfig()
    seed('cli-proxy-api.exe')
    seed('plugins/cpa-workbuddy.dll')
    await runBoot(depsOf(false))
    expect(calls).toContain('autoInstall')
  })

  /**
   * ⚠️ **另一半自愈（2026-12-29 实机）**：CPA 在跑时（更新插件后没完全重启 DSH），
   * `autoInstall` 不跑 —— 没有这一半，包内置 DLL 的兜底一次都执行不到，页签照旧 404。
   */
  it('CPA 在跑时改走 fillMissingDlls（不停进程补内置件），且不跑 autoInstall', async () => {
    await runBoot(depsOf(true))

    expect(calls).toContain('fillMissingDlls')
    expect(calls).not.toContain('autoInstall')
  })

  /**
   * ⚠️ **核心判据**：CPA 没起来（`start-timeout`）时也**必须**推一次清单。
   *
   * 旧写法在这一支只 warn 一句 —— 而 `refresh` 里本来就有兜底（回推上一份
   * 成功清单），什么都不做等于把「磁盘上躺着的那份清单」白白扔掉。
   */
  it('⚠️ CPA 没起来时也要推一次模型路由（不许一句 warn 就结束）', async () => {
    await runBoot(depsOf(false))

    expect(calls).toContain('push:boot')
  })

  /**
   * 反向的一半：**账号意图与补签仍然只在 CPA 在跑时做**。
   *
   * 它们要读写 CPA 的调度面，CPA 没跑时做了也是空转（还可能把意图写歪）。
   * 与上一条配对，免得有人把「无条件推清单」推广成「无条件做所有事」。
   */
  it('CPA 没起来时不恢复账号意图、不补签', async () => {
    await runBoot(depsOf(false))

    expect(calls).not.toContain('restoreIntent')
    expect(calls).not.toContain('startupCheckin')
    // 开关默认同样要等 CPA 在跑（它是往 CPA 写设置的）
    expect(calls).not.toContain('switchDefaults')
    // 而且要如实说出来（这是用户唯一能看到的线索）
    expect(logs.some((line) => line.level === 'warn' && line.text.includes('unavailable'))).toBe(
      true,
    )
  })

  it('CPA 在跑时：收所有权 → 恢复意图 → 补签 → 开关默认 → 推清单（顺序不许反）', async () => {
    await runBoot(depsOf(true))

    /**
     * 收所有权排在恢复之前：先断掉撤销源（上游 `lifecycle_auto`），再应用用户的选择 ——
     * 反过来会让「刚恢复完又被上游改回去」看起来像恢复失败。
     */
    expect(calls).toEqual([
      'fillMissingDlls',
      'coreCheck',
      'claim:workbuddy',
      'claim:trae',
      'claim:loomy',
      'claim:minimax-oauth',
      'claim:raccoon',
      'restoreIntent',
      'startupCheckin',
      'switchDefaults',
      'push:boot',
    ])
  })

  /**
   * **「没推上去」必须留痕。**
   *
   * 从前返回值被丢掉：`providers.cpa` 停在空骨架而日志里一句都没有，
   * 用户看到的是「模型选择器是空的」，排查时无从下手。
   */
  it('⚠️ 推送失败要记 warn（不许零痕迹）', async () => {
    await runBoot(depsOf(false, { ok: false, models: 0, reason: 'catalog-unavailable' }))

    expect(
      logs.some(
        (line) =>
          line.level === 'warn' &&
          line.text.includes('catalog-unavailable') &&
          line.text.includes('模型清单'),
      ),
    ).toBe(true)
  })

  it('推送成功时不报失败（不许拿正常当异常喊）', async () => {
    await runBoot(depsOf(true))

    expect(logs.some((line) => line.level === 'warn' && line.text.includes('没能推上'))).toBe(false)
  })

  /**
   * **卸载后不许再动手** —— 每一步之间都要看 `isCancelled()`。
   *
   * 宿主重建 fiber 时会在任意一步之间卸载本插件；这时尤其不能去推清单
   * （那条通道已经不属于我们了）。
   */
  it('被卸载后不再继续（一步都不往下走）', async () => {
    const deps = depsOf(false)
    await runBoot({ ...deps, isCancelled: () => true })

    expect(calls).not.toContain('push:boot')
    expect(calls).not.toContain('autoInstall')
  })

  /**
   * **`/v1` 鉴权收口（P0 2.1）**：CPA 未运行时，把调用密钥补写进托管配置的
   * `access.api-keys` —— 否则同机任意进程都能不带密钥调 `/v1/chat/completions`
   * （2026-10-04 实测 200）。密钥来自凭据库（`ensureApiKey` 已在此前备好）。
   *
   * ⚠️ 与 `patchServerHost` 同一个竞态纪律：**只在 CPA 未运行时写**
   * （运行中它持有该文件并会回写，抢写是竞态）。
   */
  it('⚠️ CPA 没起来时把调用密钥补写进配置的 access.api-keys', async () => {
    seedConfig()
    await runBoot(depsOf(false))

    const config = readFileSync(configPath(), 'utf8')
    expect(config).toContain('access:')
    expect(config).toContain('api-keys:')
    expect(config).toContain('- "test-key"')
  })

  it('CPA 已在跑时不动配置（运行中抢写是竞态）', async () => {
    const before = seedConfig()
    await runBoot(depsOf(true))

    expect(readFileSync(configPath(), 'utf8')).toBe(before)
  })

  it('调用密钥拿不到时跳过写入并留 warn（fail-open，但不许零痕迹）', async () => {
    seedConfig()
    const deps = depsOf(false)
    ;(deps.credentials as unknown as { resolve: () => Promise<undefined> }).resolve = async () =>
      undefined

    await runBoot(deps)

    expect(readFileSync(configPath(), 'utf8')).not.toContain('api-keys:')
    expect(logs.some((line) => line.level === 'warn' && line.text.includes('鉴权'))).toBe(true)
  })

  /** 种一个文件到托管 CPA 目录（`exec` 相对路径）。 */
  function seed(relative: string): void {
    const full = join(home, 'cpa-panel', 'runtime', 'cpa', relative)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, 'stub', 'utf8')
  }

  /** 种一份最小托管配置，返回种下的内容（好断言「一个字节没动」）。 */
  function seedConfig(): string {
    const dir = join(home, 'cpa-panel', 'runtime', 'cpa')
    mkdirSync(dir, { recursive: true })
    const content = [
      'config-version: 8',
      'server:',
      '  host: "127.0.0.1"',
      '  port: 8317',
      '',
      'management:',
      '  secret-key: "plain-secret"',
      '',
    ].join('\n')
    writeFileSync(join(dir, 'config.yaml'), content, 'utf8')
    return content
  }
})
