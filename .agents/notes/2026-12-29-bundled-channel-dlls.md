# 渠道插件 DLL 随 npm 包内置，作为 GitHub 不可达时的安装兜底

状态：生效

## 背景

2026-12-29 维护者的机器一切正常，别人下载插件后所有渠道页签却是「这个渠道的插件还没
就绪」（CPA 管理接口 404），点「修复」和「更新渠道插件」也失败。面板顶部状态条给出
了关键证据：**WorkBuddy 已装版本未知、MiniMax 已装版本未知** —— 这两个 dll 根本没
装上（CPA 插件清单里没有）。根因是受限网络（典型如国内直连）下 `api.github.com`
**查询通**（所以能看到上游版本号）、release 二进制下载
（`objects.githubusercontent.com`）**不通**：CPA 本体那次侥幸装上，渠道 dll 一个都没
下来；而「修复 / 更新」同样要下载，同样失败。

先试过的处置是把维护机验证过的 dll 打包成 zip 发给对方手动拷 —— 对方能用，但对普通
用户不可执行，而且每个新用户都要重演一遍。维护者拍板：**直接放进插件包里**。

关键洞察：用户能装上 `dsh-cpa-switch` 这个 npm 包，说明 npm（含国内镜像）是通的。
把 dll 随包发布，就把「装渠道插件」与「访问 GitHub」解耦了。

## 决定

- `vendor/plugins/<pluginId>.dll` + `manifest.json`（tag / sha256 / size / repo /
  fetchedAt）随 npm 包发布（`files` 带上）；**不进 git**（约 67 MB 二进制进历史不可逆），
  由 `prepack` 钩子调 `scripts/fetch-vendor-dlls.mjs` 在 `npm pack` / `publish` 前生成。
- 运行时 `installChannelPlugin` 的顺序不变：**磁盘已有 → 复用；上游最新 → 下载；
  上游拿不到 → 复制内置件**。内置是兜底不是首选，不改变「渠道插件不静默升级」的口径。
- 用内置件装的结果必须标 `offline: true`，界面在更新/修复结果行里点名「（内置版本）」
  —— 内置版本是打包时的，可能比上游旧；报成普通更新就是替不存在的上游撒谎
  （与 `InstallOutcome.offline` 同一条既定口径）。
- 复制前按 manifest 的 sha256 再验一次；不匹配就报「包可能损坏」且**不落盘** ——
  坏 dll 进 `plugins/` 比 404 难查得多。
- 包根从模块目录向上找 `package.json` 定（开发态 `src/`、产物 `lib/`、profile
  symlink 三种形态的相对深度不同，写死 `..` 会在某一种下静默找不到）。
- 判据必须显式传 `bundleDir: ''` 隔离开发机的真实 `vendor/` —— 否则「上游全失败」
  的测试在本机静默回退成功、CI 红（本机绿 / CI 红的反向形态）。
- **0.32.2 补的第二半**：内置兜底原先只挂在 `boot` 的 `!portBusy` 分支 —— 用户更新
  插件后没完全退出 DSH（CPA 因插件热重载存活）时，`autoInstall` 不跑，0.32.0 装上、
  `vendor/` 在包里，兜底却一次都没执行，页签照旧 404（实机）。现在 `portBusy` 分支
  走 `fillMissingChannelDlls()`：只复制缺失 DLL + 补 `enabled`，不停进程、不覆盖
  已有件；下次 CPA 重启自动加载。运行中写 config 的小竞态接受（CPA 保存配置会回写，
  概率低，「修复」按钮仍是最终兜底）。判据 `tests/boot.test.ts`、
  `tests/prepare-fallback.test.ts`。

## 替代方案与不选的原因

1. **只发 zip 让用户手动拷**：对普通用户不可执行，每个新用户重演一遍；维护者明确否了。
2. **dll 提交进 git**：67 MB 永久进历史，clone / CI 缓存全变慢，不可逆。
3. **发布流把 dll 传到自家 GitHub Release，运行时从自家 release 下**：消费方照样要访问
   GitHub，网络问题原样存在。
4. **内置件当首选（跳过上游）**：等于静默把所有人钉在打包日的旧版，上游修 bug 也到不了 ——
   违背本仓「渠道插件不静默升级」的既定口径。
5. **npm optionalDependencies 分发二进制**：要建 4 个平台包 + 发布链，复杂度远超收益；
   且本插件只支持 Windows。

## 已知代价

- npm 包体积 +~26 MB（tarball 压缩后）；`prepack` 要求发布方能访问 GitHub（本来就能）。
- 内置版本随时间变旧：上游可达时用户拿最新，不可达时拿内置 —— 面板必须说清是后者，
  这条已由 `offline` 标注落实。
- Trae 无可用上游（旧合集仓库已 404），内置件同样没有它；这是既有缺口，不在本次范围。

## 追加（2026-12-30）：CPA 本体也内置

渠道 dll 兜底装上后，修复报「CPA 本体升级失败」—— 因为**升级本体同样要下 GitHub**，
受限网络下注定失败（实机：对方本体停在旧版，加载不了较新的 cpa-workbuddy /
cpa-minimax-oauth）。所以 `vendor/cpa/` 连本体 zip（约 30 MB）一起内置：`installSource`
的离线回退链变成「用户归档 `runtime/offline/` → 包内置 `vendor/cpa/`」，**查询失败与
下载中断两处都接**（典型形态正是 api 可达、release CDN 不可达）。判据
`tests/bundled-plugin.test.ts`（⚠️ 必须注入 `bundledCpa: () => undefined` 隔离开发机
真实 `vendor/cpa/`，同 `bundleDir` 的理由）。包体总大小约 60 MB（tarball），
npmmirror 同步时间相应变长 —— 发布后触发同步仍是必做项。
