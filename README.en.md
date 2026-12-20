<p align="center">
  <img src="./assets/logo.svg" width="96" height="96" alt="zcode-prism logo" />
</p>

<h1 align="center">zcode-prism</h1>

<p align="center">
  <strong>Clean-Room Optical Enhancement, Read-Only Quota &amp; Cache Telemetry, Omni File Workbench &amp; Thought Subtitles for ZCode Desktop</strong>
</p>

<p align="center">
  Built on public Chrome DevTools Protocol (CDP) &amp; a local <code>127.0.0.1</code> gateway · Zero npm dependencies · Zero disk patching · Reversible in seconds
</p>

<p align="center">
  <a href="https://acfufu.github.io/zcode-prism/">Documentation</a> ·
  <a href="./README.md">简体中文</a> ·
  <a href="./README.en.md"><b>English</b></a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./ROADMAP.md">Roadmap</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./HANDOFF.md">Handoff</a> ·
  <a href="https://github.com/Acfufu/zcode-prism/discussions">Discussions</a> ·
  <a href="https://github.com/Acfufu/zcode-prism/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/Acfufu/zcode-prism/releases"><img src="https://img.shields.io/badge/Version-0.26.0-0f172a?style=flat-square&logo=semver" alt="Version 0.26.0" /></a>
  <img src="https://img.shields.io/badge/Checks-43%20Offline%20Suites-0d9488?style=flat-square" alt="43 Offline Checks" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows%20(Beta)-222?style=flat-square&logo=linux&logoColor=white" alt="Platform macOS | Linux | Windows Beta" />
  <img src="https://img.shields.io/badge/Runtime-Node.js%2024%2B%20(Zero%20Deps)-15803d?style=flat-square&logo=node.js" alt="Zero Dependencies" />
  <a href="https://github.com/Acfufu/zcode-prism/actions"><img src="https://img.shields.io/github/actions/workflow/status/Acfufu/zcode-prism/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="https://acfufu.github.io/zcode-prism/"><img src="https://img.shields.io/badge/Docs-Online-7c3aed?style=flat-square&logo=astro&logoColor=white" alt="Online Documentation" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-1d4ed8?style=flat-square" alt="GPL-3.0 License" /></a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/screenshots/hero-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/screenshots/hero-light.webp" />
  <img src="./assets/screenshots/hero-dark.webp" width="100%" alt="zcode-prism (v0.26.0) — Adaptive Dark/Light Theme Engine, WebGL2 Context Vial, Cache Cliff Diagnostics, Thought Subtitles & Composer Optics Demo" />
</picture>

<p align="center">
  <sub>Recorded frame-by-frame by our clean-room offline rendering stage (<a href="./poc/showcase-stage"><code>poc/showcase-stage</code></a>) running this repository's real frontend sources (<code>app/payload/boot.js</code> &amp; <code>app/omni-workbench.mjs</code>) against fictional workspaces (<code>lumen-atelier</code>) and synthetic conversations.</sub>
</p>

<details>
<summary><b>Contents</b></summary>

- [What is zcode-prism?](#what-is-zcode-prism)
- [Highlights](#highlights)
- [Visual Overview](#visual-overview)
- [Stock ZCode vs. `zcode-prism`](#stock-zcode-vs-zcode-prism)
- [Quick Start](#quick-start)
- [AI-Assisted Setup Checklist](#ai-assisted-setup-checklist)
- [Security & Privacy Architecture](#security--privacy-architecture)
- [Configuration & Development](#configuration--development)
- [Repository Layout](#repository-layout)
- [FAQ](#faq)
- [Clean-Room Attribution, Non-Affiliation & Acknowledgments](#clean-room-attribution-non-affiliation--acknowledgments)
- [License & Citation](#license--citation)

</details>

---

## What is zcode-prism?

**zcode-prism (`v0.26.0`)** is a clean-room UI, telemetry, and developer-ergonomics suite built for **ZCode Desktop (Electron)** — primarily **macOS (Apple Silicon)**, with a **Linux Beta** runtime (deb verified against `ZCode Linux Beta 4.1.2`; rpm shares the path, AppImage needs `ZPRISM_APP_PATH`) and a **Windows Beta** runtime (x64/arm64 installers; the CDP injection chain verified on Windows 11 arm64 + `ZCode 4.1.2`) — combining dual-scope optical themes, a native Settings Control Center, dual-axis font overrides, WebGL2 context vials, the **Cache Hit-Rate & Cliff Attribution tab**, the **`/compact` auto-compaction boundary & history panel**, the **sortable Subagent Telemetry card**, **Third-Party API-Key billing adaptation**, **context audit with a `/context` inspector**, **session speed lanes & a TPS dashboard**, zero-DOM thought subtitles, and a sandboxed Omni File Workbench.

Unlike invasive ASAR repacks or binary patches, `zcode-prism` enforces three strict invariants:

1. **Zero Disk Tampering**: Never touches `ZCode.app`, `app.asar`, code signatures, or bundled extensions. Uninstalling and reopening ZCode restores the stock app cleanly.
2. **Read-Only Data Plane**: Reads only local `~/.zcode/v2/config.json` and `~/.zcode/cli/db/db.sqlite` (read-only SQLite WAL monitoring), without calling any quota mutation or billing APIs.
3. **Ephemeral Loopback Isolation**: Managed by a resident daemon (`launchd` on macOS, a systemd user unit on Linux) communicating over random-port loopback CDP and a `127.0.0.1` Omni gateway guarded by a `32-byte` per-session token and strict `Host` header pinning.

---

## Highlights

### 1. Dual-Scope Optical Themes & Native Settings Center
- **3 Optical Presets × Independent Dark/Light Scopes**: Built-in `Prism`, `Forest`, and `Ember` themes stored independently on `scopes.dark` and `scopes.light`, switched automatically via a root-class MutationObserver.
- **OOPIF MCP Sandbox Sync**: Synchronizes theme tokens into `zcode-sandbox://plugin-*` iframes so embedded plugin surfaces match host aesthetics seamlessly.
- **Native Settings Control Center**: Mounted natively inside ZCode's Appearance settings page (`PRISM v0.26.0`), featuring **6 tabs**, **3 one-click scene presets** (`Full Optics`, `Focus Coding`, `Quiet Battery`), **25 live controls** (7 typed daemon keys bridged to `config.json` + 24-key export/import whitelist), dual-axis font overrides (preserving KaTeX math layout), and JSON export/import/reset; the `config` group also hosts a **default-folded render-perf checkup sub-card** — arm it, return to the chat, and it samples 10s of frame intervals, long tasks, and LoAF attribution buckets, measured at 0 rAF / 0 observers / 0 timers across all three folded, expanded, and armed states.
- **Per-Module Compatibility & Version Evidence**: The same `config` group hosts a **default-folded module capability check sub-card** — it reads the injected layer's own 23 modules at paint time (`ready` / `waiting` / `degraded` / `failed` / `not-applicable`), so a module that throws is isolated on its own row with a copyable redacted summary while everything else keeps working. Its three version rows stay separate on purpose: what the live document proves about itself (`PRISM_VERSION` + `#BOOT_HASH`), the build the daemon claims it will inject next, and the gateway protocol version — a mismatch is stated as a mismatch rather than quietly resolved. Folded state builds nothing: 0 timers, 0 observers.
- **TOCTOU-Safe `custom.css` Hot Reload**: Loads `~/Library/Application Support/zcode-prism/custom.css` (max `256 KB`) with POSIX `O_NOFOLLOW` + `dev:ino` re-verification and preserves user stylesheets on uninstall.

### 2. Coding Plan Quotas, Cache Hit-Rate & `/compact` Diagnostics
- **Floating Quota HUD & Pebble Mode**: Tracks **5-hour, weekly, and MCP daily** Coding Plan pools with reset countdowns, 3-hour pace forecasts (`Comfortable` / `Tight`), today's token/cache/subagent ledger, draggable placement, z-index layer toggle, gem-pebble collapse, and bilingual (`auto` / `中文` / `EN`) UI.
- **Tier-C WebGL2 1M Context Vial**: A compact toolbar dock (`44% · 79.4 tok/s · Cache 94.2%`) tracking the active session opens into a physics-reactive **WebGL2 liquid Vial**:
  - **Context Breakdown**: Splits prompt footprint across conversation turns, system tools, and MCP tools.
  - **Trend Tab & Subagent Drawer**: Sparklines for throughput (`tok/s`) and `TTFT`, plus a sortable **Subagent Telemetry card** (`#zprism-subagent-card`) by tokens, speed, or peak fill.
  - **Cache Tab & Anomaly Attribution**: SVG cache hit-rate sparkline flagging cache clears (`99→0%`), model-switch re-warming, and turn-gap events.
  - **`/compact` Boundary & History Panel**: Reads the host's read-only `autoCompactThreshold`, adds visual warning ticks (`80% / 90% / 95% / off`), and logs historical compaction token deltas.
  - **Context Audit & `/context` Inspector**: Promotes the breakdown into four buckets (system + tool schemas / injections / messages / tool I/O, plus a fifth "unrecorded" bucket for tail gaps); a stacked micro-card reports unused-tool waste per turn and a session-wide injection timeline, while the Omni workbench gains a `/context` page with a step ledger, total/delta trend bars, and replacement-block diffs.
  - **Session Speed Lanes & TPS Dashboard**: A permanent HUD header row opens a 24h session pool where generating sessions show live `tok/s`, sparklines, and folded swarm children; the detail pane surfaces last-segment throughput, stat cards, and a hoverable recent curve.
- **Third-Party API-Key Adaptation & Effort/Peak Bridges**: Automatically detects third-party API-key or non-plan routes to swap into a Today-ledger view with an optional floating background Coding Plan card (`#zprism-bgquota-card`); injects **Peak/Off-Peak credit multiplier pills** (`0.20×`–`1.00×`) in the model selector and bridges native **Thought Effort (`^T`)**.

### 3. Thought Subtitles, Omni File Workbench & Conversation Tooling
- **Zero-DOM Reasoning Subtitles**: Translates English reasoning segments into bilingual or immersive Chinese subtitles using 4-pass Markdown masking, `MT` (GTX POST) or optional `GLM` engines, dual **`stream` / `expand`** triggers (with a `64 KB` tail buffer for on-demand expansion), and built-in `/health` diagnostics.
- **Bounded Recovery After A Dropped Stream**: One upstream disconnect no longer swallows the rest of the stream — a shared bounded recovery budget (backoff retries within the same turn) plus gateway admission control. When the budget is exhausted, **the notice text itself is the clickable / focusable retry entry**, sharing one retry action with the button inside the Subtitles tab's diagnostics card (same turn identity, repeat clicks are idempotent); no extra permanent control is added.
- **Zero-Mutation `CSS.highlights` & Precision Jump**: Recognizes paths (`file:line:col`) and URLs via the CSS Custom Highlights API without injecting DOM wrappers that break copy/diff selection. Right-click opens an integrated menu for the **Omni Workbench**, `@mention` insertion, Finder reveal, or line-exact jumps into **VS Code, Cursor, Zed, Antigravity, or iTerm**.
- **Sandboxed Omni Workbench**: Renders CSV/TSV/JSONL spreadsheets with sticky sortable headers, dual-page PDF, audio waveforms, frame-stepping video, font specimen waterfalls, and sandboxed HTML previews.
- **Outline Drawer, Virtual-Scroll Breakthrough & Code Folding**: Searchable prompt outline that jumps back to unmounted virtualized turns, paired with sticky headers & folding inside `<diffs-container>` open Shadow DOM code blocks.

### 4. Compositor Optical Stack & Daily Ergonomics
- **Synced 3-Layer Composer Optics**: WebGL2 SDF **Working Beam**, pointer-tracking **Cursor Prism Rim**, and persistent **Under-Glow Aura**, throttled cleanly by P2 motion levels (`full` / `subtle` / `off`) and ambient intensity tiers (`0%` / `35%` / `70%` / `100%`).
- **Unread Title Badges & Direct Launcher**: Increments window title `(N)` on background turn completions; optional managed macOS launcher (`./app/prismctl launcher install`) ensures effortless CDP launch and restart draft recovery.

---

## Visual Overview

> Every frame below is rendered by the offline stage [`poc/showcase-stage`](./poc/showcase-stage) running this repository's real frontend sources; the sample workspace (`lumen-atelier`) and all numbers are fictional demo fixtures.

### Three Optical Themes × Automatic Dark/Light Scopes

`scopes.dark` and `scopes.light` persist independently and follow host scheme changes in real time across the chat workspace, telemetry dock, and MCP plugin sandboxes.

![zcode-prism 3 optical themes across dark and light scopes](./assets/screenshots/themes.webp)

### Tier-C WebGL2 Vial, Cache Hit-Rate Sparkline & `/compact` Compaction Panel

Inspect real-time meniscus fill physics, context breakdown, `tok/s` / `TTFT` trends, sortable **Subagent Telemetry**, **Cache Cliff events**, and read-only **`/compact` boundary history** in one popover.

![zcode-prism Tier-C WebGL2 Vial, Subagent Drawer, Cache Tab, and Compaction Panel](./assets/screenshots/vial-telemetry.webp)

### Session Speed Lanes, TPS Dashboard & Hover Readout

The always-on lane header expands the 24h session pool with four stat capsules, while generating lanes show last-segment `t/s` plus the subagent telemetry drawer; the segment curve supports crosshair hover readouts that line up with the lanes.

![zcode-prism session speed lanes, TPS dashboard, and segment-curve hover readout](./assets/screenshots/speed-telemetry.webp)

### Omni Workbench, Prompt Outline & Bilingual Thought Subtitles

Open frozen-header CSV tables or media previews right inside ZCode, navigate long virtualized threads via the floating outline, fold sticky shadow-DOM code blocks, jump to exact editor lines, and follow reasoning via masked bilingual subtitles.

![zcode-prism Omni Workbench CSV table, prompt outline, context menu, and bilingual thought subtitles](./assets/screenshots/workbench-omni-thought.webp)

### Native PRISM Settings Center, Composer Optics Stack & Peak Multipliers

Configure all 6 settings tabs, presets, and font overrides directly inside ZCode's Appearance page while pairing the WebGL2 SDF Beam, Prism Rim, and Aura with Coding Plan Peak/Off-Peak multipliers and Thought Effort sync.

![zcode-prism Native Settings Center, Composer Optical Stack, and Model Peak Multiplier Badges](./assets/screenshots/settings-optics.webp)

---

## Stock ZCode vs. `zcode-prism`

| Capability | Stock ZCode Desktop | With `zcode-prism` |
| :--- | :--- | :--- |
| **Themes & Typography** | Fixed built-in light/dark palettes | **3 optical themes × separate dark/light scopes**, font axes, `custom.css` hot reload, MCP iframe sync |
| **Quota & Cache Telemetry** | External browser dashboard only | **5h / weekly / MCP pools + pace forecast**, **peak multipliers**, **cache cliff attribution**, **`/compact` boundaries** |
| **Context & Subagents** | Basic numeric indicator | **WebGL2 liquid Vial**, 3-way breakdown, TPS/TTFT trends, **sortable Subagent Telemetry card** |
| **Reasoning Readability** | English-only streaming ticker / fold | **Bilingual/immersive subtitles** (4-pass Markdown mask, MT/GLM, stream/expand triggers, channel diagnostics) |
| **File Links & Previews** | Manual copy/paste between apps | **Zero-DOM `CSS.highlights`**, `@mention`/line jump into editors, **sandboxed Omni Workbench** |
| **System Footprint** | — | **Zero files patched on disk**; `./app/uninstall.sh` restores vanilla behavior cleanly |

---

## Quick Start

### Prerequisites

| Requirement | Minimum | Notes |
| :--- | :--- | :--- |
| **OS** | macOS (Apple Silicon, primary) / Linux (Beta) / Windows (Beta) | macOS uses `launchd`; Linux uses a systemd user unit (XDG autostart fallback, see [docs/LINUX.md](./docs/LINUX.md)); Windows uses a Task Scheduler logon task (see [docs/WINDOWS.md](./docs/WINDOWS.md)) |
| **Host App** | ZCode Desktop (Electron) | macOS baseline: `ZCode 4.0.0.10870`; Linux baseline: `ZCode Linux Beta 4.1.2` (deb); Windows baseline: `ZCode 4.1.2 win-arm64` (NSIS) |
| **Node.js** | `>= 24.0.0` (native ESM) | Zero external npm packages (`v24.19.0` verified) |
| **Optional Auth (GLM)** | `~/.zcode/v2/config.json` | Thought Subtitles default to `off`; when explicitly enabled with engine `GLM`, reads the local Coding Plan key from ZCode config (no extra env var needed) |

### Option 1: Release Artifact (from `v0.23.0`)

> **Status**: release artifacts ship from `v0.23.0` (CI builds `zcode-prism-{macos,linux,windows}` + `SHA256SUMS`); until then use Option 2 below.

```bash
# macOS (on Linux swap macos for linux and run bash install-linux.sh)
curl -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-macos.tar.gz
curl -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/SHA256SUMS
shasum -a 256 -c SHA256SUMS --ignore-missing
tar xzf zcode-prism-macos.tar.gz && cd zcode-prism-macos
./install.sh
./prismctl doctor        # self-check: 0 pass / 1 warn / 2 fail
# Then YOU run: ./prismctl resume
```

```powershell
# Windows
curl.exe -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/zcode-prism-windows.zip
curl.exe -fLO https://github.com/Acfufu/zcode-prism/releases/latest/download/SHA256SUMS
Get-FileHash zcode-prism-windows.zip -Algorithm SHA256   # compare with the SHA256SUMS line
Expand-Archive zcode-prism-windows.zip -DestinationPath .
cd zcode-prism-windows
powershell -ExecutionPolicy Bypass -File install-win.ps1
powershell -File prismctl-win.ps1 doctor
# Then YOU run: powershell -File prismctl-win.ps1 resume
```

Artifacts are a **flat tree** (`zcode-prism-<platform>/` holds `install.sh`, `daemon.mjs` and `payload/` directly). Installs copy the runtime into a **managed directory** (macOS `~/Library/Application Support/zcode-prism/runtime`, Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime`, Windows `%LOCALAPPDATA%\zcode-prism\runtime`); control scripts in the extract tree follow the managed copy, and the installer's last line prints the absolute path inside it, so `status` / `doctor` / `resume` keep working after you delete the extract directory. The installer stays `paused` — ZCode is untouched until you run `resume` yourself. Checksums come from the same release server: they guard against download corruption, not tampering.

### Option 2: git clone (available today / contributors)

> A clone install runs in place from the repository directory (unlike the managed copy above); keep the clone at a stable path — moving or deleting it leaves the daemon pointing at a dead path.

**macOS (primary)**

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app
./install.sh        # Registers launchd daemon (starts paused; does NOT touch ZCode)
./prismctl resume   # Prompts once via macOS dialog -> gently relaunches with CDP -> injects
```

First activation asks once via a native `osascript` dialog before gracefully relaunching ZCode with a loopback random CDP port. Declining triggers a quiet 30-minute cooldown instead of interrupting your session.

**Linux (Beta)**

```bash
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism/app
bash install-linux.sh      # Registers a systemd user unit (XDG autostart fallback)
./prismctl-linux resume    # Terminal confirmation -> gentle relaunch with CDP -> inject
```

Linux consent lives in the terminal (TTY prompt; non-interactive use requires `ZPRISM_ASSUME_YES=1`) and the daemon also starts paused. `KillMode=process` keeps ZCode alive across daemon restarts. Point `ZPRISM_APP_PATH` at AppImage/custom installs. See [docs/LINUX.md](./docs/LINUX.md) for differences, limits, and troubleshooting.

**Windows (Beta)**

```powershell
git clone https://github.com/Acfufu/zcode-prism.git
cd zcode-prism
powershell -ExecutionPolicy Bypass -File app\install-win.ps1
powershell -File app\prismctl-win.ps1 resume   # terminal confirm -> gentle CDP relaunch -> inject
```

Windows runs as a logon Scheduled Task plus the in-tree `run-daemon-watchdog.ps1`; opt-in also happens in the terminal. The daemon never force-kills (it sends `WM_QUERYENDSESSION`, measured at 1 second) — see [docs/WINDOWS.md](./docs/WINDOWS.md).

<details>
<summary>CLI Reference (<code>./app/prismctl</code> &amp; <code>./app/uninstall.sh</code>)</summary>

| Command | Action |
| :--- | :--- |
| `./app/prismctl status` | Show daemon state, active CDP port, payload hash, and config summary |
| `./app/prismctl pause` | Pause injection: keeps daemon loaded while unmounting all overlays without restarting ZCode |
| `./app/prismctl resume` | Activate or trigger zero-restart hot reload after rebuilding `app/payload/boot.js` |
| `./app/prismctl suspend` | Hard suspend: stops touching ZCode even when activated until `resume` is run |
| `./app/prismctl logs [n]` | Tail the last `n` lines of daemon and gateway logs |
| `./app/prismctl config` | Print active config path and current JSON settings |
| `./app/prismctl launcher install\|remove\|status` | Manage the optional `/Applications` macOS launcher wrapper for CDP persistence |
| `./app/prismctl doctor [--json]` | Install self-check (from `v0.23.0`): Node / host app / daemon / CDP port ownership / live payload hash / artifact manifest; read-only and offline; exit codes `0/1/2` |
| `./app/prismctl update --check` | Read-only latest-Release check (from `v0.23.0`); the project's only explicit network command (`api.github.com`) |
| `./app/prismctl-linux status\|pause\|resume\|suspend\|logs\|config` | Linux control console (auto-detects systemd unit vs XDG autostart; `resume` confirms in the terminal) |
| `./app/uninstall.sh` | Clean removal: unloads LaunchAgent, clears runtime state, preserves user `custom.css` |
| `./app/uninstall-linux.sh [--purge]` | Linux removal: stops unit/autostart, clears runtime state, preserves `custom.css` unless `--purge` |

</details>

---

## AI-Assisted Setup Checklist

Hand your AI assistant (ZCode, Claude Code, Antigravity, or Codex) the repository link plus one sentence:

```text
Read AGENT-INSTALL.md at the repository root and follow it exactly to install; then stop and let me run the activation command myself.
```

[`AGENT-INSTALL.md`](./AGENT-INSTALL.md) is the only install contract that applies to assistants: from `v0.23.0` it requires published release artifacts (no clone), `SHA256SUMS` verification and acceptance via `./prismctl doctor --json` inside the artifact (clone: `./app/prismctl`), and it **forbids running `resume` on your behalf** (activation gently restarts ZCode and needs your explicit confirmation) or force-killing any process. The same file ships inside the artifact.

---

## Security & Privacy Architecture

| Boundary Layer | Enforced Design | Source |
| :--- | :--- | :--- |
| **Host Integrity** | Never writes `ZCode.app`, `app.asar`, or binaries; all UI lives in memory only | [`app/daemon.mjs`](./app/daemon.mjs) |
| **Loopback-Only Surface** | CDP and Omni gateway bind strictly to `127.0.0.1` ephemeral ports | [`app/cdp.mjs`](./app/cdp.mjs) · [`app/omni.mjs`](./app/omni.mjs) |
| **Anti-DNS-Rebinding Auth** | Validates `32-byte` token (`X-ZPrism-Token`), pins `Host`, and filters non-loopback `Origin` headers (never `*`); vets file reads with `O_NOFOLLOW` + `dev:ino`, blocks `.ssh`/`.env*`/`.zcode`/histories, and root-jails `/sandbox/` previews | [`app/omni.mjs`](./app/omni.mjs) |
| **TOCTOU Process Guard** | Verifies open files via `lsof` + re-checks PID & executable before `SIGTERM`; 25s graceful window, never `SIGKILL` | [`app/daemon.mjs`](./app/daemon.mjs) |
| **Read-Only Telemetry & Opt-In Subtitles** | Reads `~/.zcode/v2/config.json` & `db.sqlite` read-only; Thought Subtitles default to `off` (zero third-party egress on that path), `/api/translate` & `/health` never carry a URL query token, and account credentials are never sent down to the renderer (one stated exception: choosing the `GLM` engine makes the daemon assemble the host API key as `Authorization: Bearer` for that request to `api.z.ai`) | [`app/data.mjs`](./app/data.mjs) · [`app/translate.mjs`](./app/translate.mjs) · [`app/payload/src/12-thought.js`](./app/payload/src/12-thought.js) |
| **Complete Egress List** | There is **no server of ours**. Outbound requests come in three kinds only: quota / reset-card reads against the host account's own `zcode.z.ai` and `open.bigmodel.cn` / `z.ai` (per region family, targets taken from the local `config.json` `quotaUrl[]`); `translate.googleapis.com` / `edge.microsoft.com` / `api.z.ai` once subtitles are enabled; and — only when you explicitly run `prismctl update --check` — a GitHub release-metadata lookup against `api.github.com` | [`app/data.mjs`](./app/data.mjs) · [`app/translate.mjs`](./app/translate.mjs) |
| **Update Check Egress (from `v0.23.0`)** | Only an explicit `prismctl update --check` issues one read-only GET to `api.github.com` for the latest tag; no machine identifiers or local data are sent; the unauthenticated API is rate-limited per egress IP (~60 requests/hour). `doctor` and every other command stay offline | [`app/prismctl`](./app/prismctl) |
| **Local Content At Rest** | Only two renderer caches ever hold content: composer drafts `__zprism-pending-drafts` (15-minute TTL, so a gentle restart can resume typing) and the reasoning source+translation FIFO cache `__zprism-thought-cache` (cap 300 pairs). Neither leaves the machine nor enters the daemon state files; the uninstallers deliberately do not touch host browser data. One inherent exception is stated explicitly: `__zprism-omni-meta` caches the loopback gateway's `{ baseUrl, token, wsRoot }` — the precondition for the injected layer calling its own gateway — and is deleted when gateway metadata is cleared; account API keys / JWTs are not part of it. One more key holds account figures rather than content: `__zprism-start-plan`, the last Start Plan balance reading (bucket names, remaining/total, expiry — read off the host's own Settings card, never a credential, never part of the settings export, deleted once the reading is unreadable) so a restart does not lose the HUD row | [`app/payload/src/15-drafts.js`](./app/payload/src/15-drafts.js) · [`app/payload/src/11-omni.js`](./app/payload/src/11-omni.js) · [`app/payload/src/08n-start-plan.js`](./app/payload/src/08n-start-plan.js) |
| **Failure Backoff** | `2min / 5min` backoff across relaunch errors; auto-suspends with macOS notification after 3 failures | [`app/daemon.mjs`](./app/daemon.mjs) |
| **Symlink-Safe Stylesheet** | Reads user `custom.css` with POSIX `O_NOFOLLOW`, `dev:ino` re-check, and `256 KB` cap | [`app/custom-css.mjs`](./app/custom-css.mjs) |

---

## Configuration & Development

Most preferences update instantaneously via ZCode's **Settings → Appearance → PRISM**. Underlying JSON persistence (`app/config.json`, gitignored; defaults in [`app/config.default.json`](./app/config.default.json)) supports:

| Key | Options | Purpose |
| :--- | :--- | :--- |
| `scopes.dark` / `scopes.light` | `"prism"` \| `"forest"` \| `"ember"` | Independent optical themes per color scheme |
| `hudLang` | `"auto"` \| `"zh"` \| `"en"` | Telemetry HUD, Vial, and settings locale |
| `omniModule` | `"on"` \| `"off"` | Toggle Omni highlights and local preview gateway |
| `mcpIframe` | `"on"` \| `"off"` | Inject theme sync payload into `zcode-sandbox://plugin-*` |
| `peakBadge` | `"on"` \| `"off"` | Show Peak/Off-Peak credit multipliers inside model picker |
| `customCss` | `"off"` \| `"on"` | Hot-reload user `custom.css` |
| `unreadBadge` | `"on"` \| `"off"` | Append `(N)` unread count on background completion |
| `quotaRefresh` | `"on"` \| `"off"` | Allow manual quota refresh and WAL polling |
| `draftCapacity` | `"on"` \| `"off"` | Fill the draft vial's capacity from the provider catalog (`off` still follows the selected provider, capacity stays 0) |
| `thoughtModel` | `null` or model string | Override GLM translation model ID when `engine === 'glm'` |

### Zero-Restart Hot-Upgrade Workflow

When editing payload code, always edit `app/payload/src/*.js`—**never hand-edit `app/payload/boot.js`**:

```bash
# 1. Edit source modules under app/payload/src/00..20*.js
# 2. Rebuild concatenated single-IIFE bundle
node app/payload/build.mjs

# 3. Run sub-second syntax, color ratchet, freshness, and version consistency gates
node app/tools/check.mjs --fast

# 4. Run full offline suite supported on this OS
node app/tools/check.mjs

# 5. Hot-swap live payload without restarting ZCode Desktop (SHA-256 fingerprint diff)
./app/prismctl resume
```

---

## Repository Layout

```text
zcode-prism/
├── app/
│   ├── daemon.mjs                  # Resident state machine (launchd / systemd): discovery, consent, CDP injection, WAL sync
│   ├── platform.mjs                # Platform glue: paths, main-process matching, ownership (lsof / /proc fd), spawn, notify
│   ├── cdp.mjs                     # Minimal pure-Node CDP client & auxiliary window filter
│   ├── data.mjs                    # Read-only data plane: Coding Plan pools, SQLite WAL telemetry & region resolution
│   ├── omni.mjs                    # 127.0.0.1 streaming gateway (/meta, Range /stream, /viewer, /api/translate, /open-with)
│   ├── omni-workbench.mjs          # Self-contained Workbench viewer (table, PDF, waveform, video, font, sandboxed HTML)
│   ├── translate.mjs               # Thought subtitle engine (4-pass Markdown masking + MT / GLM)
│   ├── custom-css.mjs              # TOCTOU-safe user custom.css reader & hot-reload fingerprint
│   ├── config-bridge.mjs           # Settings <-> config.json 7-key typed validator
│   ├── config.default.json         # Default configuration template
│   ├── payload/
│   │   ├── src/                    # 48 ordered modules (themes, HUD, Vial, Cache/Compact, Start-Plan balance, outline, subtitles, optics, settings)
│   │   ├── build.mjs               # Zero-dep bundle builder -> boot.js
│   │   ├── boot.js                 # Generated payload artifact (do not edit directly)
│   │   └── sandbox.js              # zcode-sandbox://plugin-* iframe sync script
│   ├── install.sh / uninstall.sh   # LaunchAgent install and non-destructive uninstall
│   ├── prismctl                    # Control CLI & managed macOS launcher
│   ├── install-linux.sh / uninstall-linux.sh / daemon-linux.sh / prismctl-linux
│   │                               # Linux: systemd user unit (XDG autostart fallback) + control/uninstall
│   └── tools/                      # check.mjs orchestrator + offline test suites + live probes
├── poc/
│   ├── showcase-stage/             # Clean-room offline rendering stage recording real boot.js screenshots
│   ├── settings-preview/           # Interactive settings-center layout prototypes
│   ├── subagent-telemetry-preview/ # Synthetic subagent telemetry & forecast prototypes
│   ├── aura-preview/               # Composer under-glow layout prototypes
│   ├── vial-align-preview/         # Toolbar dock & vial alignment prototypes
│   └── poc.mjs / racer.mjs / badge.mjs / run-poc.sh  # Minimal CDP injection repro scripts
├── docs/                           # Host quirks (HOST_FACTS.md), design specs & historical handoff logs
├── website/                        # Astro Starlight docs site source (repo's only npm-managed dir; builds GitHub Pages, ships in no runtime or release artifact)
├── AGENT-INSTALL.md                # Agent install contract (artifact-first / verify / never resume on the user's behalf)
├── INSTALL.md                      # In-artifact install guide (ships with Release artifacts)
├── assets/                         # Logo and README WebP media assets
├── ROADMAP.md                      # Public three-bucket roadmap (direction summary; HANDOFF.md is the engineering source)
├── HANDOFF.md                      # Active engineering state & open technical debt
└── CHANGELOG.md                    # Release history
```

---

## FAQ

### Does zcode-prism modify `ZCode.app` or break app code signing?
No. Nothing inside the application bundle or `app.asar` is touched on disk. All themes, telemetry, subtitles, and overlays run in memory via CDP. Uninstalling with `./app/uninstall.sh` and relaunching ZCode restores the stock app immediately.

### Does it access account credentials or touch billing endpoints?
No. Telemetry only reads local `~/.zcode/v2/config.json` and `~/.zcode/cli/db/db.sqlite` in read-only mode. Loopback gateways require per-session `32-byte` tokens with `Host` pinning and never serialize credentials back to frontend views or logs.

### Does it work with third-party API keys instead of ZCode Coding Plan?
Yes. When a third-party API key or non-plan model route is detected, the HUD automatically switches to Today's token/subagent ledger with an optional collapsible floating Coding Plan quota card, while the Tier-C Vial, Cache Hit-Rate diagnostics, `/compact` panel, Omni Workbench, and Thought Subtitles continue working normally.

### Does it run on Linux?
Yes — Linux is a **Beta** target. The daemon, every frontend capability, the control/uninstall scripts, and offline CI have been verified on Ubuntu 26.04 with `ZCode Linux Beta 4.1.2`; both systemd user units and XDG autostart are supported. Known differences (`/open-with` editor discovery is empty, AppImage needs `ZPRISM_APP_PATH`, macOS launcher/TCC features do not apply) are documented in [docs/LINUX.md](./docs/LINUX.md).

### What about Windows?

Also **Beta**, and shipped in-tree: `install-win.ps1` / `prismctl-win.ps1` / `uninstall-win.ps1`, plus a `windows-fast` CI job. Two chains are verified on Windows 11 arm64 with `ZCode 4.1.2` (NSIS installer at `C:\Program Files\ZCode`): the **full offline suite** (`--ci-windows`, **36/36 green** — the first real run was 10/36, which is how four Windows-only defects got found and fixed: headless port discovery, POSIX-only assumptions, the payload's path recognition, and two dynamic `import()` calls), and the **end-to-end reopen path** `install → resume → quit ZCode → reopen from the Start menu → taken over and re-injected` (about 25 seconds). One behavioural difference worth knowing: ZCode hides to the tray on window close by default, so `taskkill`/WM_CLOSE does **not** quit it — the daemon sends `WM_QUERYENDSESSION + WM_ENDSESSION` (the pair Windows itself uses on logoff) instead, measured at 1 second, and it never escalates to a hard kill on its own. See [docs/WINDOWS.md](./docs/WINDOWS.md).

### Where does the installer put files, and can I delete the download? (artifact installs, from `v0.23.0`)
Artifact installs copy the runtime into a managed directory (macOS `~/Library/Application Support/zcode-prism/runtime`, Linux `${XDG_DATA_HOME:-~/.local/share}/zcode-prism/runtime`, Windows `%LOCALAPPDATA%\zcode-prism\runtime`), so the download/extract directory can be deleted freely. `git clone` installs run in place — keep the clone at a stable path; moving or deleting it leaves the daemon pointing at a dead path.

### How do I update? (from `v0.23.0`)
Run `./app/prismctl update --check` (platform variant) to see the latest version; when a new release exists, download the new artifact, verify with `shasum -a 256 -c SHA256SUMS`, and run the new install script. The installer atomically swaps the runtime and restarts the daemon, preserving `config.json` and `custom.css`.

### What happens if I decline relaunch or ZCode removes debugging flags?
Declining enters a 30-minute cooldown without disturbing active chats. If relaunch checks fail three consecutive times (with `2min / 5min` backoff), the daemon automatically suspends itself and raises one macOS notification.

### How do I remove the optional macOS launcher and clean up completely?
Run `./app/uninstall.sh`. It unloads the LaunchAgent, deletes runtime state files, safely uninstalls only the managed launcher bundle if present, and preserves your `custom.css` by default.

---

## Clean-Room Attribution, Non-Affiliation & Acknowledgments

- **Unofficial Project & User-Borne Risk**: `zcode-prism` is an independent, unofficial open-source project maintained **best-effort** by a single maintainer with no affiliation, authorization, sponsorship, or endorsement from **ZCode**, **Zhipu AI**, **BigModel**, or **Z.ai** (see [`NOTICE`](./NOTICE)). It runs as an external `GPL-3.0-only` CDP suite without modifying host binaries; host-upgrade breakages, upstream ToS considerations, and any untrusted CSS placed in optional `custom.css` are borne at the user's own risk.
- **[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)** — Inspiration for the visual language and presentation format. Any upstream clone under `reference/` is strictly read-only study material; `app/` and `poc/` are independent clean-room implementations with zero copied code.
- Built in **Zero-Dependency Node 24 ESM** with offline verification automated in [`app/tools/check.mjs`](./app/tools/check.mjs). Consult [`HANDOFF.md`](./HANDOFF.md) and [`docs/HOST_FACTS.md`](./docs/HOST_FACTS.md) for host-behavior notes and engineering logs.
- **Contributing & Community**: See [`CONTRIBUTING.md`](./CONTRIBUTING.md) before opening a PR and [`.github/SUPPORT.md`](./.github/SUPPORT.md) / [GitHub Discussions](https://github.com/Acfufu/zcode-prism/discussions) for Q&A or `custom.css` sharing. Participation is governed by [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md); report security issues privately via [`SECURITY.md`](./SECURITY.md).

## License & Citation

Copyright (C) 2026 Acfufu. Released under **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** (see [`NOTICE`](./NOTICE) for additional notices). If you reference `zcode-prism` (`v0.23.0`), please cite:

```bibtex
@software{acfufu_zcode_prism_2026,
  author       = {Acfufu},
  title        = {zcode-prism: Clean-Room Optical Enhancement, Read-Only Telemetry & Omni Workbench Suite for ZCode Desktop},
  version      = {0.26.0},
  year         = {2026},
  url          = {https://github.com/Acfufu/zcode-prism}
}
```
