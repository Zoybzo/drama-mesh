import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROVIDER_SETTINGS } from '../db/store.js';
import { planBreakdown } from '../engines/script-engine.js';
import { actorHeaders, api, makeTestApp, type TestApp } from './helpers.js';

const SCRIPT_TEXT = [
  '第1场 内景 客厅 夜',
  '林夏站在窗边等待，雨声敲打玻璃。',
  '林夏（冷静）：你终于来了。',
  '周沉（慌乱）：听我解释，事情不是你想的那样。',
  '第2场 外景 街道 夜',
  '周沉冒雨赶来，路灯闪烁。',
  '周沉：我会证明给你看。',
].join('\n');

const LLM_REPLY = JSON.stringify({
  scenes: [
    {
      heading: '内景 · 客厅 · 夜',
      location: '客厅',
      timeOfDay: '夜',
      action: '林夏站在窗边等待，雨声敲打玻璃。',
      dialogueLines: [{ speaker: '林夏', emotion: '冷静', text: '你终于来了。' }],
    },
  ],
  shots: [],
});

type ChatMessage = { role?: string; content?: string };

class MockLlmServer {
  private server: http.Server;
  private requests: Array<{ messages: ChatMessage[] }> = [];
  url = '';

  constructor() {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk as Buffer));
      req.on('end', () => {
        if (req.url === '/chat/completions' && req.method === 'POST') {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages?: ChatMessage[] };
          this.requests.push({ messages: parsed.messages ?? [] });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: LLM_REPLY } }] }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('mock server failed to bind');
    this.url = `http://127.0.0.1:${address.port}`;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  lastUserMessage(): string {
    const last = this.requests.at(-1);
    return last?.messages.find((message) => message.role === 'user')?.content ?? '';
  }

  reset(): void {
    this.requests = [];
  }
}

function averageDuration(shots: Array<{ durationSec: number }>): number {
  return shots.reduce((sum, shot) => sum + shot.durationSec, 0) / shots.length;
}

describe('breakdown pacing & target duration', () => {
  const mock = new MockLlmServer();
  let app: TestApp | undefined;

  beforeAll(async () => {
    await mock.start();
    app = await makeTestApp();
  }, 60_000);

  afterAll(async () => {
    await app?.cleanup();
    await mock.close();
  });

  function localSettings() {
    return structuredClone(DEFAULT_PROVIDER_SETTINGS);
  }

  function hybridSettings() {
    const settings = localSettings();
    return {
      ...settings,
      mode: 'hybrid' as const,
      llm: {
        ...settings.llm,
        enabled: true,
        baseUrl: mock.url,
        apiKey: 'sk-test',
        model: 'mock-model',
      },
    };
  }

  it('keeps local defaults backwards compatible and applies fast/slow pacing durations', async () => {
    const settings = localSettings();
    const base = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [] });
    const standard = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [], pacing: 'standard' });
    const fast = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [], pacing: 'fast' });
    const slow = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [], pacing: 'slow' });

    expect(base.engine).toBe('local_studio');
    expect(base.shots.length).toBeGreaterThan(0);
    expect(standard.shots.map((shot) => shot.durationSec)).toEqual(base.shots.map((shot) => shot.durationSec));
    expect(fast.shots.length).toBeGreaterThan(0);
    expect(slow.shots.length).toBeGreaterThan(0);

    for (const shot of fast.shots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(2);
      expect(shot.durationSec).toBeLessThanOrEqual(3.5);
    }
    for (const shot of slow.shots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(6);
      expect(shot.durationSec).toBeLessThanOrEqual(9);
    }
    expect(averageDuration(fast.shots)).toBeLessThan(averageDuration(base.shots));
    expect(averageDuration(base.shots)).toBeLessThan(averageDuration(slow.shots));
  });

  it('uses targetDurationSec as baseline, clamps it to 1.5–15s, and overrides pacing presets', async () => {
    const settings = localSettings();
    const slow = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [], pacing: 'slow' });
    const targeted = await planBreakdown(SCRIPT_TEXT, {
      settings,
      existingAssets: [],
      pacing: 'slow',
      targetDurationSec: 4.5,
    });
    const tooLong = await planBreakdown(SCRIPT_TEXT, {
      settings,
      existingAssets: [],
      targetDurationSec: 99,
    });
    const tooShort = await planBreakdown(SCRIPT_TEXT, {
      settings,
      existingAssets: [],
      targetDurationSec: 0.1,
    });

    const avgTargeted = averageDuration(targeted.shots);
    expect(avgTargeted).toBeGreaterThanOrEqual(3.5);
    expect(avgTargeted).toBeLessThanOrEqual(5.5);
    expect(avgTargeted).toBeLessThan(averageDuration(slow.shots));
    for (const shot of targeted.shots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(1.5);
      expect(shot.durationSec).toBeLessThanOrEqual(15);
    }

    for (const shot of tooLong.shots) {
      expect(shot.durationSec).toBeGreaterThan(13);
      expect(shot.durationSec).toBeLessThanOrEqual(15);
    }
    for (const shot of tooShort.shots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(1.5);
      expect(shot.durationSec).toBeLessThanOrEqual(2);
    }
  });

  it('appends pacing guidance to the LLM user prompt without altering the script text', async () => {
    mock.reset();
    const settings = hybridSettings();
    const withTarget = await planBreakdown(SCRIPT_TEXT, {
      settings,
      existingAssets: [],
      pacing: 'fast',
      targetDurationSec: 3,
    });
    expect(withTarget.engine).toBe('llm');
    const userPromptFast = mock.lastUserMessage();
    expect(userPromptFast).toContain(SCRIPT_TEXT);
    expect(userPromptFast).toContain('【分镜节奏要求');
    expect(userPromptFast).toContain('紧凑爽点');
    expect(userPromptFast).toContain('2–4 秒');
    expect(userPromptFast).toContain('目标平均单镜时长约 3 秒');
    // The script body remains intact and comes before the pacing guide.
    expect(userPromptFast.indexOf(SCRIPT_TEXT)).toBeLessThan(userPromptFast.indexOf('【分镜节奏要求'));
    // Local fallback shots inside LLM normalization also respect the requested pacing.
    for (const shot of withTarget.shots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(1.5);
      expect(shot.durationSec).toBeLessThanOrEqual(3.5);
    }

    mock.reset();
    const slowOnly = await planBreakdown(SCRIPT_TEXT, {
      settings,
      existingAssets: [],
      pacing: 'slow',
    });
    expect(slowOnly.engine).toBe('llm');
    const userPromptSlow = mock.lastUserMessage();
    expect(userPromptSlow).toContain('舒缓');
    expect(userPromptSlow).toContain('6–10 秒');
    expect(userPromptSlow).not.toContain('目标平均单镜时长');

    mock.reset();
    const noPacing = await planBreakdown(SCRIPT_TEXT, { settings, existingAssets: [] });
    expect(noPacing.engine).toBe('llm');
    const userPromptPlain = mock.lastUserMessage();
    expect(userPromptPlain).not.toContain('【分镜节奏要求');
  });

  it('passes pacing and targetDurationSec through POST /api/projects/:projectId/ai/breakdown', async () => {
    if (!app) throw new Error('test app not initialized');
    const director = actorHeaders('导演·小周', 'director', '#F59E0B');
    const created = await api<any>(app.baseUrl, 'POST', '/api/projects', {
      headers: director,
      body: {
        title: '节奏透传测试',
        logline: '雨夜重逢。',
        genre: '悬疑',
        visualStyle: 'modern-urban-cinematic',
        aspectRatio: '9:16',
      },
    });
    expect(created.status).toBe(201);
    const projectId = created.body.project.id as string;

    const slowRes = await api<any>(app.baseUrl, 'POST', `/api/projects/${projectId}/ai/breakdown`, {
      headers: director,
      body: {
        scriptText: SCRIPT_TEXT,
        autoCreateAssets: true,
        autoCreateShots: true,
        pacing: 'slow',
        targetDurationSec: 6.5,
      },
    });
    expect(slowRes.status).toBe(200);
    expect(slowRes.body.engine).toBe('local_studio');
    expect(slowRes.body.createdShots.length).toBeGreaterThan(0);
    expect(averageDuration(slowRes.body.createdShots)).toBeGreaterThan(5.5);

    const fastRes = await api<any>(app.baseUrl, 'POST', `/api/projects/${projectId}/ai/breakdown`, {
      headers: director,
      body: {
        scriptText: SCRIPT_TEXT,
        autoCreateAssets: false,
        autoCreateShots: true,
        pacing: 'fast',
      },
    });
    expect(fastRes.status).toBe(200);
    expect(fastRes.body.createdShots.length).toBeGreaterThan(0);
    for (const shot of fastRes.body.createdShots) {
      expect(shot.durationSec).toBeGreaterThanOrEqual(2);
      expect(shot.durationSec).toBeLessThanOrEqual(3.5);
    }
  });
});
