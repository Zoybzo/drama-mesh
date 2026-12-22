import { describe, expect, it } from 'vitest';
import type { Asset, AssetSheetStyle, AssetType, Project } from '@drama-mesh/shared';
import {
  assetCardAspectRatio,
  buildAssetCardPrompt,
} from '../services/frame-service.js';

const project: Project = {
  id: 'proj_test',
  title: '宴会反击',
  logline: '私生女回府当众反击继母。',
  genre: '都市复仇',
  visualStyle: '电影质感都市',
  aspectRatio: '9:16',
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeAsset(type: AssetType, overrides: Partial<Asset> = {}): Asset {
  return {
    id: `asset_${type}`,
    projectId: project.id,
    type,
    name: type === 'character' ? '林夏' : type === 'scene' ? '酒店宴会厅' : '翡翠耳坠',
    summary: '测试资产',
    appearancePrompt: '黑色礼服，眼神锋利',
    consistencySeed: 'seed-123',
    voiceProfile: '',
    referenceImageUrl: '',
    wardrobes: [],
    tags: [],
    updatedBy: '测试导演',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('buildAssetCardPrompt sheet styles', () => {
  const character = makeAsset('character');

  it('stays backward compatible without a sheetStyle option', () => {
    const baseline = buildAssetCardPrompt(project, character);
    expect(baseline).not.toContain('character design sheet');
    expect(baseline).not.toContain('character costume turnaround sheet');
    expect(baseline).not.toContain('single full-body');
    expect(buildAssetCardPrompt(project, character, {})).toBe(baseline);
  });

  it('injects the closeup turnaround composition spec for characters', () => {
    const prompt = buildAssetCardPrompt(project, character, {
      sheetStyle: 'closeup_turnaround',
    });
    expect(prompt).toContain('character design sheet');
    expect(prompt).toContain('head-and-shoulders close-up portrait');
    expect(prompt).toContain('front/side/back three-view turnaround');
    expect(prompt).toContain('consistent face, hair and costume across all views');
    expect(prompt).toContain('no text labels');
  });

  it('injects the headless costume turnaround spec for characters', () => {
    const prompt = buildAssetCardPrompt(project, character, {
      sheetStyle: 'headless_turnaround',
    });
    expect(prompt).toContain('character costume turnaround sheet');
    expect(prompt).toContain('cropped at neck');
    expect(prompt).toContain('crisp fabric folds and silhouette');
    expect(prompt).toContain('no text labels');
  });

  it('injects the single portrait spec for characters', () => {
    const prompt = buildAssetCardPrompt(project, character, { sheetStyle: 'portrait' });
    expect(prompt).toContain(
      'single full-body or three-quarter character standing portrait',
    );
    expect(prompt).toContain('crisp lighting highlighting face and costume details');
  });

  it('does not inject character composition specs for scene or prop assets', () => {
    for (const type of ['scene', 'prop'] as const) {
      for (const sheetStyle of [
        'closeup_turnaround',
        'headless_turnaround',
        'portrait',
      ] as AssetSheetStyle[]) {
        const prompt = buildAssetCardPrompt(project, makeAsset(type), { sheetStyle });
        expect(prompt).not.toContain('character design sheet');
        expect(prompt).not.toContain('character costume turnaround sheet');
        expect(prompt).not.toContain('standing portrait');
      }
    }
  });
});

describe('assetCardAspectRatio sheet styles', () => {
  it('uses 16:9 for turnaround sheets on characters', () => {
    const character = makeAsset('character');
    expect(assetCardAspectRatio(character, 'closeup_turnaround')).toBe('16:9');
    expect(assetCardAspectRatio(character, 'headless_turnaround')).toBe('16:9');
  });

  it('keeps 3:4 for character portraits, defaults and props', () => {
    expect(assetCardAspectRatio(makeAsset('character'), 'portrait')).toBe('3:4');
    expect(assetCardAspectRatio(makeAsset('character'))).toBe('3:4');
    expect(assetCardAspectRatio(makeAsset('prop'), 'closeup_turnaround')).toBe('3:4');
  });

  it('keeps 16:9 for scenes regardless of sheetStyle', () => {
    const scene = makeAsset('scene');
    expect(assetCardAspectRatio(scene)).toBe('16:9');
    expect(assetCardAspectRatio(scene, 'portrait')).toBe('16:9');
  });
});
