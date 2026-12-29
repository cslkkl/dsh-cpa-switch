/**
 * Trae（omc-trae-oauth）的「需重新登录」接线判据。
 *
 * 旧插件把 session dead 放在 credits 的 `results[].error` 里（旧判据见 git 历史）；
 * 换到 omc 后 Trae 的额度走逐账号 quota 接口、没有 `results[]`，这条信号只剩
 * CPA `/auth-files` 的 `note`。这里钉住：note 判死 → 按 `auth_id`（凭据文件名）
 * 归到那个号，另一个号不受影响；即使被判死，额度仍照常读。
 */

import { describe, expect, it } from 'vitest'

import type { CpaRequestInit } from '../src/cpa.ts'
import type { CpaGateway } from '../src/gateway.ts'
import { opsFor } from './ops-deps.ts'

const AUTH_FILES = '/v0/management/auth-files'
const QUOTA = '/v0/management/plugins/omc-trae-oauth/quota?auth_index='

/** 只回固定响应的假通道。 */
function gatewayOf(replies: Readonly<Record<string, unknown>>): CpaGateway {
  return {
    async fetch(path: string, _init?: CpaRequestInit): Promise<unknown> {
      return replies[path] ?? {}
    },
    async read<T>(_key: string, produce: () => Promise<T>): Promise<T> {
      return await produce()
    },
    invalidateChannel(): void {},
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
}

describe('Trae（omc-trae-oauth）需重新登录', () => {
  it('auth-files 的 note 判死 → needsRelogin=true（按 auth_id 归到那条凭据）；额度照常读', async () => {
    const gateway = gatewayOf({
      [AUTH_FILES]: {
        files: [
          {
            name: 'trae-dead.json',
            provider: 'trae',
            type: 'trae',
            auth_index: 'idx-dead',
            label: 'dead',
            note: 'CN · Session dead (401): re-login required',
          },
          {
            name: 'trae-live.json',
            provider: 'trae',
            type: 'trae',
            auth_index: 'idx-live',
            label: 'live',
            note: 'CN',
          },
        ],
      },
      [`${QUOTA}idx-dead`]: { summary: [{ key: 'credits', value: 100 }] },
      [`${QUOTA}idx-live`]: { summary: [{ key: 'credits', value: 200 }] },
    })

    const result = await opsFor(gateway).accounts.list('trae')
    expect(result.ok).toBe(true)
    const accounts =
      (
        result as {
          data?: {
            accounts?: {
              authId?: string
              needsRelogin?: boolean
              credits?: { remain?: number } | null
            }[]
          }
        }
      ).data?.accounts ?? []
    const dead = accounts.find((account) => account.authId === 'trae-dead.json')
    const live = accounts.find((account) => account.authId === 'trae-live.json')

    expect(dead?.needsRelogin).toBe(true)
    // 逐账号额度读的是 omc 的 quota 端点（每号一条）。
    expect(dead?.credits?.remain).toBe(100)
    expect(live?.needsRelogin).not.toBe(true)
    expect(live?.credits?.remain).toBe(200)
  })
})
