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
   Trae, Qoder, ZCode and MiniMax use CPA's browser OAuth, opening the authorization page from a
   DSH dialog and waiting for completion. Loomy password / SMS sign-in also lives in a native
   DSH dialog. Free Tier OmniRush device authorization also runs in a native DSH dialog that shows
   the user code and waits for approval. Only freetier, Free Model Hub and OMC still open their own
   channel consoles. Their
   models then appear in the chat model picker on their own.

If it does not show up, or shows as "not running", see the active pitfalls in
[AGENTS.md](AGENTS.md) (Chinese).

## What it does

- **See account balances**: available / used / quota pool / package count; tokens and credits stay
  separate, and balances at the million mark are abbreviated
- **Quota cycle reminders**: when the provider gives a cycle end date, expand a notice within the
  last seven days for the details
- **Check in all / run all tasks**: one click per channel, or per account
- **Enable / disable accounts**: "Use only this one" disables every other account in the channel, and a
  disabled account is **never routed to** (the plugin turns off the channel's own credit-driven
  auto-enable, so only you change that switch)
- **Remembers your choice**: after a restart the account you picked is still in use; if something
  changes it back, a host-side guard restores your choice within minutes and the panel says so
- **Automatic check-in**: check-ins missed while DSH was not running are caught up at startup
- **More than four channels**: in addition to the four managed channels (WorkBuddy, Trae, Qoder,
  ZCode), the plugin natively exposes freetier, Free Model Hub, OMC Free Tier, Loomy, MiniMax
  and Free Tier — same account cards, with unsupported buttons omitted
- **Free-pool rules in plain sight**: channels without a balance meter show their quota and rate
  limit rules in the panel, localized to the UI language; the notice explains general rules and
  never treats one local probe as permanent state
- **Expired sign-ins are called out**: when a balance or credential API explicitly reports 401,
  session dead, token expired or an invalid refresh grant (20101), the account card shows
  "Sign in again" with an action
- **Optional routing hop**: set `DSH_CPA_SWITCH_ROUTE_BASE_URL` (for example
  `http://127.0.0.1:8787/v1`) to send CPA-channel model requests through a local ledger proxy
  first, which forwards them to CPA. The default is direct. A change or removal takes effect on
  the next push, including startup-cache and degraded pushes
- **Cache and quota boundaries**: startup caches from older versions ignore retired channels (such
  as the removed WorkBuddy (CPA) channel) instead of restoring them into the picker; a missing
  upstream quota field stays unknown ("quota unavailable"), never invented as zero or fully used
- **Safer optional catalogs and aliases**: capability catalogs from free-model-hub and
  freetier-plugin are enriched in the background only for channels that are configured, so a slow
  catalog never blocks any channel's route refresh; only persisted new windows/limits trigger
  one more refresh, while unchanged catalogs or a failed write stop without a retry loop.
  Same-name model aliases are keyed by CPA's real provider names
  (`freehub`, `cpa-freetier-plugin`, `minimax-code*`) so traffic is not balanced across channels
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

The four managed channels WorkBuddy, Trae, Qoder and ZCode each get their own tab; natively
integrated channels reuse the same account cards, and "Add account" either starts CPA OAuth or
opens the channel's own console. Models are grouped by channel in the picker. Balance fields and
capabilities differ by provider: fields are adapted per channel and features degrade by declared
capability, so a missing feature is never shown as a dead button. The authoritative list is the
[channel registry](src/channels/registry.ts) and each `ChannelSpec`; per-item usage detail →
[docs/USAGE.md](docs/USAGE.md) (Chinese).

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

| Part                                                                                                                                                                                                                                             | Source                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Engineering skeleton and plugin mechanics**: tsdown dual-target build, dual tsconfig, vitest / eslint / prettier, Cordis integration, config schema, React panel UI, lifecycle patterns                                                        | [dsh-workbuddy-bridge](https://github.com/zlZayn/dsh-workbuddy-bridge)                                                                                                                                                                  |
| **The managed host**: multi-channel proxy ProxyAPI, plus its account-file and routing management APIs (upstream code)                                                                                                                            | [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)                                                                                                                                                                             |
| **Channel protocols and the multi-channel capability**: WorkBuddy / Trae / Qoder / ZCode channel plugins, plus their account aggregation, check-in, task and balance protocols — this is what defines the panel's per-channel capability surface | [cpa-multi-plugins](https://github.com/mmqz/cpa-multi-plugins) (**upstream is 404, see below**) · [workbuddy-bridge-0.1.2-source](https://github.com/ki11a-Conton/workbuddy-bridge-0.1.2-source) (WorkBuddy channel protocol reference) |
| **Host platform**                                                                                                                                                                                                                                | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                                                                                                                                                                     |

> The CLIProxyAPI runtime artifact is taken directly from the official upstream [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) release; development and research additionally reference [zlZayn/CLIProxyAPI](https://github.com/zlZayn/CLIProxyAPI) (`local-autobrowser` branch). Earlier versions pulled from the `release-windows` workflow of [cslkkl/CLIProxyAPI](https://github.com/cslkkl/CLIProxyAPI), but that workflow is **manually triggered** and, measured on 2026-12-09, was two months behind upstream (v8.0.13 vs v8.1.18) — enough for an "update" to _downgrade_ the runtime, so the source was switched back to official.

> ⚠️ **The channel-plugin upstream has been gone since 2026-11-09**: the GitHub account behind `mmqz/cpa-multi-plugins` was suspended and the repository now 404s. The only codeberg mirror carries source only, with no Windows binaries, so "just point at a mirror" does not work — the fallback lives locally in the offline archive (`~/.dsh/cpa-panel/runtime/cpa/offline/`), which can reinstall the _same_ version when upstream is unreachable and never yields a newer one. Three candidate successors were re-checked on 2026-12-09 ([cpa-jethub-plugins](https://github.com/collegeming/cpa-jethub-plugins), the [official plugin store](https://github.com/router-for-me/CLIProxyAPI-Plugins-Store), and [workbuddy-cliproxy](https://github.com/zqcccc/workbuddy-cliproxy)) and **none is a drop-in replacement**: the first two either use a credential format incompatible with existing accounts or lack three of the channels, and the third ships Linux artifacts only. The reasoning is recorded in the `plugins.mirrors` comment in `src/setup/paths.ts`.

## Disclaimer

This project is for personal study and research only. It is not an official product and is not
affiliated with WorkBuddy, Trae, Qoder, ZCode or any other platform's official team.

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
