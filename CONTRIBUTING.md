# 🤝 贡献指南 · Contributing to DramaMesh

感谢你愿意为 **DramaMesh · 剧网工坊** 贡献力量！无论是修复 Bug、新增 AI 平台适配、改进文档还是提出建议，我们都非常欢迎。

> English speakers: see the [English summary](#english-summary) at the end. Issues and PRs in English are welcome.

---

## 📋 目录

- [行为准则](#-行为准则)
- [开发环境搭建](#-开发环境搭建)
- [项目结构](#-项目结构)
- [开发与测试命令](#-开发与测试命令)
- [如何新增 AI 平台预设 / 适配器](#-如何新增-ai-平台预设--适配器)
- [测试规范](#-测试规范)
- [提交 Issue](#-提交-issue)
- [Pull Request 流程](#-pull-request-流程)

---

## 🌱 行为准则

- 尊重每一位贡献者，保持友善、就事论事；不欢迎人身攻击、歧视与骚扰。
- 对事不对人：代码评审聚焦正确性、可维护性与用户体验。
- 涉及安全漏洞时请不要直接公开 Issue，先通过仓库维护者私下联系。

---

## 🛠️ 开发环境搭建

### 前置要求

| 工具 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | **23+** | 服务端使用内置 `node:sqlite`（`DatabaseSync`），Node 22 及以下无法运行 |
| pnpm | **9+** | 仓库使用 pnpm workspace 管理 `packages/*` 与 `apps/*` |
| FFmpeg | 任意较新版本 | 真实 MP4 成片导出与运镜视频测试需要，建议 6.0+ |

安装 FFmpeg 示例：

```bash
# macOS
brew install ffmpeg

# Ubuntu / Debian
sudo apt-get update && sudo apt-get install -y ffmpeg

# Windows（scoop）
scoop install ffmpeg
```

### 启动步骤

```bash
# 1. Fork 并克隆仓库
git clone https://github.com/<your-name>/drama-mesh.git
cd drama-mesh

# 2. 安装依赖（严格按锁文件安装）
pnpm install --frozen-lockfile

# 3. 启动前后端热更新开发模式
pnpm dev
```

默认情况下前端运行在 `http://localhost:5173`，服务端由 Vite 代理 / 独立端口提供；离线 Local Studio 引擎无需任何 API Key 即可体验完整流程。

---

## 🗂️ 项目结构

```text
drama-mesh/
├── apps/
│   ├── server/              # Express 5 + ws + node:sqlite 后端
│   │   └── src/
│   │       ├── engines/     # 剧本/分镜/质量门/AI 剧组/FFmpeg/外部 AI 适配
│   │       ├── routes/      # REST API 路由
│   │       ├── services/    # 导出管理、帧服务、投产包
│   │       ├── db/          # SQLite 封装与 Schema
│   │       ├── collab/      # 局域网实时协作与软锁
│   │       └── __tests__/   # 服务端集成测试（Vitest）
│   └── web/                 # React 19 + Vite 7 + Tailwind 4 前端
├── packages/
│   └── shared/              # 共享类型、Zod Schema、提示词编译与共享单测
├── docs/                    # 架构文档与界面截图
└── .github/                 # CI 工作流与 Issue 模板
```

---

## 🧪 开发与测试命令

在仓库根目录执行：

```bash
# 全仓类型检查（shared + server + web）
pnpm typecheck

# 单元与集成测试（shared + server）
pnpm test

# 生产构建
pnpm build
```

提交 PR 前请确保以上三条命令**全部通过**（CI 会在 Ubuntu + Node 23 + FFmpeg 环境自动执行同样的检查）。

单独运行某个包的测试：

```bash
pnpm --filter @drama-mesh/shared test
pnpm --filter @drama-mesh/server test
```

---

## 🎬 如何新增 AI 平台预设 / 适配器

DramaMesh 支持「离线 Local Studio」与「混合模式（外部 API）」双引擎。当前内置 6 个主流平台预设，新增平台通常涉及以下位置：

### 1. 声明预设类型与内置预设

- `packages/shared/src/types.ts`
  - 在 `PROVIDER_PRESET_KINDS` 常量数组中追加新的枚举值（如 `'your_platform'`）；
  - 在 `PROVIDER_PRESETS` 数组中添加对应的 `ProviderPreset` 对象，填写 `id`、`name`、`description`、各能力（`llm` / `image` / `video` / `tts`）的默认 `baseUrl`、`model`、`asyncMode` 等，以及 `docsHint`。
- `packages/shared/src/schemas.ts`
  - 已有 `providerPresetKindSchema` 会自动基于 `PROVIDER_PRESET_KINDS` 生成，无需重复修改；若新增了字段或参数，请同步更新对应 Zod 校验与 `ProviderSettings` 相关类型。

### 2. 实现请求 / 响应适配逻辑

- `apps/server/src/engines/ai-provider.ts`
  - 复用现有的 `normalizeBaseUrl`、`authHeaders`、`validateExternalUrl`（SSRF 防护）等工具；
  - 若平台为异步视频任务，遵循现有提交任务 + 轮询（`asyncMode` / `pollPath`）模式；
  - 若平台使用非 Bearer 鉴权（如 AK/SK 签名），在对应调用路径实现签名逻辑，并注意**不要记录或回传明文密钥**；
  - 任何外部调用失败都应保留现有回退策略（回退 Local Studio 并返回 `fallbackReason`），不要中断用户创作流程。
- `apps/server/src/routes/settings.ts`
  - 预设通过 `GET /api/settings/presets` 直接返回 `PROVIDER_PRESETS`，通常无需改动。
- `apps/web/src/components/SettingsModal.tsx`
  - 如新平台有特殊字段或展示说明，可补充前端表单提示或占位符；仅新增预设时通常无需大改。

### 3. 补充测试与文档

- 在 `apps/server/src/__tests__/` 或 `packages/shared/src/__tests__/` 中为预设数据、设置脱敏、外部 URL 校验或请求适配逻辑补充测试；
- 同步更新 `README.md` 与 `README.en.md` 的平台预设数量或说明；
- 准备一份简短的适配说明：鉴权方式、接口形态、异步轮询策略、已知限制。

> 还没有平台账号或不想自己写代码？欢迎直接提交 [模型平台适配请求 Issue](https://github.com/Zoybzo/drama-mesh/issues/new?template=model_adapter_request.yml)，我们会评估接入。

---

## ✅ 测试规范

- 使用 **Vitest**，测试文件命名 `*.test.ts`，分别位于：
  - `packages/shared/src/__tests__/`（纯函数、Schema、提示词编译）
  - `apps/server/src/__tests__/`（API、DB、WebSocket 协作、质量门、AI 剧组、FFmpeg 导出）
- 测试应尽量**自包含、可重复**：使用临时目录 / 测试数据目录，不依赖真实外部 API Key 与网络；外部 URL 默认受 SSRF 防护限制，测试环境已做相应放行。
- 涉及 FFmpeg 的测试可设置较长超时（服务端 Vitest 已配置 `180_000ms`），并优先使用小分辨率、短时长素材。
- 修复 Bug 请附带能复现问题的回归测试；新增适配器请覆盖正常路径与失败回退路径。
- 不要在测试或日志中硬编码任何真实密钥、账号或隐私数据。

---

## 🐞 提交 Issue

请根据场景选择对应模板（入口在 [New Issue](https://github.com/Zoybzo/drama-mesh/issues/new/choose)）：

- 🐞 **Bug 反馈**：`bug_report.yml`，请提供复现步骤、环境、日志与影响模块；
- 🎬 **模型平台适配请求**：`model_adapter_request.yml`，用于希望原生支持某生图 / 生视频 / TTS / LLM 平台；
- ✨ **功能建议**：`feature_request.yml`，请先描述使用场景与痛点；
- 💬 使用问题与想法交流：欢迎前往 [GitHub Discussions](https://github.com/Zoybzo/drama-mesh/discussions)。

提交前请搜索已有 Issue，避免重复；粘贴日志前请移除 API Key、PIN 等敏感信息。

---

## 🔀 Pull Request 流程

1. **保持变更聚焦**：一个 PR 尽量只解决一个明确问题或实现一个功能，避免夹带无关格式化改动。
2. **从 `main` 创建分支**：

   ```bash
   git checkout main
   git pull --ff-only
   git checkout -b feat/your-feature
   ```

3. **遵循现有代码风格**：TypeScript 严格类型，不随意引入 `any` / `@ts-ignore`；注释与报错文案保持中英文一致的项目风格。
4. **本地自测**：

   ```bash
   pnpm typecheck && pnpm build && pnpm test
   ```

5. **提交信息清晰**：推荐使用 Conventional Commits，如 `feat(provider): add xxx preset`、`fix(export): handle missing ffmpeg`、`docs: clarify setup`。
6. **发起 PR 并填写模板信息**：说明变更范围、关联 Issue（如 `Closes #123`）、测试证据（命令与结果）以及必要的界面截图。
7. **响应评审**：CI 必须全绿；评审意见请在原分支继续提交，不要强推覆盖他人工作。

未经维护者同意，PR 不应修改与目标无关的业务源码，也不应引入不必要的新依赖（如需新增依赖，请在 PR 描述中说明理由与替代方案）。

---

## English Summary

Thanks for contributing to **DramaMesh**!

- **Requirements**: Node.js **23+** (the server relies on built-in `node:sqlite`), pnpm **9+**, and FFmpeg.
- **Setup**: Fork & clone, then run `pnpm install --frozen-lockfile` and `pnpm dev`.
- **Checks before a PR**: `pnpm typecheck`, `pnpm build`, and `pnpm test` must all pass. CI runs the same checks on Ubuntu with Node 23 and FFmpeg.
- **Adding a provider preset/adapter**: add the enum value to `PROVIDER_PRESET_KINDS` and a `ProviderPreset` entry to `PROVIDER_PRESETS` in `packages/shared/src/types.ts`, update Zod schemas if fields change, implement request/polling logic in `apps/server/src/engines/ai-provider.ts`, and add tests under the existing Vitest suites. You can also file a [model adapter request](https://github.com/Zoybzo/drama-mesh/issues/new?template=model_adapter_request.yml).
- **Tests**: Vitest, self-contained and network/API-key free; add regression tests for bug fixes and fallback-path tests for adapters.
- **Issues & PRs**: Use the issue templates and link related issues in PRs. Keep changes focused, follow the existing TypeScript style, and avoid unrelated source changes or unnecessary dependencies.

Licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE).
