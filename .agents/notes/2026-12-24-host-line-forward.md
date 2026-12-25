# 决策：声明面扩展到 0.3.0-rc.1 / 0.4.0-alpha.1（2026-12-24）

状态：生效

## 问题

宿主的承诺线已经从 `0.2.2-rc` 走到 `0.4.0-alpha.1`，本仓的 `engines.dsh`
（`>=0.2.2-rc.1 <0.3.0`）与全部 peer 仍是单条旧线，0.4.0-alpha.1 上宿主门会直接把
插件放进 `skippedBundles`，表现像「没装」。要让本机 DSH 0.4.0-alpha.1 重新加载本插件，
先得把声明面改对，再用 0.4 的类型实际编译一遍。

## 事实（本轮现查与实测）

1. 逐项核对 0.4.0-alpha.1 的宿主包：`credentialRef` / `ctx.credentials.resolve/set`、
   `connection.fetch.register`、loader 的 `entries()` / `update()`、`ctx.effect` /
   `ctx.inject`、客户端 `slots` / `locale` / `modelDirectories` / `layout` 与用到的
   primitives 导出**均同形**，运行期代码零改动。
2. 在 `devDependencies` 真正换成 0.4.0-alpha.1 后，宿主半端与浏览器半端的 typecheck
   一次通过；`pnpm check` 全绿。
3. `dsh --profile web --dump-config` 的输出里 `dsh-cpa-switch` 已在组合配置内，
   且不再出现在兼容性跳过告警里。

## 决策

1. `engines.dsh` 与四条 `@deepseek-ai/dsh-*` peer / dev 范围改成
   `^0.2.2-rc.3 || ^0.3.0-rc.1 || ^0.4.0-alpha.1`（与 `dsh-zhihu-search` 等姊妹仓同形）；
   `cordis` 改成 peer `^4.1.0 || ~4.2.2-alpha.3`、dev `~4.2.2-alpha.3`；
   `schemastery` 改成 peer `^3.19.0 || ~3.20.2-alpha.3`、dev `~3.20.2-alpha.3`。
2. `tests/declaration.test.ts` 的范围判据支持 `||`：每个 dev 备选段都必须被 peer 的
   某一个备选段完整覆盖；段内写法与预发布段规则不变（认不出仍判红）。
   「唯一写法不同的键」断言同步改成 `cordis` + `schemastery` 两处。
3. `pnpm-workspace.yaml` 补上本批 `minimumReleaseAgeExclude` 白名单（pnpm 11 的
   供应链门禁会拒收发布不足 24 小时的新版本，CI 同样需要它）。

## 替代方案

- **只留 `^0.4.0-alpha.1` 一条线**：不选 —— 0.2.2-rc.3 上仍有存量用户，本仓在那一代
  的接口本来就验过；保留旧线不额外增加代码分叉，只是多一段声明。
- **用 `>=0.2.2-rc.3 <0.5.0` 这种单段区间**：不选 —— 会把未经验证的 0.3 正式版与
  其它中间版本一起罩进来，和姊妹仓的多族写法也不一致；预发布语义下还容易在 npm
  严格解析时装不上。
- **不把 devDependencies 钉到 0.4**：不选 —— 那样 typecheck 仍读旧 0.2.2 类型，
  等于没有编译证据就宣称兼容 0.4。

## 影响

- **声明面**：三条版本线并存；`cordis` / `schemastery` 的 dev 锁在 0.4 线的 alpha 版。
- **测试**：`declaration.test.ts` 现在能读懂 `||`，今后重写声明范围时不会假红；
  反向控制仍保证「dev 范围更宽」「认不出的写法」会被抓。
- **文档**：`config.ts` / `route-registry.ts` 等处关于宿主兜底 `32768` / `262144`
  的注释仍是 0.2 线的数字；0.4 已改成 `128000` / `1000000`，需要时另开一轮统一口径。
- **真机**：已用 `--dump-config` 确认插件被宿主接受；面板交互未在本轮逐项点验。
