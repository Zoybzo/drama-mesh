<div align="center">

<p>
  <img src="docs/images/banner.jpg" alt="DramaMesh — Open-Source Web AI Short Drama Studio × LAN Realtime Collab" width="100%" />
</p>

# 🎬 DramaMesh

**Open-Source, End-to-End Web Production Platform for AI Short Dramas & Motion Comics × Zero-Config LAN Real-Time Collaboration**

From a one-line pitch or a full-length novel to a 1080p broadcast-ready cut and external production packs.

[![CI](https://github.com/Zoybzo/drama-mesh/actions/workflows/ci.yml/badge.svg)](https://github.com/Zoybzo/drama-mesh/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Zoybzo/drama-mesh?color=f59e0b)](https://github.com/Zoybzo/drama-mesh/releases)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-23%2B-339933.svg?logo=node.js&logoColor=white)](#-quick-start)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6.svg?logo=typescript&logoColor=white)](#-architecture)
[![React](https://img.shields.io/badge/React-19-61dafb.svg?logo=react&logoColor=black)](#-architecture)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-1080p%20Export-007808.svg?logo=ffmpeg&logoColor=white)](#-real-ffmpeg-rendering-pipeline)
[![LAN Realtime Collab](https://img.shields.io/badge/LAN-Realtime%20Collab-f97316.svg)](#-lan-collaboration-and-security)
[![AI Platform Presets](https://img.shields.io/badge/AI%20Presets-9%20Platforms-8b5cf6.svg)](#-dual-engine-ai-and-9-one-click-platform-presets)

[简体中文](README.md) | **English** | [Architecture](docs/ARCHITECTURE.md)

</div>

> **One-line value proposition**: Go from a one-line idea or full-length novel to a 1080p, broadcast-grade cut or an external production pack. A solo creator can run the entire pipeline with an AI crew, while a 2–10 person team can scan a QR code on the same LAN and start collaborating in real time.

---

## ⚡ Recommended API Providers & Starter Credits

DramaMesh runs completely offline out of the box (**zero API keys required**) and is vendor-agnostic under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). When switching to Hybrid Mode for real LLM / Image / Video / TTS generation, the following 3 providers ship as one-click presets inside **Settings → Platform Templates**:

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>🚀 <a href="https://cloud.siliconflow.cn/i/wxmOjArF" target="_blank" rel="noopener noreferrer">SiliconFlow (硅基流动)</a></strong>
      <br />
      <sub><strong>Capabilities</strong>: LLM · Image · TTS</sub>
      <br /><br />
      <sub>OpenAI-compatible inference covering DeepSeek / Qwen script breakdown, Kolors / FLUX frames, and CosyVoice2 character voiceovers in one account.</sub>
      <br /><br />
      <sub>🎁 <a href="https://cloud.siliconflow.cn/i/wxmOjArF" target="_blank" rel="noopener noreferrer">Sign up for starter credits →</a></sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>🎬 <a href="https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN" target="_blank" rel="noopener noreferrer">CompShare (优云智算 / UCloud)</a></strong>
      <br />
      <sub><strong>Capabilities</strong>: LLM · MiniMax H3 Video</sub>
      <br /><br />
      <sub>UCloud's GPU and model API platform offering OpenAI-compatible LLMs and cost-effective MiniMax H3 video generation built for batch drama production.</sub>
      <br /><br />
      <sub>🎁 <a href="https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN" target="_blank" rel="noopener noreferrer">Sign up for trial credits →</a></sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>☁️ <a href="https://s.qiniu.com/QN7jQf" target="_blank" rel="noopener noreferrer">Qiniu AI (七牛云 AI)</a></strong>
      <br />
      <sub><strong>Capabilities</strong>: Enterprise LLM (OpenAI-compatible)</sub>
      <br /><br />
      <sub>Reliable, low-latency OpenAI-compatible LLM inference (DeepSeek, etc.) well suited for long-form outline architecture, script breakdown, and AI Crew planning.</sub>
      <br /><br />
      <sub>🎁 <a href="https://s.qiniu.com/QN7jQf" target="_blank" rel="noopener noreferrer">Sign up for free tokens →</a></sub>
    </td>
  </tr>
</table>

> **Disclosure**: The links above are maintainer referral links. Signing up grants you platform starter credits/tokens while helping support ongoing development and testing of DramaMesh. You remain free to use any OpenAI-compatible provider or local ComfyUI workflow.

---

## 📸 Live UI Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/01-project-hall.png" alt="Project Hall and 5-Step Production Roadmap" width="100%" />
      <br />
      <sub><strong>Project Hall · 5-Step Production Roadmap + Zero-Config LAN Room + AI Engine Status</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/04-infinite-canvas.png" alt="Storyboard Infinite Node Canvas View" width="100%" />
      <br />
      <sub><strong>Infinite Node Canvas · Scene → Asset → Shot SVG Bezier Graph with Realtime Drag Sync</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/03-quality-gate.png" alt="15-Rule Deterministic Quality Gate Drawer" width="100%" />
      <br />
      <sub><strong>15 Deterministic Quality Gates · 0-Token Health Score, Jump-to-Issue & One-Click Auto-Fix</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/05-agent-crew.png" alt="Multi-Agent AI Crew Command Deck" width="100%" />
      <br />
      <sub><strong>Multi-Agent AI Crew Command Deck · 4-Role Collaborative Plan & Reviewable Operations</strong></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/06-timeline-export.png" alt="Multi-Track Timeline Editor and 9:16 Live Preview Monitor" width="100%" />
  <br />
  <sub><strong>Multi-Track Timeline & 9:16 Live Monitor · BGM Ducking, Trim In/Out, -16 LUFS Loudnorm & 1080p MP4 / Production Pack Export</strong></sub>
</p>

---

## ✨ Why DramaMesh?

Most AI short-drama tools stop at "single-user + manually copy-pasting prompts + drawing every shot one by one": ideas, prompts, media and editing are scattered across four or five apps, and teamwork means passing files around via cloud drives and chat windows. **DramaMesh brings the whole industrial short-drama pipeline into one browser, with native real-time LAN collaboration.**

| Dimension | Traditional Desktop Storyboard / Prompt Tools | Generic Cloud AI Generation SaaS | **DramaMesh** |
| --- | --- | --- | --- |
| **Multiplayer** | None, or file-copy / cloud-drive syncing | Cloud accounts, but your media is uploaded to a third party | **Zero-config LAN room**: 5 crew roles + live Presence + server-side `423` enforced soft locks + pin-on-frame review + live activity stream + room PIN gate |
| **Onboarding** | Pile of panels; newcomers don't know where to start | Generates a single image / clip with no project structure | **5-step guided pipeline**: project-hall roadmap + top step progress bar + smart next-step guide; productive within a minute |
| **Character consistency** | Hand-maintained prompts; faces drift across shots | One-off generations; hard to keep continuity | **Industrial consistency & continuity system**: 5-view character reference anchors + automatic stale marking when the main anchor changes + cross-shot `lockPhrase` + draggable 2D top-down blocking canvas + last-frame extraction from the previous shot's video |
| **Quality & orchestration** | No QC; eyeballing every shot | No deterministic script-to-storyboard constraints | **15 deterministic quality gates + multi-agent AI Crew command desk + viral benchmark video breakdown** |
| **Cost control** | Blind prompt rerolls with no traceability | One click spends money; failures mean starting over | **Separated still/motion prompts + infinite-canvas node view + see the manifest before spending**: Dry-run preview, resume failed items, Take history for multi-version draws |
| **Final cut & delivery** | Export a shot list, then manually rebuild in an NLE | Download individual clips and finish in post | **Real FFmpeg 1080p/30fps pipeline**: BGM mixing with ducking + subtitle burn-in + `xfade` transitions + per-shot in/out trimming + `-16 LUFS` loudness normalization + one-click external production pack export |

---

## 🔥 10 Hardcore Highlights

1. **Zero-config LAN room — scan and start**
   When the host starts, DramaMesh auto-detects LAN IPv4 addresses (filtering out Docker / VPN / TUN virtual interfaces), generates an offline SVG QR code and a preferred URL. Writers, directors, artists, storyboard artists and editors on the same Wi-Fi join from a browser — no client installs, no cloud accounts.
2. **5 crew roles + Presence + server-enforced soft locks**
   Director / Writer / Artist / Storyboard / Editor roles. See who is online, which tab and shot they are viewing, and their latency. Editing a scene, asset or shot acquires a 30-second renewable soft lock; another member's mutation is rejected directly by the server with **`423 ENTITY_LOCKED`**. Directors can explicitly force-takeover; locks auto-release on disconnect.
3. **5-step guided pipeline**
   Project-hall "5-Step Production Pipeline" roadmap + top bar progress (Script → Assets → Storyboard → Timeline) + collapsible "Next Step Guide" derived from the actual project state. Newcomers know what to do next within a minute.
4. **Industrial consistency & continuity system**
   - **5-view reference anchors**: characters and scenes support Front Anchor / Close-Up / Side 90° / Back / Detail reference views; regenerating the main anchor marks derived views as stale.
   - **Cross-shot `lockPhrase`**: pin immutable identity traits (hair color, scars, wardrobe) per character, with one-click extraction from the appearance prompt.
   - **2D top-down blocking canvas**: drag characters, props and the camera; set 8 facing directions, 5 postures and anchor notes; automatically generates a Chinese blocking description consumed by shot prompts.
   - **Last-frame handoff**: extract the final PNG frame from the previous shot's video and reuse it as the next shot's start frame for seamless continuity.
5. **15 deterministic quality gates + one-click auto-fix**
   Fifteen deterministic rules score the episode from 0–100 and list issues as `ERROR / WARNING / INFO` with fix suggestions. Six structural issue types are auto-fixable with one click. Fully offline and reproducible — zero model calls.
6. **Multi-agent AI Crew command desk**
   Four crew agents — Script Writer, Art Director, Storyboard Director and Quality Reviewer — collaborate on a plan (LLM mode when configured, deterministic local planner otherwise), producing a visible step-by-step plan and a reviewable operation list (create/update scenes, assets, shots; reorder shots; update outline). Apply only after you approve. All 5 agent roles (including Outline Architect) have customizable System Prompts in settings.
7. **Viral benchmark video breakdown**
   Upload a benchmark short drama or reference video. Local FFmpeg scene-cut analysis reports duration, resolution, fps, shot count, average shot length, cuts in the first 3 seconds, fast / medium / slow pacing distribution, a per-shot color-coded timeline, and gap diagnostics against your current episode's cut density.
8. **Separated still/motion prompts + infinite canvas + budget manifest**
   Every shot keeps its own still-frame prompt and motion prompt. The Storyboard Desk offers 4 views: Grid, Infinite Canvas, Director Table and Assignment Kanban. Batch generation starts with a **Dry-run manifest** (items, model, reference images, prompt previews, estimated units); failed items can be resumed; every shot keeps **Take history** for start frame / end frame / video / audio so you can switch to the best take at any time.
9. **A real FFmpeg rendering pipeline, not a slideshow export**
   Full-episode H.264/AAC MP4 at `720p` / `1080p` and `25` / `30fps`: per-shot in/out trimming, `xfade` transitions with `acrossfade` audio, real BGM mixing with sidechain ducking (`sidechaincompress`), subtitle burn-in (automatic fallback to soft subtitles / none if fonts are missing), loudness normalization (`loudnorm=I=-16:TP=-1.5:LRA=11`), and title-card fallback for missing shots. Render progress is broadcast live over WebSocket.
10. **External production packs for Jimeng / Kling / ComfyUI / CapCut**
    One click exports a Markdown production handbook or structured JSON pack: global continuity lock phrases, asset reference sheets, per-shot still/motion prompts and reference-image ordering, dialogue and voiceover script, `GROUP-*` multi-shot group summaries, and edit parameters — ready for any external platform. Also exports `.srt` subtitles, `.csv` shot lists and a printable storyboard HTML sheet.

---

## 🧭 End-to-End Production Flow

```mermaid
flowchart LR
    A["💡 Idea / one-line pitch<br/>or full-length novel"] --> B["📖 Outline five-piece set<br/>characters · hooks · episodes · assets · conflict"]
    B --> C["✍️ Episode script + 2D blocking<br/>scenes · dialogue · staging"]
    C --> D["🎭 Multi-view anchors + continuity<br/>5 views · lockPhrase · wardrobe & voice"]
    D --> E["🎬 Storyboard Desk<br/>Canvas / Grid / Table / Kanban"]
    E --> F{"🚦 15 quality gates<br/>+ AI Crew / benchmark"}
    F -->|"Auto-fix / apply plan"| E
    F --> G["📋 Dry-run manifest<br/>review before batch spending"]
    G --> H["⚡ Batch frames / videos / audio<br/>resume failures · Takes · last-frame handoff"]
    H --> I["🎚️ Timeline editing<br/>trim · BGM ducking · subtitles"]
    I --> J["🎉 1080p/30fps MP4 export<br/>-16 LUFS · xfade transitions"]
    I --> K["📦 External production pack<br/>Markdown / JSON · SRT · CSV · storyboard HTML"]
```

---

## 🚀 Quick Start — Your First Short Drama in 5 Minutes / 5 Steps

> On first launch with an empty database, a sample project 《霓虹回响：第01集·雨夜契约》 is seeded automatically; you can also create your own project. Everything below works with **zero API keys** by default.

### Step 0 · Create a project & configure engines

1. In "My Productions", click **New Project**, fill in the title and logline, and pick an aspect ratio (`9:16` vertical short drama / `16:9` horizontal / `3:4` motion comic) plus one of 6 visual styles (Cyberpunk Neon Noir, Modern Urban Cinematic, Anime Cel-Shaded, Chinese Ink Wuxia, Retro Hong Kong Film, Dark Fantasy Concept).
2. The **offline Local Studio engine** is enabled by default and needs no API keys. For stronger models, open "AI Engine & External Model Settings", switch to Hybrid mode and apply one of the 9 platform presets with your API key.
3. The host opens "LAN Collaboration" in the top bar so crew members can scan the QR code or enter the LAN URL and join (optionally protected by a 4–8 digit room PIN).

### Step 1 · Script Studio

1. Open the Outline Workshop: paste a novel excerpt or a one-line idea, choose the target episode count (1–120), and generate the outline five-piece set — character profiles, beat/hook table, episode synopses, asset hints and the core conflict.
2. Generate or write episode scripts from the outline, or paste an existing script and click **AI Breakdown** to extract scenes, character / scene / prop assets and the first batch of shots.
3. Open the **2D Blocking Canvas** to drag characters and the camera, set positions, facing and postures, and auto-generate blocking text. You can also polish punchline dialogue.
4. Open the **15 Quality Gates** drawer to see the health score and issue list, then **Auto-fix** the repairable items in one click.

### Step 2 · Asset & Consistency Bible

1. Generate or upload reference images for characters, scenes and props (local upload or one-click 3:4 character card rendering).
2. For each character, fill in the cross-shot `lockPhrase` (one-click extraction from the appearance prompt), `voiceProfile`, consistency seed, and multiple **wardrobe** variants.
3. Generate **5-view multi-view anchors** (Front Anchor / Close-Up / Side 90° / Back / Detail). Changing the main anchor automatically flags outdated views for regeneration.
4. Batch-filling assets also offers a Dry-run manifest preview first.

### Step 3 · Storyboard Desk (4 views: Grid / Infinite Canvas / Director Table / Assignment Kanban)

1. Switch freely between views: **Grid** for fast browsing, **Infinite Canvas** for panning/zooming scene and `GROUP-*` nodes, **Director Table** for shot-by-shot refinement, **Assignment Kanban** for claiming work by status.
2. Open the shot inspector: edit the **still-frame prompt** and **motion prompt** separately, bind `@assets`, choose speaker, emotion, wardrobe, shot size, camera move, transition and duration.
3. Give consecutive action shots the same `GROUP-01` group ID; for seamless transitions click **Extract last frame from previous shot video**.
4. Click **Batch Generate** and review the **Dry-run manifest** (count, model, reference images, prompt previews, estimates) before spending. Failed items can be **resumed** later.
5. Every media slot keeps **Take history** so you can switch versions. Drop review pins directly on the frame and resolve them; when pacing needs tuning, open the **AI Crew command desk** or **Benchmark breakdown**.

### Step 4 · Timeline Editing & Final Export

1. Adjust shot durations and per-shot **in/out trims**, upload a real BGM track and set its volume; optionally enable voice ducking.
2. Check the export readiness checklist to confirm subtitles, transitions and audio tracks.
3. Export a **1080p / 30fps** MP4 with burned subtitles and `-16 LUFS` loudness normalization, or download the `.md` / `.json` **external production pack**, `.srt` subtitles, `.csv` shot list and printable storyboard HTML.

---

## 🤖 Dual-Engine AI and 9 One-Click Platform Presets

### Offline Local Studio Engine (default, zero config, zero keys)

- **Scripts / outlines / breakdown / polish**: deterministic template and rule engines (`outline-engine`, `script-engine`) that work offline.
- **Character cards / storyboard frames**: local SVG → PNG cinematic renderer (`@resvg/resvg-js`) with 6 built-in visual styles.
- **Motion video**: local FFmpeg pipeline renders H.264 MP4 with camera moves.
- **Voice**: external TTS first; falls back to macOS `say` + FFmpeg; then to a pure-Node synthesized tone WAV so the pipeline never stalls.
- **AI Crew**: the deterministic local planner still produces applicable storyboard / asset optimization plans.

### Hybrid Mode (one-click external API presets)

Under "AI Engine & External Model Settings → Platform Templates", apply any of the 9 presets and enter your own API key. LLM / Image / Video / TTS capabilities can be toggled individually and connection-tested; disabled or failing calls automatically fall back to the offline engine:

| Preset | Capabilities | Default Base URL | Sample Models | Get API Key |
| --- | --- | --- | --- | --- |
| **SiliconFlow (硅基流动)** | LLM · Image · TTS | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3` · `Kwai-Kolors/Kolors` · `FunAudioLLM/CosyVoice2-0.5B` | [Starter Credits](https://cloud.siliconflow.cn/i/wxmOjArF) |
| **CompShare (优云智算)** | LLM · Video | `https://api.modelverse.cn/v1` | `deepseek-ai/DeepSeek-V3` · `minimax/minimax-h3` (async polling) | [Trial Credits](https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN) |
| **Qiniu AI (七牛云 AI)** | LLM | `https://api.qnaigc.com/v1` | `deepseek-v3` | [Free Tokens](https://s.qiniu.com/QN7jQf) |
| **OpenAI-compatible** | LLM · Image · TTS | `https://api.openai.com/v1` | `gpt-4o-mini` · `gpt-image-1` · `gpt-4o-mini-tts` | Any compatible host |
| **Jimeng / Seedance** | LLM · Image · Video | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-1-5-pro-32k` · `doubao-seedream-3-0-t2i` · `doubao-seedance-1-0-pro` | Volcengine Ark |
| **MiniMax H3** | LLM · Video | `https://api.minimax.chat/v1` | `MiniMax-Text-01` · `video-01` (async polling) | MiniMax Platform |
| **Alibaba Cloud Bailian / Tongyi Wanxiang** | LLM · Image · Video | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` · `wanx2.1-t2i-turbo` · `wan2.1-t2v-turbo` | Alibaba Cloud Bailian |
| **Kling** | Video | `https://api.klingai.com` | `kling-v1` (async polling) | Kling Open Platform |
| **ComfyUI Local Workflow** | Image · Video | `http://127.0.0.1:8188` | `comfyui-workflow` | Self-hosted |

> Custom video async polling paths (default `/video/generations/{id}`), default voices and System Prompts for all 5 AI Crew agent roles (Outline Architect / Script Writer / Art Director / Storyboard Director / Quality Reviewer; leave blank to use defaults) are supported. Settings apply globally and are shared by every LAN device; API keys are stored only in the server-side SQLite database and masked when read by the frontend.

---

## 🏁 Quick Start

### Requirements

- **Node.js 23+** (the server uses built-in `node:sqlite`, no native C++ build dependencies)
- **pnpm** (the repo uses pnpm workspaces)
- **FFmpeg** (recommended; enables motion-video and full-episode MP4 rendering — all other features and SRT / CSV / HTML exports work without it)
- macOS `say` (optional; one link in the local voice fallback chain)

### Development mode (hot reload)

```bash
pnpm install
pnpm dev
```

- Server: `http://localhost:3456` (listens on `0.0.0.0` by default, serves REST API + WebSocket)
- Web: `http://localhost:5173` (Vite proxies `/api`, `/media`, `/ws` to the server)

### Production mode (single-port LAN room)

```bash
pnpm build
pnpm start
```

The built server hosts the frontend static assets, REST API, media files and WebSocket on **one port**. Startup logs print the local URL, LAN URL, FFmpeg status, data directory and room PIN state:

```text
Local    : http://localhost:3456
LAN      : http://192.168.x.x:3456  (en0)
Preferred: http://192.168.x.x:3456
FFmpeg   : available (real video rendering/export enabled)
Room PIN : disabled (ready out of the box)
```

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | Listen port |
| `HOST` | `0.0.0.0` | Bind address; LAN access allowed by default |
| `DRAMA_MESH_DATA_DIR` | `<cwd>/data` | Directory for the SQLite database (`dramamesh.sqlite`) and media files (`media/`) |
| `DRAMA_MESH_ALLOW_LOCAL_AI` | unset | Set to `1` to allow external AI endpoints to reach any loopback address; by default only common local model ports (`11434` / `8188` / `7860`) are allowed |
| `DRAMA_MESH_ALLOWED_ORIGINS` | unset | Comma-separated extra allowed cross-origin origins or hostnames (`*` allows all); for reverse proxies / custom domains |
| `DRAMA_MESH_TRUST_PROXY` | unset | Set to `1` to read the client IP from `X-Forwarded-For` (only behind a trusted reverse proxy) |

---

## 👥 LAN Collaboration and Security

1. **Hosting a room**: run `pnpm build && pnpm start` and open "LAN Collaboration" in the top bar to see the LAN URL, offline QR code, network interfaces and online members. Members scan the QR code or enter the URL, pick a crew role (Director / Writer / Artist / Storyboard / Editor) and a display name to join.
2. **Room PIN gate**: set a 4–8 digit numeric PIN (persisted to the database, changeable or removable at any time). Once enabled, `/api/*` and `/media/*` requests must carry the `x-room-pin` header or `?pin=` query parameter; static frontend assets and the health / network-info / verify-pin endpoints remain exempt so new members can enter the PIN in the UI.
3. **Brute-force protection & constant-time verification**: PIN verification uses `crypto.timingSafeEqual` against timing side channels; after 12 failed attempts per source IP in 60 seconds the server returns **`429 TOO_MANY_ATTEMPTS`**; non-loopback, non-director actors cannot set the initial PIN.
4. **LAN Origin cross-site protection**: CORS / origin checks allow same-origin / non-browser requests, loopback, RFC1918 private ranges and `.local` mDNS hosts, rejecting public cross-site origins unless explicitly whitelisted through `DRAMA_MESH_ALLOWED_ORIGINS`.
5. **Server-side `423` soft locks**: `PATCH` / `DELETE` requests on scenes, assets and shots pass through the soft-lock middleware. If another member holds the lock, the server returns **`423 ENTITY_LOCKED`** with the holder payload; only a director's explicit force takeover (`x-lock-force: 1`) can break it. Locks expire after 30 seconds, renew while editing, and release immediately on WebSocket disconnect.
6. **Streaming uploads with magic-byte checks**: `POST /api/upload` uses disk-streamed multipart uploads (100MB per-file limit), validates allowed image / video / audio extensions, and reads file headers to verify the real magic bytes (spoofed extensions are rejected). Media responses set `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store` when the PIN gate is enabled.
7. **Media garbage collection**: `POST /api/system/media/gc` compares all database references (asset references / multi-views / wardrobes, shot frames / videos / audio, Take history, rendered outputs, BGM) and only deletes unreferenced files older than a minimum age (default 5 minutes), returning removed count and freed bytes.
8. **Safe HTML / CSV exports**: printable storyboard HTML escapes all project data; CSV exports include a UTF-8 BOM and guard against spreadsheet formula injection (values starting with `= + - @` are prefixed with a single quote); export filenames are sanitized.

---

## 🏗️ Architecture

```text
drama-mesh/
├── package.json                 # pnpm workspace scripts: dev / build / start / test / typecheck
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── README.md / README.en.md / LICENSE
├── docs/
│   └── ARCHITECTURE.md          # Full architecture, Schema v3, REST API and collaboration/security contracts
├── packages/
│   └── shared/                  # @drama-mesh/shared: domain types, Zod schemas, WS protocol, prompt compiler
└── apps/
    ├── server/                  # @drama-mesh/server: Node 23 + Express 5 + ws + node:sqlite + FFmpeg
    │   └── src/
    │       ├── app.ts           # createApp() application factory
    │       ├── index.ts         # Entry point (0.0.0.0:3456, single-port production hosting)
    │       ├── db/              # SQLite wrapper, Schema v3 migrations, Store, seed data
    │       ├── collab/          # WebSocket room, Presence, soft locks, LAN detection, offline QR code
    │       ├── engines/         # 9 engines: AI provider / outline / script / visual renderer / audio /
    │       │                    #   FFmpeg pipeline / quality gates / AI crew / benchmark analyzer
    │       ├── routes/          # 12 route groups: projects / shots / assets / ai / crew / exports /
    │       │                    #   media / pins / settings / system / events / context
    │       ├── services/        # Export manager, frame service, external production pack builder
    │       └── __tests__/       # Vitest integration tests (API/DB, WS collab, FFmpeg, quality gates, AI crew)
    └── web/                     # @drama-mesh/web: React 19 + Vite 7 + Tailwind CSS 4 + Zustand
        └── src/
            ├── lib/             # REST client, WS client, identity persistence, preprod/director/crew APIs
            ├── store/           # Zustand global state + incremental WS sync
            └── components/      # Project hall, Script Studio, Asset Bible, Storyboard Desk, infinite
                                 #   canvas, Timeline, AI Crew drawer, benchmark modal, quality gate, collab
```

**Stack**: React 19 · TypeScript · Vite 7 · Tailwind CSS 4 · Zustand · Express 5 · ws · `node:sqlite` (WAL) · Zod · `@resvg/resvg-js` · FFmpeg.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the data model (Schema v3), the complete REST API contract, WebSocket protocol and security / soft-lock architecture.

### Real FFmpeg Rendering Pipeline

- Output resolutions: `9:16` → 720×1280 / 1080×1920; `16:9` → 1280×720 / 1920×1080; `3:4` → 768×1024 / 1080×1440; 25 / 30fps (default 1080p / 30fps).
- Per-shot in/out trimming, transitions mapped to `xfade` (audio synced with `acrossfade`), BGM mixing with sidechain ducking, subtitle burn-in with automatic fallback, loudness normalization at `-16 LUFS`, and automatic title cards for empty episodes / missing frames.

---

## 🧪 Testing, Development & Deployment

```bash
# Type-check the whole monorepo (shared + server + web)
pnpm typecheck

# Unit and integration tests (shared + server: API/DB, dual-client WebSocket collab & soft locks,
# quality gates, outline & script engines, AI crew, benchmark analyzer, real FFmpeg export)
pnpm test

# Production build
pnpm build
```

**Deployment tips**

- Single-machine: `pnpm build && pnpm start`, customized via `PORT` / `HOST` / `DRAMA_MESH_DATA_DIR`. To back up, simply archive `dramamesh.sqlite` and `media/` inside the data directory.
- Reverse proxy: behind an HTTPS domain, set `DRAMA_MESH_ALLOWED_ORIGINS` and `DRAMA_MESH_TRUST_PROXY=1` as needed, and make sure WebSocket upgrades for `/ws` are forwarded.
- Reset demo data: stop the server, delete the data directory, and restart to reseed the sample project.

---

## ❓ FAQ

- **Other LAN devices cannot open the page?** Make sure they are on the same Wi-Fi / LAN and the firewall allows the port; the "LAN Collaboration" panel shows the detected preferred URL and QR code.
- **What works without FFmpeg?** Scripts, assets, storyboards, review pins, timeline preview and SRT / CSV / production pack / storyboard HTML exports all work; MP4 and motion-video rendering require FFmpeg.
- **Images / videos disappear after enabling the PIN?** Unlock the room via the PIN dialog first; the device remembers the PIN and attaches it automatically to all API and media requests.
- **What if an external API call fails?** Any disabled or failing external capability automatically falls back to the offline Local Studio engine, returns a `fallbackReason`, and never blocks your work.

---

## 🤝 Contributing & License

Issues and Pull Requests are welcome. Please keep `pnpm typecheck`, `pnpm test` and `pnpm build` green, and describe the change scope and test evidence in your PR. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for local setup, adding AI provider presets/adapters, testing conventions and the PR workflow (with a Chinese-first guide and an English summary).

- Want native support for an image / video / TTS / LLM provider? File a [model adapter request](https://github.com/Zoybzo/drama-mesh/issues/new?template=model_adapter_request.yml).
- For bug reports or feature ideas use the [issue templates](https://github.com/Zoybzo/drama-mesh/issues/new/choose); for usage questions join [Discussions](https://github.com/Zoybzo/drama-mesh/discussions).

Licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), Copyright (c) 2026 DramaMesh Contributors.

Repository: <https://github.com/Zoybzo/drama-mesh>
