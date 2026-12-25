<div align="center">

<p>
  <img src="docs/images/banner.jpg" alt="DramaMesh · 剧网工坊 — 开源 Web AI 短剧制作与局域网多人实时协作平台" width="100%" />
</p>

# 🎬 DramaMesh · 剧网工坊

**开源 Web 全链路 AI 短剧 / 漫剧工业化制作平台 × 局域网零配置多人实时协作**

从「一句话脑洞 / 长篇小说」到「1080p 播音级成片 / 外部投产包」

[![CI](https://github.com/Zoybzo/drama-mesh/actions/workflows/ci.yml/badge.svg)](https://github.com/Zoybzo/drama-mesh/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Zoybzo/drama-mesh?color=f59e0b)](https://github.com/Zoybzo/drama-mesh/releases)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-23%2B-339933.svg?logo=node.js&logoColor=white)](#-快速开始)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6.svg?logo=typescript&logoColor=white)](#-技术架构)
[![React](https://img.shields.io/badge/React-19-61dafb.svg?logo=react&logoColor=black)](#-技术架构)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-1080p%20Export-007808.svg?logo=ffmpeg&logoColor=white)](#-真实-ffmpeg-成片管线)
[![LAN Realtime Collab](https://img.shields.io/badge/LAN-Realtime%20Collab-f97316.svg)](#-局域网协作与安全防护)
[![AI Platform Presets](https://img.shields.io/badge/AI%20Presets-9%20Platforms-8b5cf6.svg)](#-双引擎-ai-与-9-大主流平台一键预设)

**简体中文** | [English](README.en.md) | [架构设计](docs/ARCHITECTURE.md)

</div>

> **一句话核心价值**：从「一句话脑洞 / 长篇小说」到「1080p 播音级成片 / 外部投产包」，一人能用 AI 剧组跑完全流程，2–10 人小团队同一局域网扫码即刻实时联机分工。

---

## ⚡ 推荐 API 平台与新人算力额度

DramaMesh 默认内置离线引擎（**零 API Key 即可完整体验**），且永久开源、不绑定任何厂商。启用混合模式接入真实大模型 / 生图 / 视频 / 配音时，以下 3 家正规平台已在「设置 → 主流平台一键模板」中内置开箱即用预设：

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>🚀 <a href="https://cloud.siliconflow.cn/i/wxmOjArF" target="_blank" rel="noopener noreferrer">硅基流动 SiliconFlow</a></strong>
      <br />
      <sub><strong>覆盖能力</strong>：LLM · 图像 · TTS 配音</sub>
      <br /><br />
      <sub>标准 OpenAI 兼容接口，一站配齐 DeepSeek / Qwen 剧本拆解、Kolors / FLUX 生图与 CosyVoice2 角色配音，低成本跑通全链路。</sub>
      <br /><br />
      <sub>🎁 <a href="https://cloud.siliconflow.cn/i/wxmOjArF" target="_blank" rel="noopener noreferrer">通过推荐链接注册领新人额度 →</a></sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>🎬 <a href="https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN" target="_blank" rel="noopener noreferrer">优云智算 CompShare</a></strong>
      <br />
      <sub><strong>覆盖能力</strong>：LLM · MiniMax H3 视频生成</sub>
      <br /><br />
      <sub>UCloud 旗下算力与模型 API 平台，支持 OpenAI 兼容大模型与高性价比 MiniMax H3 视频生成，适合短剧批量出片与高并发。</sub>
      <br /><br />
      <sub>🎁 <a href="https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN" target="_blank" rel="noopener noreferrer">通过推荐链接注册领体验金 →</a></sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>☁️ <a href="https://s.qiniu.com/QN7jQf" target="_blank" rel="noopener noreferrer">七牛云 AI</a></strong>
      <br />
      <sub><strong>覆盖能力</strong>：企业级 LLM 推理（OpenAI 兼容）</sub>
      <br /><br />
      <sub>稳定低延迟的企业级大模型 API 推理服务，支持 DeepSeek 等主流模型，适合长篇小说大纲架构、分集拆解与 AI 剧组规划。</sub>
      <br /><br />
      <sub>🎁 <a href="https://s.qiniu.com/QN7jQf" target="_blank" rel="noopener noreferrer">通过推荐链接注册领免费 Token →</a></sub>
    </td>
  </tr>
</table>

> **透明说明**：上述为作者推荐邀请链接；通过链接注册你可领取对应平台的新人免费额度/体验金，同时作者会获得少量 Token 或算力激励，用于本项目持续维护与测试。你也可以自由填写任意其他 OpenAI 兼容平台或本地 ComfyUI。

---

## 📸 界面实拍预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/01-project-hall.png" alt="项目大厅与 5 步出片路线图" width="100%" />
      <br />
      <sub><strong>项目大厅 · 5 步短剧出片路线图 + 局域网零配置开房 + 引擎就绪态</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/04-infinite-canvas.png" alt="分镜导演台无限画布节点视图" width="100%" />
      <br />
      <sub><strong>无限画布节点视图 · 场次 → 资产 → 分镜 SVG 贝塞尔连线与拖拽同步</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/03-quality-gate.png" alt="15 道短剧质量门体检抽屉" width="100%" />
      <br />
      <sub><strong>15 道确定性质量门 · 0 Token 体检打分、定位问题镜头与一键自动修复</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/05-agent-crew.png" alt="多 Agent AI 剧组指挥台" width="100%" />
      <br />
      <sub><strong>多 Agent「AI 剧组」指挥台 · 4 岗协同规划、可审阅操作清单与一键应用</strong></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/06-timeline-export.png" alt="时间轴剪辑与 9:16 实时预演监视器" width="100%" />
  <br />
  <sub><strong>多轨时间轴剪辑 & 9:16 实时监视器 · BGM 混音闪避、单镜裁切、-16 LUFS 响度与 1080p 成片/外部投产包导出</strong></sub>
</p>

---

## ✨ 为什么选择 DramaMesh？

市面上的 AI 短剧工具大多停留在「单机 + 手动复制提示词 + 逐镜抽卡」的阶段：创意工具、提示词、素材与剪辑分散在四五个软件里，团队协作只能靠网盘和聊天窗口来回传文件。**DramaMesh 把整条短剧工业化流水线搬进一个浏览器，并且原生支持局域网多人实时协作。**

| 维度 | 传统单机分镜 / 提示词工具 | 通用在线 AI 生成 SaaS | **DramaMesh · 剧网工坊** |
| --- | --- | --- | --- |
| **多人协作** | 无，或靠复制文件 / 网盘同步 | 账号云端协作，但素材需上传第三方 | **局域网零配置开房**：5 角色分工 + 实时 Presence + 服务端 `423` 强制软锁 + 画内打点审片 + 实时动态流 + 房间 PIN 门禁 |
| **上手路径** | 功能面板堆砌，新人不知道先做什么 | 会生成单张图 / 单段视频，但没有项目结构 | **全链路 5 步引导流水线**：大厅路线图 + 顶部步骤进度条 + 智能下一步指南条，新人 1 分钟知道下一步 |
| **角色一致性** | 手动维护提示词，跨镜容易变脸 | 单次生成，角色与场景难连戏 | **工业级一致性与防穿帮体系**：角色 5 视角多视图锚点 + 主锚点变更自动标过期 + 跨镜连戏锁定词 `lockPhrase` + 2D 可拖拽俯视开场站位画布 + 上一镜视频抽尾帧衔接 |
| **质量与调度** | 无质检，全靠肉眼逐镜检查 | 无剧本到分镜的确定性约束 | **确定性 15 道质量门 + 多 Agent AI 剧组指挥台 + 对标爆款视频拉片拆解** |
| **成本控制** | 盲抽提示词，重复花费难追溯 | 一次点击直接扣费，失败只能重来 | **动静提示词分离 + 无限画布节点视图 + 先看确认单再花钱**：Dry-run 预览与失败断点续跑 + Take 多版本抽卡历史 |
| **成片与交付** | 导出分镜表后仍需在剪辑软件手工拼接 | 只能下载单段素材，需人工后期 | **真实 FFmpeg 1080p/30fps 成片管线**：BGM 混音闪避 + 字幕烧录 + `xfade` 转场 + 单镜入出点裁切 + `-16 LUFS` 响度统一 + 外部投产包一键导出 |

---

## 🔥 10 大硬核亮点拆解

1. **局域网零配置开房，扫码即刻开工**
   主机启动后自动探测局域网 IPv4（自动过滤 Docker / VPN / TUN 等虚拟网卡），生成离线 SVG 二维码与首选访问地址。同一 Wi-Fi 下的编剧、导演、美术、分镜师、剪辑打开浏览器即可加入，无需安装客户端、无需注册云端账号。
2. **5 类剧组角色 + Presence + 服务端强约束软锁**
   导演 / 编剧 / 美术 / 分镜师 / 剪辑后期五类身份；实时可见成员所在模块、正在查看的镜头与在线延迟；编辑场次 / 资产 / 镜头时自动申请 30 秒可续期软锁，其他成员尝试修改时服务端直接返回 **`423 ENTITY_LOCKED`**，导演可显式强制接管，断线自动释放。
3. **全链路 5 步引导流水线**
   项目大厅「5 步短剧出片路线图」+ 顶部「剧本拆解 → 资产定妆 → 分镜出片 → 合成导出」步骤进度条 + 可折叠「下一步指南」，根据当前项目状态自动推导下一步动作，新人一分钟上手。
4. **工业级一致性与防穿帮体系**
   - **5 视角多视图锚点**：角色 / 场景支持「正面锚点 / 面部特写 / 90°侧面 / 背面 / 细节特写」多视图参考图；主锚点参考图变更，衍生视图自动标记「已过期」提醒重绘。
   - **跨镜连戏锁定词 `lockPhrase`**：为角色写死跨镜不变的特征词（如发色、疤痕、服装），支持从外观一致性提示词一键提炼。
   - **2D 俯视开场站位画布**：拖拽角色 / 道具 / 摄影机，设置 8 向朝向、5 种姿态与锚点备注，自动生成中文调度描述写入镜头提示词。
   - **上一镜尾帧衔接**：一键从上一镜视频抽取最后一帧 PNG，直接成为下一镜首帧，镜头衔接不断戏。
5. **确定性 15 道质量门 + 一键体检修复**
   对照 15 条确定性规则（剧本、资产、分镜、时长、对白、锚点等）给整集打出 0–100 健康分，按 `ERROR / WARNING / INFO` 列出问题与修复建议；其中 6 类结构性问题支持「一键修复」，且完全离线、结果可复现，不消耗任何模型调用。
6. **多 Agent「AI 剧组」指挥台**
   编剧、美术总监、分镜导演、质检审核四岗 Agent 协同规划（支持 LLM 模式，也内置离线确定性规划器），输出可视化分步方案与可审阅操作清单（创建 / 更新场次、资产、镜头，重排镜头，更新大纲），确认后一键应用，不黑箱改稿。设置中可自定义全部 5 类 Agent（含大纲架构师）的 System Prompt。
7. **对标爆款视频拉片拆解**
   上传爆款短剧 / 对标视频，本地 FFmpeg 场景切镜分析，输出时长、分辨率、帧率、总镜数、平均镜长、黄金前 3 秒切镜数、快 / 中 / 慢节奏分布、逐镜色带时间轴，并与当前集切镜密度做差距诊断。
8. **动静提示词分离 + 无限画布节点视图 + 预算确认单**
   每个镜头分别维护「首 / 尾帧静态画面提示词」与「视频动态运镜提示词」，可分别生成与修改；分镜导演台提供九宫格 / 无限画布 / 导演表 / 分工看板 4 种视图；批量生成前先看 **Dry-run 预览确认单**（将执行的条目、模型、参考图、提示词摘要、预估用量），失败项可断点续跑，每个镜头的首帧 / 尾帧 / 视频 / 音频都保留 **Take 多版本抽卡历史**，随时切换最佳版本。
9. **真实 FFmpeg 成片管线，不是 PPT 导出**
   整集拼接输出 H.264/AAC MP4（`720p` / `1080p`，`25` / `30fps`），支持单镜入出点裁切、镜头转场 `xfade` 与音频 `acrossfade`、真实 BGM 混音与人声侧链闪避（`sidechaincompress`）、字幕烧录（字体缺失时自动降级软字幕 / 无字幕）、响度统一 `loudnorm=I=-16:TP=-1.5:LRA=11`、静音镜缺帧自动补标题卡；渲染进度通过 WebSocket 实时广播。
10. **外部投产包，无缝对接即梦 / 可灵 / ComfyUI / 剪映**
    一条命令导出 `Markdown` 投产交付手册或结构化 `JSON` 包：全局连戏锁定词、资产参考图清单、逐镜静态提示词 / 动态提示词 / 挂图顺序 / 台词配音、`GROUP-*` 多镜合生分组、台词配音本与剪辑参数，拿到任意外部平台即可直接投产。同时支持 `.srt` 字幕、`.csv` 分镜表与可打印分镜板 HTML。

---

## 🧭 端到端工业化生产流程

```mermaid
flowchart LR
    A["💡 创意 / 一句话脑洞<br/>长篇小说原文"] --> B["📖 大纲五件套<br/>角色 · 钩子 · 分集 · 资产 · 冲突"]
    B --> C["✍️ 分集剧本 + 2D 开场站位<br/>场次 · 对白 · 调度"]
    C --> D["🎭 多视图锚点 + 连戏锁<br/>5 视角 · lockPhrase · 衣橱音色"]
    D --> E["🎬 分镜导演台<br/>无限画布 / 九宫格 / 导演表 / 看板"]
    E --> F{"🚦 15 道质量门<br/>+ AI 剧组 / 拉片对标"}
    F -->|"一键修复 / 应用方案"| E
    F --> G["📋 Dry-run 确认单<br/>先看清单再批量出片"]
    G --> H["⚡ 批量生成首尾帧 / 视频 / 配音<br/>失败断点续跑 · Take 抽卡 · 尾帧衔接"]
    H --> I["🎚️ 时间轴剪辑<br/>入出点裁切 · BGM 闪避 · 字幕"]
    I --> J["🎉 1080p/30fps 成片导出<br/>-16 LUFS · xfade 转场"]
    I --> K["📦 外部投产包导出<br/>Markdown / JSON · SRT · CSV · 分镜板 HTML"]
```

---

## 🚀 5 分钟上手 / 5 步拍出你的第一部短剧

> 首次启动空数据库会自动生成示例项目《霓虹回响：第01集·雨夜契约》，也可以直接新建自己的项目。全程默认 **零 API Key** 即可跑通。

### Step 0 · 建项与配引擎

1. 首页「我的短剧项目」点击 **新建短剧项目**，填写标题、一句话梗概，选择画幅（`9:16` 竖屏短剧 / `16:9` 横屏短剧 / `3:4` 漫剧）与 6 种视觉风格之一（如赛博霓虹黑色电影、都市写实电影、日系赛璐璐漫剧、国风武侠水墨、港风复古胶片、暗黑奇幻概念）。
2. 默认使用 **本地离线 Local Studio 引擎**，无需任何 API Key；需要更强的模型时打开「AI 引擎与外部模型设置」，切到「混合模式」，从 9 大主流平台一键预设中套用并填入 API Key。
3. 主机点击顶栏「局域网协作」，让剧组成员扫码或输入局域网地址加入（可选开启 4–8 位房间 PIN）。

### Step 1 · 剧本工坊

1. 点击「大纲五件套」：粘贴小说片段或一句话脑洞，设定目标集数（1–120），生成角色小传、黄金钩子表、分集梗概、资产提示与核心冲突。
2. 基于大纲逐集生成或手写分集剧本；也可以直接粘贴已有剧本，点击 **AI 一键拆解**，自动拆出场次、角色 / 场景 / 道具资产与首批分镜。
3. 打开 **2D 开场站位调度**，拖拽角色与摄影机确定走位、朝向与姿态，自动生成调度文字；还可使用「爽点台词润色」。
4. 打开「15 道短剧质量门体检」，查看健康分与问题清单，对可修复项点击 **一键修复**。

### Step 2 · 资产定妆库

1. 为角色、场景、道具分别生成或上传参考图（本地上传或一键生成 3:4 定妆卡）。
2. 角色填入 **跨镜连戏锁定词 `lockPhrase`**（可一键从外观提示词提炼）、音色配置 `voiceProfile`、一致性 Seed，并按剧情添加多套 **衣橱造型**。
3. 为角色生成 **5 视角多视图锚点**（正面锚点 / 面部特写 / 90°侧面 / 背面 / 细节特写）；修改主锚点后，过期视图会自动提醒重绘。
4. 使用「批量补齐」前同样可先查看 Dry-run 预览确认单。

### Step 3 · 分镜导演台（4 视图：九宫格 / 无限画布 / 导演表 / 分工看板）

1. 在四种视图间自由切换：**九宫格**快速浏览、**无限画布**按场次与 `GROUP-*` 分组拖拽节点、**导演表**逐镜精修、**分工看板**按状态认领任务。
2. 打开镜头详情：分别编辑 **首 / 尾帧静态提示词** 与 **视频动态提示词**，绑定 `@资产`，选择说话人、情绪、衣橱与景别 / 运镜 / 转场 / 时长。
3. 多镜连续动作可填写相同的 `GROUP-01` 合生分组；需要跨镜衔接时，点击 **从上一镜视频抽尾帧**。
4. 点击「批量生成」，先查看 **Dry-run 确认单**（将执行数量、模型、参考图、提示词摘要、预估）；确认后再批量生成首尾帧 / 视频 / 配音。失败条目可在任务中 **断点续跑**。
5. 每个媒体维度保留 **Take 多版本历史**，可随时切换；在画面上直接打点写审片意见，标记已解决；需要调优时唤起 **AI 剧组指挥台** 或 **对标爆款拉片拆解**。

### Step 4 · 时间轴剪辑与成片导出

1. 在时间轴中调整镜头时长、单镜 **入出点裁切**，上传真实 BGM 并调整音量；可选开启「人声闪避」（BGM 自动压低）。
2. 查看「成片就绪检查清单」，确认字幕、转场与音轨。
3. 点击导出：合成 **1080p / 30fps** 带字幕与 `-16 LUFS` 响度统一的 MP4 成片；也可以导出 `.md` / `.json` **外部投产包**、`.srt` 字幕、`.csv` 分镜表、可打印分镜板 HTML。

---

## 🤖 双引擎 AI 与 9 大主流平台一键预设

### 离线 Local Studio 引擎（默认，零配置零 Key）

- **剧本 / 大纲 / 拆解 / 润色**：内置确定性模板与规则引擎（`outline-engine`、`script-engine`），断网也能跑。
- **定妆卡 / 分镜首尾帧**：本地 SVG → PNG 电影视觉渲染器（`@resvg/resvg-js`），内置 6 种视觉风格。
- **运镜视频**：本地 FFmpeg 管线生成 H.264 MP4（平移 / 推拉等镜头运动）。
- **配音**：优先外部 TTS；否则回退 macOS `say` + FFmpeg；再否则回退纯 Node 合成提示音 WAV，保证流程不断。
- **AI 剧组**：离线确定性规划器同样可生成可应用的分镜 / 资产优化方案。

### 混合模式（外部 API 一键预设）

在「AI 引擎与外部模型设置 → 主流平台一键模板」中，可一键套用以下 9 组预设并填入自己的 API Key，支持 LLM / Image / Video / TTS 能力分别开关、连接测试，未启用或调用失败自动回退离线引擎：

| 预设 | 覆盖能力 | 默认 Base URL | 预设模型示例 | 获取 Key |
| --- | --- | --- | --- | --- |
| **硅基流动 SiliconFlow** | LLM · Image · TTS | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3` · `Kwai-Kolors/Kolors` · `FunAudioLLM/CosyVoice2-0.5B` | [注册领新人额度](https://cloud.siliconflow.cn/i/wxmOjArF) |
| **优云智算 CompShare** | LLM · Video | `https://api.modelverse.cn/v1` | `deepseek-ai/DeepSeek-V3` · `minimax/minimax-h3`（异步轮询） | [注册领体验金](https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN) |
| **七牛云 AI** | LLM | `https://api.qnaigc.com/v1` | `deepseek-v3` | [注册领免费 Token](https://s.qiniu.com/QN7jQf) |
| **OpenAI 兼容平台** | LLM · Image · TTS | `https://api.openai.com/v1` | `gpt-4o-mini` · `gpt-image-1` · `gpt-4o-mini-tts` | 自备兼容平台 |
| **即梦 / Seedance** | LLM · Image · Video | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-1-5-pro-32k` · `doubao-seedream-3-0-t2i` · `doubao-seedance-1-0-pro` | 火山方舟控制台 |
| **MiniMax H3** | LLM · Video | `https://api.minimax.chat/v1` | `MiniMax-Text-01` · `video-01`（异步轮询） | MiniMax 开放平台 |
| **阿里云百炼 / 通义万相** | LLM · Image · Video | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` · `wanx2.1-t2i-turbo` · `wan2.1-t2v-turbo` | 阿里云百炼控制台 |
| **可灵 Kling** | Video | `https://api.klingai.com` | `kling-v1`（异步轮询） | 可灵开放平台 |
| **ComfyUI 本地工作流** | Image · Video | `http://127.0.0.1:8188` | `comfyui-workflow` | 本地 / 内网部署 |

> 支持自定义视频异步轮询路径（默认 `/video/generations/{id}`）、默认音色与 5 类 AI 剧组 Agent 的 System Prompt（大纲架构师 / 分集编剧 / 美术指导 / 分镜导演 / 质检审片，留空即用默认提示词）。配置全局生效，局域网内所有连接设备共享同一套引擎设置；API Key 仅存储在服务端本地 SQLite，前端读取时做脱敏掩码。

---

## 🏁 快速开始

### 环境要求

- **Node.js 23+**（服务端使用内置 `node:sqlite`，无需原生 C++ 编译依赖）
- **pnpm**（仓库使用 pnpm workspace）
- **FFmpeg**（推荐；安装后可生成运镜视频与整集 MP4 成片；未安装时其余功能与 SRT / CSV / HTML 导出仍可用）
- macOS `say`（可选；本地配音回退链的一环）

### 开发模式（前后端热更新）

```bash
pnpm install
pnpm dev
```

- 后端：`http://localhost:3456`（默认监听 `0.0.0.0`，同时提供 REST API 与 WebSocket）
- 前端：`http://localhost:5173`（Vite 已代理 `/api`、`/media`、`/ws` 到后端）

### 生产模式（单端口局域网开房）

```bash
pnpm build
pnpm start
```

构建完成后，服务端在**同一个端口**托管前端静态资源、REST API、媒体文件与 WebSocket。启动日志会打印本机地址、局域网地址、FFmpeg 状态、数据目录与房间 PIN 状态：

```text
Local    : http://localhost:3456
LAN      : http://192.168.x.x:3456  (en0)
Preferred: http://192.168.x.x:3456
FFmpeg   : 可用（真实视频渲染/导出已启用）
Room PIN : 未启用（开箱即用）
```

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3456` | 服务监听端口 |
| `HOST` | `0.0.0.0` | 监听地址，默认允许局域网设备访问 |
| `DRAMA_MESH_DATA_DIR` | `<工作目录>/data` | SQLite 数据库（`dramamesh.sqlite`）与媒体文件（`media/`）存储目录 |
| `DRAMA_MESH_ALLOW_LOCAL_AI` | 未设置 | 设为 `1` 时允许外部 AI 接口访问任意本机回环地址；默认仅允许本地模型常见端口（`11434` / `8188` / `7860`） |
| `DRAMA_MESH_ALLOWED_ORIGINS` | 未设置 | 逗号分隔的额外允许跨站来源（origin 或 hostname），`*` 表示全部放行；用于反向代理 / 自定义域名场景 |
| `DRAMA_MESH_TRUST_PROXY` | 未设置 | 设为 `1` 时从 `X-Forwarded-For` 读取客户端 IP（部署在可信反向代理后方时使用） |

---

## 👥 局域网协作与安全防护

1. **主机开房**：执行 `pnpm build && pnpm start`，打开顶栏「局域网协作」面板即可看到局域网地址、离线二维码、网卡列表与在线成员。成员扫码或输入地址，选择剧组角色（导演 / 编剧 / 美术 / 分镜师 / 剪辑后期）与昵称即可加入。
2. **房间 PIN 门禁**：可在联机面板设置 4–8 位纯数字 PIN（持久化到数据库，可随时更新或关闭）。开启后，`/api/*` 与 `/media/*` 请求必须携带 `x-room-pin` 请求头或 `?pin=` 查询参数；静态前端与健康检查 / 联机信息 / 校验 PIN 接口保持豁免，方便新成员在页面内输入 PIN。
3. **防爆破与常量时间校验**：PIN 校验使用 `crypto.timingSafeEqual` 防止时序侧信道；同一来源 IP 60 秒内累计失败 12 次后返回 **`429 TOO_MANY_ATTEMPTS`**；非本机且非导演身份不能抢先设置首个 PIN。
4. **LAN Origin 跨站防护**：CORS / 来源校验默认仅允许同源 / 非浏览器请求、本机回环、RFC1918 私有网段与 `.local` 域名，拒绝公网站点跨站调用；自定义域名可通过 `DRAMA_MESH_ALLOWED_ORIGINS` 加入白名单。
5. **服务端 `423` 软锁**：对场次 / 资产 / 镜头的 `PATCH` / `DELETE` 会经过服务端软锁中间件校验。对象被其他成员持锁时返回 **`423 ENTITY_LOCKED`**（附带持有者信息），需要导演在界面显式强制接管（`x-lock-force: 1`）才可突破；锁 30 秒自动过期，持续编辑自动续期，WebSocket 断开立即释放。
6. **流式上传与魔数校验**：`POST /api/upload` 使用磁盘流式上传（单文件上限 100MB），限制图片 / 视频 / 音频扩展名白名单，并读取文件头魔数核对真实类型（伪装扩展名直接拒绝）；媒体读取设置 `X-Content-Type-Options: nosniff`，启用 PIN 时媒体响应带 `Cache-Control: private, no-store`。
7. **媒体垃圾回收**：`POST /api/system/media/gc` 对比数据库全部引用（资产参考图 / 多视图 / 衣橱、镜头首尾帧 / 视频 / 音频、Take 历史、成片、BGM），只清理未被引用且超过最小保留时长（默认 5 分钟）的孤立文件，返回清理数量与释放字节数。
8. **HTML / CSV 导出安全**：可打印分镜板 HTML 对所有项目数据做 HTML 转义；CSV 导出加 UTF-8 BOM 并防御电子表格公式注入（以 `= + - @` 等开头的内容自动前置单引号）；所有导出文件名做安全化处理。

---

## 🏗️ 技术架构

```text
drama-mesh/
├── package.json                 # pnpm workspace 脚本：dev / build / start / test / typecheck
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── README.md / README.en.md / LICENSE
├── docs/
│   └── ARCHITECTURE.md          # 全量架构、Schema v3、REST API 与协作安全契约
├── packages/
│   └── shared/                  # @drama-mesh/shared：领域类型、Zod 校验、WS 协议、提示词编译器
└── apps/
    ├── server/                  # @drama-mesh/server：Node 23 + Express 5 + ws + node:sqlite + FFmpeg
    │   └── src/
    │       ├── app.ts           # createApp() 应用工厂
    │       ├── index.ts         # 服务入口（默认 0.0.0.0:3456，生产单端口托管前端）
    │       ├── db/              # SQLite 封装、Schema v3 迁移、Store、示例项目种子
    │       ├── collab/          # WebSocket 房间、Presence、软锁、局域网探测、离线二维码
    │       ├── engines/         # 9 大引擎：AI Provider / 大纲 / 剧本 / 视觉渲染 / 配音 /
    │       │                    #   FFmpeg 管线 / 质量门 / AI 剧组 / 拉片分析
    │       ├── routes/          # 12 组路由：projects / shots / assets / ai / crew / exports /
    │       │                    #   media / pins / settings / system / events / context
    │       ├── services/        # 导出任务管理、关键帧服务、外部投产包生成
    │       └── __tests__/       # Vitest 集成测试（API/DB、WS 协作、FFmpeg、质量门、AI 剧组）
    └── web/                     # @drama-mesh/web：React 19 + Vite 7 + Tailwind CSS 4 + Zustand
        └── src/
            ├── lib/             # REST 客户端、WS 客户端、身份持久化、预制作/导演/剧组 API
            ├── store/           # Zustand 全局状态与 WS 增量同步
            └── components/      # 项目大厅、剧本工坊、资产定妆、分镜导演台、无限画布、
                                 #   时间轴、AI 剧组抽屉、拉片弹窗、质量门抽屉、协作室等
```

**技术栈**：React 19 · TypeScript · Vite 7 · Tailwind CSS 4 · Zustand · Express 5 · ws · `node:sqlite`（WAL）· Zod · `@resvg/resvg-js` · FFmpeg。

更多数据模型（Schema v3）、完整 REST API 契约、WebSocket 协议与安全/软锁架构细节见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

### 真实 FFmpeg 成片管线

- 输出分辨率：`9:16` → 720×1280 / 1080×1920；`16:9` → 1280×720 / 1920×1080；`3:4` → 768×1024 / 1080×1440；帧率支持 25 / 30fps（默认 1080p / 30fps）。
- 单镜入出点裁切、转场映射 `xfade`（音频同步 `acrossfade`）、BGM 混音与人声侧链闪避、字幕烧录（失败自动降级）、响度统一 `-16 LUFS`、空集 / 缺帧自动补标题卡。

---

## 🧪 测试、开发与部署

```bash
# 全仓类型检查（shared + server + web）
pnpm typecheck

# 单元与集成测试（shared + server：API/DB、双 WebSocket 协作与软锁、
# 质量门、大纲与剧本引擎、AI 剧组、拉片分析、真实 FFmpeg 导出）
pnpm test

# 生产构建
pnpm build
```

**部署提示**

- 单机部署：`pnpm build && pnpm start`，用 `PORT` / `HOST` / `DRAMA_MESH_DATA_DIR` 定制；数据备份只需备份数据目录中的 `dramamesh.sqlite` 与 `media/`。
- 反向代理：若置于 HTTPS 域名后，按需设置 `DRAMA_MESH_ALLOWED_ORIGINS` 与 `DRAMA_MESH_TRUST_PROXY=1`，并确保 WebSocket `/ws` 升级转发。
- 重置演示数据：停止服务后删除数据目录，再次启动会自动初始化示例项目。

---

## ❓ 常见问题

- **局域网其他设备打不开？** 确认设备与主机在同一 Wi-Fi / 局域网，系统防火墙放行端口；顶栏「局域网协作」会显示探测到的首选地址与二维码。
- **没有 FFmpeg 能做什么？** 仍可完成剧本、资产、分镜、批注、时间轴预演与 SRT / CSV / 投产包 / 分镜板导出；MP4 与运镜视频生成需安装 FFmpeg。
- **开启 PIN 后图片 / 视频不显示？** 先通过页面 PIN 弹窗解锁房间，本设备会自动记住 PIN，之后所有接口与媒体请求自动携带鉴权。
- **外部 API 调用失败怎么办？** 任一外部能力未启用或调用异常时自动回退离线 Local Studio 引擎，创作不中断，并在响应中返回 `fallbackReason`。

---

## 🤝 贡献与开源协议

欢迎提交 Issue 与 Pull Request：请保持 `pnpm typecheck`、`pnpm test`、`pnpm build` 全绿，并在 PR 中清晰描述变更范围与测试证据。完整的开发环境搭建、新增 AI 平台预设/适配器与 PR 流程请阅读 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

- 希望原生支持某个生图 / 生视频 / TTS / LLM 平台？请提交 [模型平台适配请求](https://github.com/Zoybzo/drama-mesh/issues/new?template=model_adapter_request.yml)。
- 反馈 Bug 或功能建议请使用 [Issue 模板](https://github.com/Zoybzo/drama-mesh/issues/new/choose)，使用问题欢迎前往 [Discussions](https://github.com/Zoybzo/drama-mesh/discussions)。

本项目基于 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 开源，Copyright (c) 2026 DramaMesh Contributors。

仓库地址：<https://github.com/Zoybzo/drama-mesh>
