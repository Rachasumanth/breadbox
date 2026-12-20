// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Voice transcription endpoint for browsers without (or with unreliable)
 * Web Speech API support. The web client records audio with MediaRecorder and
 * POSTs base64 audio here; we transcribe via the first configured backend:
 *
 *  1. `TRANSCRIBE_API_URL` (+ optional `TRANSCRIBE_API_KEY`, `TRANSCRIBE_MODEL`)
 *     — any OpenAI-compatible `/audio/transcriptions` endpoint.
 *  2. Fireworks audio transcription (`FIREWORKS_AUDIO_MODEL` + `FIREWORKS_API_KEY`,
 *     optional `FIREWORKS_BASE_URL`).
 *  3. Local `whisper` CLI on PATH (if installed).
 *  4. Otherwise 503 TRANSCRIBE_UNAVAILABLE (client falls back to in-browser WASM Whisper).
 */
import type { FastifyInstance } from 'fastify';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireSession } from './auth.js';
import { createRateLimiter } from './security.js';

/** Max base64 payload size (~7.5 MB of audio). */
const MAX_BASE64_CHARS = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const MIN_AUDIO_BYTES = 64;
const TRANSCRIBE_TIMEOUT_MS = 30_000;
const LOCAL_WHISPER_TIMEOUT_MS = 120_000;
const MIME_RE = /^(audio|application\/ogg)\/[A-Za-z0-9.+-]+$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

interface TranscribeBody {
  audioBase64?: unknown;
  mime?: unknown;
}

function audioExtension(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'mp4';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

async function transcribeRemote(url: string, apiKey: string | undefined, model: string, bytes: Buffer, mime: string): Promise<string> {
  const form = new FormData();
  const audioBytes = new Uint8Array(bytes);
  form.append('file', new Blob([audioBytes], { type: mime }), `audio.${audioExtension(mime)}`);
  form.append('model', model);
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS) });
  } catch (e) {
    const err = e as Error;
    const reason = err?.name === 'TimeoutError' ? 'timed out after 30s' : err?.message ?? String(e);
    throw new Error(`Transcription backend unreachable (${reason})`);
  }
  const raw = await res.text().catch(() => '');
  let parsed: any = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const detail = parsed?.error?.message ?? parsed?.error ?? parsed?.message ?? raw.slice(0, 200);
    throw new Error(`Transcription backend failed (${res.status}${detail ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''})`);
  }
  const text = typeof parsed?.text === 'string' ? parsed.text : typeof parsed === 'string' ? parsed : '';
  return text.trim();
}

// `which` spawns a process and used to run for every unauthenticated/remote-miss
// request. Cache both positive and negative lookups for the process lifetime;
// the disable switch remains dynamic for tests and controlled deployments.
let cachedLocalWhisper: string | null | undefined;
function findLocalWhisper(): string | null {
  if (process.env.TRANSCRIBE_DISABLE_LOCAL === '1') return null;
  if (cachedLocalWhisper !== undefined) return cachedLocalWhisper;
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['whisper'], { encoding: 'utf8', timeout: 5000 });
  if (probe.status !== 0) {
    cachedLocalWhisper = null;
    return null;
  }
  const first = (probe.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  cachedLocalWhisper = first ?? null;
  return cachedLocalWhisper;
}

async function transcribeLocalWhisper(cliPath: string, bytes: Buffer, mime: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'breadbox-voice-'));
  try {
    const base = 'audio';
    const filePath = join(dir, `${base}.${audioExtension(mime)}`);
    await writeFile(filePath, bytes);
    const model = process.env.TRANSCRIBE_WHISPER_MODEL ?? 'tiny';
    await new Promise<void>((resolve, reject) => {
      execFile(
        cliPath,
        [filePath, '--model', model, '--output_format', 'txt', '--output_dir', dir],
        { timeout: LOCAL_WHISPER_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
        (err) => {
          if (err) reject(new Error(`Local whisper CLI failed: ${err.message}`));
          else resolve();
        },
      );
    });
    const txt = await readFile(join(dir, `${base}.txt`), 'utf8');
    return txt.trim();
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function registerVoiceRoutes(app: FastifyInstance): void {
  const voiceLimiter = createRateLimiter({ defaultMax: 20, defaultWindowMs: 10 * 60 * 1000 });
  app.post('/api/agent/transcribe', async (req, reply) => {
    // Audio upload + transcription is a costly compute operation. Guest sessions
    // are supported, but completely anonymous requests are not.
    const user = requireSession(req, reply);
    if (!user) return;
    if (!voiceLimiter.allow(`voice:${user.id}:${req.ip}`)) {
      return reply.code(429).send({ ok: false, error: 'Too many transcription requests — try again in a few minutes.', code: 'RATE_LIMITED' });
    }
    const body = (req.body ?? {}) as TranscribeBody;
    const audioBase64Raw = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const audioBase64 = audioBase64Raw.replace(/\s+/g, '');
    const mime = typeof body.mime === 'string' && body.mime.trim() ? body.mime.trim() : 'audio/webm';

    if (!audioBase64) {
      return reply.code(400).send({ ok: false, error: 'audioBase64 is required', code: 'BAD_REQUEST' });
    }
    if (audioBase64.length > MAX_BASE64_CHARS) {
      return reply.code(400).send({ ok: false, error: 'Audio payload is too large (max ~10 MB base64).', code: 'AUDIO_TOO_LARGE' });
    }
    if (!MIME_RE.test(mime.split(';')[0].trim())) {
      return reply.code(400).send({ ok: false, error: `Unsupported audio MIME type "${mime.slice(0, 40)}".`, code: 'BAD_MIME' });
    }
    if (!BASE64_RE.test(audioBase64)) {
      return reply.code(400).send({ ok: false, error: 'audioBase64 is not valid base64.', code: 'BAD_BASE64' });
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(audioBase64, 'base64');
    } catch {
      return reply.code(400).send({ ok: false, error: 'audioBase64 could not be decoded.', code: 'BAD_BASE64' });
    }
    if (bytes.length < MIN_AUDIO_BYTES) {
      return reply.code(400).send({ ok: false, error: 'Audio clip is empty or too short.', code: 'AUDIO_TOO_SHORT' });
    }
    if (bytes.length > MAX_AUDIO_BYTES) {
      return reply.code(400).send({ ok: false, error: 'Audio payload is too large.', code: 'AUDIO_TOO_LARGE' });
    }

    try {
      const transcribeUrl = process.env.TRANSCRIBE_API_URL?.trim();
      if (transcribeUrl) {
        const text = await transcribeRemote(
          transcribeUrl,
          process.env.TRANSCRIBE_API_KEY?.trim() || undefined,
          process.env.TRANSCRIBE_MODEL?.trim() || 'whisper-1',
          bytes,
          mime,
        );
        return reply.send({ ok: true, text, backend: 'transcribe_api' });
      }

      const fwModel = process.env.FIREWORKS_AUDIO_MODEL?.trim();
      const fwKey = process.env.FIREWORKS_API_KEY?.trim();
      if (fwModel && fwKey) {
        const base = (process.env.FIREWORKS_BASE_URL?.trim() || 'https://api.fireworks.ai/inference/v1').replace(/\/$/, '');
        const text = await transcribeRemote(`${base}/audio/transcriptions`, fwKey, fwModel, bytes, mime);
        return reply.send({ ok: true, text, backend: 'fireworks' });
      }

      const localWhisper = findLocalWhisper();
      if (localWhisper) {
        const text = await transcribeLocalWhisper(localWhisper, bytes, mime);
        return reply.send({ ok: true, text, backend: 'local_whisper' });
      }

      return reply.code(503).send({
        ok: false,
        error: 'Server-side transcription is not configured',
        code: 'TRANSCRIBE_UNAVAILABLE',
      });
    } catch (e) {
      const message = (e as Error)?.message ?? String(e);
      return reply.code(502).send({ ok: false, error: message, code: 'TRANSCRIBE_FAILED' });
    }
  });
}
