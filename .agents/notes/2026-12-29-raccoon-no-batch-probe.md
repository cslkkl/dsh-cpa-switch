# 小浣熊渠道禁用批量模型探测（modelProbe: false）

状态：生效

## 背景

2026-12-29 16:06:27，小浣熊账号 `raccoon-8904527`（用户60b4f74a，当时唯一一条小浣熊凭据）
同一秒收到 10 个 `sn-*` 模型请求（`sn-deepseek-v4-1-flash-1214` ×2、`sn-glm-5-4` ×8），
上游全部返回 429 / 200109「检测到异常调用行为，当前账号已被临时限制使用」。之后 16:10、16:19
两次重启 CPA 都没用：限制在商汤账号侧。CPA 的 `auth-files` 仍显示 `status: active`、
`disabled: false`，可用积分 4039 也照常读到 —— 面板完全看不出这个账号已经不能调用；
只有 503 的 `last upstream error` 里才有真相。

那批请求来自外部 Python 脚本的批量探测（请求体是同一道「球拍和球」题，UA `Python-urllib/3.14`），
不是本插件面板发的（面板的探测 prompt 是 `hi`、`max_tokens: 32`）。但本插件自己的「探测一下」
是**同形态的扫描**：默认并发 4、一轮覆盖该渠道全部模型 —— 小浣熊 10 个模型会被分成 3 波并发点名，
只是这次先由外部脚本触发了。小浣熊是非官方接入（freetier 模拟官方客户端），上游对这种
多点并发最敏感；渠道既有的能力降级原则（`checkin` / `tasks` / `autoCheckin` 全为 false）也应延伸到
模型探测。

## 决定

- `Capabilities` 契约新增 `modelProbe: boolean`（跨两半；`/plugins` 随 `capabilities` 下发）。
  `raccoon` 声明 `false`，其余四个托管渠道 `true`。
- 宿主 `ops/model-health`：渠道 spec 的 `capabilities.modelProbe` 为 false 时，`candidates()` 与
  `probe()` 都返回 `{ ok: false, reason: 'probe-disabled' }`，**不发任何推理请求**。判据只看 spec，
  不在这里按渠道名分叉 —— 以后新增同类非官方渠道只需在 spec 写 false。
- 浏览器 `ModelVisibility`：按宿主下发的 `probeAllowed`（来自 `capabilities.modelProbe`）
  决定画不画「探测一下」；禁用时改为显示 `modelsHealthDisabled` 说明（不是静默消失）。
  不在浏览器硬编渠道名。
- 小浣熊 `quotaNoticeRaccoon`、根 README 风险块、`docs/USAGE.md`、`src/channels/README.md` 同步
  「不要用脚本/并发任务点名多个模型；本渠道已关闭批量探测」。

## 边界

这只堵住**本插件自己发起的**批量探测（面板按钮 + 对应的宿主接口）。外部脚本直连 CPA、
DSH 里的并发会话/子智能体同时调用多个小浣熊模型，仍会被上游判为异常；非官方接入无法保证
不被限制，只能把自身可控的风险面收干净并持续提示。

## 替代方案与不选的原因

1. **只把探测并发降为 1 / 拉长间隔**：小浣熊 10 个模型串行仍是一轮全模型扫描，而且宿主判断不了
   上游阈值；改并发只是拖慢，不能消除风控模式。
2. **保留按钮、点了再报错**：用户会以为功能坏了（点了才提示），也容易被旧客户端或脚本绕过 UI
   直接打接口；所以前端不画 + 后端拒绝两层都要。
3. **在 cpa-switch 里加推理代理做限流**：DSH→CPA 的推理是宿主直连 CPA，插件不在链路上；起本地
   代理要接管流式转发、超时与所有外部客户端，复杂度高，且仍管不了脚本直连 CPA。
4. **从路由里移除/默认隐藏小浣熊模型**：风险来自批量探测，不是模型存在本身；拿走用户还能手动
   选的模型代价过大。
