# src/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)。

src/ 特有约束：

- **依赖方向单向**：`index.ts` 可以依赖任何模块；基础模块（`state` / `cpa` / `config` / `routes`）
  **不得**反向依赖 `ops/` 或 `index`。
- **跨两半的形状归 `contracts/`**：类型只写一处，两半都 `import type`；
  判据（纯函数）只依赖契约，不许碰 IO。三条由 `pnpm check:layering` 拦。
- **业务规则进 `ops/`，一域一文件**：域按**语义**分（不是按数据表），域之间不许互相 import
  —— 共享的下沉到 `ops/result.ts`；业务域不许引 `index` / `boot` / `route-table` / `routes`，
  由 `check:layering` 的 `ops-no-outer` 拦。手册见 [ops/README.md](ops/README.md)。
- **`setup/` 是能力层，不许反向依赖装配层、业务层与对 CPA 的通道**：`index` / `boot` /
  `route-table` / `routes` / `route-registry` / `gateway` / `runtime` / `ops/**` 都不许进
  —— 准备环境不该知道谁在调它，也不该走 CPA 通道（它下的是公开 release，不是 CPA 的 API）。
  由 `check:layering` 的 `setup-no-outer` 拦；网络工具 `net.ts` 已按「跟使用者在一起」
  归入本层（2026-10-05，见[决策记录](../.agents/notes/2026-10-05-p7-physical-relocation.md)）。
- **每个改变 CPA 状态的写操作成功后要失效缓存**（`gateway.invalidateChannel`）：
  漏了不报错，只是用户点完看到的还是旧值。判据在 `tests/ops-write-paths.test.ts`。
- **对 CPA 只有一个通道**：读写一律 `gateway.fetch(path, init)`，
  不要自己拼 `cpaFetch(options(), …)`；就绪前置用 `requireRunning` / `requireReady`。
- ⚠️ **两把钥匙不同轴，通道的默认那把只对 `/v0/management/*` 有效**：
  `gateway.fetch` 拼的是**管理密钥**，而 CPA 的 `/v1/*`（`/v1/models`、
  `/v1/chat/completions`）只认 `access.api-keys`（调用密钥 `CPA_API_KEY`）——
  拿管理密钥去问会得到 **401 `{"error":"Invalid API key"}`**。
  要打 `/v1` 就在 `init.headers` 里覆盖 `authorization`（`cpaFetch` 把它铺在管理密钥
  之后，于是它赢），**且没有调用密钥时不许退回管理密钥**。这条错法的症状是
  「功能看起来跑了、结论全是坏的」（2026-11-18：探测 35 个模型全「请求失败」），
  见[决策记录](../.agents/notes/2026-11-18-probe-uses-call-key.md)。
- **「CPA 在不在跑」只有三个名字**：只是想知道用 `runtime.status()`（**绝不起进程**），
  要确保可用用 `runtime.ensure()`，要停掉**自己启的**那个用 `runtime.stop()`。
  别再自己 `probePort`（那会另开一条探活路径），也别自己拿 `CpaProcess` ——
  `stop()` 的三条拒绝理由（`lifecycle-disabled` / `not-running` / `not-owned`）
  是「不许越权」这条口径的落点。换渠道插件 dll 之前必须停 CPA（Windows 上被加载的
  dll 改不了名），这条序列在 `ops/plugin-update.ts`。
- **`index.ts` 只做装配**：业务逻辑写进 `ops/`，不要堆在路由 handler 里。
- **新增路由必须进 `route-table.ts` 的表**（`RouteSpec` 形状见 `routes.ts`），
  不要在 `index.ts` 里直接调宿主 `register`；同批回填 [README.md](README.md) 的路由表。
- **对外可观测的行为改动要同步契约**：路由形状变了 → 改根 [README.md](../README.md)；
  设计变了 → 改 [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)。
- **有新计划别记在这里** —— 跨模块待办进根 [AGENTS.md](../AGENTS.md) 待办区，
  成轮工作与未立项的方向进 [docs/PLAN.md](../docs/PLAN.md)。
- 改动后跑 `pnpm check`（typecheck + lint + format + build + test），不要只看构建通过。
- ⚠️ **`icon.svg` 与 `locale/*.json` 宿主直读，代码一个字节都不读** —— 坏了零信号，
  只静默回落成默认图形或包名。⚠️ XML 注释里出现连续两个连字符会让整份 SVG 解析失败。
- ⚠️ **推给宿主的 `providers` 里，每个 provider 都必须至少有一个模型**（2026-10-19 实机，
  是**我自己的回归**，上线即事故）：宿主 `resolveRouteModels` 对空 `models` 是**硬错误**
  （`resolves no models…`），而 `assertServiceable` 走 **strict** 校验 ⇒ **任一** provider
  非法就让**整次 update 被拒**、所有渠道一起消失（账号页却正常，极易误判成「插件没加载」）。
  所以「provider 行」与「模型非空」在宿主那边是**绑死的**：想把适配器留住，
  只能在「别让清单变空」那一侧下手，**不能补一行 `models: []`**。
  判据 `tests/route-registry.test.ts` 的「每个 provider 都至少有一个模型」。
- ⚠️ **`model-caps.ts` 的思考档位契约有三条不报错的坑**（2026-10-06 实踩，逐条都有判据）：
  ① **写错形状不是「这个模型没档位」，是整个 provider 注册失败、所有模型一起消失**
  （宿主校验：空对象、除 `off` 外没有别的档位、除 `off` 外的档位值为空串，任一命中即 `invalid`）
  —— 所以这个值**只能由 `reasoningEffortsOf()` 按渠道 + 可选逐模型档位返回**，别在推清单时手工拼；
  ② **形状有宿主兜底，*值*没有** —— 「关」的词只由我们给（Loomy / WorkBuddy 只认
  `none`，MiniMax 反过来只认 `off`）；Trae 只收宿主键 `low` / `high` / `xhigh`（目录原生
  `light` / `extra_high` 已在表里归一，实测直接发原生词会 400），宿主**不校验值是不是上游认的词** ⇒ 写错没有任何
  构建期或测试期信号，只到请求时才炸，而且炸的是**整轮对话**（实测 `11150`、
  `400 level "off" not supported`）。⚠️ **而且「有没有可关的档位」是逐模型的**：
  WorkBuddy 23 个模型里只有 2 个声明了 `none`，Loomy 4 个思考模型有 `none`，
  MiniMax / Trae 当前模型没有 `off` —— 所以「关」只能挂在声明它的模型上；但**没有「关」
  不等于没有档位**：2026-12-29 起 WorkBuddy / Loomy / MiniMax / Trae 按各自上游目录逐模型写
  `ModelCaps.reasoningEfforts` 数组（`none` 归一为 `off`；Trae 的 `light` / `extra_high` 归一为
  low / xhigh，发送宿主键），默认两档仍用于其它 / 无声明模型。
  `raccoon` 的上游目录有档位，但 CPA freetier 插件不把 `reasoning_effort` 翻成
  `raccoon_thinking_level`，当前整渠道隐藏（`NO_EFFORT_CHANNELS`），不挂假旋钮。见
  [全渠道档位决策](../.agents/notes/2026-12-29-reasoning-efforts-all-channels.md)。
  ③ **路由级 `reasoning` 是禁区，别加回来**（2026-10-27 实机崩溃）—— 它曾是去掉选择器
  `Default` 行的唯一手段（`REASONING_DEFAULT`），但那个字段对**整条路由每个模型**生效，
  而档位能力是逐模型的：被摘掉档位的模型宿主只认 `off`，请求时拿不到界面值就退回这个
  默认值 ⇒ `UNSUPPORTED_REASONING_EFFORT`，**每次请求都炸整轮**，界面无入口可改。
  档位本来就**可以直接依赖上游**（按模型/版本一直变，硬编猜不准），`Default` 正是兜底。
  判据 `tests/model-reasoning.test.ts` + `tests/route-registry.test.ts`（「路由级不许出现
  `reasoning`」）；理由与替代方案见
  [决策记录](../.agents/notes/2026-10-06-reasoning-default-row-removed.md)。

文件清单与「改哪」见 [README.md](README.md)，不写在这里。
