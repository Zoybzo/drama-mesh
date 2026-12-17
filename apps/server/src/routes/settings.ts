import { Router } from 'express';
import {
  PROVIDER_PRESETS,
  providerSettingsInputSchema,
  type ProviderEndpointConfig,
  type ProviderSettings,
  type ProviderSettingsInput,
  type ProviderSettingsPublic,
  type TtsProviderConfig,
  type VideoProviderConfig,
} from '@drama-mesh/shared';
import {
  testProviderEndpoint,
  toPublicProviderSettings,
  type ProviderKind,
} from '../engines/ai-provider.js';
import { HttpError, parseBody, type RouteContext } from './context.js';

// StudioStore on main does not persist Wave 4 agent prompt overrides; keep them per store instance.
const agentPromptOverrides = new WeakMap<RouteContext['store'], Record<string, string>>();

const PROVIDER_KINDS: readonly ProviderKind[] = ['llm', 'image', 'video', 'tts'];

function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && (PROVIDER_KINDS as readonly string[]).includes(value);
}

function mergeEndpoint(
  existing: ProviderEndpointConfig,
  incoming: ProviderSettingsInput['llm'],
): ProviderEndpointConfig {
  const trimmedKey = incoming.apiKey.trim();
  const apiKey =
    incoming.clearApiKey === true
      ? ''
      : trimmedKey.length > 0
        ? trimmedKey
        : existing.apiKey;
  return {
    enabled: incoming.enabled,
    baseUrl: incoming.baseUrl.trim(),
    model: incoming.model.trim(),
    apiKey,
  };
}

function mergeTtsEndpoint(
  existing: TtsProviderConfig,
  incoming: ProviderSettingsInput['tts'],
): TtsProviderConfig {
  return {
    ...mergeEndpoint(existing, incoming),
    defaultVoice: incoming.defaultVoice.trim(),
  };
}

function mergeVideoEndpoint(
  existing: VideoProviderConfig,
  incoming: ProviderSettingsInput['video'],
): VideoProviderConfig {
  const merged: VideoProviderConfig = mergeEndpoint(existing, incoming);
  merged.asyncMode = inputAsyncMode(incoming.asyncMode, existing.asyncMode);
  merged.pollPath =
    incoming.pollPath !== undefined ? incoming.pollPath.trim() : (existing.pollPath ?? '');
  return merged;
}

function inputAsyncMode(
  incoming: VideoProviderConfig['asyncMode'] | undefined,
  existing: VideoProviderConfig['asyncMode'] | undefined,
): NonNullable<VideoProviderConfig['asyncMode']> {
  return incoming ?? existing ?? 'auto';
}

export function createSettingsRouter(ctx: RouteContext): Router {
  const router = Router();

  router.get('/api/settings/providers', (_req, res) => {
    const settings = ctx.store.getSettings();
    const cachedPrompts = agentPromptOverrides.get(ctx.store);
    const prompts = cachedPrompts ?? settings.agentPrompts;
    const publicSettings: ProviderSettingsPublic = toPublicProviderSettings({
      ...settings,
      ...(prompts && Object.keys(prompts).length > 0 ? { agentPrompts: prompts } : {}),
    });
    res.json(publicSettings);
  });

  router.get('/api/settings/presets', (_req, res) => {
    res.json({ presets: PROVIDER_PRESETS });
  });

  router.put('/api/settings/providers', (req, res) => {
    const input = parseBody(providerSettingsInputSchema, req);
    const existing = ctx.store.getSettings();
    const existingPrompts = agentPromptOverrides.get(ctx.store) ?? existing.agentPrompts;
    const mergedPrompts: Record<string, string> = { ...(existingPrompts ?? {}) };
    if (input.agentPrompts) {
      for (const [role, value] of Object.entries(input.agentPrompts)) {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (trimmed.length === 0) {
          delete mergedPrompts[role];
        } else {
          mergedPrompts[role] = trimmed;
        }
      }
    }
    const merged: ProviderSettings = {
      mode: input.mode,
      llm: mergeEndpoint(existing.llm, input.llm),
      image: mergeEndpoint(existing.image, input.image),
      video: mergeVideoEndpoint(existing.video, input.video),
      tts: mergeTtsEndpoint(existing.tts, input.tts),
      ...(Object.keys(mergedPrompts).length > 0 ? { agentPrompts: mergedPrompts } : {}),
    };
    if (Object.keys(mergedPrompts).length > 0) {
      agentPromptOverrides.set(ctx.store, mergedPrompts);
    } else {
      agentPromptOverrides.delete(ctx.store);
    }
    const saved = ctx.store.saveSettings(merged);
    res.json(
      toPublicProviderSettings({
        ...saved,
        ...(Object.keys(mergedPrompts).length > 0 ? { agentPrompts: mergedPrompts } : {}),
      }),
    );
  });

  router.post('/api/settings/providers/test', async (req, res) => {
    const body = (req.body ?? {}) as { kind?: unknown };
    if (!isProviderKind(body.kind)) {
      throw new HttpError(400, '不支持的 Provider 类型，需为 llm / image / video / tts', 'INVALID_PROVIDER_KIND');
    }
    const settings = ctx.store.getSettings();
    const result = await testProviderEndpoint(settings, body.kind);
    res.json(result);
  });

  return router;
}
