# DramaMesh · 剧网工坊

> 把灵感，拍成一部好短剧。  
> **Web 全链路短剧制作平台 × 局域网零配置多人实时协作**

DramaMesh（剧网工坊）是一款面向 2–10 人短剧 / 漫剧创作小团队的 Web 端一站式制作平台。从剧本拆解、资产定妆、分镜导演台、画内审片批注，到多轨时间轴预演与 FFmpeg 真实成片导出，全流程在一个浏览器里完成；主机一键开房，同一局域网内的剧组成员扫码即可加入实时协作，无需安装客户端、无需云端账号。

---

## 核心亮点

- **局域网零配置开房**：主机启动后自动探测局域网 IPv4 地址并生成离线二维码，其他成员打开浏览器即可加入；可选 4–8 位房间 PIN 门禁。
- **剧组角色与实时协作**：支持导演 / 编剧 / 美术 / 分镜师 / 剪辑后期五类角色，实时同步在线状态、所在模块与当前编辑对象；场景、镜头、资产均带软锁保护，支持导演强制接管，避免多人覆盖同一份创作。
- **全链路短剧生产闭环**：项目大厅 → 剧本工坊 → 资产定妆库 → 分镜导演台 → 画内审片批注 → 时间轴剪辑与成片导出。
- **双引擎 AI，开箱即用**：内置离线 Local Studio 引擎，零 API Key 也能完成剧本拆解、定妆卡与分镜帧渲染、运镜视频与配音生成；也可接入任意 OpenAI 兼容服务。
- **真实视频导出**：后端 FFmpeg 将整集镜头、配音、字幕与 BGM 合成为可播放的 H.264/AAC MP4，并实时广播渲染进度；同时支持 `.srt` 字幕、`.csv` 分镜表与可打印 HTML 分镜板。
- **专业暗色影视工业风界面**：9:16 竖屏短剧 / 16:9 横屏短剧 / 3:4 漫剧三种画幅，内置示例项目《霓虹回响：第01集·雨夜契约》。

---

## 功能一览

| 模块 | 能力 |
| --- | --- |
| **项目大厅** | 新建 / 打开 / 删除短剧项目，选择画幅与视觉风格；展示局域网联机地址与二维码；内置示例剧集一键进入。 |
| **剧本工坊** | 分集管理、结构化场次编辑（场景头、画面动作、角色对白、情绪标签）、黄金 3 秒钩子与爽点标记、AI 一键拆解为资产 + 分镜、场次软锁。 |
| **资产定妆库** | 角色（多套衣橱造型、音色配置、一致性 Seed）、场景、道具统一建档；本地上传参考图或一键生成 3:4 定妆视觉卡；资产通过 `@资产` 绑定进入镜头提示词。 |
| **分镜导演台** | 九宫格 / 导演分镜表 / 多人分工看板三视图；拖拽重排镜头；首尾关键帧、运镜视频与角色配音生成；镜头认领与审片状态流转（草稿 → 制作中 → 审片中 → 需修改 → 已通过）。 |
| **画内审片批注** | 在分镜画面上任意点击打点批注，编号高亮、多人实时同步、筛选未解决批注、标记已解决。 |
| **时间轴剪辑** | V1 视频轨 + A1 配音轨 + A2 BGM 轨 + T1 字幕轨；9:16 / 16:9 实时预演监视器，逐镜播放与时间码定位；FFmpeg 一键合成整集成片并导出 SRT / CSV / HTML。 |
| **协作抽屉** | 局域网实时动态流与剧组即时聊天，支持 `@` 当前镜头并一键跳转。 |
| **AI 设置** | 离线 Local Studio 与混合模式一键切换；LLM / Image / Video / TTS 四类外部端点配置与连接测试。 |

---

## 快速开始

### 环境要求

- **Node.js 23+**（服务端使用内置 `node:sqlite`，无需原生 C++ 编译依赖）
- **pnpm**（推荐 9+，仓库使用 pnpm workspace）
- **FFmpeg**（可选；安装后可生成镜头运镜视频与整集 MP4 成片）
- macOS 的 `say` 命令（可选；用于本地语音合成，未安装时回退为内置提示音轨）

### 安装依赖

```bash
pnpm install
```

### 开发模式（前后端热更新）

```bash
pnpm dev
```

- 后端：`http://localhost:3456`（监听 `0.0.0.0`，同时提供 API 与 WebSocket）
- 前端：`http://localhost:5173`（Vite 已将 `/api`、`/media`、`/ws` 代理至后端）

### 生产模式（单端口局域网开房）

```bash
pnpm build
pnpm start
```

构建完成后，服务端会在同一个端口（默认 `0.0.0.0:3456`）托管前端静态资源、REST API、媒体文件与 WebSocket。启动日志会打印本机地址、局域网地址、FFmpeg 状态与数据目录。

```text
Local    : http://localhost:3456
LAN      : http://192.168.x.x:3456
Preferred: http://192.168.x.x:3456
```

常用环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3456` | 服务监听端口 |
| `HOST` | `0.0.0.0` | 监听地址，默认允许局域网访问 |
| `DRAMA_MESH_DATA_DIR` | `<工作目录>/data` | SQLite 数据库与媒体文件存储目录 |

> 数据持久化在数据目录的 `dramamesh.sqlite` 与 `media/` 中；首次启动空数据库会自动生成示例项目《霓虹回响》。

---

## 局域网联机与房间 PIN

1. **主机开房**：在主机上执行 `pnpm build && pnpm start`，点击顶栏的「局域网协作」按钮，打开联机面板即可看到局域网地址、离线二维码与在线成员。
2. **成员加入**：同一 Wi-Fi / 局域网内的编剧、导演、美术、分镜师、剪辑用浏览器扫码或输入地址打开页面，选择自己的角色与昵称即可开始协作。
3. **房间 PIN 门禁**：
   - 在联机面板的「房间 PIN 门禁」中设置 4–8 位纯数字 PIN，即可开启门禁；设置后可随时更新或关闭。
   - 开启后，新成员进入房间需输入 PIN，验证通过后本设备会自动记住。
   - API、WebSocket 与 `/media/...` 图片 / 视频 / 音频请求都会自动携带鉴权信息（`x-room-pin` 或 `?pin=`），正常加载与播放不受影响。
4. **软锁与接管**：编辑场次、镜头或资产时会自动申请 30 秒软锁并持续续期；他人正在编辑时会看到持有者提示，导演可强制接管，断开连接后锁自动释放。

---

## AI 引擎配置

点击顶栏「AI 设置」可切换两种模式：

### 1. 离线 Local Studio 引擎（默认，零配置）

无需任何 API Key，完全在本机运行：

- **剧本拆解 / 润色**：内置规则 + 模板化剧情解析与台词润色引擎
- **定妆卡 / 分镜帧**：本地 SVG → PNG 电影视觉渲染器（`@resvg/resvg-js`）
- **运镜视频**：本地 FFmpeg 管线生成 H.264 MP4
- **配音**：macOS `say` 或内置 WAV 音轨

### 2. 混合模式（OpenAI 兼容 API）

切换到「混合模式」后，可按需开启并配置四类外部能力：

| 能力 | 接口形态 | 常见服务 |
| --- | --- | --- |
| **LLM 剧本引擎** | `POST {baseUrl}/chat/completions` | OpenAI、DeepSeek、通义千问、Ollama 等 |
| **Image 绘图引擎** | `POST {baseUrl}/images/generations` | OpenAI 兼容生图服务 |
| **Video 视频引擎** | `POST {baseUrl}/video/generations` | OpenAI 兼容视频服务 |
| **TTS 配音引擎** | `POST {baseUrl}/audio/speech` | OpenAI 兼容语音合成服务 |

- `Base URL` 填写到 `/v1` 层级即可（例如 `https://api.openai.com/v1`）。
- 每个端点可单独开启 / 关闭并点击「测试连接」；未启用或调用失败时会自动回退到离线 Local Studio，创作不中断。
- API Key 仅保存在服务端本地数据库，前端读取时做脱敏掩码展示。

---

## 技术架构

```text
drama-mesh/
├── package.json                 # 根 workspace 脚本：dev / build / start / test / typecheck
├── pnpm-workspace.yaml          # packages: ['packages/*', 'apps/*']
├── tsconfig.base.json
├── README.md
├── docs/
│   └── ARCHITECTURE.md          # 架构设计与局域网协作契约
├── packages/
│   └── shared/                  # @drama-mesh/shared：领域类型、Zod 校验、WS 协议、提示词编译器
└── apps/
    ├── server/                  # @drama-mesh/server：Node + Express 5 + ws + node:sqlite + FFmpeg
    │   └── src/
    │       ├── app.ts           # createApp() 应用工厂
    │       ├── index.ts         # 服务入口（监听 0.0.0.0:3456，静态托管前端）
    │       ├── db/              # SQLite 封装、建表迁移、CRUD Store、示例数据种子
    │       ├── collab/          # WebSocket 房间、Presence、软锁、局域网探测、离线二维码
    │       ├── engines/         # AI Provider、剧本拆解、视觉渲染、配音、FFmpeg 管线
    │       ├── routes/          # REST：项目/分集/场次/资产/分镜/批注/上传/导出/设置/PIN
    │       ├── services/        # 导出任务管理、关键帧服务
    │       └── __tests__/       # Vitest 集成测试（REST、WS 协作、FFmpeg 导出）
    └── web/                     # @drama-mesh/web：React 19 + Vite 7 + Tailwind CSS 4 + Zustand
        └── src/
            ├── lib/             # REST 客户端（含 PIN 感知媒体 URL）、WS 客户端、身份持久化、UI 工具
            ├── store/           # Zustand 全局状态与 WS 增量同步
            └── components/      # 项目大厅、剧本工坊、资产定妆库、分镜导演台、时间轴剪辑等
```

**技术栈**

- **前端**：React 19、TypeScript、Vite 7、Tailwind CSS 4、Zustand、lucide-react
- **后端**：Node.js 23+、Express 5、ws、node:sqlite（WAL 模式）、Zod、@resvg/resvg-js、FFmpeg
- **协作协议**：REST + WebSocket（`/ws`），版本号递增 + 断线重连快照补拉

更多数据模型、REST API 与 WebSocket 协议细节见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 测试与校验

```bash
# 全仓类型检查（shared + server + web）
pnpm typecheck

# 后端 Vitest 集成测试（REST CRUD、双 WebSocket 协作与软锁、FFmpeg 导出）
pnpm test

# 生产构建
pnpm build
```

---

## 常见问题

- **局域网其他设备打不开？** 请确认设备与主机在同一 Wi-Fi / 局域网，系统防火墙放行 `3456` 端口；页面顶栏「局域网协作」中会显示自动探测到的首选地址与二维码。
- **没有 FFmpeg 能做什么？** 仍可完成剧本、资产、分镜、批注、时间轴预演与 SRT / CSV / HTML 导出；MP4 合成与运镜视频生成需安装 FFmpeg 后使用。
- **开启 PIN 后图片或视频不显示？** 请先通过页面 PIN 弹窗解锁房间，本设备会自动保存 PIN，之后所有接口与媒体请求都会自动携带鉴权参数。
- **如何重置示例数据？** 停止服务后删除数据目录（默认 `data/`），再次启动会自动重新生成示例项目《霓虹回响》。
