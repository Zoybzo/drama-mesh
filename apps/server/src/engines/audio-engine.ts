import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderSettings } from '@drama-mesh/shared';
import { hashString } from '../lib/common.js';
import { normalizeBaseUrl, synthesizeRemoteSpeech } from './ai-provider.js';

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type AudioEngineKind = 'remote' | 'say' | 'synth';

export interface GenerateVoiceAudioOptions {
  settings: ProviderSettings;
  ffmpegAvailable: boolean;
  speakerName?: string;
  voiceProfile?: string;
  /** Override text (used by episode export to merge multiple lines if needed). */
  textOverride?: string;
}

export interface GeneratedAudio {
  buffer: Buffer;
  extension: 'mp3' | 'wav';
  mimeType: string;
  engine: AudioEngineKind;
  durationSec: number;
  fallbackReason?: string;
}

/* -------------------------------------------------------------------------- */
/* Process helpers                                                             */
/* -------------------------------------------------------------------------- */

interface ExecResult {
  stdout: string;
  stderr: string;
}

function runCommand(command: string, args: string[], timeoutMs: number): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

function cleanSpeechText(text: string): string {
  return (
    (text ?? '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[◆◇■□★☆●○▲△▼▽※#*`>_~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 900) || '……'
  );
}

export function estimateSpeechDuration(text: string): number {
  const clean = cleanSpeechText(text);
  let units = 0;
  let pauses = 0;
  for (const ch of clean) {
    if (/\s/.test(ch)) {
      units += 0.35;
      continue;
    }
    if (/[，,、；;：:]/.test(ch)) {
      pauses += 0.16;
      continue;
    }
    if (/[。！？!?…]/.test(ch)) {
      pauses += 0.28;
      continue;
    }
    units += 1;
  }
  const seconds = 0.45 + units * 0.235 + pauses;
  return Math.round(Math.min(18, Math.max(1.2, seconds)) * 100) / 100;
}

/* -------------------------------------------------------------------------- */
/* Pure Node soft tone WAV synthesizer (fallback)                              */
/* -------------------------------------------------------------------------- */

export function synthesizeSoftVoiceWav(
  text: string,
  options: { speakerName?: string; voiceProfile?: string; sampleRate?: number } = {},
): { buffer: Buffer; durationSec: number } {
  const sampleRate = options.sampleRate ?? 22050;
  const durationSec = estimateSpeechDuration(text);
  const totalSamples = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(totalSamples);
  const seed = hashString(`${options.speakerName ?? 'narrator'}:${options.voiceProfile ?? ''}`);
  const voice = (options.voiceProfile ?? '').slice(0, 24);
  let baseFreq = 196 + (seed % 96);
  if (/女|柔和|温柔|清亮|少女|御姐/.test(`${options.speakerName ?? ''}${voice}`)) {
    baseFreq = 250 + (seed % 70);
  }
  if (/低沉|男|冷静|克制|压迫/.test(`${options.speakerName ?? ''}${voice}`)) {
    baseFreq = 155 + (seed % 55);
  }
  const clean = cleanSpeechText(text);
  const rate = /慢|舒缓|低沉|克制/.test(voice) ? 0.2 : /快|急促|清亮|兴奋/.test(voice) ? 0.145 : 0.175;
  const gap = rate * 0.28;
  let cursor = Math.floor(0.12 * sampleRate);
  let charIndex = 0;
  for (const ch of clean) {
    if (cursor >= totalSamples) break;
    if (/\s/.test(ch)) {
      cursor += Math.floor(0.08 * sampleRate);
      continue;
    }
    let pause = gap;
    let pitchShift = 0;
    if (/[，,、；;：:]/.test(ch)) pause += 0.13;
    else if (/[。！？!?…]/.test(ch)) {
      pause += 0.22;
      pitchShift = /[？?]/.test(ch) ? 0.14 : /[！!]/.test(ch) ? 0.08 : -0.06;
    }
    if (/[，,、；;：:。！？!?…]/.test(ch)) {
      cursor += Math.floor(pause * sampleRate);
      continue;
    }
    charIndex += 1;
    // Slight deterministic prosody contour per syllable.
    const contour = Math.sin(charIndex * 1.7 + (seed % 10)) * 0.05 + pitchShift;
    const freq = baseFreq * (1 + contour);
    const syllableSamples = Math.max(
      Math.floor(0.11 * sampleRate),
      Math.floor((rate + (charIndex % 3) * 0.012) * sampleRate),
    );
    const end = Math.min(totalSamples, cursor + syllableSamples);
    const length = end - cursor;
    for (let i = 0; i < length; i += 1) {
      const progress = i / Math.max(1, length);
      const t = i / sampleRate;
      const attack = Math.min(1, progress / 0.16);
      const release = Math.min(1, (1 - progress) / 0.3);
      const envelope = Math.max(0, attack * release);
      const vibrato = 1 + Math.sin(2 * Math.PI * 5.1 * t) * 0.006;
      const phase = 2 * Math.PI * freq * vibrato * t;
      const tone =
        Math.sin(phase) * 0.62 +
        Math.sin(phase * 2) * 0.2 +
        Math.sin(phase * 3) * 0.06;
      const softEdge = Math.sin(Math.PI * progress);
      samples[cursor + i] = (samples[cursor + i] ?? 0) + tone * envelope * (0.62 + softEdge * 0.38) * 0.36;
    }
    cursor = end + Math.floor(gap * sampleRate);
  }
  // Gentle overall fade in/out to avoid clicks.
  const fadeSamples = Math.min(totalSamples, Math.floor(0.06 * sampleRate));
  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = i / fadeSamples;
    samples[i] = (samples[i] ?? 0) * gain;
    samples[totalSamples - 1 - i] = (samples[totalSamples - 1 - i] ?? 0) * gain;
  }

  const dataBytes = totalSamples * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  const pcm = Buffer.alloc(dataBytes);
  for (let i = 0; i < totalSamples; i += 1) {
    const value = Math.max(-1, Math.min(1, (samples[i] ?? 0) * 1.15));
    pcm.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  return { buffer: Buffer.concat([header, pcm]), durationSec };
}

/* -------------------------------------------------------------------------- */
/* macOS `say` probe + voice selection                                        */
/* -------------------------------------------------------------------------- */

interface SayProbe {
  available: boolean;
  chineseVoices: string[];
}

let sayProbePromise: Promise<SayProbe> | null = null;

async function probeSay(): Promise<SayProbe> {
  if (process.platform !== 'darwin') return { available: false, chineseVoices: [] };
  try {
    const { stdout } = await runCommand('say', ['-v', '?'], 5000);
    const chineseVoices: string[] = [];
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // Format: "Tingting             zh_CN    # 您好，我叫婷婷。"
      if (/\bzh_CN\b|\bzh_TW\b|\bzh_HK\b/.test(trimmed)) {
        const name = trimmed.split(/\s{2,}/)[0]?.trim();
        if (name && !chineseVoices.includes(name)) chineseVoices.push(name);
      }
    }
    return { available: true, chineseVoices };
  } catch {
    return { available: false, chineseVoices: [] };
  }
}

export function resetSayProbeForTests(): void {
  sayProbePromise = null;
  ffmpegMp3Encoder = null;
}

function getSayProbe(): Promise<SayProbe> {
  if (!sayProbePromise) sayProbePromise = probeSay();
  return sayProbePromise;
}

function pickVoice(chineseVoices: string[], speakerName: string, voiceProfile: string): string | null {
  if (chineseVoices.length === 0) return null;
  // Deterministic choice per speaker, with a voice-profile bias.
  const seed = hashString(`${speakerName}:${voiceProfile}`);
  const preferred = chineseVoices.find((voice) =>
    /Tingting|Meijia|Sinji|Xiaoxiao|婷婷|美佳/i.test(voice),
  );
  if (preferred && seed % 3 !== 1) return preferred;
  return chineseVoices[seed % chineseVoices.length] ?? chineseVoices[0] ?? null;
}

function sayRateFor(voiceProfile: string): number {
  if (/慢|舒缓|低沉|克制|悲伤/.test(voiceProfile)) return 160;
  if (/快|急促|清亮|兴奋|俏皮/.test(voiceProfile)) return 205;
  return 182;
}

/* -------------------------------------------------------------------------- */
/* ffmpeg MP3 encoder probe                                                    */
/* -------------------------------------------------------------------------- */

let ffmpegMp3Encoder: Promise<boolean> | null = null;

function supportsMp3Encoder(): Promise<boolean> {
  if (!ffmpegMp3Encoder) {
    ffmpegMp3Encoder = (async () => {
      try {
        const { stdout } = await runCommand('ffmpeg', ['-hide_banner', '-encoders'], 6000);
        return /libmp3lame|libshine|mp3\b/i.test(stdout);
      } catch {
        return false;
      }
    })();
  }
  return ffmpegMp3Encoder;
}

async function convertAiffToAudio(
  aiffPath: string,
  outputBase: string,
  ffmpegPath: string,
): Promise<{ buffer: Buffer; extension: 'mp3' | 'wav' } | null> {
  const preferMp3 = await supportsMp3Encoder();
  const attempts: Array<{ extension: 'mp3' | 'wav'; args: string[] }> = [];
  if (preferMp3) {
    attempts.push({
      extension: 'mp3',
      args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', aiffPath, '-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', `${outputBase}.mp3`],
    });
  }
  attempts.push({
    extension: 'wav',
    args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', aiffPath, '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le', `${outputBase}.wav`],
  });
  for (const attempt of attempts) {
    try {
      await runCommand(ffmpegPath, attempt.args, 20000);
      const buffer = await readFile(`${outputBase}.${attempt.extension}`);
      if (buffer.length > 500) {
        return { buffer, extension: attempt.extension };
      }
    } catch {
      // Try next codec/container.
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Voice resolution                                                            */
/* -------------------------------------------------------------------------- */

const OPENAI_PRESET_VOICES = new Set([
  'alloy',
  'ash',
  'coral',
  'echo',
  'fable',
  'onyx',
  'nova',
  'sage',
  'shimmer',
  'verse',
]);

/**
 * Resolves a character voice profile to a valid remote TTS voice id.
 * Explicit provider voice ids (alloy/nova, zh-CN-*, cosyvoice-*, etc.) pass
 * through; descriptive Chinese profiles map to OpenAI preset voices by gender
 * and style, falling back to the configured default voice.
 */
export function resolveRemoteVoice(
  voiceProfile: string | undefined,
  defaultVoice: string | undefined,
): string {
  const fallback = (defaultVoice ?? '').trim() || 'alloy';
  const profile = (voiceProfile ?? '').trim();
  if (!profile) return fallback;
  const lower = profile.toLowerCase();
  if (OPENAI_PRESET_VOICES.has(lower)) return lower;
  if (/^(zh-cn-|zh-tw-|zh-hk-|cosyvoice-|edge-|azure-|volcengine-|eleven-|minimax-)/i.test(profile)) {
    return profile;
  }
  const female = /女|女性|女生|female|woman|girl|御姐|少女|清亮|温柔|柔和|甜/.test(profile);
  const male = /男|男性|男生|male|man|低沉|冷静|克制|旁白|沉稳|浑厚|沙哑/.test(profile);
  if (female) {
    if (/少女|清亮|俏皮|活泼|可爱|甜/.test(profile)) return 'coral';
    if (lower.includes('shimmer')) return 'shimmer';
    return 'nova';
  }
  if (male) {
    if (/低沉|沉稳|浑厚|酷|压迫/.test(profile)) return 'onyx';
    return 'echo';
  }
  if (/童|小孩|child|kid/.test(profile)) return 'fable';
  return fallback;
}

/* -------------------------------------------------------------------------- */
/* Public engine                                                               */
/* -------------------------------------------------------------------------- */

export async function generateVoiceAudio(
  text: string,
  options: GenerateVoiceAudioOptions,
): Promise<GeneratedAudio> {
  const speechText = cleanSpeechText(options.textOverride ?? text);
  const { settings, ffmpegAvailable } = options;
  const speakerName = options.speakerName ?? '';
  const voiceProfile = options.voiceProfile ?? '';
  let fallbackReason: string | undefined;

  // 1. Remote OpenAI-compatible TTS when configured in hybrid mode.
  if (
    settings.mode === 'hybrid' &&
    settings.tts.enabled &&
    normalizeBaseUrl(settings.tts.baseUrl).length > 0
  ) {
    try {
      const voice = resolveRemoteVoice(voiceProfile, settings.tts.defaultVoice);
      const remote = await synthesizeRemoteSpeech(settings, speechText, voice);
      if (remote && remote.length > 200) {
        const isRiff = remote.subarray(0, 4).toString('ascii') === 'RIFF';
        return {
          buffer: remote,
          extension: isRiff ? 'wav' : 'mp3',
          mimeType: isRiff ? 'audio/wav' : 'audio/mpeg',
          engine: 'remote',
          durationSec: estimateSpeechDuration(speechText),
        };
      }
      fallbackReason = '远程 TTS 返回空音频，已回退本地语音合成';
    } catch (error) {
      fallbackReason = `远程 TTS 失败：${error instanceof Error ? error.message : String(error)}`;
      console.warn('[audio-engine] remote TTS failed, falling back to local voice:', error);
    }
  }

  // 2. macOS `say` -> ffmpeg -> wav/mp3.
  if (ffmpegAvailable) {
    const probe = await getSayProbe();
    if (probe.available) {
      const workDir = await mkdtemp(join(tmpdir(), 'dramamesh-voice-'));
      try {
        const aiffPath = join(workDir, 'voice.aiff');
        const voice = pickVoice(probe.chineseVoices, speakerName, voiceProfile);
        const rate = String(sayRateFor(voiceProfile));
        const attempts: string[][] = [];
        if (voice) attempts.push(['-v', voice, '-r', rate, '-o', aiffPath, speechText]);
        attempts.push(['-r', rate, '-o', aiffPath, speechText]);
        let sayOk = false;
        for (const args of attempts) {
          try {
            await runCommand('say', args, 20000);
            const info = await readFile(aiffPath);
            if (info.length > 500) {
              sayOk = true;
              break;
            }
          } catch {
            // Try next voice attempt.
          }
        }
        if (sayOk) {
          const converted = await convertAiffToAudio(aiffPath, join(workDir, 'voice-out'), 'ffmpeg');
          if (converted) {
            return {
              buffer: converted.buffer,
              extension: converted.extension,
              mimeType: converted.extension === 'mp3' ? 'audio/mpeg' : 'audio/wav',
              engine: 'say',
              durationSec: estimateSpeechDuration(speechText),
              ...(fallbackReason ? { fallbackReason } : {}),
            };
          }
        }
      } catch (error) {
        console.warn('[audio-engine] say synthesis failed, falling back to soft tone WAV:', error);
      } finally {
        await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  // 3. Pure Node soft voice-like tone track (zero dependency).
  const synth = synthesizeSoftVoiceWav(speechText, {
    speakerName,
    voiceProfile,
  });
  return {
    buffer: synth.buffer,
    extension: 'wav',
    mimeType: 'audio/wav',
    engine: 'synth',
    durationSec: synth.durationSec,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

/** Validate a WAV buffer header (RIFF/WAVE) — used by tests. */
export function isValidWav(buffer: Buffer): boolean {
  return (
    buffer.length > 44 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

/** Utility for tests / internal writes: write a buffer to a temp path. */
export async function writeTempAudio(buffer: Buffer, extension: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dramamesh-audio-'));
  const file = join(dir, `audio.${extension}`);
  await writeFile(file, buffer);
  return file;
}
