<p align="center">
  <img src="icon.svg" alt="dsh-cpa-switch" width="80" height="80">
</p>

<h1 align="center">dsh-cpa-switch</h1>

<div align="center">
  <p><strong>Manage your AI channel accounts inside DeepSeek Harness</strong></p>
  <p><em>Balances, check-in, tasks and account switching, without leaving DSH</em></p>

  <p>
    <a href="https://www.npmjs.com/package/dsh-cpa-switch"><img src="https://img.shields.io/npm/v/dsh-cpa-switch?style=flat" alt="npm"></a>
    <a href="https://github.com/cslkkl/dsh-cpa-switch/actions/workflows/ci.yml"><img src="https://github.com/cslkkl/dsh-cpa-switch/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DeepSeek%20Harness-Plugin-4176E6?style=flat" alt="DeepSeek Harness Plugin"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
  </p>

  <p>
    <a href="README.md">简体中文</a> · <strong><a href="README_en.md">English</a></strong>
  </p>
</div>

Check balances, check in, run tasks and switch accounts — manage CLIProxyAPI (CPA) accounts
inside DSH, without opening its own web console.

Install the plugin and you are done: the CPA binary, every channel plugin still available
upstream (WorkBuddy / iFlytek Loomy / MiniMax / freetier), the config and the admin key are all
prepared by the plugin itself. At startup it fills in any missing channel DLL and `enabled` flag
and refreshes outdated channel plugins; all you do is click "Add account" on a channel tab and sign
in — the models show up in the picker by themselves. (Trae now uses the
[omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth) v0.1.4+ plugin — Trae CN v5/generate channel;
this panel's auto-install/update does not cover it yet, so install it manually or supply an existing DLL.) If a channel tab still shows "Could not load: HTTP
404", the panel explains why and offers a "Fix" button (stop CPA → fill in/refresh plugins → start
CPA again). You only need **DSH**; downloading needs access to GitHub Releases (configure a proxy
where a direct connection does not work).

> [!NOTE]
> **The key never leaves the host**: every action in the panel is performed by the plugin on
> your behalf. The admin key only lives on the host side — the web page can never see it.

## Quick start

1. **Install**:

   ```
   dsh plugin --profile <profile> add dsh-cpa-switch
   ```

   Typing the package name `dsh-cpa-switch` into the GUI plugin manager is equivalent. To install
   from source (development), see [CONTRIBUTING.md](CONTRIBUTING.md).

2. **Open the panel**: **Plugins → CPA Switch** in DSH. To keep it in the left sidebar, turn on
   the "Sidebar entry" switch at the bottom of the panel (off by default) — the entry then
   appears among the plugin icons in the left sidebar.

3. **Add an account**: the "+ Add account" entry at the end of each channel's list. WorkBuddy,
   Trae, MiniMax and SenseTime Raccoon open the browser OAuth authorization page on that single
   click (a DSH dialog shows progress and a clickable fallback link). iFlytek Loomy signs in with a
   password or SMS code in a native DSH dialog. Their models then appear in the chat model picker
   on their own. SenseTime Raccoon reuses freetier's Raccoon OAuth endpoints, so its "Add account"
   no longer passes through the FreeTier 2API console. It is an unofficial integration; see
   "Supported channels" for the account risk and how daily credits are claimed.

If it does not show up, or shows as "not running", see the active pitfalls in
[AGENTS.md](AGENTS.md) (Chinese).

## What it does

- **See account balances**: each channel in the shape it provides — WorkBuddy shows remaining /
  used / total credits, Trae shows remaining / used / total credits (from the omc-trae-oauth quota API), iFlytek Loomy shows available credits (permanent + daily pools) and turns the "used" slot into "daily used" (taken from the upstream points ledger, not grant minus remaining),
  MiniMax reads remaining credits per account, and SenseTime Raccoon shows available credits (no
  total or used when upstream only reports a balance); a field the upstream does not provide stays
  unknown, never invented as zero or fully used
- **Check in / run tasks**: one click for a whole channel, or per account; a button a channel does
  not support is never drawn. Raccoon has no daily check-in, so its check-in / task buttons are not
  shown; this panel does not claim the one-off desktop sign-in reward or daily credits for you
  (daily credits still need to be claimed manually in the official client/web)
- **Enable / disable accounts**: "Use only this one" disables every other account in the channel,
  and a disabled account is **never routed to** (the plugin turns off WorkBuddy's own
  credit-driven auto-enable, so only you change that switch)
- **Remembers your choice**: after a restart the account you picked is still in use; if something
  changes it back, a host-side guard restores your choice within minutes and the panel says so
- **Auto check-in switch**: three channels have a switch (WorkBuddy, iFlytek Loomy and
  MiniMax; Trae moved to omc-trae-oauth and no longer offers check-in or an auto check-in switch); it reads and writes the channel plugin's own auto check-in setting, and the plugin
  runs it on its own schedule. Raccoon has no daily check-in and is not in this list; freetier's
  own scheduler attempts to trigger its daily credits
- **Check-in and quota mechanics**: WorkBuddy auto check-in defaults to 09:00 local time with a
  ±3h per-account random spread (CN +100 per account; international Free 25 / Pro 50 / Pro+ 100 /
  Ultra 200); iFlytek Loomy checks in after 00:10 daily for a 5,000 daily pool (reset around
  00:05, no roll-over), and permanent credits are 5,000 initial + 10,000 one-time starter tasks +
  5,000 each side for an invite code (one use per account, never expire; with `prefer_daily` an
  account whose daily pool is spent is parked until the next day); MiniMax checks in at 00:00
  Beijing time for 400 credits valid for 30 days — see [docs/USAGE.md](docs/USAGE.md) §3
- **Stop when daily credits run out** (iFlytek Loomy): once an account's daily pool is
  spent, requests to paid models are blocked instead of eating the one-off permanent credits
  (free models still pass). This plugin turns it on by default — the upstream ships it off, so
  it is written once at startup, and never re-enabled after you turn it off by hand
- **Startup catch-up**: with `autoCheckinOnStart` on and CPA running, DSH startup checks in once
  for each channel that supports check-in and has not yet caught up today (WorkBuddy,
  iFlytek Loomy; MiniMax has no manual check-in and Trae is served by the omc plugin, so neither takes part)
- **Five managed channels**: WorkBuddy, Trae, iFlytek Loomy, MiniMax and SenseTime Raccoon each get
  a tab; the same account cards, with check-in, tasks and auto check-in shown according to each
  channel's capabilities (Raccoon and Trae show no check-in / task button and no auto check-in switch)
- **Days until re-login**: each account card can show "Nd until re-login" (turns
  warning-toned within 3 days), only where the upstream reports an expiry; it is separate from
  "Sign in again"
- **Expired sign-ins are called out**: when a balance or credential API explicitly reports 401,
  session dead, token expired or an invalid refresh grant (20101), the account card shows
  "Sign in again" with an action
- **Optional routing hop**: set `DSH_CPA_SWITCH_ROUTE_BASE_URL` (for example
  `http://127.0.0.1:8787/v1`) to send CPA-channel model requests through a local ledger proxy
  first, which forwards them to CPA. The default is direct. A change or removal takes effect on
  the next push, including startup-cache and degraded pushes
- **Cache and quota boundaries**: startup caches from older versions ignore retired channels
  instead of restoring them into the picker; a missing upstream quota field stays unknown
  ("quota unavailable"), never invented as zero or fully used
- **Automatic channel-plugin update checks**: on panel mount, check each channel plugin's
  upstream release; when updates exist, show an "Update channel plugins" button that stops CPA,
  replaces only the outdated DLLs (with rollback on failure and other channels untouched), and
  reloads after CPA starts; with no updates it says "up to date" and shows no button. Trae's panel update source still points at the dead
  bundle repository and is called out separately (omc-trae-oauth needs manual updates); an unreachable upstream is never
  reported as "up to date"
- **Process hosting**: CPA starts with DSH (an already-running instance is reused) and stops with it
- **Says why it will not start**: a taken port, a config-generation mismatch and a bad config each
  get their own message
- **Models registered automatically**: models from each connected channel appear in the picker on
  their own, grouped by channel, and you can keep only the ones you use
- **Sidebar entry, off by default**: turn the switch on and the entry appears among the left
  sidebar's plugin icons

Per-item detail (config fields, channel differences, thinking levels, failure notices) →
[docs/USAGE.md](docs/USAGE.md) (Chinese).

## Supported channels

The five managed channels — WorkBuddy, Trae, iFlytek Loomy, MiniMax and SenseTime Raccoon — each
get their own tab, in that order, and share the same account cards. Adding an account opens CPA's
browser OAuth for WorkBuddy, Trae and MiniMax (MiniMax's login provider is `minimax-code`, Trae uses the `trae-cn` entry), and
starts freetier's Raccoon OAuth directly for SenseTime Raccoon — no FreeTier 2API console in
between. iFlytek Loomy signs in through a native DSH dialog with an SMS code or password. Models
are grouped by channel in the picker. Balance fields and capabilities differ by channel: fields
are adapted per channel and features degrade by declared capability, so a missing feature is never
shown as a dead button. The authoritative list is the [channel registry](src/channels/registry.ts)
and each `ChannelSpec`; per-item usage detail → [docs/USAGE.md](docs/USAGE.md) (Chinese).

> [!WARNING]
> **SenseTime Raccoon (raccoon) is an unofficial integration, not supported by SenseTime.** This
> plugin uses the third-party CPA plugin `freetier` to call Raccoon while pretending to be the
> official client. Raccoon may treat external calls as abuse: a temporary restriction (HTTP 429 /
> 200109, usually lifted within hours) or, worse, all conversations rejected (403 / 200114,
> including in the official desktop and web clients). Use an account you can afford to lose, never
> your main or important account; each user must sign in with their own account and must not share
> credentials. You bear the risk.
>
> **Anti-throttling**: do not use scripts or parallel tasks to probe/call several Raccoon models at
> once (on 2026-12-29, 10 models probed concurrently were all rejected with 429 / 200109 and the
> account was temporarily restricted). The panel disables "Probe models" for this channel; otherwise
> use one model at a time, serially, and at a low rate. This only stops this plugin's own batch
> probing — external scripts calling CPA directly can still trigger Raccoon's throttle.
>
> **Daily credits**: issued daily at 00:00 (free: 300 credits/day, Pro: 500, enterprise:
> 1,000/user/day; the account plan and the amount actually returned by upstream that day prevail).
> Claim them before 24:00 the same day via "Claim daily credits" under Usage › Credit details in the
> official client or at `xiaohuanxiong.com/work`, passing the Aliyun CAPTCHA. Claimed credits arrive
> immediately and remain valid for 7 days; unclaimed credits expire at the end of the day. The panel
> shows a "Claim daily credits on the official site" shortcut below its mechanism notice; it only
> opens the official page, and claiming plus the CAPTCHA still require you to act there. freetier's
> "Raccoon daily credits" task is on by default and runs at 08:00; it only reads `setting_info` and
> checks `point_grant_popups`. On this machine it reported 300 claimable credits with an empty grant
> popup rather than auto-crediting, so it cannot replace the manual claim and CAPTCHA in the
> official client. The panel has no check-in / task button and no auto check-in switch for Raccoon:
> freetier has no daily check-in and only supports a one-off desktop sign-in reward (once per
> account); the panel does not claim it for you (freetier's own task flow may handle the one-off
> reward).

## Security

The admin key only lives on the host side and is never sent to the browser — boundaries and
guards in [Architecture](docs/ARCHITECTURE.md).

## Known limitations

- **Windows only**: CPA currently ships as a Windows executable plus DLL plugins.
- **Downloading the CPA core needs access to GitHub Releases**: a proxy is required where a direct
  connection does not work (downloads honor the system proxy). The ~84 MB core binary is not
  bundled with the npm package.
- **Channel plugins are bundled as an offline fallback**: the npm package ships verified DLLs for
  WorkBuddy / iFlytek Loomy / MiniMax / freetier. Where GitHub queries succeed but release-binary
  downloads fail, auto-install falls back to the bundled DLLs, so a fresh machine is usable right
  after `npm install`; the panel labels such installs "(bundled)" because they may be older than
  upstream. When upstream is reachable, the latest upstream version always wins.
- **Trae needs a manual plugin install**: its old bundle repository is gone; Trae now uses
  [omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth) v0.1.4+ (Trae CN v5/generate channel).
  This panel's auto-install/update does not cover it yet, so fresh machines need `omc-trae-oauth.dll`
  placed manually (or installed from its GitHub release); auto-installs cover WorkBuddy / iFlytek Loomy / MiniMax / freetier.
- **Raccoon account risk**: see the warning under "Supported channels"; it is an unofficial
  integration and upstream may restrict or reject it at any time.
- **freetier is a shared multi-vendor plugin**: updating `freetier` also affects its other
  vendors; cpa-switch only manages the `raccoon` accounts and models inside it.
- **Rate-limited accounts look normal**: the panel showing "enabled" does not mean "usable right
  now"; it only surfaces when a conversation request fails.

## Documentation

How to use it, how to change it and why it is designed this way each have their own home:

| Looking for                                                      | Where                                        |
| ---------------------------------------------------------------- | -------------------------------------------- |
| **How to use it** (config fields / channel differences / levels) | [docs/USAGE.md](docs/USAGE.md)               |
| Why it is designed this way (invariants, contracts, pitfalls)    | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Host-half modules, internal HTTP route table                     | [src/README.md](src/README.md)               |
| The browser half                                                 | [src/client/README.md](src/client/README.md) |
| Environment setup                                                | [src/setup/README.md](src/setup/README.md)   |
| Test coverage and how to run                                     | [tests/README.md](tests/README.md)           |
| What is next, where it is stuck                                  | [docs/PLAN.md](docs/PLAN.md)                 |
| Maintainer index (rules / todo / active pitfalls)                | [AGENTS.md](AGENTS.md)                       |

## Acknowledgements

This project stands on the following open-source work, and thanks go to all of them:

| Part                                                                                                                                                                                                                                                                                                                                                             | Source                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Engineering skeleton and plugin mechanics**: tsdown dual-target build, dual tsconfig, vitest / eslint / prettier, Cordis integration, config schema, React panel UI, lifecycle patterns                                                                                                                                                                        | [dsh-workbuddy-bridge](https://github.com/zlZayn/dsh-workbuddy-bridge)                                                                                                                                          |
| **The managed host**: multi-channel proxy ProxyAPI, plus its account-file and routing management APIs (upstream code)                                                                                                                                                                                                                                            | [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)                                                                                                                                                     |
| **Channel protocols and capability surface**: the WorkBuddy / Trae / iFlytek Loomy / MiniMax channel plugins (`workbuddy` / `cpa-workbuddy`, `omc-trae-oauth` (provider `trae`), `loomy`, `cpa-minimax-oauth`), plus their account aggregation, check-in, task and balance protocols — the panel's capability surface follows what these plugins actually expose | The respective maintainers and upstream projects of the channel plugins · [workbuddy-bridge-0.1.2-source](https://github.com/ki11a-Conton/workbuddy-bridge-0.1.2-source) (WorkBuddy channel protocol reference) |
| **Raccoon channel protocol**: Raccoon OAuth login, model catalog, quota and daily-credits task (reusing the `freetier` plugin, only its `raccoon` vendor)                                                                                                                                                                                                        | [CLIProxyAPI-freetier2api-plugin](https://github.com/cxy2730/CLIProxyAPI-freetier2api-plugin)                                                                                                                   |
| **Host platform**                                                                                                                                                                                                                                                                                                                                                | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                                                                                                                                             |

> The CLIProxyAPI runtime artifact is taken directly from the official upstream [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) release; development and research additionally reference [zlZayn/CLIProxyAPI](https://github.com/zlZayn/CLIProxyAPI) (`local-autobrowser` branch). Earlier versions pulled from the `release-windows` workflow of [cslkkl/CLIProxyAPI](https://github.com/cslkkl/CLIProxyAPI), but that workflow is **manually triggered** and, measured on 2026-12-09, was two months behind upstream (v8.0.13 vs v8.1.18) — enough for an "update" to _downgrade_ the runtime, so the source was switched back to official.

> ⚠️ **Channel-plugin sources**: the GitHub account behind the old bundle `mmqz/cpa-multi-plugins` was suspended on 2026-11-09 and the repository now 404s (the codeberg mirror carries source only). Environment setup now tries the old source/offline archive first, then installs missing plugins per channel from their own upstreams (WorkBuddy → `ygq-future/cpa-workbuddy`, Loomy → `MYSTERY2019/Loomy2api-CPAMC`, MiniMax → `enihsyou/cpa-minimax-oauth`, Raccoon → `cxy2730/CLIProxyAPI-freetier2api-plugin`'s `freetier`); Trae now uses the independent [omc-trae-oauth](https://github.com/omc-community/omc-trae-oauth) plugin (v0.1.4+, Trae CN v5/generate channel), which this panel's auto-install/update does not cover yet, so it needs a manual install or an existing DLL. The panel's "Update channel plugins" likewise replaces one DLL per channel without clearing the others; both startup self-healing and updates add `enabled: true` to channels that have a DLL on disk but no `enabled` entry in the config (an explicit false stays untouched). The 2026-12-09 re-check of successors to the old bundle and the reasoning are recorded in the `plugins.mirrors` comment in `src/setup/paths.ts`.

## Disclaimer

This project is for personal study and research only. It is not an official product and is not
affiliated with WorkBuddy, Trae, iFlytek Loomy, MiniMax, SenseTime Raccoon or any other platform's
official team.

- Account risk, credit changes and any other consequences arising from your use of this project
  are borne by you alone.
- Do not use it for commercial purposes.
- Each platform may change its service policy at any time; this project makes no guarantee that
  any feature keeps working.
- The author accepts no responsibility for any loss caused by using this project.

## Contributing

Issues and pull requests are welcome. How to get started, install from source, the `pnpm check`
gate, commit and PR conventions, and documentation-sync requirements → [CONTRIBUTING.md](CONTRIBUTING.md)
(Chinese).

## License

MIT
