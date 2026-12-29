# 小浣熊复用 freetier，而不是另写一个 CPA 插件

状态：生效

## 背景

用户要把 Magpie 的商汤小浣熊渠道也接进 cpa-switch，并且不只是本机自用。cpa-switch
原先只托管四个渠道，freetier 已被移出 registry；CPA 上虽装着 freetier v0.1.86，
但它的凭证和模型不会进 cpa-switch 的账号列表与模型路由。

## 决定

新增 `raccoon` 渠道（标签「商汤小浣熊」），**复用 CPA 的 `freetier` 聚合插件**，
不在本仓实现登录/模型目录/额度协议。

- 所有特例收进一个 `src/channels/raccoon.ts`：`accountFilter`（`/status` 只留
  `vendor_id === 'raccoon'`）、`authFileFilter`（auth-files 只认 `raccoon-*` /
  `xiaohuanxiong-*`）、`configPath`（共用上游 freetier 配置页）、`quotaNotice: 'raccoon'`。
- 归属只认 `registry.ts` 的 `channelIdOfAuthFile` / `authFileMatchesChannel`；模型路由、
  重登提示、启用/禁用、删除、优先级的 auth-files 过滤都走它。冲突面是 **freetier
  全厂商共用插件**，不能只写 `providerAliases`。实测（2026-12-29）真实小浣熊账号在
  `/auth-files` 里 `provider` / `type` 是 `freehub`（旧 free-model-hub 的键，不是
  `freetier`），`auth_id` / `file_id` 也不带 `.json`（`raccoon-8904527` ↔ 文件名
  `raccoon-8904527.json`）：所以 `channelIdOfAuthFile` **先**过渠道自己的 `authFileFilter`
  （命中即归属）、再按 provider 映射；raccoon 的 `mapAccount` 把 `auth_id` 归一成凭据
  文件名（重登提示、意图/漂移键、优先级昵称都按文件名关联），`providerAliases` 同时列
  `freetier` 与 `freehub`（后者是 `oauth.model-alias` 写别名时 CPA 实际的 provider 键）。
  漏掉这两条的表现都是静默的：模型列表为空、模型不进路由、启用/删除/重登找不到账号。
- `capabilities.checkin` / `tasks` / `autoCheckin` 全为 false。freetier 的
  `SupportsCheckinFor(raccoon)` 恒为 false；`/tasks/autoall` 空数组会跑遍 freetier 全部
  厂商账号。小浣熊只有一次性的桌面端登录奖励，面板不显示签到/任务按钮，避免误导与越权。
- 界面只在 `quotaNoticeRaccoon` 写**账号风险 + 每日积分要在官方端手动领 + 一次性登录
  奖励不是每日签到**；登录按钮直接走 freetier 自己的小浣熊 OAuth 接口
  （`freetier-auth-url?vendor=raccoon` / `get-auth-status`），不打开 freetier 控制台。
  客户端点「添加账号」即自动起会话并拉起授权页，弹窗只展示进度与兜底链接。
- 回调不能交给 freetier 自己的 37913 监听：v0.1.86 的 `StartCallbackCatcher` 是
  进程级单例，取消或失败后旧监听一直占着端口；之后新登录的回调会被它拿去和旧
  state 比对，必报「登录回调 state 校验失败」，只能重启 CPA 才恢复。改为本插件
  在临时本机端口代收回调（改写授权 URL 的 `redirect`），再 POST freetier 的
  `/login/callback`（它自己的粘贴回调兜底）换票落盘；`callbackSubmitPath` 声明在
  `oauthFlow` 上，`ops/oauth` 负责监听、校验 state 与结果回传。
- 模型上下文窗口不写死进 `model-caps.ts`：freetier `/models` 已带 `context_length`，渠道 spec 用
  `modelCapsPath` / `modelCapsFilter` 声明该能力目录与厂商过滤，路由侧运行时同步进
  `cpa-model-caps-overrides.json`（10 个模型：9 个 512K、sensenova-6-8-flash-lite 262K；输出上限
  100000/65536、均支持图像）。新模型出现时也能自动带上窗口，不用等发版。
- 安装/更新补齐：`CHANNEL_PLUGIN_UPDATE_SOURCES` 增加 `raccoon → freetier`；`prepare`
  在旧合集包（mmqz，已 404）失败后按渠道装缺失 DLL；新装进已有配置时用
  `patchPluginEnabled` 补 `enabled: true`（否则 CPA 默认不加载，表现为 404）。

## 替代方案与不选的原因

1. **恢复旧 freetier 渠道 spec（全厂商一个页签）**：会把 traecn / qoder / workbuddycn 等
   一起带进面板，用户要的「小浣熊」也不专属；signin/额度/任务混在同页，难以讲清账号风险。
2. **改写 Magpie 的 `opencode-raccoon-auth` 插件或写独立 CPA 插件**：要自己维护 OAuth、
   模型目录、额度、每日积分任务和请求伪装头，成本高且同样非官方；freetier 已实现并在线。
3. **复用 `free-model-hub` 的 raccoon 支持**：它只列了 OAuth，能力更薄（无签到/任务/额度
   集成），控制台也无小浣熊管理。freetier 是唯一现成完整实现。
4. **只接登录/路由，不管首次安装与已有配置**：别的用户机器上没有 `freetier.dll`，或旧
   配置的 `plugins.configs` 没有 freetier 项，表现为小浣熊页签永远 404。

## 已知代价

- `freetier` 是共享插件：更新它会影响同插件里其它厂商；cpa-switch 只操作其中 raccoon 的
  账号与模型。
- 小浣熊的每日积分：每天 00:00 发放（免费版 300、Pro 500、企业 1000/人/天；以账号套餐与
  上游实际发放为准），需当天 24:00 前在官方网页或客户端手动领取并过阿里云验证码（领取后
  有效期 7 天，未领取当天作废）。2026-12-29 实测 freetier 的 `raccoon_daily_grant` 定时任务
  （读 `setting_info`）只返回 `daily_point_claim` 可领取 300、`point_grant_popups` 为空，
  不会自动入账；不能代替手动领取。面板机制说明下方用 `dailyCreditsUrl` 给官方领取外链
  （只打开官方网页，不代领）。
- Trae 仍无独立上游，全新机器装不上；这是既有缺口，不在本次决定范围内。
- 账号风险由使用者承担：非官方接入可能触发 429 / 200109 临时限制，或 403 / 200114 全拒。
  面板的批量模型探测已对小浣熊关闭（`capabilities.modelProbe: false`）——
  2026-12-29 同秒点名 10 个模型触发 200109，见[决策记录](2026-12-29-raccoon-no-batch-probe.md)。
