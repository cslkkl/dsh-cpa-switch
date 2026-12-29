# 决策：要求「默认开」的渠道开关靠开机写一次落实（2026-12-29）

状态：生效

## 问题

维护者要求 Loomy 的「用完每日积分即停」（上游设置 `daily_only`）**默认打开**，
但上游的默认值是 `false`。面板要显示一个真实的开关状态，只有三条路可走，
而其中两条会撒谎。

## 决策

面板显示**上游给的实际值**；「默认开」由**开机写一次**落实：

- 该开关**从没表过态**（`state.ts` 的 `cpa-panel-switches.json` 里没有记录）时，
  开机流程调 `ops/scheduling.applySwitchDefaults()` 写 `daily_only=true`；
- 任何一次写入（用户点开关，或这次开机补写）成功后都记表态，
  且记的是**回读值**而不是请求值；
- 用户手动关掉 → 记为 `false` → 之后每次开机都不再打开它。

实测：本机 `daily_only` 已被落实为 `true`，`/accounts` 带出 `switches.dailyOnly=true`，
意图文件记着 `loomy/dailyOnly: true`。

## 替代方案（强制）

- **只在显示层默认成开**（上游说 `false` 也画成开）：不行 —— 那是替上游撒谎，
  用户以为拦截生效了，实际付费请求照样扣永久积分。本仓对「上游没给的绝不自造」
  有明确口径（架构说明 F40 / F33）。
- **每次开机都强制写 `true`**：不行 —— 用户手动关掉后第二天又被打开，
  那个开关等于关不掉。这正是 `lifecycle_auto` 那类「上游撤销用户选择」事故的镜像版本
  （见[所有权决策](2026-11-14-disable-ownership-and-stale-readout.md)）。
- **把默认值写进 `config.yaml` 的插件配置段**：不行 —— `daily_only` 是 Loomy 插件
  **运行时**的设置（`POST /v0/management/loomy/settings`），改托管配置文件要重启 CPA
  才生效，且会覆盖用户在 Loomy 控制台里做的其它设置。
- **不做默认，让用户自己去开**：可行但不满足需求 —— 维护者明确要默认开。

## 影响

- 收益：默认行为符合预期，且**用户的选择始终优先**；写失败不留假记录
  （失败时不记表态，下次开机还会试）。
- 代价：开机流程多一次写操作（仅对没表过态的开关）；新增一个状态文件
  `cpa-panel-switches.json`。
- 边界：`applySwitchDefaults` 只在 CPA 在跑的那一支执行（与恢复意图、补签同侧），
  CPA 没起来时不做 —— 判据 `tests/boot.test.ts` 钉住位置与「不做」两半。
- 机制与文案归属见 [channels 手册](../../src/channels/README.md) 的「渠道级布尔开关」一节。
