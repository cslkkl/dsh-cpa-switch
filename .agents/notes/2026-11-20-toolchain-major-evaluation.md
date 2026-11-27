# 依据：工具链大版本评估（2026-11-20）

状态：生效

## 背景

常规依赖与安全补丁收口后，剩余可升级项包含 Vitest 5、TypeScript 7 与 DSH `0.2.2-rc.5`。
三者影响面不同，分开核对兼容条件，不用一次全升代替验证。

## 结论

- **Vitest `5.1.1` 已升级。** 当前 Node `24.18.0` 满足其引擎范围，Vite `8.3.8`
  满足 peer 范围。`pnpm check` 全绿：78 个测试文件、1280 条测试、53 条产物断言；
  官方 npm 审计为 0。
- **TypeScript 暂留 `5.9.3`。** tsdown `0.23.7` 已声明支持 5 / 6 / 7，但
  typescript-eslint `8.73.0` 与 `@typescript-eslint/parser` 的 peer 都仍是
  `>=4.8.4 <6.1.0`。直接升 7 或覆盖 peer 会把未验证的组合伪装成受支持组合。
- **DSH 依赖：2026-11-27 已对代码侧升到 `0.2.2-rc.5`。** 四个 `@deepseek-ai/dsh-*`
  开发依赖升到 rc.5，`pnpm check` 全绿（1280 条测试、53 条产物断言），说明插件的槽位、
  credentials、locale 与 provider 注册在这些类型面上都没变。
  ⚠️ **但本机运行时仍是 rc.3**：全局包 `@deepseek-ai/dsh` 的 `package.json` 是 rc.5，
  而它 `node_modules/@deepseek-ai/dsh-*` 全树与 profile 里的宿主包都是 rc.3 ——
  于是 `dsh --version` 打印 rc.3（版本号来自 `dsh-app-boot` 的 `getDshRuntimeVersion()`）。
  **这是不完整的全局安装，不是插件问题**；判据是「`--version` 与外层 `package.json`
  不一致」，见根 `AGENTS.md` 活跃坑。

## 支撑的决策

[PLAN.md](../../docs/PLAN.md) 的供应链节保留 TypeScript 7 的明确触发条件。
Vitest 与 TypeScript 的当前版本以 [package.json](../../package.json) 为唯一事实源。

## 影响

- typescript-eslint 的 peer 范围接入 TypeScript 7 后，再单独升级并跑完整门禁。
- DSH 宿主替换到 rc.5 后必须重启，并做一次冷启动 + 真实用户轮次；
  在那之前 rc.5 只经类型与产物断言验证，没有真机证据。
- 本次只改开发 / 测试工具链，插件运行行为不变，不因此另发版本。
