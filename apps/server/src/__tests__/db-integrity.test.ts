import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, SCHEMA_VERSION } from '../db/schema.js';
import { SqliteDatabase } from '../db/sqlite.js';
import {
  StoreError,
  StudioStore,
  type CreateAssetData,
  type CreateSceneData,
  type CreateShotData,
} from '../db/store.js';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

function expectStoreError(fn: () => unknown, code: string): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(StoreError);
  expect((thrown as StoreError).code).toBe(code);
}

async function withTempDatabase(run: (db: SqliteDatabase) => void): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'dramamesh-db-integrity-'));
  const db = new SqliteDatabase(path.join(dir, 'integrity.sqlite'));
  try {
    run(db);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const PROJECT_SEED: {
  logline: string;
  genre: string;
  visualStyle: string;
  aspectRatio: '9:16';
} = {
  logline: '回归测试',
  genre: '都市',
  visualStyle: '电影感都市',
  aspectRatio: '9:16',
};

function createProject(store: StudioStore, title: string) {
  return store.createProject({ title, ...PROJECT_SEED }, '测试导演');
}

function createTestAsset(
  store: StudioStore,
  projectId: string,
  name: string,
  overrides: Partial<CreateAssetData> = {},
) {
  return store.createAsset(
    projectId,
    {
      type: 'character',
      name,
      summary: '',
      appearancePrompt: '',
      consistencySeed: `seed-${name}`,
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: [],
      ...overrides,
    },
    '测试导演',
  );
}

function createSceneData(overrides: Partial<CreateSceneData> = {}): CreateSceneData {
  return {
    heading: '第1场 · 内景 · 走廊 · 夜',
    location: '走廊',
    timeOfDay: '夜',
    action: '角色站在走廊尽头。',
    dialogueLines: [],
    notes: '',
    ...overrides,
  };
}

function createShotData(overrides: Partial<CreateShotData> = {}): CreateShotData {
  return {
    title: '测试镜头',
    shotSize: 'MS',
    cameraMove: 'static',
    durationSec: 4,
    transition: 'cut',
    visualPrompt: '过肩镜头，雨夜霓虹',
    negativePrompt: '',
    dialogue: '',
    emotion: '平静',
    boundAssetIds: [],
    status: 'draft',
    ...overrides,
  };
}

describe('SQLite migrations', () => {
  it('keeps render_jobs rows and failed_item_ids intact across repeated migrate(db) runs without rebuilding', async () => {
    await withTempDatabase((db) => {
      migrate(db);
      const store = new StudioStore(db);
      const { project, episode } = createProject(store, '迁移幂等性测试');
      const job = store.createJob({
        projectId: project.id,
        episodeId: episode.id,
        type: 'episode_mp4',
        totalItems: 3,
      });
      store.updateJob(job.id, {
        status: 'failed',
        progress: 50,
        stage: '渲染中断',
        totalItems: 3,
        completedItems: 1,
        outputUrl: '/media/render-out.mp4',
        error: '测试失败',
        failedItemIds: ['shot-1', 'shot-2'],
      });

      // A trigger disappears if the table gets renamed/recreated by the migration.
      db.exec(`
        CREATE TRIGGER test_render_jobs_preserved AFTER INSERT ON render_jobs
        BEGIN
          SELECT 1;
        END;
      `);
      const rootBefore = db.get<{ rootpage: number }>(
        `SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'render_jobs'`,
      )?.rootpage;

      migrate(db);
      migrate(db);

      const preserved = store.getJob(job.id);
      expect(preserved).toBeTruthy();
      expect(preserved?.failedItemIds).toEqual(['shot-1', 'shot-2']);
      expect(preserved?.outputUrl).toBe('/media/render-out.mp4');
      expect(preserved?.error).toBe('测试失败');
      expect(preserved?.progress).toBe(50);
      expect(preserved?.totalItems).toBe(3);
      expect(preserved?.completedItems).toBe(1);

      const trigger = db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'test_render_jobs_preserved'`,
      );
      expect(trigger?.name).toBe('test_render_jobs_preserved');
      const rootAfter = db.get<{ rootpage: number }>(
        `SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'render_jobs'`,
      )?.rootpage;
      expect(rootAfter).toBe(rootBefore);

      const fks = db.all<Record<string, unknown>>('PRAGMA foreign_key_list(render_jobs)');
      expect(fks.some((fk) => String(fk.from) === 'episode_id')).toBe(false);
      expect(fks.some((fk) => String(fk.from) === 'project_id')).toBe(true);
      expect(db.get<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(
        SCHEMA_VERSION,
      );
    });
  });

  it('rebuilds legacy render_jobs tables with an episode_id foreign key and preserves rows + failed_item_ids', async () => {
    await withTempDatabase((db) => {
      migrate(db);
      const store = new StudioStore(db);
      const { project, episode } = createProject(store, '旧版外键迁移测试');

      db.exec(`
        DROP TABLE render_jobs;
        CREATE TABLE render_jobs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          episode_id TEXT NOT NULL DEFAULT '' REFERENCES episodes(id) ON DELETE CASCADE,
          shot_id TEXT,
          type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued',
          progress REAL NOT NULL DEFAULT 0,
          stage TEXT NOT NULL DEFAULT '',
          total_items INTEGER,
          completed_items INTEGER,
          output_url TEXT,
          error TEXT,
          failed_item_ids TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_render_jobs_project ON render_jobs(project_id, created_at);
        CREATE INDEX idx_render_jobs_episode ON render_jobs(episode_id, created_at);
      `);

      const ts = '2026-01-01T00:00:00.000Z';
      const insertSql = `
        INSERT INTO render_jobs (id, project_id, episode_id, shot_id, type, status, progress, stage, total_items, completed_items, output_url, error, failed_item_ids, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
      db.run(
        insertSql,
        'job-legacy-1',
        project.id,
        episode.id,
        'shot-legacy',
        'episode_mp4',
        'failed',
        40,
        '失败',
        2,
        1,
        '/media/legacy.mp4',
        '渲染中断',
        JSON.stringify(['shot-legacy']),
        ts,
        ts,
      );
      db.run(
        insertSql,
        'job-legacy-2',
        project.id,
        episode.id,
        null,
        'batch_frames',
        'queued',
        0,
        '排队中',
        3,
        0,
        null,
        null,
        null,
        ts,
        ts,
      );

      const beforeFks = db.all<Record<string, unknown>>('PRAGMA foreign_key_list(render_jobs)');
      expect(beforeFks.some((fk) => String(fk.from) === 'episode_id')).toBe(true);

      migrate(db);

      const afterFks = db.all<Record<string, unknown>>('PRAGMA foreign_key_list(render_jobs)');
      expect(afterFks.some((fk) => String(fk.from) === 'episode_id')).toBe(false);
      expect(afterFks.some((fk) => String(fk.from) === 'project_id')).toBe(true);
      const columns = db
        .all<{ name: string }>('PRAGMA table_info(render_jobs)')
        .map((column) => column.name);
      expect(columns).toContain('failed_item_ids');

      const job1 = store.getJob('job-legacy-1');
      expect(job1).toMatchObject({
        id: 'job-legacy-1',
        projectId: project.id,
        episodeId: episode.id,
        shotId: 'shot-legacy',
        type: 'episode_mp4',
        status: 'failed',
        progress: 40,
        stage: '失败',
        totalItems: 2,
        completedItems: 1,
        outputUrl: '/media/legacy.mp4',
        error: '渲染中断',
        failedItemIds: ['shot-legacy'],
      });
      const job2 = store.getJob('job-legacy-2');
      expect(job2).toMatchObject({
        id: 'job-legacy-2',
        status: 'queued',
        progress: 0,
        stage: '排队中',
        totalItems: 3,
        completedItems: 0,
      });
      expect(job2?.shotId).toBeUndefined();
      expect(job2?.failedItemIds).toBeUndefined();

      // Project-level jobs without an episode are allowed once the legacy FK is gone.
      const inserted = store.createJob({
        projectId: project.id,
        episodeId: '',
        type: 'batch_assets',
        totalItems: 1,
      });
      expect(inserted.projectId).toBe(project.id);
      expect(inserted.episodeId).toBe('');
    });
  });

  it('upgrades legacy render_jobs tables that predate failed_item_ids without losing existing rows', async () => {
    await withTempDatabase((db) => {
      migrate(db);
      const store = new StudioStore(db);
      const { project, episode } = createProject(store, '旧版缺列迁移测试');

      db.exec(`
        DROP TABLE render_jobs;
        CREATE TABLE render_jobs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          episode_id TEXT NOT NULL DEFAULT '' REFERENCES episodes(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued',
          progress REAL NOT NULL DEFAULT 0,
          stage TEXT NOT NULL DEFAULT '',
          output_url TEXT,
          error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      const ts = '2025-05-01T00:00:00.000Z';
      db.run(
        `INSERT INTO render_jobs (id, project_id, episode_id, type, status, progress, stage, output_url, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        'job-old-1',
        project.id,
        episode.id,
        'shot_video',
        'completed',
        100,
        '完成',
        '/media/old.mp4',
        null,
        ts,
        ts,
      );

      migrate(db);

      const job = store.getJob('job-old-1');
      expect(job).toMatchObject({
        id: 'job-old-1',
        projectId: project.id,
        episodeId: episode.id,
        type: 'shot_video',
        status: 'completed',
        progress: 100,
        stage: '完成',
        outputUrl: '/media/old.mp4',
      });
      expect(job?.failedItemIds).toBeUndefined();
      const columns = db
        .all<{ name: string }>('PRAGMA table_info(render_jobs)')
        .map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining(['shot_id', 'total_items', 'completed_items', 'failed_item_ids']),
      );
      const fks = db.all<Record<string, unknown>>('PRAGMA foreign_key_list(render_jobs)');
      expect(fks.some((fk) => String(fk.from) === 'episode_id')).toBe(false);
    });
  });
});

describe('StudioStore + project media integrity', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
  }, 60_000);

  afterAll(async () => {
    await t?.cleanup();
  });

  it('rejects duplicate ids in reorderScenes and reorderShots', () => {
    const store = t.instance.store;
    const { episode } = createProject(store, '重排去重校验');
    const sceneA = store.createScene(episode.id, createSceneData({ heading: '场次 A' }), '测试导演');
    const sceneB = store.createScene(episode.id, createSceneData({ heading: '场次 B' }), '测试导演');

    expectStoreError(
      () => store.reorderScenes(episode.id, [sceneA.id, sceneA.id], '测试导演'),
      'INVALID_REORDER',
    );
    expect(store.listScenesByEpisode(episode.id).map((scene) => scene.id)).toEqual([
      sceneA.id,
      sceneB.id,
    ]);
    expect(
      store.reorderScenes(episode.id, [sceneB.id, sceneA.id], '测试导演').map((scene) => scene.id),
    ).toEqual([sceneB.id, sceneA.id]);

    const shotA = store.createShot(
      episode.id,
      createShotData({ title: '镜头 A', boundAssetIds: [] }),
      '测试导演',
    );
    const shotB = store.createShot(
      episode.id,
      createShotData({ title: '镜头 B', boundAssetIds: [] }),
      '测试导演',
    );

    expectStoreError(
      () => store.reorderShots(episode.id, [shotA.id, shotA.id], '测试导演'),
      'INVALID_REORDER',
    );
    expect(store.listShotsByEpisode(episode.id).map((shot) => shot.id)).toEqual([
      shotA.id,
      shotB.id,
    ]);
    expect(
      store.reorderShots(episode.id, [shotB.id, shotA.id], '测试导演').map((shot) => shot.id),
    ).toEqual([shotB.id, shotA.id]);
  });

  it('createShot and updateShot reject cross-project or nonexistent boundAssetIds', async () => {
    const store = t.instance.store;
    const { project, episode } = createProject(store, '资产绑定校验项目 A');
    const other = createProject(store, '资产绑定校验项目 B');
    const assetA = createTestAsset(store, project.id, '角色 A');
    const assetB = createTestAsset(store, other.project.id, '角色 B');

    const validShot = store.createShot(
      episode.id,
      createShotData({ title: '合法绑定镜头', boundAssetIds: [assetA.id] }),
      '测试导演',
    );
    expect(validShot.boundAssetIds).toEqual([assetA.id]);

    expectStoreError(
      () =>
        store.createShot(
          episode.id,
          createShotData({ boundAssetIds: [assetB.id] }),
          '测试导演',
        ),
      'INVALID_REFERENCE',
    );
    expectStoreError(
      () =>
        store.createShot(
          episode.id,
          createShotData({ boundAssetIds: ['ghost-asset-id'] }),
          '测试导演',
        ),
      'INVALID_REFERENCE',
    );
    expectStoreError(
      () =>
        store.createShot(
          episode.id,
          createShotData({ boundAssetIds: [assetA.id, assetB.id] }),
          '测试导演',
        ),
      'INVALID_REFERENCE',
    );
    expectStoreError(
      () => store.updateShot(validShot.id, { boundAssetIds: [assetB.id] }, '测试导演'),
      'INVALID_REFERENCE',
    );
    expectStoreError(
      () => store.updateShot(validShot.id, { boundAssetIds: ['ghost-asset-id'] }, '测试导演'),
      'INVALID_REFERENCE',
    );
    expect(store.getShot(validShot.id)?.boundAssetIds).toEqual([assetA.id]);

    const updated = store.updateShot(
      validShot.id,
      { boundAssetIds: [assetA.id], title: '仍合法绑定' },
      '测试导演',
    );
    expect(updated?.boundAssetIds).toEqual([assetA.id]);

    const apiCreate = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episode.id}/shots`, {
      headers: actorHeaders('测试导演'),
      body: { title: '跨项目绑定', boundAssetIds: [assetB.id] },
    });
    expect(apiCreate.status).toBe(400);
    expect(apiCreate.body.code).toBe('INVALID_REFERENCE');

    const apiUpdate = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${validShot.id}`, {
      headers: actorHeaders('测试导演'),
      body: { boundAssetIds: ['nonexistent-asset-id'] },
    });
    expect(apiUpdate.status).toBe(400);
    expect(apiUpdate.body.code).toBe('INVALID_REFERENCE');
  });

  it('deleteAsset clears related shots.wardrobe_id and scenes.staging placements without harming other data', () => {
    const store = t.instance.store;
    const { project, episode } = createProject(store, '删除资产清理测试');
    const deletedAsset = createTestAsset(store, project.id, '将被删除角色', {
      wardrobes: [
        { id: 'wd-deleted-1', name: '红风衣', description: '旧服装' },
        { id: 'wd-deleted-2', name: '白衬衫', description: '旧服装' },
      ],
    });
    const keptAsset = createTestAsset(store, project.id, '保留角色', {
      wardrobes: [{ id: 'wd-kept', name: '蓝外套', description: '保留服装' }],
    });
    const scene = store.createScene(
      episode.id,
      createSceneData({
        heading: '第1场 · 站位清理',
        staging: {
          roomLabel: '旧仓库',
          placements: [
            {
              name: '被删角色',
              kind: 'character',
              assetId: deletedAsset.id,
              x: 20,
              y: 30,
              facing: 'SE',
              posture: 'standing',
              anchorNote: '靠门',
            },
            {
              name: '保留角色',
              kind: 'character',
              assetId: keptAsset.id,
              x: 70,
              y: 40,
              facing: 'NW',
              posture: 'sitting',
            },
            { name: '道具箱', kind: 'prop', x: 55, y: 75, facing: 'S', posture: 'standing' },
          ],
        },
      }),
      '测试导演',
    );
    const customTextScene = store.createScene(
      episode.id,
      createSceneData({
        heading: '第2场 · 手写走位',
        staging: {
          placements: [
            {
              name: '被删角色',
              kind: 'character',
              assetId: deletedAsset.id,
              x: 10,
              y: 10,
              facing: 'N',
              posture: 'standing',
            },
          ],
          blockingText: '导演手写走位，保留原文',
        },
      }),
      '测试导演',
    );
    const untouchedScene = store.createScene(
      episode.id,
      createSceneData({ heading: '第3场 · 无站位' }),
      '测试导演',
    );

    const shot = store.createShot(
      episode.id,
      createShotData({
        title: '关联被删资产镜头',
        boundAssetIds: [deletedAsset.id, keptAsset.id],
        speakerAssetId: deletedAsset.id,
        wardrobeId: 'wd-deleted-1',
      }),
      '测试导演',
    );
    const keptShot = store.createShot(
      episode.id,
      createShotData({
        title: '保留资产镜头',
        boundAssetIds: [keptAsset.id],
        wardrobeId: 'wd-kept',
      }),
      '测试导演',
    );

    const originalKeptPlacement = scene.staging?.placements.find(
      (placement) => placement.assetId === keptAsset.id,
    );
    expect(scene.staging?.placements).toHaveLength(3);

    expect(store.deleteAsset(deletedAsset.id)).toBe(true);
    expect(store.getAsset(deletedAsset.id)).toBeUndefined();

    const rawShot = t.instance.db.get<{
      wardrobe_id: string | null;
      speaker_asset_id: string | null;
      bound_asset_ids: string;
    }>('SELECT wardrobe_id, speaker_asset_id, bound_asset_ids FROM shots WHERE id = ?', shot.id);
    expect(rawShot?.wardrobe_id).toBeNull();
    expect(rawShot?.speaker_asset_id).toBeNull();
    expect(JSON.parse(rawShot?.bound_asset_ids ?? '[]')).toEqual([keptAsset.id]);
    const updatedShot = store.getShot(shot.id);
    expect(updatedShot?.wardrobeId).toBeUndefined();
    expect(updatedShot?.speakerAssetId).toBeUndefined();
    expect(updatedShot?.boundAssetIds).toEqual([keptAsset.id]);

    const keptShotAfter = store.getShot(keptShot.id);
    expect(keptShotAfter?.wardrobeId).toBe('wd-kept');
    expect(keptShotAfter?.boundAssetIds).toEqual([keptAsset.id]);

    const updatedScene = store.getScene(scene.id);
    expect(updatedScene?.staging?.roomLabel).toBe('旧仓库');
    expect(updatedScene?.staging?.placements).toHaveLength(2);
    expect(updatedScene?.staging?.placements.map((placement) => placement.name)).toEqual([
      '保留角色',
      '道具箱',
    ]);
    expect(updatedScene?.staging?.placements[0]).toMatchObject({
      id: originalKeptPlacement?.id,
      assetId: keptAsset.id,
      x: 70,
      y: 40,
      facing: 'NW',
      posture: 'sitting',
    });
    expect(updatedScene?.staging?.placements[1]).toMatchObject({
      kind: 'prop',
      x: 55,
      y: 75,
    });
    expect(updatedScene?.staging?.blockingText).toBe(scene.staging?.blockingText);

    const rawScene = t.instance.db.get<{ staging: string }>(
      'SELECT staging FROM scenes WHERE id = ?',
      scene.id,
    );
    const parsedStaging = JSON.parse(rawScene?.staging ?? '{}');
    expect(parsedStaging.roomLabel).toBe('旧仓库');
    expect(Array.isArray(parsedStaging.placements)).toBe(true);
    expect(parsedStaging.placements).toHaveLength(2);
    expect(typeof parsedStaging.blockingText).toBe('string');

    // Manual blocking text on another scene is preserved verbatim.
    const customAfter = store.getScene(customTextScene.id);
    expect(customAfter?.staging?.placements).toHaveLength(0);
    expect(customAfter?.staging?.blockingText).toBe('导演手写走位，保留原文');

    const untouchedAfter = store.getScene(untouchedScene.id);
    expect(untouchedAfter?.staging).toBeUndefined();
  });

  it('updateAsset marks derived reference views stale when referenceImageUrl changes', () => {
    const store = t.instance.store;
    const { project } = createProject(store, '参考视图过期测试');
    const asset = createTestAsset(store, project.id, '多视图角色', {
      referenceImageUrl: '/media/front-v1.png',
      referenceViews: [
        { kind: 'front_anchor', label: '正面锚点', imageUrl: '/media/front-v1.png', stale: false },
        { kind: 'closeup', label: '面部特写', imageUrl: '/media/closeup-v1.png', stale: false },
        { kind: 'side_90', label: '90°侧面', imageUrl: '/media/side-v1.png', stale: false },
      ],
    });

    const updated = store.updateAsset(
      asset.id,
      { referenceImageUrl: '/media/front-v2.png' },
      '测试导演',
    );
    expect(updated?.referenceImageUrl).toBe('/media/front-v2.png');
    expect(updated?.referenceViews?.find((view) => view.kind === 'front_anchor')).toMatchObject({
      imageUrl: '/media/front-v2.png',
    });
    expect(updated?.referenceViews?.find((view) => view.kind === 'front_anchor')?.stale).not.toBe(
      true,
    );
    expect(updated?.referenceViews?.find((view) => view.kind === 'closeup')?.stale).toBe(true);
    expect(updated?.referenceViews?.find((view) => view.kind === 'side_90')?.stale).toBe(true);

    const persisted = store.getAsset(asset.id);
    expect(
      persisted?.referenceViews
        ?.filter((view) => view.stale === true)
        .map((view) => view.kind),
    ).toEqual(['closeup', 'side_90']);

    // Explicit referenceViews payloads (like /generate-view) are respected as-is.
    const explicit = store.updateAsset(
      asset.id,
      {
        referenceImageUrl: '/media/front-v3.png',
        referenceViews: [
          {
            kind: 'front_anchor',
            label: '正面锚点',
            imageUrl: '/media/front-v3.png',
            stale: false,
          },
          {
            kind: 'closeup',
            label: '面部特写',
            imageUrl: '/media/closeup-v3.png',
            stale: false,
          },
        ],
      },
      '测试导演',
    );
    expect(explicit?.referenceViews?.find((view) => view.kind === 'front_anchor')?.imageUrl).toBe(
      '/media/front-v3.png',
    );
    expect(explicit?.referenceViews?.find((view) => view.kind === 'closeup')?.stale).toBe(false);

    const unrelated = store.updateAsset(asset.id, { name: '多视图角色改名' }, '测试导演');
    expect(unrelated?.referenceViews?.find((view) => view.kind === 'closeup')?.stale).toBe(false);

    // Also marks non-front views stale when there is no front_anchor view at all.
    const noFront = createTestAsset(store, project.id, '无正面锚点角色', {
      referenceImageUrl: '/media/nofront-v1.png',
      referenceViews: [
        { kind: 'detail', label: '细节特写', imageUrl: '/media/detail-v1.png', stale: false },
      ],
    });
    const noFrontUpdated = store.updateAsset(
      noFront.id,
      { referenceImageUrl: '/media/nofront-v2.png' },
      '测试导演',
    );
    expect(noFrontUpdated?.referenceViews?.find((view) => view.kind === 'detail')?.stale).toBe(
      true,
    );
  });

  it('DELETE /api/projects/:projectId removes only media files no longer referenced by any project', async () => {
    const store = t.instance.store;
    const projectA = createProject(store, '媒体清理项目 A');
    const projectB = createProject(store, '媒体清理项目 B');
    const saveMedia = (label: string) => {
      const saved = t.instance.media.saveBuffer(
        Buffer.from(`media-${label}`),
        '.png',
        `integrity-${label}-`,
      );
      return saved;
    };

    const sharedAssetFile = saveMedia('shared-asset');
    const sharedViewFile = saveMedia('shared-view');
    const sharedWardrobeFile = saveMedia('shared-wardrobe');
    const sharedHistoryFile = saveMedia('shared-history');
    const uniqueAFile = saveMedia('unique-a');
    const uniqueJobFile = saveMedia('unique-job');
    const keepBFile = saveMedia('keep-b');

    // Project A owns all the shared candidates plus files only it uses.
    createTestAsset(store, projectA.project.id, 'A角色一', {
      referenceImageUrl: sharedAssetFile.url,
      wardrobes: [
        { name: 'A服装', description: '', imageUrl: sharedWardrobeFile.url },
      ],
    });
    createTestAsset(store, projectA.project.id, 'A角色二', {
      referenceImageUrl: uniqueAFile.url,
      referenceViews: [{ kind: 'closeup', label: '面部特写', imageUrl: sharedViewFile.url }],
    });
    const shotA = store.createShot(
      projectA.episode.id,
      createShotData({ title: 'A镜头', boundAssetIds: [] }),
      '测试导演',
    );
    store.updateShot(shotA.id, { startFrameUrl: sharedHistoryFile.url }, '测试导演');
    const jobA = store.createJob({
      projectId: projectA.project.id,
      episodeId: projectA.episode.id,
      type: 'episode_mp4',
    });
    store.updateJob(jobA.id, { status: 'completed', outputUrl: uniqueJobFile.url });

    // Project B still references the shared URLs through all JSON/scalar paths.
    createTestAsset(store, projectB.project.id, 'B角色', {
      referenceImageUrl: sharedAssetFile.url,
      wardrobes: [
        { name: 'B服装', description: '', imageUrl: sharedWardrobeFile.url },
      ],
      referenceViews: [{ kind: 'closeup', label: '面部特写', imageUrl: sharedViewFile.url }],
    });
    const shotB = store.createShot(
      projectB.episode.id,
      createShotData({ title: 'B镜头', boundAssetIds: [] }),
      '测试导演',
    );
    store.updateShot(shotB.id, { startFrameUrl: sharedHistoryFile.url }, '测试导演');
    store.updateShot(shotB.id, { startFrameUrl: keepBFile.url }, '测试导演');
    expect(
      store.getShot(shotB.id)?.mediaHistory?.some((take) => take.url === sharedHistoryFile.url),
    ).toBe(true);

    const deleted = await api<any>(t.baseUrl, 'DELETE', `/api/projects/${projectA.project.id}`, {
      headers: actorHeaders('测试导演', 'director'),
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ ok: true, deletedId: projectA.project.id });

    await waitFor(() => !existsSync(uniqueAFile.filePath) && !existsSync(uniqueJobFile.filePath));
    expect(existsSync(uniqueAFile.filePath)).toBe(false);
    expect(existsSync(uniqueJobFile.filePath)).toBe(false);
    expect(existsSync(sharedAssetFile.filePath)).toBe(true);
    expect(existsSync(sharedViewFile.filePath)).toBe(true);
    expect(existsSync(sharedWardrobeFile.filePath)).toBe(true);
    expect(existsSync(sharedHistoryFile.filePath)).toBe(true);
    expect(existsSync(keepBFile.filePath)).toBe(true);

    expect(
      store.findReferencedMediaUrls([
        sharedAssetFile.url,
        sharedViewFile.url,
        sharedWardrobeFile.url,
        sharedHistoryFile.url,
        uniqueAFile.url,
        uniqueJobFile.url,
      ]),
    ).toEqual(
      new Set([
        sharedAssetFile.url,
        sharedViewFile.url,
        sharedWardrobeFile.url,
        sharedHistoryFile.url,
      ]),
    );

    const projectBAfter = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectB.project.id}`);
    expect(projectBAfter.status).toBe(200);
    const projectAAfter = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectA.project.id}`);
    expect(projectAAfter.status).toBe(404);
  });
});
