<div align="center">

<img src="assets/logo.svg" width="96" height="96" alt="zcode-prism Logo" />

# zcode-prism

**Optical enhancement suite for the ZCode desktop app**

Three theme presets · Dual light/dark scopes · Live quota HUD · 1M optical context vial · EFFORT strip · Workbench enhancements · Omni file viewer · Thought subtitles

[**简体中文**](./README.md) · [**English**](./README.en.md) · [**Changelog**](./CHANGELOG.md) · [**Issues**](https://github.com/Acfufu/zcode-prism/issues)

<p>
  <img src="https://img.shields.io/badge/Version-0.18.0-0f172a?style=flat-square" alt="Version 0.18.0" />
  <img src="https://img.shields.io/badge/Platform-macOS%20Apple%20Silicon-1e293b?style=flat-square" alt="Platform: macOS" />
  <img src="https://img.shields.io/badge/Node-24.x-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24" />
  <a href="https://github.com/Acfufu/zcode-prism/actions"><img src="https://img.shields.io/github/actions/workflow/status/Acfufu/zcode-prism/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-2563eb?style=flat-square" alt="License: GPL-3.0" /></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hero-workbench.webp" />
  <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/light-theme.webp" />
  <img src="assets/screenshots/hero-workbench.webp" width="100%" alt="zcode-prism in action: themed workbench + quota HUD + Omni viewer floating panel" />
</picture>

<sub>Synthetic demo screenshots (fake project / fake account / fake usage; no real screenshots in-repo): dark = prism theme + Omni viewer CSV panel; light = prism light scope. The HUD in the lower-left corner shows quota and the EFFORT level.</sub>

</div>

> **Non-Affiliation Disclaimer**
>
> **zcode-prism is an independent open-source project and is not affiliated with or endorsed by Z.ai.**
> 本项目为独立的开源社区工程，与 Z.ai 无任何隶属、赞助或官方背书关系；文中提及的 "ZCode"、"Z.ai" 与 "GLM" 仅作兼容性说明用途。

---

## Highlights

- **Three themes, dual light/dark scopes**: `prism` (cool teal), `forest` (pine green), `ember` (warm paper) — picked independently for dark and light, auto-switching when the host flips its color scheme. Theming = scoped overrides of 247 host semantic CSS variables, zero DOM tampering.
- **Quota you can see**: a draggable HUD in the lower-left corner shows 5-hour / weekly / MCP daily quota windows plus today's token consumption (with cache-hit stats), with a switchable used / remaining counter mode; EN/中文 bilingual UI, hides into a ◆ pebble with one-click restore, and persistent floating widgets can stay on top or yield to host dialogs; quota and reset pills are display-only (resetting lives in the host's native panel), and the official usage console link pairs automatically with your account family.
- **1M optical context vial**: a small vial docked next to the composer shows the live context fill of the session you are viewing (input + output; output already includes reasoning, not additive) — the level follows session switches instantly and sleeps on empty sessions / drafts; rendered optically in WebGL2 — glass shell with refraction thread, brand-coloured liquid column, meniscus blade and rising bubbles; the liquid slides to amber / red at the 60% / 85% thresholds, with a per-item breakdown popover (clicking the vial itself pokes a ripple). The rAF loop parks once the surface settles (zero idle burn); no-WebGL2 / reduced-motion / lost GPU context fall back to the pure-CSS liquid column; capacity is configurable per model prefix.
- **EFFORT strip**: bridges the host's native "thinking effort" slider — a HUD row shows the current level, clicking cycles low → high → max, and a `__zprism.effort` API is exposed.
- **A smoother workbench**: session outline popover with keyword filter (session identity read straight from the host's `data-session-id`, no cross-session mixing), `Alt+↑` / `Alt+↓` turn jumps, manual code-block folding (sticky bar + fold-signature memory that survives restarts and streaming re-renders), adjustable fold threshold.
- **Omni file viewer & external open-with**: file paths / URLs in the conversation are highlighted and clickable, with a right-click menu (open in viewer / open in external editors or terminals at exact `file:line:col` / copy path / insert as `@` reference); backed by a local streaming gateway with frozen-header CSV/TSV/JSONL tables, native video/audio/image/PDF viewing, and an in-app floating panel or the system browser.
- **Thought subtitles (immersive / bilingual)**: live translated captions for the model's reasoning — the host only renders thinking while it streams, so prism diffs the rolling ticker, protects code blocks/URLs/paths with 4-pass Markdown masking, chunks at sentence boundaries and translates via the local gateway; a caption is anchored under the thinking row (bilingual original+translation / immersive translation-only). Defaults to free dual-channel MT (Google GTX POST + Edge fallback, zero config, zero quota), switchable to a GLM engine (the key never leaves the daemon); CJK thinking skips automatically.
- **Everyday & optical polish**: optional macOS direct-launch wrapper (`prismctl launcher`) with restart draft preservation; TOCTOU-safe `custom.css` hot-reload (preserved on uninstall unless `--purge`); opt-in WebGL2 SDF composer working beam & background unread title `(N)`; throughput sparkline & cache-drop anomaly pill inside the vial popover.
- **Version + hash hot upgrades**: payload changes never require restarting the app — the daemon unmounts the old script, runs generation cleanup (including explicit WebGL2 disposal), and re-injects on version or 16-char SHA-256 hash mismatch. Over forty production upgrades since v0.2.0, zero restarts, ~0.55% core steady-state CPU.
- **Light, fast, well-behaved**: zero npm dependencies, pure Node + Chrome DevTools Protocol; the local gateway listens on a `127.0.0.1` random port only; activation requires an explicit one-time consent dialog; `prismctl pause` or full uninstall anytime.

---

## Screenshots

### 1. Context vial & usage breakdown

The optical vial (WebGL2 glass / liquid / meniscus / bubbles, threshold colours, sleeps when still) docks next to the composer showing live context fill; click for a per-item breakdown (fill / input / output / cache reads-writes) and a shortcut to the official usage console.

<p align="center">
  <img src="assets/screenshots/vial-popover.webp" width="100%" alt="Context vial popover with per-item breakdown" />
</p>

### 2. Workbench enhancements

An independent outline entry on the left rail: keyword filter, click-to-jump; `Alt+↑` / `Alt+↓` hop between turns with a pulse animation on the target.

<p align="center">
  <img src="assets/screenshots/outline.webp" width="100%" alt="Session outline popover and turn jumps" />
</p>

### 3. Omni file viewer

Bare links, `@` references, `file://` URLs and `path#L10-L20` line suffixes are highlighted automatically; right-click to open in the viewer, copy the absolute path, insert as an `@` reference, or reveal in Finder.

<p align="center">
  <img src="assets/screenshots/omni-context-menu.webp" width="100%" alt="Omni viewer: path highlighting and context menu" />
</p>

<details>
<summary><strong>Technical details: architecture, security boundaries & test coverage (click to expand)</strong></summary>

**zcode-prism (`v0.18.0`)** serves the ZCode desktop app (Electron) via a launchd-resident daemon + CDP (Chrome DevTools Protocol), without touching host business logic, now including live thought-subtitle translation:

- **Three-part architecture**: `daemon.mjs` (launchd state machine: watch → consent → gentle restart with `--remote-debugging-port=0` → port discovery → attach → inject → WAL-delta push within 2-3s + full cycle every 60s) + `payload/boot.js` (idempotent injected payload: theme engine / HUD / vial / workbench / Omni module) + `omni.mjs` (local streaming gateway: `127.0.0.1` random port + 32-byte token + `Range 206` streaming + viewer single page).
- **Theme engine**: the host renderer ships 247 shadcn-style semantic CSS variables (`--color-*`); a theme is a scoped variable override (`html.dark[data-zprism-theme="x"]`), with the injected `<style>` winning the cascade by ordering. Dark / light presets are remembered independently and follow the host's scheme flip via `MutationObserver`.
- **Quota telemetry**: aggregated from two endpoints — the monitoring pool (5-hour + weekly windows) and the MCP daily pool; today's tokens come from the local `db.sqlite` (read-only WAL). The context accounting was calibrated over a 300-line live measurement: **context fill = input + output** (output already includes reasoning — not added again; `cache_read` is a subset of input, not additive). GLM-5.x defaults to 1M capacity (overridable per model prefix via `contextCapacity`).
- **Omni streaming gateway**: listens on `127.0.0.1` only, URL-token auth (32B hex, constant-time compare); pinned `Host` + sensitive-path vetting (`.ssh` / `.aws` / `.gnupg` / `.kube` / key-like extensions) + UNC rejection + `realpath` re-check + NUL-probe binary sniffing + UTF-8 tail trimming; `/stream` supports all four `Range: bytes=` forms plus `416`, and the viewer page ships a strict CSP (bare HTML/SVG: `default-src 'none'; sandbox`). Link activation uses the CSS Custom Highlight API — zero DOM tampering.
- **Defense-in-depth**: CDP is loopback-only on a random port; activation requires a one-time osascript consent dialog (declines enter a 30-minute cooldown); the daemon starts paused and only touches the app after `prismctl resume`; relaunch only TERMs instances whose open files live under the managed directories, with a pid re-check before TERM (TOCTOU guard) and never force-kills (25s graceful window); relaunch failures back off 2min/5min and auto-suspend after 3 consecutive failures with a macOS notification.
- **Version + hash hot upgrades**: the daemon tracks each target's persist-script identifier; on version or content-hash (`BOOT_HASH` / `SANDBOX_HASH`) mismatch it removes the old script, runs `window.__zpCleanup` / UNMOUNT teardown, and re-injects. A document-generation counter (`window.__zpGen`) mutes stale same-version closures during upgrades. Over forty production hot upgrades since 0.2.0, zero restarts.
- **Test coverage**: 17 offline suites (static ratchet, payload build freshness, data plane, Omni gateway, thought gateway, session-follow, sandbox, window filter, persist orphan, viewer, HUD i18n/quota/layer, relaunch guard, `custom.css`, macOS launcher, Phase C UI, outline virtual-scroll breakthrough) gated by dual-job GitHub Actions CI (`node app/tools/check.mjs`); live-instance UI regressions (uitest series) archived per release.
- **Known limitations**: timeline virtualization means unscrolled turns are missing from the outline registry; programmatic scrolling is overridden by the host's stick-to-bottom during streaming, so jumps run after the turn settles; the EFFORT level enum is hardcoded to the host's current three levels.

</details>

---

## Quick Start

Verified against the **ZCode desktop app (Electron, `4.0.0.10870`)** on macOS (Apple Silicon). Requires Node.js (`24.x` tested). Takes effect across refreshes and restarts, and uninstalls cleanly:

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app

./install.sh        # register the launchd agent (paused by default; never touches the app)
./prismctl resume   # activate: one consent dialog → gentle restart → inject
./prismctl status   # daemon status & config
```

### Everyday control

| Command | Effect |
| :--- | :--- |
| `./prismctl status` | daemon status, payload version, current config |
| `./prismctl pause` | pause: daemon stays resident but never touches the app |
| `./prismctl resume` | activate: consent dialog → gentle CDP restart → inject |
| `./prismctl suspend` | hard stop: never touches the app even when active; only `resume` clears |
| `./prismctl logs [n]` | tail the last n log lines |
| `./uninstall.sh` | full restore: stop the daemon, remove the plist, clear state |

### Configuration (`app/config.json`)

| Key | Meaning |
| :--- | :--- |
| `theme` | `null` = follow the HUD theme picker (per light/dark scope, persisted); `"prism"` / `"forest"` / `"ember"` = force on every attach |
| `omniModule` | `"on"` / `"off"`: master switch for the Omni viewer and link activation |
| `linkTarget` | `"panel"` = in-app floating panel (auto-degrades to the browser after 4.5s); `"external"` = always the system browser |
| `contextCapacity` | optional `{"<model-prefix>": tokens}` overrides; default 1048576 (GLM-5.x 1M) |

Config changes need `./prismctl pause && ./prismctl resume`; payload changes go through the build pipeline — edit the source modules under `app/payload/src/` (never hand-edit `boot.js`; the `payload-build-test` freshness guard blocks drift), rebuild with `node app/payload/build.mjs`, then `./prismctl resume` restarts the daemon and the next tick hot-upgrades (the app itself never restarts).

> **First activation**: the daemon gently quits ZCode and relaunches it with a local debugging port (`127.0.0.1` random only). Sessions and login state are unaffected. After a declined consent, it won't ask again for 30 minutes.

<details>
<summary><strong>Repository layout & development commands (click to expand)</strong></summary>

```text
zcode-prism/
├── app/                            # the deliverable (clean-room, zero npm dependencies)
│   ├── daemon.mjs                  # launchd state machine: watch → consent → restart → attach → inject → push
│   ├── cdp.mjs                     # minimal CDP client (/json/list, WS, evaluate, persist scripts, screenshots)
│   ├── data.mjs                    # quota aggregation + local sqlite daily usage + context snapshot
│   ├── omni.mjs                    # Omni local streaming gateway (token auth / Range 206 / path vetting / CSP)
│   ├── omni-workbench.mjs          # viewer single-page renderer (native viewers + frozen-header tables)
│   ├── payload/                    # injected payload: boot.js is a build artifact (do not hand-edit)
│   │   ├── src/                    # 21 source modules (00-header…20-boot: theme / HUD / vial / workbench / Omni…)
│   │   ├── build.mjs               # builder: ordered-manifest concat of src/ → boot.js (zero deps, --check freshness)
│   │   └── boot.js                 # single-file payload injected by the daemon (= concat(src/), built by build.mjs)
│   ├── prismctl                    # status|pause|resume|suspend|logs|config
│   ├── install.sh / uninstall.sh   # launchd lifecycle
│   ├── tools/                      # probes & regression suites (data-plane / gateway / thought / session-follow / HUD offline suites + per-version live UI tests)
│   └── evidence/                   # test evidence (local-only, not committed; v05-demo.csv demo fixture)
├── poc/                            # injection-principle PoC (30-second reproduction)
├── assets/                         # logo, social preview & synthetic demo screenshots
├── CHANGELOG.md                    # version history
└── HANDOFF.md                      # engineering handoff log (measured facts / incident reviews / test pitfalls)
```

```bash
node app/payload/build.mjs             # rebuild boot.js after editing app/payload/src/
node app/tools/check.mjs --fast        # sub-second syntax + build freshness + ratchet + version gate
node app/tools/check.mjs               # run all local offline suites (17 suites)
node app/tools/probe.mjs               # read-only probe against a live instance (--emulate-light for light values)
```

</details>

---

## License & Citation

### GNU General Public License v3.0 (`GPL-3.0-only`)

**zcode-prism** (`Copyright (C) 2026 Acfufu`) is released under the **[GNU General Public License v3.0](./LICENSE)**. Derivative works must be licensed under `GPL-3.0` with complete corresponding source code, keeping attribution and a link back to this repository.

#### Citation (`CITATION.cff` / BibTeX)
```bibtex
@software{acfufu_zcode_prism_2026,
  author       = {Acfufu},
  title        = {{zcode-prism: Optical Theme Suite, Quota HUD, Context Vial, Workbench Enhancements & Omni File Viewer for the ZCode Desktop App}},
  year         = {2026},
  version      = {0.18.0},
  license      = {GPL-3.0-only},
  url          = {https://github.com/Acfufu/zcode-prism}
}
```

---

## Credits

- **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)** — a comparable optical enhancement suite for Antigravity and this project's architectural inspiration. The upstream clone under `reference/` was studied read-only (ideas and mechanisms are not copyrightable); everything in `app/` is a clean-room rewrite with no upstream code copied.
- Host debugging relies on the public **Chrome DevTools Protocol**; the data plane only reads ZCode's own local config and sqlite files.

---

## Engineering log

The measured engineering notes (probed host behaviors, incident reviews, test pitfalls) live in [`HANDOFF.md`](./HANDOFF.md); version history in [`CHANGELOG.md`](./CHANGELOG.md). Issues and Pull Requests welcome!
