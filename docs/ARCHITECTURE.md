# DramaMesh — Web 全链路 AI 短剧制作与局域网多人实时协作平台架构设计

> 本文档同步至 Wave 5 最新实现：大纲工坊、剧本工坊、资产 5 视角多视图、2D 开场站位、15 道质量门、AI 剧组指挥台、对标拉片拆解、Dry-run 预览与断点续跑、Take 多版本历史、外部投产包、Media GC 与 Schema v3。

---

## 1. 产品定位与核心差异化

**DramaMesh（剧网工坊）** 是面向 2–10 人短剧 / 漫剧创作小团队的开源 Web 端一站式制作平台，核心差异化在于**零配置局域网（LAN）多人实时协作**与**全链路工业化生产闭环**：

- **主机一键开房，局域网零安装加入**：一台主机启动服务监听 `0.0.0.0:3456`，自动探测局域网 IPv4 地址（过滤虚拟网卡）、生成离线 SVG 二维码与可选房间 PIN 码；同一 Wi-Fi 内的编剧、导演、美术、分镜师、剪辑打开浏览器扫码或输地址即可实时协作。
- **角色分工 + 实时在线态（Presence）+ 服务端软锁（Soft Lock）**：
  - 5 类剧组角色：`director`（导演）、`writer`（编剧）、`artist`（美术）、`storyboard`（分镜师）、`editor`（剪辑后期）。
  - 实时广播成员所在模块、集数与正在查看 / 编辑的对象；编辑场次、资产、镜头时申请 30 秒可续期软锁，其他成员的 `PATCH` / `DELETE` 请求会被服务端直接以 `423 ENTITY_LOCKED` 拦截，导演可显式强制接管。
- **5 步引导流水线**：项目大厅路线图 → 顶部步骤进度条 → 智能「下一步指南」（按项目状态推导行动），新人 1 分钟上手。
- **工业级一致性与防穿帮**：
  - 资产 5 视角多视图锚点（`front_anchor` / `closeup` / `side_90` / `back` / `detail`），主锚点变更后衍生视图自动标 `stale`；
  - 跨镜连戏锁定词 `lockPhrase` 与 `@资产` 绑定、衣橱造型、音色配置、一致性 Seed；
  - 2D 可拖拽俯视开场站位画布（Scene Staging），自动生成中文调度描述；
  - 上一镜视频抽尾帧作为下一镜首帧。
- **确定性 15 道质量门**：离线可复现的规则体检、0–100 健康分与 6 类结构性问题一键修复。
- **AI 剧组指挥台**：编剧 / 美术总监 / 分镜导演 / 质检审核四岗 Agent 协同规划（LLM 或离线确定性规划器），生成可审阅操作清单并一键应用；设置中可自定义 5 类 Agent System Prompt（含大纲架构师）。
- **对标爆款拉片拆解**：FFmpeg 场景切镜检测、节奏分布、逐镜色带时间轴与本集节奏差距诊断。
- **预算与版本控制**：动静提示词分离、批量生成 Dry-run 预览确认单、失败项断点续跑、每个媒体维度的 Take 多版本历史。
- **真实 FFmpeg 成片管线与外部投产包**：`720p` / `1080p`、25 / 30fps、单镜入出点裁切、`xfade` 转场、BGM 侧链闪避、字幕烧录、`-16 LUFS` 响度统一；导出 Markdown / JSON 投产包、SRT、CSV 分镜表、可打印分镜板 HTML。

---

## 2. Monorepo 目录结构

```text
drama-mesh/
├── package.json                 # pnpm workspace 根脚本：dev / build / start / test / typecheck
├── pnpm-workspace.yaml          # packages: ['packages/*', 'apps/*']
├── tsconfig.base.json
├── README.md                    # 中文主文档
├── README.en.md                 # English README
├── LICENSE                      # MIT + NO CLAUDE License (MITNC-1.0)
├── docs/
│   └── ARCHITECTURE.md          # 本文档
├── packages/
│   └── shared/                  # @drama-mesh/shared
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── types.ts         # 全量领域模型、枚举、Provider 预设、质量门/剧组/拉片 DTO
│           ├── schemas.ts       # Zod 请求校验 Schema
│           ├── ws-protocol.ts   # WebSocket 双向消息协议与常量
│           ├── prompt-compiler.ts # 角色/场景/道具一致性提示词与分镜提示词编译
│           └── __tests__/shared.test.ts
├── apps/
│   ├── server/                  # @drama-mesh/server（Node 23 + Express 5 + ws + node:sqlite + FFmpeg）
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts
│   │   └── src/
│   │       ├── index.ts         # 服务入口：读取 PORT / HOST，打印本机与局域网地址、FFmpeg、PIN、数据目录
│   │       ├── app.ts           # createApp() 工厂：DB 迁移、种子、路由、WS、静态托管、优雅关闭
│   │       ├── db/
│   │       │   ├── sqlite.ts    # node:sqlite 薄封装（WAL 模式）
│   │       │   ├── schema.ts    # Schema v3 建表与增量迁移（含旧 render_jobs 外键重建）
│   │       │   ├── store.ts     # 全量 CRUD、项目 revision 递增、事务、Provider 设置存储
│   │       │   └── seed.ts      # 预置示例项目《霓虹回响：第01集·雨夜契约》
│   │       ├── collab/
│   │       │   ├── hub.ts       # WebSocket 房间、Presence、软锁、聊天、项目事件广播、渲染进度
│   │       │   └── network.ts   # LAN IPv4 探测（过滤虚拟网卡与排序）、离线 SVG QRCode
│   │       ├── lib/
│   │       │   ├── common.ts    # Actor 解析、ID/时间工具
│   │       │   └── media.ts     # 扩展名白名单、魔数校验、MIME、MediaStore 与孤儿文件清理
│   │       ├── engines/
│   │       │   ├── ai-provider.ts        # 端点配置校验、本地回环地址防护、LLM/Image/Video/TTS 调用与轮询
│   │       │   ├── outline-engine.ts     # 大纲五件套生成与分集剧本生成（LLM / 离线）
│   │       │   ├── script-engine.ts      # 剧本拆解、爽点台词润色、场次/资产/分镜生成
│   │       │   ├── visual-renderer.ts    # SVG→PNG 电影分镜帧、资产定妆卡、标题卡（6 种视觉风格）
│   │       │   ├── audio-engine.ts       # 远程 TTS → macOS say → 纯 Node 合成 WAV 回退链
│   │       │   ├── ffmpeg-pipeline.ts    # 探测/转码/运镜视频/尾帧抽取/整集成片（转场/BGM/字幕/响度）
│   │       │   ├── quality-gate.ts       # 15 条确定性规则与一键修复引擎
│   │       │   ├── agent-crew.ts         # AI 剧组多 Agent 规划与操作应用（含离线确定性规划器）
│   │       │   └── benchmark-analyzer.ts # 对标视频场景切镜分析与节奏对标
│   │       ├── routes/
│   │       │   ├── context.ts   # RouteContext、RoomPinState、PIN 门禁、软锁中间件、LAN Origin、错误处理
│   │       │   ├── projects.ts  # 项目 / 分集 / 场次 CRUD 与重排
│   │       │   ├── assets.ts    # 资产 CRUD 与定妆卡生成
│   │       │   ├── shots.ts     # 镜头 CRUD、认领、帧/视频/配音生成、尾帧抽取、Take、批量与 Dry-run
│   │       │   ├── ai.ts        # 拆解、润色、大纲、分集剧本、质量门、多视图、资产批量生成/预览
│   │       │   ├── crew.ts      # AI 剧组 run/apply 与对标拉片分析（multipart 上传）
│   │       │   ├── pins.ts      # 画内审片批注 CRUD
│   │       │   ├── exports.ts   # MP4 任务、重试、SRT、CSV/JSON 分镜表、投产包、可打印 HTML
│   │       │   ├── media.ts     # /api/upload 流式上传与 /media/:filename（Range 流式读取）
│   │       │   ├── settings.ts  # Provider 设置读写、连接测试、一键预设
│   │       │   ├── system.ts    # 健康检查、局域网信息、PIN 设置/校验（429 限流）、Media GC
│   │       │   └── events.ts    # 项目事件 → 协作动态活动流描述与发布辅助
│   │       ├── services/
│   │       │   ├── export-manager.ts  # 导出与批量任务调度、进度广播、失败断点续跑
│   │       │   ├── frame-service.ts   # 镜头首尾帧/资产卡/视频生成编排与参考图收集
│   │       │   └── production-pack.ts # 外部投产包（Markdown / JSON）构建
│   │       └── __tests__/
│   │           ├── helpers.ts
│   │           ├── api-and-db.test.ts
│   │           ├── lan-collab-ws.test.ts
│   │           ├── ffmpeg-export.test.ts
│   │           ├── story-qc.test.ts
│   │           └── crew-benchmark.test.ts
│   └── web/                     # @drama-mesh/web（React 19 + Vite 7 + Tailwind CSS 4 + Zustand）
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts       # 开发代理 /api、/media、/ws → server:3456；host 0.0.0.0
│       ├── index.html
│       └── src/
│           ├── main.tsx
│           ├── App.tsx          # 模块切换、弹窗/抽屉编排、WorkflowGuideBar
│           ├── index.css        # 暗色影视工业风主题
│           ├── lib/
│           │   ├── api.ts           # REST 客户端（actor 头、PIN 感知媒体 URL）
│           │   ├── api-preprod.ts   # 大纲/剧本/质量门/多视图/批量预览与重试 API
│           │   ├── api-director.ts  # 抽尾帧/批量 Dry-run/投产包 URL 等
│           │   ├── api-crew.ts      # AI 剧组 run/apply 与拉片分析
│           │   ├── ws-client.ts     # 自动重连 WebSocket 客户端与心跳
│           │   ├── identity.ts      # 本机身份持久化（昵称、角色、颜色、clientId）
│           │   ├── playheadStore.ts # 时间轴播放头状态
│           │   └── ui.ts            # UI 工具函数
│           ├── store/
│           │   └── useStudioStore.ts # Zustand 全局状态 + WS 事件增量同步
│           └── components/
│               ├── TopBar.tsx              # 步骤进度条、指标、在线成员、AI 剧组/拉片/设置/协作入口
│               ├── WorkflowGuideBar.tsx    # 智能下一步指南（STEP n/4，可折叠）
│               ├── ProjectHall.tsx         # 5 步路线图、项目列表、新建/删除、示例项目
│               ├── ProjectEditModal.tsx    # 项目编辑
│               ├── ScriptStudio.tsx        # 分集、场次编辑、AI 拆解/润色、站位/大纲入口
│               ├── OutlineWorkshopModal.tsx# 大纲五件套工坊
│               ├── StagingCanvasModal.tsx  # 2D 俯视开场站位画布
│               ├── AssetBible.tsx          # 资产定妆库、5 视角多视图、衣橱、lockPhrase
│               ├── StoryboardDesk.tsx      # 4 视图（九宫格/无限画布/导演表/分工看板）
│               ├── InfiniteCanvasView.tsx  # 无限画布（平移缩放、场次/GROUP 分组、节点拖拽）
│               ├── ShotInspector.tsx       # 镜头抽屉（提示词、媒体、Take、绑定、审片、抽尾帧）
│               ├── FrameAnnotator.tsx      # 画内打点批注
│               ├── QualityGateDrawer.tsx   # 15 道质量门体检与一键修复
│               ├── BatchDryRunModal.tsx    # 批量生成 Dry-run 确认单
│               ├── AgentCrewDrawer.tsx     # AI 剧组指挥台
│               ├── BenchmarkModal.tsx      # 对标爆款拉片拆解
│               ├── TimelineStudio.tsx      # 多轨时间轴、预览监视器、成片与投产包导出
│               ├── CollabDrawer.tsx        # 实时动态流 + 剧组聊天
│               ├── LanCollabModal.tsx      # 局域网地址、二维码、PIN、角色身份
│               ├── PinGateModal.tsx        # 房间 PIN 验证
│               ├── LockConflictModal.tsx   # 软锁冲突与强制接管提示
│               ├── SettingsModal.tsx       # 模式切换、6 平台预设、连接测试、Agent Prompt
│               └── ToastContainer.tsx      # 全局提示
```

---

## 3. 数据模型（SQLite Schema v3）

SQLite 位于 `<数据目录>/dramamesh.sqlite`（WAL 模式，`node:sqlite`），所有主键为短 ID 字符串，时间字段为 ISO-8601；外键使用 `ON DELETE CASCADE` 保持项目水合包一致性。`PRAGMA user_version = 3`。`migrate()` 会自动对旧库补齐新增列，并重建带旧 `episode_id` 外键的遗留 `render_jobs` 表。

### 3.1 表结构

| 表 | 关键列 | 说明 |
| --- | --- | --- |
| `meta` | `key`, `value` | 元信息 |
| `app_settings` | `key`, `value`, `updated_at` | 存储 `providers`（Provider 设置与 Agent Prompt）、`room_pin` 等 |
| `projects` | `id`, `title`, `logline`, `genre`, `visual_style`, `aspect_ratio`, `outline`, `revision`, `created_at`, `updated_at` | `outline` 为 JSON `ProjectOutline`（Wave 4 新增）；`revision` 随每次变更递增 |
| `episodes` | `id`, `project_id`, `episode_number`, `title`, `synopsis`, `order_index`, `bgm_volume`, `bgm_url`, `bgm_name`, `created_at`, `updated_at` | `bgm_url` / `bgm_name` 为 Wave 4 新增 |
| `scenes` | `id`, `episode_id`, `order_index`, `heading`, `location`, `time_of_day`, `action`, `dialogue_lines`, `hook_tag`, `staging`, `notes`, `updated_by`, `updated_at` | `dialogue_lines` 为 JSON `DialogueLine[]`；`staging` 为 JSON `SceneStaging`（2D 站位，Wave 4 新增） |
| `assets` | `id`, `project_id`, `type`, `name`, `summary`, `appearance_prompt`, `consistency_seed`, `voice_profile`, `reference_image_url`, `lock_phrase`, `reference_views`, `lighting_variants`, `wardrobes`, `tags`, `updated_by`, `updated_at` | `lock_phrase`（Wave 4）、`reference_views`（5 视角多视图 JSON）、`lighting_variants`、`wardrobes`（JSON `WardrobeItem[]`） |
| `shots` | `id`, `episode_id`, `scene_id`, `order_index`, `title`, `shot_size`, `camera_move`, `duration_sec`, `transition`, `visual_prompt`, `negative_prompt`, `dialogue`, `speaker_asset_id`, `emotion`, `wardrobe_id`, `motion_prompt`, `group_id`, `trim_start_sec`, `trim_end_sec`, `canvas_x`, `canvas_y`, `bound_asset_ids`, `media_history`, `start_frame_url`, `end_frame_url`, `video_url`, `audio_url`, `status`, `assignee_name`, `assignee_role`, `version`, `updated_by`, `updated_at` | Wave 4/5 新增：`wardrobe_id`、`media_history`（Take 历史 JSON）、`motion_prompt`（动态提示词分离）、`group_id`（`GROUP-*` 合生分组）、`trim_start_sec` / `trim_end_sec`（入出点裁切）、`canvas_x` / `canvas_y`（无限画布坐标） |
| `pins` | `id`, `shot_id`, `frame_target`, `x_percent`, `y_percent`, `author_name`, `author_role`, `author_color`, `content`, `resolved`, `created_at`, `updated_at` | 画内审片批注（首帧 / 尾帧百分比坐标） |
| `activities` | `id`, `project_id`, `actor_name`, `actor_role`, `actor_color`, `action_type`, `summary`, `entity_type`, `entity_id`, `created_at` | 协作动态流 |
| `chat_messages` | `id`, `project_id`, `actor_name`, `actor_role`, `actor_color`, `content`, `shot_ref_id`, `created_at` | 剧组聊天（可引用镜头） |
| `render_jobs` | `id`, `project_id`, `episode_id`, `shot_id`, `type`, `status`, `progress`, `stage`, `total_items`, `completed_items`, `output_url`, `error`, `failed_item_ids`, `created_at`, `updated_at` | `episode_id` 不再强制外键（支持项目级 `batch_assets` 任务）；`failed_item_ids` 支持断点续跑 |

### 3.2 枚举与关键领域对象

- **StudioRole**：`director` | `writer` | `artist` | `storyboard` | `editor`
- **AspectRatio**：`9:16` | `16:9` | `3:4`
- **ShotStatus**：`draft` → `in_progress` → `review` → `revision` → `approved`
- **AssetType**：`character` | `scene` | `prop`
- **ShotSize**：`ECU` | `CU` | `MS` | `WS` | `EWS` | `OTS` | `POV`
- **CameraMove**：`static` | `push_in` | `pull_out` | `pan_left` | `pan_right` | `track` | `tilt_up`
- **TransitionType**：映射到 FFmpeg `xfade`（如 `cut` / `fade` / `dissolve` / 滑动 / 擦除等）
- **ProviderMode**：`local_studio` | `hybrid`
- **RenderJobType**：`shot_video`、`batch_frames`、`batch_videos`、`batch_audio`、`batch_assets`、`episode_mp4`
- **ShotMediaKind**：`start_frame` | `end_frame` | `video` | `audio`（对应 `ShotMediaTake`，Take 历史）
- **ReferenceViewKind**：`front_anchor` | `closeup` | `side_90` | `back` | `detail`
- **Staging**：`SceneStaging { roomLabel?, widthRatio?, heightRatio?, placements: StagingActorPlacement[], blockingText, updatedAt? }`；节点支持 `kind: character|prop|camera`、`x/y` 0–100 百分比、8 向 `facing`、5 种 `posture`（standing / sitting / lying / walking / crouching）与 `anchorNote`
- **ProjectOutline（大纲五件套）**：`characters`（角色小传）、`hookTable`（黄金钩子表）、`episodes`（分集梗概）、`assetHints`（资产提示）、`coreConflict`（核心冲突）
- **QualityCheckReport**：`score`（0–100）、`passed`（无 error）、`errorCount` / `warningCount` / `infoCount`、`issues[]`（含 `ruleCode`、`stage`、`suggestion`、`autoFixable`、`autoFixAction`）
- **BatchDryRunPreview**：`kind`（shots / assets）、`target`、`engineMode`、`providerEnabled`、`model`、`totalCount`、`items[]`（提示词摘要、参考图、模型、是否已有媒体、预估用量）、`estimatedUnits`、`estimatedNote`
- **AgentCrewPlan**：`engine`（`llm` / `local_studio`）、`summary`、`steps[4]`（编剧 → 美术 → 分镜 → 质检，状态 `pending/running/completed/failed`）、`operations[]`（`create_scene` / `update_scene` / `create_asset` / `update_asset` / `create_shot` / `update_shot` / `reorder_shots` / `update_outline`）
- **BenchmarkAnalysisReport**：`durationSec` / `width` / `height` / `fps`、`shotCount`、`avgShotDurationSec`、`opening3sCuts`、`pacingDistribution { fast, medium, slow }`（快 `<2.5s`、中 `2.5–5s`、慢 `>5s`）、`segments[]`（逐镜起止、亮度提示、节奏标签）、`comparison`（本集镜数、平均镜长、`gapNotes`）

### 3.3 质量门 15 条确定性规则

评分公式：`score = clamp(100 - error×12 - warning×4 - info×1, 0, 100)`，`passed = errorCount === 0`。

| 规则码 | 级别 | 阶段 | 自动修复 |
| --- | --- | --- | --- |
| `EP_NO_SCENES` | error | script | — |
| `EP_NO_SHOTS` | error | storyboard | — |
| `EP_MISSING_OPENING_HOOK` | warning | script | — |
| `SCENE_NO_STAGING` | info | script | — |
| `ASSET_MISSING_REF_IMAGE` | error | assets | — |
| `ASSET_STALE_VIEWS` | warning | assets | — |
| `CHAR_MISSING_LOCK_PHRASE` | warning | assets | `fill_lock_phrase_from_appearance` |
| `SHOT_UNBOUND_SPEAKER` | error | storyboard | `bind_speaker_asset` |
| `SHOT_DANGLING_ASSET` | error | storyboard | `remove_dangling_asset_ids` |
| `SHOT_DURATION_PACING` | warning | storyboard | `clamp_shot_duration`（限制 1.5–8 秒） |
| `SHOT_DIALOGUE_DURATION_MISMATCH` | warning | storyboard | `align_duration_to_dialogue`（0.24s/字 + 0.5s 缓冲，25% 容差） |
| `SHOT_EMPTY_VISUAL_PROMPT` | error | storyboard | — |
| `SHOT_MISSING_MOTION_PROMPT` | info | storyboard | `generate_motion_prompt` |
| `SHOT_MISSING_START_FRAME` | warning | storyboard | — |
| `SHOT_MISSING_DIALOGUE_AUDIO` | warning | timeline | — |

---

## 4. 后端核心引擎与服务

| 模块 | 职责 |
| --- | --- |
| `engines/ai-provider.ts` | 校验并归一化外部端点；SSRF 防护：默认阻止访问任意本机回环地址，仅放行 `11434` / `8188` / `7860` 本地模型端口（可设 `DRAMA_MESH_ALLOW_LOCAL_AI=1` 放开）；LLM `/chat/completions`、Image `/images/generations`（并尝试 `/images/edits`）、Video `/video/generations`（支持同步与异步任务轮询，默认轮询路径 `/video/generations/{id}`，`auto/sync/async` 模式）、TTS `/audio/speech`；任何失败回退离线引擎并返回 `fallbackReason` |
| `engines/outline-engine.ts` | 大纲五件套生成（1–120 集）与基于大纲的分集剧本生成；LLM 优先，离线模板兜底 |
| `engines/script-engine.ts` | 剧本拆解为场次 + 资产 + 分镜；爽点台词润色；`@资产` 引用解析；`breakdown:applied` 事件 |
| `engines/visual-renderer.ts` | `@resvg/resvg-js` 本地 SVG→PNG：镜头电影构图帧、角色/场景/道具定妆卡、标题卡；6 种视觉风格主题与确定性布局 |
| `engines/audio-engine.ts` | 配音生成：远程 OpenAI 兼容 TTS → macOS `say` + FFmpeg → 纯 Node 合成 WAV 回退；WAV 校验与时长估算 |
| `engines/ffmpeg-pipeline.ts` | 探测 `ffmpeg` / `ffprobe`；镜头运镜 MP4；尾帧抽取 `extractLastFramePng`；整集成片（裁切、`xfade`、`acrossfade`、BGM `sidechaincompress` 闪避、`amix`、字幕烧录 / 降级、`loudnorm=I=-16:TP=-1.5:LRA=11`、标题卡兜底） |
| `engines/quality-gate.ts` | 运行 15 条规则生成体检报告；按 `ruleCodes` 过滤执行一键修复 |
| `engines/agent-crew.ts` | AI 剧组规划：LLM 四岗串联（编剧 → 美术 → 分镜 → 质检）或离线确定性规划器；`applyAgentCrewOperations` 事务式应用 8 类操作并发布事件 |
| `engines/benchmark-analyzer.ts` | 本地 FFmpeg 场景切镜检测（`select gt(scene,threshold),showinfo`）；节奏分布、逐镜色带与当前集差距诊断 |
| `services/frame-service.ts` | 编排镜头首尾帧 / 视频 / 资产卡生成；收集绑定资产参考图与连戏锁定词；编译镜头提示词（静态 / 动态分离） |
| `services/export-manager.ts` | 管理 `episode_mp4` 与批量任务（`batch_frames` / `batch_videos` / `batch_audio` / `batch_assets` / `shot_video`），广播进度，记录失败项并支持 `retryFailedJob` 断点续跑 |
| `services/production-pack.ts` | 构建 `formatVersion: '1.0'` 外部投产包（Markdown 6 章节手册与 JSON 清单），包含挂图顺序、`GROUP-*` 汇总、配音本与剪辑参数（30fps、`loudnorm=I=-16:TP=-1.5:LRA=11` 等） |

**FFmpeg 成片规格**：`9:16` → 720×1280 / 1080×1920；`16:9` → 1280×720 / 1920×1080；`3:4` → 768×1024 / 1080×1440。支持 `720p` / `1080p`、`25` / `30fps`（默认 1080p / 30fps）。音频溢出策略 `extend`（延长镜头）/ `trim`。

---

## 5. REST API 契约

通用请求头（可选）：`x-actor-name`、`x-actor-role`、`x-actor-color`、`x-client-id`；启用房间 PIN 时携带 `x-room-pin`（或 `?pin=` 查询参数）。软锁强制接管使用 `x-lock-force: 1`（仅导演）。

### 5.1 系统、网络与安全

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/health` | `{ ok: true, version, ffmpegAvailable }`（PIN 豁免） |
| `GET /api/network/info` | `{ port, hostname, addresses, preferredUrl, qrSvgDataUrl, roomPinEnabled, connectedClients }`（PIN 豁免） |
| `POST /api/network/pin` | 设置 4–8 位数字 PIN 或传 `null` 关闭；首次设置仅本机或导演可操作，持久化到 `app_settings` |
| `POST /api/network/verify-pin` | 校验 PIN；同一来源 IP 60 秒失败 12 次后返回 `429 TOO_MANY_ATTEMPTS`（PIN 豁免） |
| `POST /api/system/media/gc` | Media GC：`{ minAgeMs? }`，默认最小保留 5 分钟；返回 `{ removedCount, freedBytes }` |
| `POST /api/upload` | 磁盘流式 multipart 上传（字段 `file`，≤100MB），扩展名白名单 + 魔数校验；返回媒体 URL 与元数据 |
| `GET /media/:filename` | 媒体读取，支持 Range 206 流式播放；`nosniff`，PIN 开启时 `Cache-Control: private, no-store` |

### 5.2 项目、分集与场次

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/projects` | 项目摘要列表（含 `episodeCount`、`shotCount`） |
| `POST /api/projects` | 创建项目（可带大纲），预置第 1 集 |
| `GET /api/projects/:projectId` | 项目完整水合包 `{ project, episodes, scenes, assets, shots, pins, activities, chatMessages }` |
| `PATCH /api/projects/:projectId` | 更新项目信息 |
| `DELETE /api/projects/:projectId` | 删除项目（级联数据 + 尽力清理媒体文件 + 关闭 WS 房间） |
| `POST /api/projects/:projectId/episodes` | 新建分集 |
| `PATCH /api/episodes/:episodeId` / `DELETE /api/episodes/:episodeId` | 更新（含 BGM 信息）/ 删除分集 |
| `POST /api/episodes/:episodeId/scenes` | 新建场次 |
| `PATCH /api/scenes/:sceneId` / `DELETE /api/scenes/:sceneId` | 更新（含 `staging`）/ 删除场次（服务端软锁保护） |
| `POST /api/episodes/:episodeId/scenes/reorder` | 场次重排 |

### 5.3 资产与定妆

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/projects/:projectId/assets` | 新建角色 / 场景 / 道具（支持 `lockPhrase`、`referenceViews`、`wardrobes`、`voiceProfile`、`consistencySeed`） |
| `PATCH /api/assets/:assetId` / `DELETE /api/assets/:assetId` | 更新（主锚点参考图变更时自动标记衍生视图 `stale`）/ 删除（软锁保护） |
| `POST /api/assets/:assetId/generate-image` | 生成资产主定妆卡（远程图像或本地渲染），写入 Take 历史 |
| `POST /api/assets/:assetId/generate-view` | 生成指定 `kind` 的多视图参考图（`front_anchor` / `closeup` / `side_90` / `back` / `detail`），可选 `label` / `prompt` |
| `POST /api/projects/:projectId/assets/batch-generate` | 项目级批量补资产卡（`assetIds?`、`onlyMissing`），返回 202 与 `batch_assets` 任务 |
| `POST /api/projects/:projectId/assets/batch-preview` | 资产批量生成 Dry-run 预览（不调用外部 AI） |

### 5.4 分镜、媒体生成与批量调度

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/episodes/:episodeId/shots` | 新建镜头 |
| `PATCH /api/shots/:shotId` / `DELETE /api/shots/:shotId` | 更新（含静态/动态提示词、`groupId`、`canvasX/Y`、入出点、绑定、Take 选择）/ 删除（软锁保护） |
| `POST /api/episodes/:episodeId/shots/reorder` | 镜头重排 |
| `POST /api/shots/:shotId/claim` | 认领分工（`assigneeName`、`assigneeRole`） |
| `POST /api/shots/:shotId/generate-frame` | 生成首帧或尾帧（`frame: start|end`）；追加 Take 历史，返回 `compiledPrompt`、`engine`、`fallbackReason` |
| `POST /api/shots/:shotId/extract-last-frame` | 从本镜视频抽取尾帧，作为目标镜头 `targetShotId` 的首帧 Take（`engine: extract_last_frame`）；错误：`SHOT_VIDEO_MISSING`、`SHOT_VIDEO_NOT_FOUND`、`TARGET_SHOT_NOT_FOUND`、`TARGET_SHOT_PROJECT_MISMATCH` |
| `POST /api/shots/:shotId/generate-video` | 生成运镜视频（`shot_video` 任务）；缺首帧时自动先生成；无远程视频且无 FFmpeg 返回 `503 FFMPEG_UNAVAILABLE` |
| `POST /api/shots/:shotId/generate-audio` | 生成配音（远程 TTS / `say` / 合成 WAV），返回 WAV/MP3 URL |
| `POST /api/shots/:shotId/takes/select` | 选择指定媒体维度（`start_frame` / `end_frame` / `video` / `audio`）的 Take 版本 |
| `POST /api/episodes/:episodeId/batch-generate` | 批量生成（`target: start_frame|end_frame|video|audio`、`shotIds?`、`onlyMissing`，返回 202 任务） |
| `POST /api/episodes/:episodeId/batch-preview` | 批量生成 Dry-run 预览：逐项提示词摘要、参考图、模型、是否已有媒体、预估用量，不发起外部调用 |

### 5.5 AI 剧本、大纲、质量门与剧组

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/projects/:projectId/ai/breakdown` | 剧本拆解为场次、资产、分镜（`scriptText`、`episodeTitle?`、`episodeNumber?`、`autoCreateAssets`、`autoCreateShots`；可选 `?episodeId=`） |
| `POST /api/projects/:projectId/ai/polish-script` | 爽点台词润色（`text`、`instruction?`） |
| `POST /api/projects/:projectId/ai/generate-outline` | 生成并保存大纲五件套（`sourceText`、`targetEpisodes` 1–120、`genre?`、`visualStyle?`） |
| `POST /api/projects/:projectId/ai/generate-episode-script` | 按大纲生成第 N 集剧本（`episodeNumber`、`customNotes?`、`autoBreakdown?`）；无大纲返回 `OUTLINE_REQUIRED` |
| `GET /api/episodes/:episodeId/quality-check` | 运行 15 道质量门，返回 `QualityCheckReport` |
| `POST /api/episodes/:episodeId/quality-check/auto-fix` | 一键修复（`ruleCodes?`），仅修复 `autoFixable` 问题并返回更新后的报告 |
| `POST /api/projects/:projectId/agent-crew/run` | AI 剧组规划（`instruction`、`episodeId?`、`applyImmediately?`）；返回 `AgentCrewPlan`，可选附带 `applied` |
| `POST /api/projects/:projectId/agent-crew/apply` | 应用审阅后的操作清单（`operations` 1–100 条、`episodeId?`） |
| `POST /api/projects/:projectId/benchmark/analyze` | 对标拉片分析：`multipart/form-data` 上传视频 `file`（≤100MB，视频扩展名白名单 + 魔数校验）；返回 `BenchmarkAnalysisReport` |

### 5.6 画内审片批注

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/shots/:shotId/pins` | 新建打点批注（`frameTarget`、`xPercent`、`yPercent`、`content`） |
| `PATCH /api/pins/:pinId` / `DELETE /api/pins/:pinId` | 更新（解决 / 重开 / 内容）/ 删除批注 |

### 5.7 导出与渲染任务

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/episodes/:episodeId/export/mp4` | 创建整集 MP4 渲染任务（202）。参数：`resolution`（默认 `1080p`）、`fps`（默认 `30`）、`burnSubtitles`（默认 true）、`includeBgm`（默认 true）、`bgmDucking`（默认 true）、`audioOverflow`（默认 `extend`）、`normalizeLoudness`（默认 true） |
| `GET /api/episodes/:episodeId/jobs` | 该集渲染任务列表（附失败条目 ID） |
| `GET /api/jobs/:jobId` | 单个任务详情 |
| `POST /api/jobs/:jobId/retry-failed` | 仅重试失败条目（202；无失败项返回 `400 NO_FAILED_ITEMS`） |
| `GET /api/episodes/:episodeId/export/srt` | 导出 `.srt` 字幕（按镜头时长累加时间码，含说话人前缀） |
| `GET /api/episodes/:episodeId/export/shotlist?format=json\|csv` | 分镜表导出：CSV 含 UTF-8 BOM、公式注入防护、20 列字段与安全文件名 |
| `GET /api/episodes/:episodeId/export/production-pack?format=md\|json` | 外部投产包（Markdown 投产手册 / 结构化 JSON） |
| `GET /api/episodes/:episodeId/export/storyboard-html` | 可打印分镜板 HTML（全部数据 HTML 转义、打印样式、PIN 感知图片 URL） |

### 5.8 设置与预设

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/settings/providers` | 读取运行模式、4 类端点配置（API Key 脱敏掩码）、异步视频配置、Agent Prompt 覆盖 |
| `GET /api/settings/presets` | 返回 9 大平台一键预设（`PROVIDER_PRESETS`） |
| `PUT /api/settings/providers` | 保存设置（全局生效，所有局域网设备共享） |
| `POST /api/settings/providers/test` | 测试指定端点连通性 |

**9 大预设**：`siliconflow`（硅基流动 SiliconFlow）、`compshare`（优云智算 CompShare）、`qiniu_ai`（七牛云 AI）、`openai`（OpenAI 兼容平台）、`jimeng_seedance`（即梦 / Seedance）、`minimax_h3`（MiniMax H3）、`bailian_wan`（阿里云百炼 / 通义万相）、`kling`（可灵 Kling）、`comfyui`（ComfyUI 本地工作流）。

> 说明：`routes/events.ts` 不是独立 HTTP 路由，而是项目事件 → 协作动态描述与 `publishProjectEvent` 发布辅助；所有变更路由通过它向 CollabHub 广播 `project:event` 并写入 `activities`。

---

## 6. WebSocket 局域网协作协议（`/ws`）

连接地址：`ws://<host>:<port>/ws?projectId=<id>&pin=<optionalPin>`

### Client → Server
- `presence:join` → `{ clientId, projectId, name, role, color, activeTab, activeEpisodeId }`
- `presence:update` → `{ activeTab, activeEpisodeId, activeEntityType?, activeEntityId? }`
- `lock:acquire` → `{ entityType: 'scene'|'asset'|'shot', entityId, force? }`
- `lock:release` → `{ entityType, entityId }`
- `chat:send` → `{ content, shotRefId? }`
- `sync:ping` → `{ ts }`

### Server → Client
- `presence:state` → `{ peers, locks, serverRevision }`（含在线成员所在模块 / 镜头 / 延迟，当前锁表）
- `lock:result` → `{ ok, entityType, entityId, holder? }`
- `project:event` → `{ revision, eventType, actor, payload, timestamp }`
  - `eventType`：`project:updated`、`episode:created|updated|deleted`、`scene:created|updated|deleted|reordered`、`asset:created|updated|deleted`、`shot:created|updated|deleted|reordered`、`pin:created|updated|deleted`、`breakdown:applied`、`activity:created`
- `chat:message` → `{ message }`
- `render:progress` → `{ job }`（批量 / 导出任务实时进度）
- `sync:pong` → `{ ts, serverTs }`

### 软锁与一致性策略
- 客户端编辑场次、资产、镜头前通过 WS 申请锁；默认 TTL 30 秒，活跃编辑时续期；连接断开立即释放该 client 持有的全部锁；心跳间隔默认 15 秒。
- 服务端对 `/api/(scenes|assets|shots)/:id` 的 `PATCH` / `DELETE` 校验锁：非持有者返回 `423 ENTITY_LOCKED`（附 `details.lock`）；`x-lock-force: 1` 且角色为 `director` 时强制驱逐旧锁。
- `project.revision` 单调递增；客户端断线重连后比对 `serverRevision`，落后则重新拉取项目快照，弱网恢复零丢数据。

---

## 7. 安全架构

| 防护层 | 实现 |
| --- | --- |
| 房间 PIN 门禁 | 4–8 位数字，`timingSafeEqual` 常量时间校验；仅对 `/api/*` 与 `/media/*` 生效（`/api/health`、`/api/network/info`、`/api/network/verify-pin` 豁免，静态 SPA 资源放行以便输入 PIN）；持久化到 `app_settings` |
| 防爆破 | `POST /api/network/verify-pin` 按来源 IP 滑动 60 秒窗口，失败 ≥12 次返回 `429 TOO_MANY_ATTEMPTS`；可选 `DRAMA_MESH_TRUST_PROXY=1` 读取 `X-Forwarded-For` |
| LAN Origin 跨站防护 | `isAllowedLanOrigin` 仅允许同源/非浏览器请求、localhost / 127.0.0.1 / ::1、RFC1918 私网（10/8、172.16–31、192.168/16）与 `.local`；拒绝 `null` Origin；可用 `DRAMA_MESH_ALLOWED_ORIGINS` 追加白名单或 `*` |
| 服务端软锁 | 见第 6 节；跨标签页 / 多客户端一致生效 |
| 上传安全 | multer 磁盘临时写入 + 流式落盘；单文件 ≤100MB；图片 / 视频 / 音频扩展名白名单；`verifyMagicBytes` 校验文件头；随机文件名与新 ID 重命名；媒体响应 `nosniff` |
| 本地 AI SSRF 防护 | 外部端点访问本机回环地址默认仅允许 `11434`（Ollama）/ `8188`（ComfyUI）/ `7860`（本地 UI），其他回环端口需显式 `DRAMA_MESH_ALLOW_LOCAL_AI=1`；同时校验外链下载 URL |
| 媒体 GC | `collectReferencedMediaUrls` 汇总全部数据库引用（资产参考图、多视图、衣橱、镜头首 / 尾帧 / 视频 / 音频、Take 历史、任务输出、BGM），`pruneOrphanFiles` 仅删除未引用且超过 `minAgeMs`（默认 5 分钟）的文件 |
| 导出安全 | 分镜板 HTML 全字段 `escapeHtml`；CSV 前置 UTF-8 BOM、公式注入防御（`= + - @ \t \r` 前缀单引号）、安全文件名与 `filename*` 编码；导出内容类型显式声明 |
| 密钥处理 | API Key 仅存于服务端 SQLite 的 `providers` 设置；`GET /api/settings/providers` 仅返回掩码值 |

---

## 8. 前端架构

- **技术栈**：React 19、TypeScript、Vite 7、Tailwind CSS 4、Zustand、lucide-react。
- **状态同步**：Zustand `useStudioStore` 持有项目水合包、在线成员、锁表、任务进度与 UI 状态；`StudioWsClient` 自动重连并发送 `presence:update` / `lock:*`，收到 `project:event` 后按增量更新或重新拉取快照。
- **主要页面**：`ProjectHall`（项目大厅 + 5 步路线图）→ `ScriptStudio`（剧本工坊 + 大纲工坊 + 2D 站位）→ `AssetBible`（资产定妆 + 多视图）→ `StoryboardDesk`（4 视图分镜导演台 + 质量门 + Dry-run + AI 剧组 + 拉片）→ `TimelineStudio`（多轨时间轴 + 预览 + 成片 / 投产包导出）。
- **协作组件**：`TopBar`（步骤进度条 + Presence + 指标）、`WorkflowGuideBar`（智能下一步指南）、`CollabDrawer`（动态流 + 聊天）、`LanCollabModal`（地址 / 二维码 / PIN / 角色）、`PinGateModal`、`LockConflictModal`、`FrameAnnotator`（画内打点）。
- **开发代理**：`apps/web/vite.config.ts` 将 `/api`、`/media`、`/ws` 代理至 `http://localhost:3456`，前端监听 `0.0.0.0:5173`。

---

## 9. 测试与验收

- **测试覆盖**（`pnpm test`）：
  - `packages/shared/src/__tests__/shared.test.ts`：Schema、提示词编译器、预设与枚举；
  - `apps/server/src/__tests__/api-and-db.test.ts`：REST CRUD、SQLite 持久化、上传与导出；
  - `lan-collab-ws.test.ts`：双客户端 WebSocket 协作、Presence、软锁互斥与强制接管、事件广播；
  - `ffmpeg-export.test.ts`：真实 FFmpeg 运镜视频、尾帧抽取与整集 MP4 导出校验；
  - `story-qc.test.ts`：大纲 / 剧本拆解、15 道质量门与一键修复、2D 站位；
  - `crew-benchmark.test.ts`：AI 剧组规划与应用、对标拉片分析、Dry-run 预览与断点续跑。
- **验收命令**：
  1. `pnpm typecheck` 全仓零错误；
  2. `pnpm test` 全绿；
  3. `pnpm build` 生产构建成功；
  4. 双浏览器联机实测：加入同一局域网项目，实时同步 Presense / 软锁 / 画内审片 / 聊天 / 批量进度，并成功导出 MP4、投产包与 SRT。
- **运行基线**：Node.js 23+（`node:sqlite`）、pnpm workspace、FFmpeg 7（推荐，用于真实渲染与导出）。
