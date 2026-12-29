# dsh-cpa-switch — 发布手册

> 读者：执行发布的人 / agent。本文件只写**怎么发**。
> 设计为什么这样定 → [ARCHITECTURE.md](ARCHITECTURE.md)；
> 发布链路上那些「没信号」的坑 → 根 [AGENTS.md](../AGENTS.md) 活跃坑；
> 本目录有什么 → [README.md](README.md)。**不在本文件重抄。**

## 现状

推 `v<版本>` 标签即由 [publish.yml](../.github/workflows/publish.yml) 自动发布：
发布噪音守卫（**只跑 tag 触发**）→ 门禁（与 `ci.yml` 同一份 `pnpm check`）
→ 核对 tag 与 `package.json` 版本号一致 → `npm publish --provenance`
→ 建 GitHub Release（正文来源见下）→ 退役 Release Drafter 草稿。

「发布噪音守卫」判的是**这次改动会不会改变 npm 上的产物**：只有文档 / 测试 / CI / 工具类
改动时直接判红（退出码 1 = 这一版不该发）。判据是
[scripts/release-guard.mjs](../scripts/release-guard.mjs)，与发布流跑的是同一份脚本。
手动补发通道（`workflow_dispatch` + 显式 `tag`）不带这道门 —— 它本来就是「补一个漏掉的
Release / 补正文」，该放行。

门禁里含**发布态不变量**（`pnpm check:release`，脚本
[scripts/check-release.mjs](../scripts/check-release.mjs)）：`files` / `locale` / `icon` /
`engines.dsh` 与各 peer 下限那些**错了也不报错**的声明。它还能自证 —— 读不到发布流文件时
直接以退出码 2 失败，不会静默跳过。

认证走 **Trusted Publishing（OIDC）**，仓库里不存 token（2026-10-06 以 `v0.3.0` 首次跑通）。
本机 `npm whoami` 返回 401（不是包所有者）—— **分工是：本机准备代码与版本号，所有者推标签**。
OIDC 万一坏了，备用路径是所有者本机 `npm publish --access public`。

## `.github/` 里有什么

`.github/` 只有配置，**不放文档**（放 `README.md` 会顶掉仓库首页，见根 [AGENTS.md](../AGENTS.md) 活跃坑）。

| 文件                                                                      | 职责                                                                                                                                                                                                                                                            | 触发                                                          |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [workflows/ci.yml](../.github/workflows/ci.yml)                           | **只读**全量门禁：typecheck ×2 → lint → 分层 → 文档路径 → **format:check（与本地 `pnpm check` 跑同一条命令）** → build → 产物断言 → test，末了由 `ci-success` 收口。收口 job 的**名字**是 `CI Success`：分支保护只盯这一个名字，文件里增删 job 就不必动保护规则 | `push` main、`pull_request`、`workflow_dispatch`              |
| [workflows/publish.yml](../.github/workflows/publish.yml)                 | 发布：发布噪音守卫（仅 tag 触发）→ 门禁 → 校 tag 与 `package.json` 一致 → `npm publish --provenance` → 建 GitHub Release → 退役草稿                                                                                                                             | `push` 标签 `v[0-9]*`、`workflow_dispatch`（显式 `tag` 输入） |
| [workflows/release-drafter.yml](../.github/workflows/release-drafter.yml) | 每次有 PR 合并进 `main`，重算一份**草稿** Release 正文。不碰版本号、不打标签、不发布                                                                                                                                                                            | `push` main                                                   |
| [release-drafter.yml](../.github/release-drafter.yml)                     | 草稿的**分类与标签映射**（唯一事实源）+ 三个刻意的取舍（草稿 tag 为什么是 `next`、正文里不许写解释、版本号只是建议）                                                                                                                                            | ——                                                            |
| [dependabot.yml](../.github/dependabot.yml)                               | 每周一检查 `github-actions` 的版本漂移并开**一个**分组 PR。npm 依赖不动 —— 它们大多坐在宿主的预发布线上，自动 PR 只是噪音                                                                                                                                       | 每周一（定时）                                                |

约束（改这些文件前先读）：

- **逐 workflow 显式声明 `permissions`** —— 不依赖仓库默认值（那读不到：维护者 token
  查 `actions/permissions` 返 403）。漏了声明的症状是 403，而 npm 那半可能仍然成功。
- **`ci.yml` 不许写回仓库**（`permissions: contents: read`）。
- ⚠️ **`release-drafter.yml` 必须用 Linux runner** —— 理由见根 [AGENTS.md](../AGENTS.md) 活跃坑。

## `main` 上的规则集（不在 `.github/` 里，所以单独说）

`main` 有一条规则集 `main-protection`（2026-10-15 建）：**必需检查 = `CI Success`**，
且只认 GitHub Actions 这一个来源。它让 [ci.yml](../.github/workflows/ci.yml) 末尾那个
收口 job 红了时真的挡住合并，而不只是显示一个红叉。

⚠️ **必需检查也拦直推**（实测，2026-10-15）：不带 bypass 时 `git push origin main` 被拒 ——

```
remote: error: GH013: Repository rule violations found for refs/heads/main.
remote: - Required status check "CI Success" is expected.
```

而本仓发布正是「**推 main、再打标签**」，所以这条规则给所有者留了 bypass
（`actor_type: User`、`bypass_mode: always`）。**去掉 bypass 就等于把发布路堵死**：
要么改成每次发布都走 PR，要么发布前把规则集临时改成 `disabled`。

⚠️ 同一枚硬币的反面：**bypass 也让所有者自己的合并不受必需检查约束**，所以对本仓它是
「一个显眼的名字 + 合并框里的红字提醒」，不是硬闸（只有所有者一个人能合并）。
要变成硬闸，得先改发布流程 —— 那是另一件事，别顺手删 bypass 了事。

查规则集走 API（网页在 `Settings → Rules → Rulesets`）：

```powershell
gh api repos/cslkkl/dsh-cpa-switch/rulesets
gh api repos/cslkkl/dsh-cpa-switch/rulesets/25096667
```

## 版本号语义

| 档位      | 什么时候                                 | 例                |
| --------- | ---------------------------------------- | ----------------- |
| **patch** | 修缺陷、等价重构，使用者观察不到差别     | `0.2.0` → `0.2.1` |
| **minor** | 新增能力，或内部结构变化但对外行为不变   | `0.1.2` → `0.2.0` |
| **major** | 破坏性变更：改路由、改配置键、改对外契约 | `0.x` 阶段从宽    |

**使用者观察不到变化的改动不发版**（纯文档 / 测试 / CI / 注释）—— 搭下一次发布的车，
不拿版本号制造升级噪音。版本号住在 [package.json](../package.json)，**唯一事实源**。

## 发版

```powershell
pnpm version <patch|minor|major> --no-git-tag-version
pnpm build                     # 必须在 bump 之后
git commit -am "chore: <版本>"
git push origin main

git tag v<版本>
git push origin v<版本>        # 这一下触发发布
```

三条不能反的：

- **`build` 在 `bump` 之后** —— 顺序反了产物里就是旧版本号，而 npm 上**不可覆盖**，
  只能发下一个版本（判据 [tests/version.test.ts](../tests/version.test.ts)）。
  `lib/` 不入库，但 `npm publish` 按 `files` 打包它，所以发布前必须构建过。
- **`main` 先推、再打标签** —— 标签指向本地那个提交，没推上去别人 checkout 不到。
- **同一个版本号不能重发**。发布失败要重来、而 npm 上已有该版本时，
  bump 到下一个 patch 再打新标签，别反复推同一个标签。

本机**不必**先跑 `pnpm check`（workflow 会跑），但先跑能早失败。

## Release 正文

**默认自动，手写可选。** 优先级：
**`docs/releases/<tag>.md`（可选覆盖）→ Release Drafter 草稿（默认来源）→ `--generate-notes`**。
每一步都在 Actions 注解里打印用了哪个来源 —— 回落是静默的，所以必须打印。

| 来源                     | 什么时候           | 说明                                                                     |
| ------------------------ | ------------------ | ------------------------------------------------------------------------ |
| `docs/releases/<tag>.md` | 你**想手写**时     | **可选覆盖**，不是必须。存在就赢 —— 写它一定生效，不会被草稿顶掉         |
| Release Drafter 草稿     | **不写上面那份时** | 默认来源。每次 PR 合并进 `main` 自动重算；**发布成功后自动退役**（见下） |
| `--generate-notes` 生成  | 前两者都没有       | 兜底：GitHub 按提交自己算的正文，**不是**手搓的 `git log` 摘要           |

- **草稿用掉就退役**：正文确实来自草稿时，`publish.yml` 删掉 tag **不以 `v` 开头**的那条草稿。
  只删草稿，不碰任何正式 Release，且 `--cleanup-tag=false` 保证不连标签一起删。
  否则下一次发布会把**上一批**的正文复制进新 Release —— 草稿看上去毫无异常，那是静默的。
- **「没草稿」与「读不到草稿」是两回事**：前者（本轮没有打过标签的 PR）打 `::notice::`，
  后者（action 没跑成 / 权限不对 / 草稿 tag 被改过）打 `::warning::`。
  没有这条警告的话，「发布成功、但正文其实来自兜底」没有任何信号。
- **旧文件保留，作为历史存档**（`v0.1.2` … `v0.8.0`）—— **不再要求补建**，
  也别去回填：草稿只看安装之后合并的 PR，回填只会得到近乎空白的正文；
  而且补建老 Release 会**抢走 Latest**（见下节）。
- 分类与标签映射、**草稿 tag 为什么是 `next`** →
  [.github/release-drafter.yml](../.github/release-drafter.yml) 的文件头。
- 排除某条 PR：给它打 `skip-changelog`（纯文档 / 纯测试 / 纯 chore 用）。
- ⚠️ **草稿只看得见「合并进 `main` 的 PR」** —— **直接推到 `main` 的提交在它眼里不存在**，
  而正文里漏掉使用者可见的改动**没有任何报错**：照样发布成功，只是那一版的正文
  只列着文档与 CI 改动（`v0.9.0` 实踩：四项改动全是直推，草稿一条都没收到）。
  所以**直推成批改动的版本，手写 `docs/releases/<tag>.md` 是必做项，不是可选项** ——
  发版前先按 `git log <上个标签>..HEAD` 与草稿**对一遍账**，两边集合不一致就以提交为准。

写法（手写时）：先说使用者能观察到什么，机制作为子条目，内部重构只留一段概括。
判据同 PR 正文 —— 一段如果只是把 commit 列表复述一遍，就不该存在。

## 发布后复核

npm 与 registry 都有 CDN 传播延迟：发布成功后头几分钟可能仍报旧版本、甚至对新版本报 `E404`。
**那不是失败** —— 判据是 workflow 日志里的 `+ dsh-cpa-switch@<版本>`，别据此重发（版本号不可撤销）。

⚠️ **0.32.0 起包内含渠道 DLL（约 28 MB tarball），必须手动触发 npmmirror 同步** ——
国内用户的 DSH 默认安装源是 `registry.npmmirror.com`，镜像自然同步大包可能滞后数小时；
期间用户点「更新」会看到「检查 ✓ → 从默认安装源安装 ✗ → 回滚旧版」（镜像还没有该版本）。

```powershell
# 触发（返回 {ok:true, id, state:waiting} 即已排队）
Invoke-RestMethod -Uri 'https://registry.npmmirror.com/-/package/dsh-cpa-switch/syncs' -Method Put -ContentType 'application/json' -Body '{}'
# 轮询到 latest 变成新版本号
(Invoke-RestMethod 'https://registry.npmmirror.com/dsh-cpa-switch').'dist-tags'.latest
```

⚠️ **顺手核一下正文来源**：`publish.yml` 会打一条 `::notice::`，带**首行指纹** ——
草稿是 `## 修复` 这类分类标题，回落是 `## What's Changed`。一眼分得出走了哪条路。
注解里出现 `::warning::cannot read the Release Drafter draft` 就说明**草稿没读到**
（action 没跑成 / 权限不对 / 草稿 tag 被改过），那一版的正文来自兜底 —— 那是一条真问题，
不是噪音。

```powershell
(Invoke-RestMethod https://registry.npmjs.org/dsh-cpa-switch).'dist-tags'.latest
gh release list --limit 3          # Release 建了没、Latest 指对了没
```

⚠️ **补建老 Release 会抢走 Latest** —— GitHub 按**创建时间**判定，新补的老版本会盖过真正的最新版。
补完要**正向指定**：

```powershell
gh release edit v<真正的版本> --latest
```

`gh release edit <老版本> --latest=false` **不管用**（实测仍占着 Latest）。

最后走一次**真实用户路径**：`dsh plugin --profile <profile> add dsh-cpa-switch`，
重启 DSH，确认插件卡片出现、面板在上方、各渠道页签齐全、账号接口返回 200。

## 装完之后出问题

| 症状                                  | 先查                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| 插件卡片不出现                        | profile 的 `dsh.profile.bundles` 里有没有它；`lib/` 建过没                 |
| 面板空白、无报错                      | `lib/client.js` 里有没有 `exports.inject`                                  |
| 浏览器控制台 `process is not defined` | React 被内联进产物 —— 查 `tsdown.config.ts` 的 externals                   |
| 接口 401                              | 管理密钥取不到；查 DSH 凭据库里的凭据引用                                  |
| 接口 404                              | 渠道插件未就绪：缺 DLL / 未 `enabled` / 太旧；页面有「修复」，或启动自愈补 |

前三条的机制在根 [AGENTS.md](../AGENTS.md) 活跃坑与 [ARCHITECTURE.md](ARCHITECTURE.md) 的防错清单里
（`lib/` 不入库、`exports.inject` 缺失静默、React 内联）。

- **本地 `link:` 装法**（必须先 `pnpm build`、仓库要自己装好 peer deps）→ 根 AGENTS.md 活跃坑
  的「`link:` 到 profile 外的插件」。判据：`(Get-Item <profile>/node_modules/dsh-cpa-switch).LinkType`
  是 `SymbolicLink`。
- **宿主版本对不对**：`engines.dsh` 与各 peer 范围在 [package.json](../package.json)；
  `dsh --version` 比 `engines.dsh` 下限低就说明声明宽了。

排查完把结论写进活跃坑，或按需开一条[决策记录](../.agents/notes/)。

## 参考

- 本目录有什么、改哪查哪 → [README.md](README.md)
- 在这里工作的约束 → [AGENTS.md](AGENTS.md)
- 根索引（文档地图 / 待办 / 活跃坑） → [../AGENTS.md](../AGENTS.md)
- 设计为什么这样定 → [ARCHITECTURE.md](ARCHITECTURE.md)
