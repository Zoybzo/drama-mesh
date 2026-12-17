import { Router } from 'express';
import { exportMp4Schema, formatSrtTimestamp, type Asset, type Episode, type Project, type RenderJob, type ScriptScene, type Shot } from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, queryString, type RouteContext } from './context.js';
import { buildEpisodeProductionPack, installStoreOverlays } from '../services/production-pack.js';

function resolveEpisodeBundle(
  ctx: RouteContext,
  episodeId: string,
): { episode: Episode; project: Project; scenes: ScriptScene[]; shots: Shot[]; assets: Asset[] } {
  const context = ctx.store.getEpisodeContext(episodeId);
  if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
  const project = ctx.store.getProject(context.projectId);
  if (!project) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  return {
    episode: context.episode,
    project,
    scenes: ctx.store.listScenesByEpisode(episodeId),
    shots: ctx.store.listShotsByEpisode(episodeId),
    assets: ctx.store.listAssets(context.projectId),
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const esc = escapeHtml;

function csvCell(value: unknown): string {
  let text = String(value ?? '');
  // Guard against spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function safeFileSlug(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'episode';
}

function shotSizeText(value: string): string {
  const map: Record<string, string> = {
    ECU: '大特写',
    CU: '特写',
    MS: '中景',
    WS: '全景',
    EWS: '大远景',
    OTS: '过肩镜头',
    POV: '主观视角',
  };
  return map[value] ?? value;
}

function cameraMoveText(value: string): string {
  const map: Record<string, string> = {
    static: '固定机位',
    push_in: '推镜',
    pull_out: '拉镜',
    pan_left: '左摇',
    pan_right: '右摇',
    tilt_up: '上摇',
    tilt_down: '下摇',
    track: '跟拍',
    orbit: '环绕',
    handheld: '手持',
    crane_up: '升降',
  };
  return map[value] ?? value;
}

export function createExportsRouter(ctx: RouteContext): Router {
  installStoreOverlays(ctx.store);
  const router = Router();

  router.post('/api/episodes/:episodeId/export/mp4', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const bundle = resolveEpisodeBundle(ctx, episodeId);
    const options = parseBody(exportMp4Schema, req);
    const job: RenderJob = ctx.store.createJob({
      projectId: bundle.project.id,
      episodeId,
      type: 'episode_mp4',
    });
    ctx.hub.broadcastRenderProgress(bundle.project.id, job);
    ctx.exportManager.startEpisodeExport(job, bundle.episode, options);
    res.status(202).json({ job });
  });

  router.get('/api/episodes/:episodeId/jobs', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    res.json({
      jobs: ctx.store
        .listJobsByEpisode(episodeId)
        .map((job) => ctx.exportManager.attachFailedItemIds(job)),
    });
  });

  router.get('/api/jobs/:jobId', (req, res) => {
    const jobId = req.params.jobId ?? '';
    const job = ctx.store.getJob(jobId);
    if (!job) throw new HttpError(404, '渲染任务不存在', 'JOB_NOT_FOUND');
    res.json({ job: ctx.exportManager.attachFailedItemIds(job) });
  });

  router.post('/api/jobs/:jobId/retry-failed', (req, res) => {
    const jobId = req.params.jobId ?? '';
    const existing = ctx.store.getJob(jobId);
    if (!existing) throw new HttpError(404, '渲染任务不存在', 'JOB_NOT_FOUND');
    const actor = getActor(req);
    const job = ctx.exportManager.retryFailedJob(jobId, actor);
    if (!job) {
      throw new HttpError(400, '该任务没有可重试的失败项', 'NO_FAILED_ITEMS');
    }
    res.status(202).json({ job });
  });

  router.get('/api/episodes/:episodeId/export/srt', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const { episode, shots, assets } = resolveEpisodeBundle(ctx, episodeId);
    const assetMap = new Map(assets.map((asset) => [asset.id, asset] as const));
    const cues: string[] = [];
    let cursor = 0;
    for (const shot of shots) {
      const start = cursor;
      cursor += Math.max(0.1, shot.durationSec);
      const dialogue = shot.dialogue.trim();
      if (!dialogue) continue;
      const speaker = shot.speakerAssetId ? assetMap.get(shot.speakerAssetId) : undefined;
      const text = speaker ? `${speaker.name}：${dialogue}` : dialogue;
      cues.push(
        `${cues.length + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(cursor)}\n${text}\n`,
      );
    }
    const srt = cues.join('\n');
    const slug = safeFileSlug(episode.title);
    res.status(200);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="episode-${episode.id}.srt"; filename*=UTF-8''${encodeURIComponent(`${slug}.srt`)}`,
    );
    res.send(srt);
  });

  router.get('/api/episodes/:episodeId/export/shotlist', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const bundle = resolveEpisodeBundle(ctx, episodeId);
    const assetMap = new Map(bundle.assets.map((asset) => [asset.id, asset] as const));
    const sceneMap = new Map(bundle.scenes.map((scene) => [scene.id, scene] as const));
    const pins = ctx.store
      .listPins(bundle.project.id)
      .filter((pin) => bundle.shots.some((shot) => shot.id === pin.shotId));

    let cursor = 0;
    const rows = bundle.shots.map((shot, index) => {
      const start = cursor;
      cursor += shot.durationSec;
      const scene = shot.sceneId ? sceneMap.get(shot.sceneId) : undefined;
      const speaker = shot.speakerAssetId ? assetMap.get(shot.speakerAssetId) : undefined;
      const boundAssets = shot.boundAssetIds.map((id) => assetMap.get(id)).filter((item): item is Asset => Boolean(item));
      const shotPins = pins.filter((pin) => pin.shotId === shot.id);
      return {
        index: index + 1,
        id: shot.id,
        orderIndex: shot.orderIndex,
        title: shot.title,
        sceneId: shot.sceneId,
        sceneHeading: scene?.heading ?? '',
        location: scene?.location ?? '',
        timeOfDay: scene?.timeOfDay ?? '',
        shotSize: shot.shotSize,
        shotSizeLabel: shotSizeText(shot.shotSize),
        cameraMove: shot.cameraMove,
        cameraMoveLabel: cameraMoveText(shot.cameraMove),
        durationSec: shot.durationSec,
        startSec: Number(start.toFixed(2)),
        endSec: Number((start + shot.durationSec).toFixed(2)),
        transition: shot.transition,
        visualPrompt: shot.visualPrompt,
        negativePrompt: shot.negativePrompt,
        dialogue: shot.dialogue,
        speakerAssetId: shot.speakerAssetId,
        speakerName: speaker?.name ?? '',
        emotion: shot.emotion,
        status: shot.status,
        assigneeName: shot.assigneeName,
        assigneeRole: shot.assigneeRole,
        version: shot.version,
        startFrameUrl: shot.startFrameUrl,
        endFrameUrl: shot.endFrameUrl,
        videoUrl: shot.videoUrl,
        audioUrl: shot.audioUrl,
        boundAssets: boundAssets.map((asset) => ({ id: asset.id, name: asset.name, type: asset.type })),
        pinCount: shotPins.length,
        pins: shotPins,
      };
    });

    if ((queryString(req.query.format) ?? '').toLowerCase() === 'json') {
      res.json({
        projectId: bundle.project.id,
        projectTitle: bundle.project.title,
        episode: bundle.episode,
        generatedAt: new Date().toISOString(),
        totalDurationSec: Number(cursor.toFixed(2)),
        count: rows.length,
        shots: rows,
      });
      return;
    }

    const header = [
      '序号',
      '场次',
      '镜头标题',
      '景别',
      '运镜',
      '时长(秒)',
      '起始时间(秒)',
      '转场',
      '画面描述',
      '对白',
      '说话人',
      '情绪',
      '状态',
      '负责人',
      '版本',
      '首帧',
      '音频',
      '视频',
      '绑定资产',
      '批注数',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.index,
          row.sceneHeading,
          row.title,
          `${row.shotSizeLabel} (${row.shotSize})`,
          `${row.cameraMoveLabel} (${row.cameraMove})`,
          row.durationSec,
          row.startSec,
          row.transition,
          row.visualPrompt,
          row.dialogue,
          row.speakerName,
          row.emotion,
          row.status,
          row.assigneeName ?? '',
          row.version,
          row.startFrameUrl ?? '',
          row.audioUrl ?? '',
          row.videoUrl ?? '',
          row.boundAssets.map((asset) => `@${asset.name}`).join(' '),
          row.pinCount,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
    const slug = safeFileSlug(bundle.episode.title);
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shotlist-${bundle.episode.id}.csv"; filename*=UTF-8''${encodeURIComponent(`${slug}-shotlist.csv`)}`,
    );
    res.send(csv);
  });

  router.get('/api/episodes/:episodeId/export/production-pack', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const bundle = resolveEpisodeBundle(ctx, episodeId);
    const pack = buildEpisodeProductionPack(bundle);
    const format = (queryString(req.query.format) ?? '').toLowerCase();
    if (format === 'json') {
      res.json({ ...pack.manifest, manifest: pack.manifest });
      return;
    }
    const slug = safeFileSlug(bundle.episode.title);
    res.status(200);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="production-pack-${bundle.episode.id}.md"; filename*=UTF-8''${encodeURIComponent(`${slug}-production-pack.md`)}`,
    );
    res.send(pack.markdown);
  });

  router.get('/api/episodes/:episodeId/export/storyboard-html', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const bundle = resolveEpisodeBundle(ctx, episodeId);
    const assetMap = new Map(bundle.assets.map((asset) => [asset.id, asset] as const));
    const pins = ctx.store
      .listPins(bundle.project.id)
      .filter((pin) => bundle.shots.some((shot) => shot.id === pin.shotId));
    const totalDuration = bundle.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    const generatedAt = new Date().toISOString();
    const requestPin = (req.header('x-room-pin') ?? queryString(req.query.pin) ?? '').trim();
    const validPin =
      ctx.roomPin.isEnabled() && requestPin.length > 0 && ctx.roomPin.verify(requestPin)
        ? requestPin
        : '';
    const withPin = (url: string): string => {
      if (!validPin || !url.startsWith('/media/')) return url;
      return `${url}${url.includes('?') ? '&' : '?'}pin=${encodeURIComponent(validPin)}`;
    };

    const cards = bundle.shots
      .map((shot, index) => {
        const scene = shot.sceneId ? bundle.scenes.find((item) => item.id === shot.sceneId) : undefined;
        const speaker = shot.speakerAssetId ? assetMap.get(shot.speakerAssetId) : undefined;
        const bound = shot.boundAssetIds
          .map((id) => assetMap.get(id))
          .filter((item): item is Asset => Boolean(item));
        const imageUrl = shot.startFrameUrl || shot.endFrameUrl || '';
        const shotPins = pins.filter((pin) => pin.shotId === shot.id);
        const pinHtml =
          shotPins.length > 0
            ? `<ul class="pins">${shotPins
                .map(
                  (pin) =>
                    `<li>${esc(pin.frameTarget === 'end' ? '尾帧' : '首帧')} (${pin.xPercent}%, ${pin.yPercent}%)：${esc(
                      pin.content,
                    )}${pin.resolved ? ' <span class="resolved">已解决</span>' : ''}</li>`,
                )
                .join('')}</ul>`
            : '';
        return `<article class="card">
  <div class="frame-wrap">
    ${
      imageUrl
        ? `<img src="${escapeHtml(withPin(imageUrl))}" alt="${escapeHtml(shot.title)} 首帧"/>`
        : `<div class="placeholder">暂无首帧 · ${escapeHtml(shotSizeText(shot.shotSize))}</div>`
    }
    <span class="badge">SH-${String(index + 1).padStart(2, '0')}</span>
    <span class="duration">${shot.durationSec.toFixed(1)}s</span>
  </div>
  <div class="card-body">
    <div class="scene-line">${escapeHtml(scene?.heading ?? '未分场')}</div>
    <h3>${escapeHtml(shot.title)}</h3>
    <div class="meta">
      <span>${escapeHtml(shotSizeText(shot.shotSize))} · ${escapeHtml(shot.shotSize)}</span>
      <span>${escapeHtml(cameraMoveText(shot.cameraMove))} · ${escapeHtml(shot.cameraMove)}</span>
      <span>${escapeHtml(shot.transition)}</span>
      <span class="status ${escapeHtml(shot.status)}">${escapeHtml(shot.status)}</span>
    </div>
    ${
      shot.visualPrompt
        ? `<p class="prompt">${escapeHtml(shot.visualPrompt)}</p>`
        : ''
    }
    ${
      shot.dialogue
        ? `<p class="dialogue"><strong>${escapeHtml(speaker?.name ?? '画外音')}</strong>「${escapeHtml(shot.dialogue)}」${
            shot.emotion ? `<em>${escapeHtml(shot.emotion)}</em>` : ''
          }</p>`
        : ''
    }
    ${
      bound.length > 0
        ? `<div class="chips">${bound.map((asset) => `<span class="chip">@${escapeHtml(asset.name)}</span>`).join('')}</div>`
        : ''
    }
    ${pinHtml}
  </div>
</article>`;
      })
      .join('\n');

    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(bundle.project.title)} · ${escapeHtml(bundle.episode.title)} · 分镜板</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; background: #0b0e17; color: #e5e7eb; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; border-bottom: 1px solid #263043; padding-bottom: 20px; margin-bottom: 28px; }
  header h1 { margin: 0 0 6px; font-size: 28px; letter-spacing: .5px; }
  header .sub { color: #94a3b8; font-size: 13px; }
  header .stats { text-align: right; font-size: 13px; color: #cbd5e1; line-height: 1.7; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 24px; }
  .card { background: #111827; border: 1px solid #263043; border-radius: 14px; overflow: hidden; break-inside: avoid; page-break-inside: avoid; display: flex; flex-direction: column; }
  .frame-wrap { position: relative; aspect-ratio: ${escapeHtml(
    bundle.project.aspectRatio.replace(':', ' / '),
  )}; background: #05070d; overflow: hidden; }
  .frame-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 13px; }
  .badge, .duration { position: absolute; top: 12px; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: .5px; background: rgba(5,8,15,.78); border: 1px solid rgba(255,255,255,.16); }
  .badge { left: 12px; color: #38bdf8; }
  .duration { right: 12px; color: #fbbf24; }
  .card-body { padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 10px; }
  .scene-line { color: #7dd3fc; font-size: 12px; letter-spacing: .3px; }
  .card-body h3 { margin: 0; font-size: 18px; line-height: 1.35; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: #cbd5e1; }
  .meta span { background: #1e293b; border: 1px solid #334155; border-radius: 6px; padding: 2px 8px; }
  .meta .status { color: #93c5fd; }
  .meta .status.approved { color: #86efac; border-color: #166534; }
  .prompt { margin: 0; font-size: 13px; line-height: 1.65; color: #cbd5e1; }
  .dialogue { margin: 0; font-size: 13px; line-height: 1.7; background: #0b1220; border-left: 3px solid #38bdf8; padding: 8px 10px; border-radius: 4px; }
  .dialogue em { color: #94a3b8; font-style: normal; margin-left: 8px; font-size: 11px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { font-size: 11px; color: #f0abfc; background: rgba(168,85,247,.12); border: 1px solid rgba(168,85,247,.35); padding: 1px 7px; border-radius: 999px; }
  .pins { margin: 4px 0 0; padding-left: 18px; font-size: 12px; color: #fcd34d; line-height: 1.65; }
  .resolved { color: #86efac; font-size: 11px; }
  footer { margin-top: 28px; color: #64748b; font-size: 12px; text-align: center; }
  @media print {
    body { background: #fff; color: #111; padding: 12mm; }
    header { border-color: #ccc; }
    header .sub, header .stats { color: #444; }
    .grid { grid-template-columns: repeat(2, 1fr); gap: 10mm; }
    .card { background: #fff; border-color: #bbb; }
    .card-body h3 { color: #111; }
    .prompt, .dialogue { color: #222; }
    .dialogue { background: #f5f5f5; }
    .meta span, .chip { color: #333; background: #f3f4f6; border-color: #ccc; }
    .badge, .duration { background: rgba(0,0,0,.7); color: #fff; }
  }
</style>
</head>
<body>
<header>
  <div>
    <div class="sub">DRAMAMESH · STORYBOARD · 分镜板</div>
    <h1>${escapeHtml(bundle.project.title)}</h1>
    <div class="sub">${escapeHtml(bundle.episode.title)} · ${escapeHtml(bundle.project.genre)} · ${escapeHtml(
      bundle.project.aspectRatio,
    )} · 视觉风格 ${escapeHtml(bundle.project.visualStyle)}</div>
  </div>
  <div class="stats">
    <div>${bundle.shots.length} 个镜头 · ${bundle.scenes.length} 场</div>
    <div>总时长约 ${totalDuration.toFixed(1)} 秒</div>
    <div>导出时间 ${escapeHtml(generatedAt)}</div>
  </div>
</header>
<main class="grid">
${cards || '<p class="placeholder">本集暂无分镜</p>'}
</main>
<footer>Generated by DramaMesh Studio · 局域网协作短剧工作台</footer>
</body>
</html>`;

    res.status(200);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  return router;
}
