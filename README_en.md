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

Install the plugin and you are done: the CPA binary, the channel plugins, the config and the
admin key are all prepared by the plugin itself. You only need **DSH**; downloading needs access
to GitHub Releases (configure a proxy where a direct connection does not work).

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
   Trae and MiniMax use CPA's browser OAuth, opening the authorization page from a DSH dialog and
   waiting for completion. iFlytek Loomy signs in with a password or SMS code in a native DSH
   dialog. Their models then appear in the chat model picker on their own.

If it does not show up, or shows as "not running", see the active pitfalls in
[AGENTS.md](AGENTS.md) (Chinese).

## What it does

- **See account balances**: each channel in the shape it provides — WorkBuddy shows remaining /
  used / total credits, Trae shows only remaining credits (upstream gives no total or used, so no
  progress bar), iFlytek Loomy shows available credits (permanent credits plus today's daily pool),
  and MiniMax reads remaining credits per account; a field the upstream does not provide stays
  unknown, never invented as zero or fully used
- **Check in / run tasks**: one click for a whole channel, or per account; a button a channel does
  not support is never drawn
- **Enable / disable accounts**: "Use only this one" disables every other account in the channel,
  and a disabled account is **never routed to** (the plugin turns off WorkBuddy's own
  credit-driven auto-enable, so only you change that switch)
- **Remembers your choice**: after a restart the account you picked is still in use; if something
  changes it back, a host-side guard restores your choice within minutes and the panel says so
- **Auto check-in switch**: all four channels have a switch (WorkBuddy, Trae, iFlytek Loomy and
  MiniMax); it reads and writes the channel plugin's own auto check-in setting, and the plugin
  runs it on its own schedule
- **Check-in and quota mechanics**: WorkBuddy auto check-in defaults to 09:00 local time with a
  ±3h per-account random spread (CN +100 per account; international Free 25 / Pro 50 / Pro+ 100 /
  Ultra 200); Trae runs daily at 09:00 local time and currently grants +50 for the free plan into
  the credits pool; iFlytek Loomy checks in after 00:10 daily for a 5,000 daily pool (reset around
  00:05, no roll-over), and permanent credits are 5,000 initial + 10,000 one-time starter tasks +
  5,000 each side for an invite code (one use per account, never expire; with `prefer_daily` an
  account whose daily pool is spent is parked until the next day); MiniMax checks in at 00:00
  Beijing time for 400 credits valid for 30 days — see [docs/USAGE.md](docs/USAGE.md) §3
- **Startup catch-up**: with `autoCheckinOnStart` on and CPA running, DSH startup checks in once
  for each channel that supports check-in and has not yet caught up today (WorkBuddy, Trae,
  iFlytek Loomy; MiniMax has no manual check-in and takes no part)
- **Four managed channels**: WorkBuddy, Trae, iFlytek Loomy and MiniMax each get a tab; the same
  account cards, with check-in, tasks and auto check-in shown according to each channel's
  capabilities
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

The four managed channels — WorkBuddy, Trae, iFlytek Loomy and MiniMax — each get their own tab, in
that order, and share the same account cards. Adding an account starts CPA's browser OAuth for
WorkBuddy, Trae and MiniMax (MiniMax's login provider is `minimax-code`), while iFlytek Loomy signs
in through a native DSH dialog with an SMS code or password. Models are grouped by channel in the
picker. Balance fields and capabilities differ by channel: fields are adapted per channel and
features degrade by declared capability, so a missing feature is never shown as a dead button. The
authoritative list is the [channel registry](src/channels/registry.ts) and each `ChannelSpec`;
per-item usage detail → [docs/USAGE.md](docs/USAGE.md) (Chinese).

## Security

The admin key only lives on the host side and is never sent to the browser — boundaries and
guards in [Architecture](docs/ARCHITECTURE.md).

## Known limitations

- **Windows only**: CPA currently ships as a Windows executable plus DLL plugins.
- **Downloading needs access to GitHub Releases**: a proxy is required where a direct connection
  does not work.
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

| Part                                                                                                                                                                                                                                                                                                                                 | Source                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Engineering skeleton and plugin mechanics**: tsdown dual-target build, dual tsconfig, vitest / eslint / prettier, Cordis integration, config schema, React panel UI, lifecycle patterns                                                                                                                                            | [dsh-workbuddy-bridge](https://github.com/zlZayn/dsh-workbuddy-bridge)                                                                                                                                          |
| **The managed host**: multi-channel proxy ProxyAPI, plus its account-file and routing management APIs (upstream code)                                                                                                                                                                                                                | [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)                                                                                                                                                     |
| **Channel protocols and capability surface**: the WorkBuddy / Trae / iFlytek Loomy / MiniMax channel plugins (`workbuddy` / `cpa-workbuddy`, `trae`, `loomy`, `cpa-minimax-oauth`), plus their account aggregation, check-in, task and balance protocols — the panel's capability surface follows what these plugins actually expose | The respective maintainers and upstream projects of the channel plugins · [workbuddy-bridge-0.1.2-source](https://github.com/ki11a-Conton/workbuddy-bridge-0.1.2-source) (WorkBuddy channel protocol reference) |
| **Host platform**                                                                                                                                                                                                                                                                                                                    | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                                                                                                                                             |

> The CLIProxyAPI runtime artifact is taken directly from the official upstream [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) release; development and research additionally reference [zlZayn/CLIProxyAPI](https://github.com/zlZayn/CLIProxyAPI) (`local-autobrowser` branch). Earlier versions pulled from the `release-windows` workflow of [cslkkl/CLIProxyAPI](https://github.com/cslkkl/CLIProxyAPI), but that workflow is **manually triggered** and, measured on 2026-12-09, was two months behind upstream (v8.0.13 vs v8.1.18) — enough for an "update" to _downgrade_ the runtime, so the source was switched back to official.

> ⚠️ **The channel-plugin upstream has been gone since 2026-11-09**: the GitHub account behind `mmqz/cpa-multi-plugins` was suspended and the repository now 404s. The only codeberg mirror carries source only, with no Windows binaries, so "just point at a mirror" does not work — the fallback lives locally in the offline archive (`~/.dsh/cpa-panel/runtime/cpa/offline/`), which can reinstall the _same_ version when upstream is unreachable and never yields a newer one. Three candidate successors were re-checked on 2026-12-09 ([cpa-jethub-plugins](https://github.com/collegeming/cpa-jethub-plugins), the [official plugin store](https://github.com/router-for-me/CLIProxyAPI-Plugins-Store), and [workbuddy-cliproxy](https://github.com/zqcccc/workbuddy-cliproxy)) and **none is a drop-in replacement**: the first two either use a credential format incompatible with existing accounts or lack three of the channels, and the third ships Linux artifacts only. The reasoning is recorded in the `plugins.mirrors` comment in `src/setup/paths.ts`.

## Disclaimer

This project is for personal study and research only. It is not an official product and is not
affiliated with WorkBuddy, Trae, iFlytek Loomy, MiniMax or any other platform's official team.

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
