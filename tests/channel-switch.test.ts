/**
 * 渠道级布尔开关的两半判据。
 *
 * - 纯函数侧（`switch-state.ts`）：在飞值必须**按渠道 + 按开关**认领，
 *   且「读不到」不许被当成「关」；
 * - 业务侧（`ops/scheduling`）：写对路径与方法、以回读值回复、记表态，
 *   以及开机默认只动**从没表过态**的开关。
 *
 * ⚠️ 业务侧会写 `storages/cpa-panel-switches.json`，因此**必须隔离 `DSH_HOME`**
 * （见 [tests/AGENTS.md](AGENTS.md)）—— 只 mock `homedir` 在设了 `DSH_HOME`
 * 的机器上无效，会把用户的真实状态覆盖掉。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { effectiveSwitchOf, switchValuesOf } from '../src/client/switch-state.ts'
import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'
import { readSwitchChoices } from '../src/state.ts'

describe('开关的乐观覆盖（纯函数）', () => {
  it('在飞值只认**同渠道同开关**，切到别的渠道不带走', () => {
    const draft = { plugin: 'loomy', id: 'dailyOnly', value: true } as const
    expect(effectiveSwitchOf(draft, 'loomy', 'dailyOnly', false)).toBe(true)
    // 别的渠道：用后端那份，不能被 loomy 的在飞值污染
    expect(effectiveSwitchOf(draft, 'trae', 'dailyOnly', false)).toBe(false)
    // 同渠道别的开关：同理
    expect(effectiveSwitchOf(draft, 'loomy', 'other', undefined)).toBeUndefined()
  })

  it('⚠️ 没有在飞值且后端也没给 → undefined（界面不画这个开关，不画「关」）', () => {
    expect(effectiveSwitchOf(null, 'loomy', 'dailyOnly', undefined)).toBeUndefined()
    expect(effectiveSwitchOf(undefined, 'loomy', 'dailyOnly', undefined)).toBeUndefined()
  })

  it('只认真布尔：字符串 / null / 缺格都不进表', () => {
    expect(switchValuesOf({ dailyOnly: true, other: 'yes', n: null })).toEqual({
      dailyOnly: true,
    })
    expect(switchValuesOf(undefined)).toEqual({})
    expect(switchValuesOf([])).toEqual({})
  })
})

describe('开关的读写与开机默认', () => {
  let home = ''

  const OVERVIEW = '/v0/management/loomy/overview'
  const SETTINGS = '/v0/management/loomy/settings'
  const ACTIVITIES = '/v0/management/loomy/activities'
  const AUTH_FILES = '/v0/management/auth-files'

  /** 一个记账的假通道：`daily_only` 的状态由它自己持有，回读才反映真实值。 */
  function makeCpa(initial: { dailyOnly: boolean; failWrite?: boolean }) {
    const calls: { path: string; init?: CpaRequestInit | undefined }[] = []
    const invalidations: string[] = []
    const state = { dailyOnly: initial.dailyOnly }

    const gateway = {
      async fetch(path: string, init?: CpaRequestInit): Promise<unknown> {
        calls.push({ path, init })
        if (path === OVERVIEW) {
          return {
            accounts: [
              {
                auth_index: 'a1',
                file: 'loomy-1.json',
                phone: '133****3371',
                state: 'ok',
                permanent: 5000,
                daily: 5000,
                available: 10000,
                days_left: 13.7,
              },
            ],
            settings: { daily_only: state.dailyOnly, checkin_off: false },
          }
        }
        if (path === ACTIVITIES) return { auto_checkin: true }
        if (path === AUTH_FILES) return { files: [] }
        if (path === SETTINGS) {
          if (initial.failWrite === true) throw new Error('upstream refused')
          const body = JSON.parse(String(init?.body)) as { daily_only?: boolean }
          if (typeof body.daily_only === 'boolean') state.dailyOnly = body.daily_only
          return { status: 'ok' }
        }
        return {}
      },
      async read<T>(_key: string, produce: () => Promise<T>): Promise<T> {
        return await produce()
      },
      invalidateChannel(plugin: string): void {
        invalidations.push(plugin)
      },
      async requireRunning(): Promise<undefined> {
        return undefined
      },
      async requireReady(): Promise<undefined> {
        return undefined
      },
      hasAdminKey: (): boolean => true,
      cacheStats: (): { hits: number; misses: number } => ({ hits: 0, misses: 0 }),
      port: 8317,
    } as unknown as CpaGateway

    return { gateway, calls, invalidations, state }
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'cpa-switch-'))
    mkdirSync(join(home, '.dsh', 'storages'), { recursive: true })
    process.env.DSH_HOME = join(home, '.dsh')
  })

  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  it('账号列表带出开关当前值，且**不为它多打一次请求**（读路径就是主读那份 overview）', async () => {
    const cpa = makeCpa({ dailyOnly: true })
    const result = await opsFor(cpa.gateway).accounts.list('loomy')
    expect(result.ok).toBe(true)
    const data = (result as { data?: { switches?: Record<string, boolean> } }).data
    expect(data?.switches).toEqual({ dailyOnly: true })
    // overview 只被「账号列表 + 额度」各读一次（loomy 的两个路径同指一处，既有行为）；
    // 开关值取自同一份 base，**不产生第三次读** —— 那才是这条判据要守的东西。
    expect(cpa.calls.filter((call) => call.path === OVERVIEW)).toHaveLength(2)
  })

  it('⚠️ 写用 POST + daily_only，并以**回读值**回复、作废该渠道缓存', async () => {
    const cpa = makeCpa({ dailyOnly: true })
    const result = await opsFor(cpa.gateway).scheduling.setSwitch('loomy', 'dailyOnly', false)
    expect(result).toEqual({ ok: true, enabled: false })
    const write = cpa.calls.find((call) => call.path === SETTINGS)
    expect(write?.init?.method).toBe('POST')
    expect(JSON.parse(String(write?.init?.body))).toEqual({ daily_only: false })
    expect(cpa.invalidations).toEqual(['loomy'])
    expect(cpa.state.dailyOnly).toBe(false)
  })

  it('不认识的渠道或开关一律 unsupported，不瞎写', async () => {
    const cpa = makeCpa({ dailyOnly: false })
    const ops = opsFor(cpa.gateway).scheduling
    expect(await ops.setSwitch('trae', 'dailyOnly', true)).toEqual({
      ok: false,
      error: 'unsupported',
    })
    expect(await ops.setSwitch('loomy', 'nope', true)).toEqual({ ok: false, error: 'unsupported' })
    expect(await ops.getSwitch('loomy', 'nope')).toEqual({ ok: false, error: 'unsupported' })
    expect(cpa.calls.filter((call) => call.path === SETTINGS)).toHaveLength(0)
  })

  it('独立读（诊断用）拿同一份路径的值', async () => {
    const cpa = makeCpa({ dailyOnly: true })
    const result = await opsFor(cpa.gateway).scheduling.getSwitch('loomy', 'dailyOnly')
    expect(result).toEqual({ ok: true, enabled: true })
  })

  it('⚠️ 开机默认只动**从没表过态**的：写成功后记入意图，第二轮不再写', async () => {
    const cpa = makeCpa({ dailyOnly: false })
    const ops = opsFor(cpa.gateway)
    const first = await ops.scheduling.applySwitchDefaults()
    expect(first.ok).toBe(true)
    const results = (first as { results?: Record<string, string> }).results
    expect(results?.['loomy/dailyOnly']).toBe('set')
    expect(cpa.state.dailyOnly).toBe(true)

    // 意图落盘（下次开机据此不再覆盖用户的选择）
    const recordPath = join(home, '.dsh', 'storages', 'cpa-panel-switches.json')
    expect(JSON.parse(readFileSync(recordPath, 'utf8')).choices).toEqual({
      'loomy/dailyOnly': true,
    })

    const writesBefore = cpa.calls.filter((call) => call.path === SETTINGS).length
    const second = await ops.scheduling.applySwitchDefaults()
    expect((second as { results?: Record<string, string> }).results?.['loomy/dailyOnly']).toBe(
      'already-set',
    )
    expect(cpa.calls.filter((call) => call.path === SETTINGS)).toHaveLength(writesBefore)
  })

  it('⚠️ 用户手动关掉之后，开机默认**不许**再把它打开', async () => {
    const cpa = makeCpa({ dailyOnly: true })
    const ops = opsFor(cpa.gateway)
    await ops.scheduling.setSwitch('loomy', 'dailyOnly', false)
    expect(readSwitchChoices()['loomy/dailyOnly']).toBe(false)

    await ops.scheduling.applySwitchDefaults()
    expect(cpa.state.dailyOnly).toBe(false)
  })

  it('写失败时不记表态（否则那次开关永远没人再管）', async () => {
    const cpa = makeCpa({ dailyOnly: false, failWrite: true })
    const result = await opsFor(cpa.gateway).scheduling.setSwitch('loomy', 'dailyOnly', true)
    expect(result.ok).toBe(false)
    expect(readSwitchChoices()['loomy/dailyOnly']).toBeUndefined()
  })
})
