// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cross-browser voice input hook.
 *
 * Strategy:
 *  1. Request the microphone with getUserMedia (works in every modern browser
 *     and surfaces permission errors cleanly).
 *  2. If the Web Speech API (SpeechRecognition / webkitSpeechRecognition) is
 *     available (Chrome, Edge, Safari), use it for low-latency streaming-free
 *     recognition. On non-permission errors (network, service unavailable, …)
 *     fall back to MediaRecorder with the already-open stream.
 *  3. MediaRecorder path (Firefox, and the Web Speech fallback): record, POST
 *     base64 audio to `/api/agent/transcribe`. If the server reports
 *     `TRANSCRIBE_UNAVAILABLE` (503), fall back to in-browser WASM Whisper via
 *     transformers.js loaded from a CDN (model cached across calls; needs
 *     internet the first time to download the model).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceStatus = 'idle' | 'listening' | 'transcribing';

export interface VoiceInputOptions {
  onTranscript?: (text: string) => void;
  onError?: (message: string) => void;
  onStatus?: (status: VoiceStatus) => void;
}

export interface VoiceInputController {
  supported: boolean;
  listening: boolean;
  busy: boolean;
  start: () => Promise<void>;
  stop: () => void;
  toggle: () => void;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const WHISPER_CDNS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1',
  'https://esm.sh/@huggingface/transformers@3',
];
const WHISPER_MODEL = 'Xenova/whisper-tiny.en';
/** Must stay under server limits in apps/api/src/voice.ts (10 MB base64 chars ≈ 7.5 MB binary). */
const MAX_BASE64_CHARS = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = Math.floor((MAX_BASE64_CHARS * 3) / 4) - 1024;
const MIN_AUDIO_BYTES = 64;
const TRANSCRIBE_TIMEOUT_MS = 30_000;
const SPEECH_STOP_TIMEOUT_MS = 1200;

let asrPipelinePromise: Promise<any> | null = null;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function micSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* keep probing */
    }
  }
  return undefined;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

/** Decode a recorded audio Blob and resample it to 16 kHz mono Float32 PCM. */
async function decodeTo16kMono(blob: Blob): Promise<Float32Array> {
  const Ctx = (window.AudioContext ?? (window as any).webkitAudioContext) as typeof AudioContext | undefined;
  if (!Ctx) throw new Error('Audio decoding is not supported in this browser.');
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new Ctx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } finally {
    void ctx.close?.().catch(() => {});
  }
  const targetRate = 16000;
  const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const OfflineCtx = (window.OfflineAudioContext ?? (window as any).webkitOfflineAudioContext) as typeof OfflineAudioContext | undefined;
  if (OfflineCtx) {
    const offline = new OfflineCtx(1, length, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }
  // Fallback: naive linear resample from the first channel.
  const srcData = decoded.getChannelData(0);
  const ratio = decoded.sampleRate / targetRate;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const idx = Math.min(srcData.length - 1, Math.floor(i * ratio));
    out[i] = srcData[idx] ?? 0;
  }
  return out;
}

async function getAsrPipeline(): Promise<any> {
  if (!asrPipelinePromise) {
    asrPipelinePromise = (async () => {
      let mod: any = null;
      let lastErr: unknown = null;
      for (const url of WHISPER_CDNS) {
        try {
          mod = await import(/* @vite-ignore */ url);
          if (mod) break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!mod) throw lastErr ?? new Error('Could not load transformers.js from CDN');
      const pipeline = mod.pipeline ?? mod.default?.pipeline;
      if (typeof pipeline !== 'function') throw new Error('transformers.js pipeline() unavailable');
      return pipeline('automatic-speech-recognition', WHISPER_MODEL);
    })();
    // Allow a later retry if the CDN/model download failed (e.g. transient offline).
    asrPipelinePromise.catch(() => {
      asrPipelinePromise = null;
    });
  }
  return asrPipelinePromise;
}

async function transcribeInBrowser(blob: Blob): Promise<string> {
  const audio = await decodeTo16kMono(blob);
  const pipe = await getAsrPipeline();
  const result = await pipe(audio, { sampling_rate: 16000 });
  const text = typeof result === 'string' ? result : typeof result?.text === 'string' ? result.text : '';
  return text.trim();
}

export function useVoiceInput(opts: VoiceInputOptions = {}): VoiceInputController {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const listeningRef = useRef(false);
  const busyRef = useRef(false);
  const startingRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedBytesRef = useRef(0);
  const sizeExceededRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const fallbackStartedRef = useRef(false);
  const mountedRef = useRef(true);
  const stopRequestedRef = useRef(false);
  const stopTimerRef = useRef<number | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const trackEndedCleanupRef = useRef<(() => void) | null>(null);

  const setStatus = useCallback((next: VoiceStatus) => {
    if (!mountedRef.current) return;
    listeningRef.current = next === 'listening';
    busyRef.current = next === 'transcribing';
    setListening(listeningRef.current);
    setBusy(busyRef.current);
    optsRef.current.onStatus?.(next);
  }, []);

  const emitError = useCallback((message: string) => {
    if (mountedRef.current) optsRef.current.onError?.(message);
  }, []);

  const clearStopTimer = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    trackEndedCleanupRef.current?.();
    trackEndedCleanupRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
    }
  }, []);

  const cleanupRecognition = useCallback(() => {
    clearStopTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
    }
  }, [clearStopTimer]);

  const cleanupAll = useCallback(() => {
    cleanupRecognition();
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
    }
    chunksRef.current = [];
    recordedBytesRef.current = 0;
    sizeExceededRef.current = false;
    stopStream();
  }, [cleanupRecognition, stopStream]);

  const transcribeBlob = useCallback(
    async (blob: Blob) => {
      if (!mountedRef.current) return;
      if (blob.size < MIN_AUDIO_BYTES) {
        setStatus('idle');
        emitError('No audio was recorded — try again.');
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        setStatus('idle');
        emitError('Recording is too large (max ~7 MB) — record a shorter clip and try again.');
        return;
      }
      setStatus('transcribing');
      const mime = blob.type || 'audio/webm';

      const runLocalFallback = async (reason?: string) => {
        if (!mountedRef.current) return;
        try {
          const text = await transcribeInBrowser(blob);
          if (!mountedRef.current) return;
          if (text) optsRef.current.onTranscript?.(text);
          else emitError('Could not make out any speech — try again closer to the mic.');
        } catch (e) {
          const detail = (e as Error)?.message ?? String(e);
          emitError(
            `On-device transcription requires internet for on-device transcription (it loads the Whisper model from a CDN)${reason ? ` — ${reason}` : ''}. ${detail ? `(${detail.slice(0, 120)})` : ''} Check your connection or type your request.`,
          );
        } finally {
          if (mountedRef.current) setStatus('idle');
        }
      };

      let audioBase64: string;
      try {
        audioBase64 = await blobToBase64(blob);
      } catch (e) {
        if (!mountedRef.current) return;
        setStatus('idle');
        emitError((e as Error)?.message ?? 'Could not read recorded audio.');
        return;
      }
      if (!mountedRef.current) return;
      if (audioBase64.length > MAX_BASE64_CHARS) {
        setStatus('idle');
        emitError('Recording is too large (max ~7 MB) — record a shorter clip and try again.');
        return;
      }

      const controller = new AbortController();
      transcribeAbortRef.current = controller;
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TRANSCRIBE_TIMEOUT_MS);

      let res: Response | null = null;
      try {
        res = await fetch('/api/agent/transcribe', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64, mime }),
          signal: controller.signal,
        });
      } catch {
        window.clearTimeout(timer);
        if (transcribeAbortRef.current === controller) transcribeAbortRef.current = null;
        if (!mountedRef.current) return;
        if (timedOut) {
          await runLocalFallback('transcription server timed out');
          return;
        }
        // Server unreachable — try in-browser WASM Whisper (needs CDN internet).
        await runLocalFallback('transcription server unreachable');
        return;
      } finally {
        window.clearTimeout(timer);
        if (transcribeAbortRef.current === controller) transcribeAbortRef.current = null;
      }

      if (!mountedRef.current) return;

      let json: any = null;
      try {
        json = await res.json();
      } catch {
        /* non-JSON body */
      }

      if (res.ok && json?.ok !== false && typeof json?.text === 'string') {
        const text = json.text.trim();
        if (!mountedRef.current) return;
        if (text) optsRef.current.onTranscript?.(text);
        else emitError('Could not make out any speech — try again closer to the mic.');
        setStatus('idle');
        return;
      }

      if (res.status === 503 && json?.code === 'TRANSCRIBE_UNAVAILABLE') {
        await runLocalFallback('server has no transcription backend configured');
        return;
      }

      if (!mountedRef.current) return;
      emitError(json?.error ? `Transcription failed: ${json.error}` : `Transcription failed (HTTP ${res.status}).`);
      setStatus('idle');
    },
    [emitError, setStatus],
  );

  const startRecorderPath = useCallback(
    (stream: MediaStream) => {
      if (typeof MediaRecorder === 'undefined') {
        emitError('Audio recording is not supported in this browser — type your request instead.');
        cleanupAll();
        setStatus('idle');
        return;
      }
      const mimeType = pickRecorderMime();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      } catch {
        try {
          recorder = new MediaRecorder(stream);
        } catch {
          emitError('Audio recording is not supported in this browser — type your request instead.');
          cleanupAll();
          setStatus('idle');
          return;
        }
      }
      recorderRef.current = recorder;
      chunksRef.current = [];
      recordedBytesRef.current = 0;
      sizeExceededRef.current = false;
      recorder.ondataavailable = (e) => {
        if (!e.data || e.data.size <= 0) return;
        recordedBytesRef.current += e.data.size;
        if (recordedBytesRef.current > MAX_AUDIO_BYTES) {
          sizeExceededRef.current = true;
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            cleanupAll();
            setStatus('idle');
            emitError('Recording exceeded maximum size (~7 MB) — try a shorter clip.');
          }
          return;
        }
        chunksRef.current.push(e.data);
      };
      recorder.onerror = () => {
        cleanupAll();
        setStatus('idle');
        emitError('Recording failed — check microphone permission.');
      };
      recorder.onstop = () => {
        const chunks = chunksRef.current;
        const exceeded = sizeExceededRef.current;
        chunksRef.current = [];
        recordedBytesRef.current = 0;
        sizeExceededRef.current = false;
        recorderRef.current = null;
        stopStream();
        if (!mountedRef.current) return;
        if (exceeded) {
          setStatus('idle');
          emitError('Recording exceeded maximum size (~7 MB) — try a shorter clip.');
          return;
        }
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type });
        void transcribeBlob(blob);
      };
      try {
        recorder.start(500);
      } catch {
        cleanupAll();
        setStatus('idle');
        emitError('Could not start audio recording.');
        return;
      }
      setStatus('listening');
    },
    [cleanupAll, emitError, setStatus, stopStream, transcribeBlob],
  );

  const startSpeechRecognition = useCallback(
    (stream: MediaStream, Ctor: SpeechRecognitionCtor) => {
      let rec: SpeechRecognitionLike;
      try {
        rec = new Ctor();
      } catch {
        startRecorderPath(stream);
        return;
      }
      recognitionRef.current = rec;
      fallbackStartedRef.current = false;
      stopRequestedRef.current = false;
      let gotResult = false;
      rec.lang = 'en-IN';
      rec.continuous = false;
      rec.interimResults = false;

      const fallbackToRecorder = () => {
        if (fallbackStartedRef.current) return;
        fallbackStartedRef.current = true;
        cleanupRecognition();
        // Stream is still open — reuse it for MediaRecorder.
        if (streamRef.current && streamRef.current.active) {
          startRecorderPath(streamRef.current);
        } else {
          stopStream();
          setStatus('idle');
          emitError('Voice input is unavailable in this browser — type your request instead.');
        }
      };

      rec.onresult = (e: any) => {
        clearStopTimer();
        const text = e?.results?.[0]?.[0]?.transcript;
        gotResult = true;
        recognitionRef.current = null;
        stopStream();
        if (typeof text === 'string' && text.trim()) optsRef.current.onTranscript?.(text.trim());
        setStatus('idle');
      };
      rec.onerror = (e: any) => {
        clearStopTimer();
        const code = String(e?.error ?? '');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          recognitionRef.current = null;
          stopStream();
          setStatus('idle');
          emitError('Microphone permission denied — allow microphone access in your browser settings and try again.');
          return;
        }
        if (code === 'aborted' && stopRequestedRef.current) return;
        fallbackToRecorder();
      };
      rec.onend = () => {
        clearStopTimer();
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        if (gotResult || stopRequestedRef.current) {
          stopStream();
          setStatus('idle');
          return;
        }
        fallbackToRecorder();
      };

      try {
        rec.start();
        setStatus('listening');
      } catch {
        fallbackToRecorder();
      }
    },
    [cleanupRecognition, clearStopTimer, emitError, setStatus, startRecorderPath, stopStream],
  );

  const start = useCallback(async () => {
    if (listeningRef.current || busyRef.current || startingRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      emitError(
        typeof window !== 'undefined' && !window.isSecureContext
          ? 'Voice input requires a secure (HTTPS) connection — open the app over HTTPS or localhost.'
          : 'Voice input is not supported in this browser — type your request instead.',
      );
      return;
    }
    startingRef.current = true;
    cleanupAll();
    stopRequestedRef.current = false;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      startingRef.current = false;
      const name = (e as Error)?.name ?? '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        emitError('Microphone permission denied — allow microphone access in your browser settings and try again.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        emitError('No microphone found on this device.');
      } else {
        emitError('Could not access the microphone — check your device and browser permissions.');
      }
      return;
    }
    startingRef.current = false;
    if (!mountedRef.current) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
      return;
    }
    streamRef.current = stream;
    const tracks = stream.getAudioTracks();
    const onTrackEnded = () => {
      if (streamRef.current !== stream) return;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          cleanupAll();
          setStatus('idle');
        }
      } else if (listeningRef.current) {
        cleanupAll();
        setStatus('idle');
        emitError('Microphone disconnected during recording.');
      }
    };
    for (const t of tracks) t.addEventListener?.('ended', onTrackEnded);
    trackEndedCleanupRef.current = () => {
      for (const t of tracks) t.removeEventListener?.('ended', onTrackEnded);
    };

    const Ctor = getSpeechRecognitionCtor();
    if (Ctor) startSpeechRecognition(stream, Ctor);
    else startRecorderPath(stream);
  }, [cleanupAll, emitError, setStatus, startRecorderPath, startSpeechRecognition]);

  const stop = useCallback(() => {
    stopRequestedRef.current = true;
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
      clearStopTimer();
      // Give SpeechRecognition a moment to deliver the final result; onend handles cleanup.
      stopTimerRef.current = window.setTimeout(() => {
        stopTimerRef.current = null;
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          stopStream();
          if (listeningRef.current) setStatus('idle');
        }
      }, SPEECH_STOP_TIMEOUT_MS);
      return;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop(); // onstop → transcribeBlob (sets 'transcribing')
      } catch {
        cleanupAll();
        setStatus('idle');
      }
      return;
    }
    stopStream();
    if (listeningRef.current) setStatus('idle');
  }, [cleanupAll, clearStopTimer, setStatus, stopStream]);

  const toggle = useCallback(() => {
    if (listeningRef.current) stop();
    else if (!busyRef.current) void start();
  }, [start, stop]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupAll();
    };
  }, [cleanupAll]);

  return { supported: micSupported(), listening, busy, start, stop, toggle };
}
