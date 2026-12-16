# DramaMesh — Web 端短剧制作与局域网多人实时协作平台架构设计

## 1. 产品定位与核心差异化

**DramaMesh（剧网工坊）** 是一个面向 2–10 人短剧/漫剧创作小团队的 **Web 端一站式短剧制作平台**，核心差异化在于**零配置局域网（LAN）多人实时协作**：

- **主机一键开房，局域网零安装加入**：一台主机启动服务监听 `0.0.0.0:3456`，自动探测局域网 IPv4 地址、生成离线 SVG 二维码与可选房间 PIN 码；同一 Wi-Fi / 局域网内的编剧、导演、美术、分镜师、后期打开浏览器扫码或输地址即可实时协作。
- **角色分工 + 实时在线态（Presence）+ 实体软锁（Soft Lock）**：
  - 支持 5 类剧组角色：`director`（导演）、`writer`（编剧）、`artist`（美术/资产）、`storyboard`（分镜师）、`editor`（剪辑/后期）。
  - 实时广播每位协作者当前所在模块、集数、正在编辑的镜头/场景/资产，并在卡片和编辑器上展示彩色头像徽章与软锁提示，避免多人同时覆盖同一镜头或剧本场次。
- **全链路短剧生产闭环**：
  1. **项目大厅 & 局域网联机面板**（9:16 竖屏短剧 / 16:9 横屏 / 3:4 漫剧，内置高质量预置示例项目《霓虹回响：第01集·雨夜契约》）。
  2. **剧本工坊（Script Studio）**：分集管理、结构化场次编辑器（场景头、画面动作、角色对白、情绪标签、黄金3秒钩子/爽点反转标记）、AI 一键剧本拆解并自动生成资产+分镜。
  3. **资产定妆库（Asset & Consistency Bible）**：角色（含多套衣橱造型 Wardrobe、音色配置、一致性 Seed）、场景、道具统一建档；支持本地上传参考图或生成定妆视觉卡，在分镜中通过 `@资产` 绑定自动拼装一致性提示词。
  4. **分镜导演台（Storyboard & Director Workbench）**：支持**九宫格视图 / 导演分镜表 / 多人分工看板**三视图切换，拖拽重排镜头，镜头详情抽屉支持景别/运镜/时长/转场、首尾关键帧上传或生成、镜头运动视频生成、角色配音生成、认领分工与审片状态流转（`draft` → `in_progress` → `review` → `revision` → `approved`）。
  5. **画内审片打点批注（Pin-on-Frame Review）**：点击分镜画面任意位置打编号批注点，支持多人实时同步批注、标记已解决、筛选未解决批注。
  6. **时间轴剪辑 & FFmpeg 真实成片导出（Timeline NLE & Export）**：视频轨 V1 + 配音轨 A1 + BGM 轨 A2 + 字幕轨 T1 多轨时间轴，9:16/16:9 实时预演监视器，一键调用后端 `ffmpeg` 合成真实 H.264/AAC `.mp4` 成片（通过 WebSocket 实时广播渲染进度给局域网所有成员），并支持导出 `.srt` 字幕、`.csv` 分镜表、可打印可视化分镜 HTML。
  7. **双引擎 AI 适配层（离线零配置引擎 + 真实 API 可插拔）**：默认内置 **Local Studio Engine**（无需任何 API Key 即可跑通剧本智能拆解、高质感 SVG→PNG 电影构图分镜帧与资产卡渲染、FFmpeg 运镜视频生成、macOS `say` / WAV 语音合成），同时完整支持配置 OpenAI 兼容 LLM（DeepSeek / Qwen / OpenAI / Ollama）、生图 API、生视频 API 与 TTS API。

---

## 2. Monorepo 目录结构

```text
drama-mesh/
├── package.json                 # pnpm workspace root scripts (dev, build, start, test, typecheck)
├── pnpm-workspace.yaml          # packages: ['packages/*', 'apps/*']
├── tsconfig.base.json
├── docs/
│   └── ARCHITECTURE.md
├── packages/
│   └── shared/                  # @drama-mesh/shared
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── types.ts         # 全量领域模型与 DTO 类型
│           ├── schemas.ts       # Zod 请求校验 Schema
│           ├── ws-protocol.ts   # WebSocket 双向消息协议与常量
│           └── prompt-compiler.ts # 角色/场景/道具一致性提示词编译器
├── apps/
│   ├── server/                  # @drama-mesh/server (Node 23 + Express + ws + node:sqlite + ffmpeg)
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts
│   │   └── src/
│   │       ├── index.ts         # CLI/入口，监听 0.0.0.0:3456，静态托管 apps/web/dist
│   │       ├── app.ts           # createApp() 工厂（便于测试与生产复用）
│   │       ├── db/
│   │       │   ├── sqlite.ts    # node:sqlite 薄类型封装（WAL 模式）
│   │       │   ├── schema.ts    # SQLite 建表与迁移
│   │       │   ├── store.ts     # 全量 CRUD、版本号递增与事务操作
│   │       │   └── seed.ts      # 预置示例剧集《霓虹回响》初始化（含真实生成首帧图）
│   │       ├── collab/
│   │       │   ├── hub.ts       # WebSocket 局域网房间、Presence、Soft Lock、广播、聊天
│   │       │   └── network.ts   # LAN IPv4 自动探测、离线 SVG QRCode、可选房间 PIN 鉴权
│   │       ├── engines/
│   │       │   ├── ai-provider.ts      # Provider 配置读写与连接测试
│   │       │   ├── script-engine.ts    # 剧本拆解/润色（Local Engine + OpenAI Compatible）
│   │       │   ├── visual-renderer.ts  # 电影分镜帧/资产定妆卡 SVG→PNG 渲染器 + Image API
│   │       │   ├── audio-engine.ts     # macOS say / 纯 Node WAV / OpenAI TTS 配音引擎
│   │       │   └── ffmpeg-pipeline.ts  # 镜头运镜 MP4 生成 + 整集多轨拼接/字幕合成 + 进度回调
│   │       ├── routes/
│   │       │   ├── network.ts
│   │       │   ├── projects.ts
│   │       │   ├── episodes.ts
│   │       │   ├── assets.ts
│   │       │   ├── shots.ts
│   │       │   ├── media.ts            # 上传 + HTTP 206 Range 流式读取
│   │       │   ├── ai.ts
│   │       │   ├── export.ts           # MP4 / SRT / CSV / Storyboard HTML
│   │       │   └── settings.ts
│   │       └── __tests__/
│   │           ├── api-and-db.test.ts
│   │           ├── lan-collab-ws.test.ts
│   │           └── ffmpeg-export.test.ts
│   └── web/                     # @drama-mesh/web (React 19 + Vite + TypeScript + Tailwind + Zustand)
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts       # 开发代理 /api, /media, /ws 到 server:3456
│       ├── index.html
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── index.css        # 专业暗色影视工业风主题与排版
│           ├── lib/
│           │   ├── api.ts       # 类型安全 REST 客户端（自动附带 actor 头与可选 PIN）
│           │   ├── ws-client.ts # 自动重连 WebSocket 客户端 + 心跳延迟测算
│           │   └── identity.ts  # 本机协作者身份持久化（昵称、角色、颜色、clientId）
│           ├── store/
│           │   └── useStudioStore.ts # Zustand 全局状态 + WS 事件增量同步
│           └── components/
│               ├── TopBar.tsx            # 项目切换、模块导航、在线成员头像列、LAN 联机按钮、聊天开关
│               ├── LanCollabModal.tsx    # 局域网地址、二维码、房间 PIN、成员延迟与角色身份切换
│               ├── ProjectHall.tsx       # 项目大厅（新建/打开/删除项目，画幅与风格选择）
│               ├── ScriptStudio.tsx      # 剧本工坊（分集、场次编辑、爽点标注、AI 拆解弹窗、软锁）
│               ├── AssetBible.tsx        # 资产定妆库（角色/衣橱/场景/道具、上传、一键定妆渲染）
│               ├── StoryboardDesk.tsx    # 分镜导演台（九宫格/导演表/分工看板 + 拖拽排序）
│               ├── ShotInspector.tsx     # 镜头抽屉（景别运镜、@资产绑定、首尾帧/视频/配音生成）
│               ├── FrameAnnotator.tsx    # 画内审片打点批注组件（点击打点、编号高亮、解决切换）
│               ├── TimelineStudio.tsx    # 多轨时间轴 + 实时监视器 + FFmpeg 成片/SRT/HTML 导出
│               ├── CollabDrawer.tsx      # 局域网实时动态流 + 剧组即时聊天（支持跳转镜头）
│               └── SettingsModal.tsx     # AI Provider 配置与连接测试
```

---

## 3. 核心数据模型（packages/shared/src/types.ts）

所有 ID 采用短 UUID/nanoid 字符串；所有时间字段为 ISO-8601 字符串。

- **StudioRole**: `'director' | 'writer' | 'artist' | 'storyboard' | 'editor'`
- **AspectRatio**: `'9:16' | '16:9' | '3:4'`
- **ShotStatus**: `'draft' | 'in_progress' | 'review' | 'revision' | 'approved'`
- **AssetType**: `'character' | 'scene' | 'prop'`
- **ShotSize**: `'ECU' | 'CU' | 'MS' | 'WS' | 'EWS' | 'OTS' | 'POV'`
- **CameraMove**: `'static' | 'push_in' | 'pull_out' | 'pan_left' | 'pan_right' | 'track' | 'tilt_up'`
- **Project**: `{ id, title, logline, genre, visualStyle, aspectRatio, revision, createdAt, updatedAt }`
- **Episode**: `{ id, projectId, episodeNumber, title, synopsis, orderIndex, bgmVolume, createdAt, updatedAt }`
- **ScriptScene**: `{ id, episodeId, orderIndex, heading, location, timeOfDay, action, dialogueLines: DialogueLine[], hookTag?: string, notes, updatedBy, updatedAt }`
  - `DialogueLine`: `{ id, speaker, emotion, text }`
- **Asset**: `{ id, projectId, type, name, summary, appearancePrompt, consistencySeed, voiceProfile, referenceImageUrl, wardrobes: WardrobeItem[], tags: string[], updatedBy, updatedAt }`
  - `WardrobeItem`: `{ id, name, description, imageUrl? }`
- **Shot**: `{ id, episodeId, sceneId?, orderIndex, title, shotSize, cameraMove, durationSec, transition, visualPrompt, negativePrompt, dialogue, speakerAssetId?, emotion, boundAssetIds: string[], startFrameUrl?, endFrameUrl?, videoUrl?, audioUrl?, status, assigneeName?, assigneeRole?, version, updatedBy, updatedAt }`
- **ReviewPin**: `{ id, shotId, frameTarget: 'start' | 'end', xPercent, yPercent, authorName, authorRole, authorColor, content, resolved, createdAt, updatedAt }`
- **ActivityLog**: `{ id, projectId, actorName, actorRole, actorColor, actionType, summary, entityType?, entityId?, createdAt }`
- **ChatMessage**: `{ id, projectId, actorName, actorRole, actorColor, content, shotRefId?, createdAt }`
- **PeerPresence**: `{ clientId, projectId, name, role, color, activeTab, activeEpisodeId?, activeEntityType?, activeEntityId?, ip, joinedAt, lastSeenAt }`
- **EntityLock**: `{ entityType: 'scene' | 'shot' | 'asset', entityId, clientId, holderName, holderRole, holderColor, acquiredAt, expiresAt }`
- **RenderJob**: `{ id, projectId, episodeId, type: 'episode_mp4' | 'shot_video', status: 'queued' | 'running' | 'completed' | 'failed', progress: number, stage: string, outputUrl?: string, error?: string, createdAt, updatedAt }`
- **ProviderSettings**:
  - `mode: 'local_studio' | 'hybrid'`
  - `llm`: `{ enabled, baseUrl, apiKey, model }`
  - `image`: `{ enabled, baseUrl, apiKey, model }`
  - `video`: `{ enabled, baseUrl, apiKey, model }`
  - `tts`: `{ enabled, baseUrl, apiKey, model, defaultVoice }`

---

## 4. REST API 契约

所有请求可选携带 `x-actor-name`、`x-actor-role`、`x-actor-color`、`x-client-id`（用于记录协作日志与广播排除/归属）以及在启用房间 PIN 时携带 `x-room-pin`。

| 分类 | 方法与路径 | 说明 |
| --- | --- | --- |
| 健康与局域网 | `GET /api/health` | 返回 `{ ok: true, version, ffmpegAvailable }` |
| 局域网信息 | `GET /api/network/info` | 返回 `{ port, hostname, addresses, preferredUrl, qrSvgDataUrl, roomPinEnabled, connectedClients }` |
| 房间 PIN | `POST /api/network/pin` / `POST /api/network/verify-pin` | 设置/关闭 PIN 或校验 PIN |
| 项目 | `GET /api/projects` / `POST /api/projects` | 列表（含集数、镜头数摘要）与创建 |
| 项目详情 | `GET /api/projects/:projectId` | 返回完整水合包 `{ project, episodes, scenes, assets, shots, pins, activities, chatMessages }` |
| 项目更新/删除 | `PATCH /api/projects/:projectId` / `DELETE /api/projects/:projectId` | 修改项目信息或删除 |
| 分集 | `POST /api/projects/:projectId/episodes` / `PATCH /api/episodes/:episodeId` / `DELETE /api/episodes/:episodeId` | 增删改分集 |
| 剧本场次 | `POST /api/episodes/:episodeId/scenes` / `PATCH /api/scenes/:sceneId` / `DELETE /api/scenes/:sceneId` / `POST /api/episodes/:episodeId/scenes/reorder` | 结构化剧本场次 CRUD 与重排 |
| 资产库 | `POST /api/projects/:projectId/assets` / `PATCH /api/assets/:assetId` / `DELETE /api/assets/:assetId` / `POST /api/assets/:assetId/generate-image` | 角色/场景/道具 CRUD 与定妆卡渲染 |
| 分镜 | `POST /api/episodes/:episodeId/shots` / `PATCH /api/shots/:shotId` / `DELETE /api/shots/:shotId` / `POST /api/episodes/:episodeId/shots/reorder` / `POST /api/shots/:shotId/claim` | 分镜 CRUD、拖拽排序、成员认领 |
| 镜头媒体生成 | `POST /api/shots/:shotId/generate-frame` / `POST /api/shots/:shotId/generate-video` / `POST /api/shots/:shotId/generate-audio` | 生成首/尾关键帧 PNG、运镜 MP4、配音 WAV/MP3 |
| 画内审片批注 | `POST /api/shots/:shotId/pins` / `PATCH /api/pins/:pinId` / `DELETE /api/pins/:pinId` | 打点、解决/重开、删除 |
| AI 剧本引擎 | `POST /api/projects/:projectId/ai/breakdown` / `POST /api/projects/:projectId/ai/polish-script` | 文本拆解为场次+资产+分镜；爽点台词润色 |
| 媒体上传与流式 | `POST /api/upload` / `GET /media/:filename` | multipart 上传与 HTTP 206 Range 流式读取 |
| 导出与渲染 | `POST /api/episodes/:episodeId/export/mp4` / `GET /api/jobs/:jobId` / `GET /api/episodes/:episodeId/export/srt` / `GET /api/episodes/:episodeId/export/shotlist` / `GET /api/episodes/:episodeId/export/storyboard-html` | FFmpeg 成片合成、任务轮询、SRT/CSV/HTML 导出 |
| AI 设置 | `GET /api/settings/providers` / `PUT /api/settings/providers` / `POST /api/settings/providers/test` | 读写与测试 AI 引擎配置（对外脱敏掩码 API Key） |

---

## 5. WebSocket 局域网协作协议（`/ws`）

连接地址：`ws://<host>:<port>/ws?projectId=<id>&pin=<optionalPin>`

### Client → Server
- `{ type: 'presence:join', payload: { clientId, projectId, name, role, color, activeTab, activeEpisodeId } }`
- `{ type: 'presence:update', payload: { activeTab, activeEpisodeId, activeEntityType?, activeEntityId? } }`
- `{ type: 'lock:acquire', payload: { entityType, entityId } }`
- `{ type: 'lock:release', payload: { entityType, entityId } }`
- `{ type: 'chat:send', payload: { content, shotRefId? } }`
- `{ type: 'sync:ping', payload: { ts } }`

### Server → Client
- `{ type: 'presence:state', payload: { peers, locks, serverRevision } }`
- `{ type: 'lock:result', payload: { ok, entityType, entityId, holder? } }`
- `{ type: 'project:event', payload: { revision, eventType, actor, payload, timestamp } }`
  - `eventType` 覆盖：`project:updated`, `episode:created|updated|deleted`, `scene:created|updated|deleted|reordered`, `asset:created|updated|deleted`, `shot:created|updated|deleted|reordered`, `pin:created|updated|deleted`, `breakdown:applied`, `activity:created`
- `{ type: 'chat:message', payload: { message } }`
- `{ type: 'render:progress', payload: { job } }`
- `{ type: 'sync:pong', payload: { ts, serverTs } }`

### 软锁与防冲突策略
- 编辑剧本场次、镜头或资产前客户端请求 `lock:acquire`；锁有效期 30 秒并在活跃编辑时续期，断开连接立即自动释放该 client 持有的全部锁。
- 若目标已被其他成员锁定，`lock:result` 返回 `ok: false` 与持有者信息，前端在卡片与编辑器顶部展示醒目提示（如「美术·阿林 正在编辑此镜头」），防止无意识覆盖；同时允许导演角色强制接管或等待释放。
- 每次项目变更使 `project.revision` 单调递增；客户端断线重连后比对 `serverRevision`，如落后则自动拉取最新快照，保证局域网弱网断线恢复零丢数据。

---

## 6. 技术约束与验收标准

- **运行环境**：Node.js 23+ (`node:sqlite` WAL 模式，零原生 C++ 编译依赖)，`pnpm` workspace，系统已安装 `ffmpeg 7.1+`。
- **单命令启动与生产构建**：
  - `pnpm dev`：同时启动后端（`0.0.0.0:3456`）与 Vite 前端（`0.0.0.0:5173`，代理 `/api`、`/media`、`/ws`）。
  - `pnpm build && pnpm start`：生产模式下仅需一个端口（默认 `0.0.0.0:3456`）同时托管构建好的前端静态资源与 API/WS，局域网内任何设备访问 `http://<LAN-IP>:3456` 即可即开即用！
- **必须通过的验收项**：
  1. `pnpm typecheck` 全仓零错误。
  2. `pnpm test` 后端 Vitest 集成测试全绿（含 REST CRUD、SQLite 持久化、局域网双 WebSocket 并发同步与软锁互斥、真实 FFmpeg 视频渲染与 MP4 导出校验）。
  3. `pnpm build` 生产构建全绿。
  4. 双浏览器客户端并发实测：两个独立身份加入同一局域网项目，实时看到彼此在线状态、角色与所在位置，A 编辑分镜/打画内审片批注/拖拽排序/发剧组聊天，B 页面实时无刷新同步，并成功导出可播放的 `.mp4` 成片与 `.srt` 字幕。
