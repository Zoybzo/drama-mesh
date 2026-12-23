import { afterEach, describe, expect, it } from 'vitest';
import type { Asset, ProjectOutline } from '@drama-mesh/shared';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

interface ImportOutlineAssetsResponse {
  created: Asset[];
  skippedCount: number;
  totalHints: number;
  revision: number;
}

const CHARACTER_NOTE = '黑色礼服，眼神锋利';
const SCENE_NOTE = '金碧辉煌的宴会厅，水晶灯下暗流涌动';
const PROP_NOTE = '继母压箱底的翡翠耳坠，内侧刻有林家旧印';

const testApps: TestApp[] = [];

async function setupApp(): Promise<TestApp> {
  const app = await makeTestApp();
  testApps.push(app);
  return app;
}

afterEach(async () => {
  const apps = testApps.splice(0);
  for (const app of apps) {
    await app.cleanup();
  }
});

function makeOutline(overrides: Partial<ProjectOutline> = {}): ProjectOutline {
  return {
    sourceSummary: '被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具。',
    adaptationNotes: '强钩子、快节奏，每集结尾留卡点。',
    coreConflict: '林夏要在三集内夺回母亲留下的股权，同时查出当年火灾真相。',
    targetEpisodeCount: 3,
    characters: [
      {
        name: '林夏',
        role: '女主',
        motivation: '夺回股权并查清母亲死因',
        arc: '从隐忍蛰伏到当众反击',
        appearanceHint: '冷白皮，黑色礼服，眼神锋利',
        voiceHint: '语速慢，句子短，带压着的火气',
      },
      {
        name: '顾沉',
        role: '男主 / 表面盟友',
        motivation: '借林夏之手扳倒继母',
        arc: '从旁观试探到暗中递刀',
        appearanceHint: '深灰西装，金丝眼镜',
        voiceHint: '客气、克制，尾音带笑',
      },
    ],
    hookTable: [],
    episodes: [],
    assetHints: [
      { type: 'character', name: '林夏', note: CHARACTER_NOTE },
      { type: 'scene', name: '酒店宴会厅', note: SCENE_NOTE },
      { type: 'prop', name: '翡翠耳坠', note: PROP_NOTE, isNarrativeProp: true },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createProject(t: TestApp, outline?: ProjectOutline): string {
  const { project } = t.instance.store.createProject(
    {
      title: '宴会反击',
      logline: '私生女回府当众反击继母。',
      genre: '都市复仇',
      visualStyle: '电影质感都市',
      aspectRatio: '9:16',
    },
    '测试导演',
  );
  if (outline) {
    t.instance.store.updateProject(project.id, { outline });
  }
  return project.id;
}

function postImport(t: TestApp, projectId: string, body?: unknown) {
  return api<ImportOutlineAssetsResponse>(
    t.baseUrl,
    'POST',
    `/api/projects/${projectId}/assets/import-from-outline`,
    {
      headers: actorHeaders('测试导演'),
      ...(body !== undefined ? { body } : {}),
    },
  );
}

describe('POST /api/projects/:projectId/assets/import-from-outline', () => {
  it('returns an empty result for a project without an outline', async () => {
    const t = await setupApp();
    const projectId = createProject(t);
    const before = t.instance.store.getProject(projectId)!;

    const res = await postImport(t, projectId);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      created: [],
      skippedCount: 0,
      totalHints: 0,
      revision: before.revision,
    });
    expect(t.instance.store.listAssets(projectId)).toEqual([]);
  });

  it('returns 404 for an unknown project id', async () => {
    const t = await setupApp();

    const res = await api(
      t.baseUrl,
      'POST',
      '/api/projects/proj_missing/assets/import-from-outline',
      { headers: actorHeaders('测试导演') },
    );

    expect(res.status).toBe(404);
  });

  it('merges assetHints and characters with appearanceHint, voiceHint, summary and tags', async () => {
    const t = await setupApp();
    const projectId = createProject(t, makeOutline());
    const before = t.instance.store.getProject(projectId)!;

    const res = await postImport(t, projectId);

    expect(res.status).toBe(200);
    expect(res.body.totalHints).toBe(4);
    expect(res.body.skippedCount).toBe(0);
    expect(res.body.created).toHaveLength(4);

    const byKey = new Map(
      res.body.created.map((asset) => [`${asset.type}:${asset.name}`, asset]),
    );

    const linxia = byKey.get('character:林夏')!;
    expect(linxia).toBeTruthy();
    expect(linxia.summary).toBe(
      '黑色礼服，眼神锋利；女主；夺回股权并查清母亲死因；从隐忍蛰伏到当众反击',
    );
    expect(linxia.appearancePrompt).toBe('冷白皮，黑色礼服，眼神锋利');
    expect(linxia.voiceProfile).toBe('语速慢，句子短，带压着的火气');
    expect(linxia.tags).toEqual(expect.arrayContaining(['大纲导入']));
    expect(linxia.tags).not.toContain('叙事关键道具');

    // 顾沉 is missing from assetHints and must still be created from characters.
    const guchen = byKey.get('character:顾沉')!;
    expect(guchen).toBeTruthy();
    expect(guchen.summary).toBe(
      '男主 / 表面盟友；借林夏之手扳倒继母；从旁观试探到暗中递刀',
    );
    expect(guchen.appearancePrompt).toBe('深灰西装，金丝眼镜');
    expect(guchen.voiceProfile).toBe('客气、克制，尾音带笑');
    expect(guchen.tags).toEqual(expect.arrayContaining(['大纲导入']));

    const prop = byKey.get('prop:翡翠耳坠')!;
    expect(prop).toBeTruthy();
    expect(prop.summary).toBe(PROP_NOTE);
    expect(prop.appearancePrompt).toBe(PROP_NOTE);
    expect(prop.voiceProfile).toBe('');
    expect(prop.tags).toEqual(expect.arrayContaining(['叙事关键道具', '大纲导入']));

    const scene = byKey.get('scene:酒店宴会厅')!;
    expect(scene).toBeTruthy();
    expect(scene.summary).toBe(SCENE_NOTE);
    expect(scene.appearancePrompt).toBe(SCENE_NOTE);
    expect(scene.voiceProfile).toBe('');
    expect(scene.tags).toEqual(['大纲导入']);

    expect(t.instance.store.listAssets(projectId)).toHaveLength(4);
    const after = t.instance.store.getProject(projectId)!;
    expect(res.body.revision).toBe(after.revision);
    expect(after.revision).toBeGreaterThan(before.revision);
  });

  it('is fully idempotent on repeated calls', async () => {
    const t = await setupApp();
    const projectId = createProject(t, makeOutline());

    const first = await postImport(t, projectId);
    expect(first.status).toBe(200);
    expect(first.body.created).toHaveLength(4);
    expect(first.body.totalHints).toBe(4);
    expect(first.body.skippedCount).toBe(0);

    const assetsAfterFirst = t.instance.store.listAssets(projectId);
    const revisionAfterFirst = t.instance.store.getProject(projectId)!.revision;

    const second = await postImport(t, projectId);
    expect(second.status).toBe(200);
    expect(second.body.created).toEqual([]);
    expect(second.body.totalHints).toBe(4);
    expect(second.body.skippedCount).toBe(4);
    expect(second.body.revision).toBe(revisionAfterFirst);
    expect(t.instance.store.listAssets(projectId)).toEqual(assetsAfterFirst);
    expect(t.instance.store.getProject(projectId)!.revision).toBe(revisionAfterFirst);
  });

  it('imports only selected keys with trimmed/lowercased matching and fills the rest later', async () => {
    const t = await setupApp();
    const projectId = createProject(t, makeOutline());

    const partial = await postImport(t, projectId, {
      keys: [' Character:林夏 ', 'SCENE:酒店宴会厅'],
    });

    expect(partial.status).toBe(200);
    expect(partial.body.totalHints).toBe(4);
    expect(partial.body.skippedCount).toBe(0);
    expect(partial.body.created).toHaveLength(2);
    expect(
      partial.body.created.map((asset) => `${asset.type}:${asset.name}`).sort(),
    ).toEqual(['character:林夏', 'scene:酒店宴会厅']);
    expect(
      t.instance.store
        .listAssets(projectId)
        .map((asset) => `${asset.type}:${asset.name}`)
        .sort(),
    ).toEqual(['character:林夏', 'scene:酒店宴会厅']);

    const rest = await postImport(t, projectId);

    expect(rest.status).toBe(200);
    expect(rest.body.totalHints).toBe(4);
    expect(rest.body.skippedCount).toBe(2);
    expect(rest.body.created).toHaveLength(2);
    expect(
      rest.body.created.map((asset) => `${asset.type}:${asset.name}`).sort(),
    ).toEqual(['character:顾沉', 'prop:翡翠耳坠']);
    expect(t.instance.store.listAssets(projectId)).toHaveLength(4);

    const repeat = await postImport(t, projectId);
    expect(repeat.status).toBe(200);
    expect(repeat.body.created).toEqual([]);
    expect(repeat.body.skippedCount).toBe(4);
    expect(t.instance.store.listAssets(projectId)).toHaveLength(4);
  });

  it('creates nothing and reports no skips when keys is an empty array', async () => {
    const t = await setupApp();
    const projectId = createProject(t, makeOutline());
    const before = t.instance.store.getProject(projectId)!;

    const res = await postImport(t, projectId, { keys: [] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      created: [],
      skippedCount: 0,
      totalHints: 4,
      revision: before.revision,
    });
    expect(t.instance.store.listAssets(projectId)).toEqual([]);
    expect(t.instance.store.getProject(projectId)!.revision).toBe(before.revision);
  });

  it('rejects invalid keys payloads with 400 VALIDATION_ERROR', async () => {
    const t = await setupApp();
    const projectId = createProject(t, makeOutline());

    const res = await postImport(t, projectId, { keys: 'bad' });

    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe('VALIDATION_ERROR');
    expect(t.instance.store.listAssets(projectId)).toEqual([]);
  });

  it('skips existing assets with the same type and normalized name without overwriting them', async () => {
    const t = await setupApp();
    const outline = makeOutline({
      characters: [
        {
          name: '林夏',
          role: '女主',
          motivation: '夺回股权',
          arc: '隐忍到反击',
          appearanceHint: '冷白皮',
        },
      ],
      assetHints: [
        { type: 'character', name: '林夏', note: '大纲里的新人设提示' },
        { type: 'prop', name: 'Secret Letter', note: '一封不能见光的密信' },
        { type: 'scene', name: '酒店宴会厅', note: SCENE_NOTE },
      ],
    });
    const projectId = createProject(t, outline);

    const existingCharacter = t.instance.store.createAsset(
      projectId,
      {
        type: 'character',
        name: '林夏',
        summary: '导演手改的定妆摘要',
        appearancePrompt: '导演定制的定妆提示词',
        consistencySeed: 'SEED-KEEP',
        voiceProfile: '已调好的声线',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['手工定妆'],
      },
      '测试导演',
    );
    const existingProp = t.instance.store.createAsset(
      projectId,
      {
        type: 'prop',
        name: ' secret letter ',
        summary: '手工建的道具摘要',
        appearancePrompt: '手工道具提示词',
        consistencySeed: 'SEED-PROP',
        voiceProfile: '',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['手工道具'],
      },
      '测试导演',
    );

    const res = await postImport(t, projectId);

    expect(res.status).toBe(200);
    expect(res.body.totalHints).toBe(3);
    expect(res.body.skippedCount).toBe(2);
    expect(res.body.created.map((asset) => `${asset.type}:${asset.name}`)).toEqual([
      'scene:酒店宴会厅',
    ]);

    const assets = t.instance.store.listAssets(projectId);
    expect(assets).toHaveLength(3);
    expect(assets.find((asset) => asset.id === existingCharacter.id)).toEqual(existingCharacter);
    expect(assets.find((asset) => asset.id === existingProp.id)).toEqual(existingProp);
    expect(
      assets.filter(
        (asset) =>
          asset.type === 'character' && asset.name.trim().toLowerCase() === '林夏',
      ),
    ).toHaveLength(1);
    expect(
      assets.filter(
        (asset) =>
          asset.type === 'prop' && asset.name.trim().toLowerCase() === 'secret letter',
      ),
    ).toHaveLength(1);
  });
});
