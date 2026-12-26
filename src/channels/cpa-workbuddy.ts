/**
 * WorkBuddy（CPA）—— cpa-workbuddy 渠道。
 *
 * 它的 Management 面只有 `/v0/management/plugins/cpa-workbuddy/dashboard`：
 * accounts[] 有 auth_index / id / name / status / disabled / unavailable / error。
 * 现有 workbuddy 的 9 份凭据它全报 `credential is not a supported WorkBuddy browser auth`，
 * （它要的是 WorkBuddy 浏览器 auth）。仍按原生 ChannelSpec 接：至少是同一套账号卡。
 *
 * @module dsh-cpa-switch/channels/cpa-workbuddy
 */

import type { ChannelSpec } from './spec.ts'

export const CPAWORKBUDDY = {
  id: 'cpa-workbuddy',
  label: 'WorkBuddy（CPA）',
  unit: 'credits',
  capabilities: {
    credits: false,
    checkin: false,
    tasks: false,
    autoCheckin: false,
    school: false,
    import: false,
    login: true,
  },
  aliasPrefix: 'cpa-workbuddy',
  /** 「添加账号」在它自己的控制台里完成（这里只打开那个页面）。 */
  loginConsolePath: '/v0/resource/plugins/cpa-workbuddy/panel',
  accountsPath: '/v0/management/plugins/cpa-workbuddy/dashboard',
  modelsPath: '/v0/management/plugins/cpa-workbuddy/models',
  actions: {},
  mapAccount: (raw) => ({
    auth_index: String(raw.auth_index ?? ''),
    auth_id: String(raw.id ?? raw.name ?? ''),
    nickname: String(raw.name ?? raw.id ?? ''),
    disabled: raw.disabled === true,
    exhausted: raw.unavailable === true,
    status: raw.status,
  }),
  parseCredits: () => new Map(),
  parseCheckin: () => undefined,
} as const satisfies ChannelSpec
