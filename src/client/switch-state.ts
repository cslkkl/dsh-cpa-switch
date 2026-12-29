/**
 * 渠道级布尔开关的**乐观覆盖**判定（纯函数、零 IO）。
 *
 * 为什么单独一个文件：面板不随渠道重挂载（否则切页签必闪，见
 * [决策记录](../../.agents/notes/2026-10-04-channel-switch-read-strategy.md)），
 * 所以「在飞的那个开关值」必须**按渠道 + 按开关认领归属** —— 与
 * `channel-action-state.ts` 里自动签到那条是同一个坑：写错的表现是
 * 「在 A 页签点的开关，切到 B 再切回来把 B 的开关也改了」，而且**不报错**。
 *
 * 判定放在这里、放在组件之外，Node 侧才测得到（`PluginPanel.tsx` 引了
 * primitives，Node 装不上 `clsx`）。
 *
 * @module dsh-cpa-switch/client/switch-state
 */

/** 一次在飞的开关写入。 */
export interface SwitchDraft {
  readonly plugin: string
  readonly id: string
  readonly value: boolean
}

/**
 * 这一帧该显示哪个值：**本渠道本开关**的在飞值优先，否则用后端回读的那份。
 *
 * ⚠️ `server` 为 `undefined` 时返回 `undefined` —— 那是「读不到」，
 * 调用方据此**不画这个开关**（把「不知道」画成「关」会让用户以为是自己关掉的）。
 */
export function effectiveSwitchOf(
  draft: SwitchDraft | null | undefined,
  plugin: string,
  id: string,
  server: boolean | undefined,
): boolean | undefined {
  if (draft !== null && draft !== undefined && draft.plugin === plugin && draft.id === id) {
    return draft.value
  }
  return server
}

/**
 * 从 `/accounts` 的 `switches` 里取**真是布尔**的那几格。
 *
 * 形状坏掉 / 缺格 → 该开关不进表 ⇒ 界面不画它。宁可不给开关，
 * 也不能把「读不到」显示成「关」。
 */
export function switchValuesOf(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (raw === null || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'boolean') out[key] = value
  }
  return out
}
