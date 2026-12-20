import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { compileDigitalTwin, type DigitalTwinManifest } from '@breadbox/digital-twin';
import type { Part, ProjectDoc } from '../types';
import { compile as compileFirmwareApi } from '../api';
import { SimEngineClient, type SimUiState } from './SimEngineClient';

function makeLookup(parts: Part[]) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  return {
    version: '0.1.0',
    get: (id: string) => byId.get(id) as any,
    all: () => parts as any[],
  };
}

/**
 * Owns the sandbox engine for the current project while SIMULATE is active.
 * Compiles the Digital Twin Manifest in the main thread (cheap), ships it to
 * the worker, and auto-compiles AVR firmware through the existing /compile API.
 */
export function useSimEngine(opts: { active: boolean; doc: ProjectDoc | null; catalog: Part[] }): SimEngineClient {
  const engineRef = useRef<SimEngineClient | null>(null);
  if (!engineRef.current) engineRef.current = new SimEngineClient();
  const engine = engineRef.current;
  // Debug/automation handle (used by Playwright verification scripts; harmless in production).
  if (typeof window !== 'undefined') (window as any).__breadboxSim = engine;

  const initializedRef = useRef(false);
  const projectRef = useRef<string | null>(null);
  const lastManifestRef = useRef<DigitalTwinManifest | null>(null);
  const lastFirmwareKeyRef = useRef<string>('');
  const compileSeqRef = useRef(0);
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lookup = useMemo(() => makeLookup(opts.catalog), [opts.catalog]);
  const manifest = useMemo<DigitalTwinManifest | null>(() => {
    if (!opts.active || !opts.doc || opts.catalog.length === 0) return null;
    try {
      const initialArena = (opts.doc as any)?.build?.arena;
      return compileDigitalTwin(
        opts.doc as any,
        lookup as any,
        initialArena ? { arena: initialArena } : undefined,
      );
    } catch {
      return null;
    }
  }, [opts.active, opts.doc, opts.catalog, lookup]);

  // Twin lifecycle
  useEffect(() => {
    if (!opts.active || !opts.doc) {
      if (initializedRef.current) engine.setPaused(true);
      return;
    }
    if (!manifest) return;
    const sameProject = projectRef.current === opts.doc.id;
    if (!initializedRef.current || !sameProject) {
      initializedRef.current = true;
      projectRef.current = opts.doc.id;
      lastManifestRef.current = manifest;
      engine.init(manifest, opts.doc, opts.catalog, {
        initialSoc: engine.state.initialSoc,
        timeScale: engine.state.timeScale,
        paused: false,
        randomization: engine.state.randomization,
      });
    } else if (lastManifestRef.current !== manifest) {
      lastManifestRef.current = manifest;
      engine.loadTwin(manifest, opts.doc, opts.catalog, true);
    } else {
      engine.setPaused(false);
    }
  }, [opts.active, opts.doc, opts.catalog, manifest, engine]);

  // Firmware compile + load (AVR boards only; other boards get a clear reason)
  useEffect(() => {
    if (!opts.active || !opts.doc || !manifest) return;
    const fw = opts.doc.firmware;
    if (!manifest.capabilities.firmwareLoop) {
      const key = `unsupported|${opts.doc.id}|${fw.board}`;
      if (lastFirmwareKeyRef.current !== key) {
        lastFirmwareKeyRef.current = key;
        engine.setFirmware({ board: fw.board, entry: fw.entry, error: manifest.capabilities.firmwareReason ?? 'Firmware loop unavailable for this board' });
      }
      return;
    }
    const key = `${opts.doc.id}|${fw.board}|${fw.entry}|${JSON.stringify(fw.files)}|${JSON.stringify(fw.libraries)}`;
    if (lastFirmwareKeyRef.current === key) return;
    if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
    const docArg = opts.doc;
    compileTimerRef.current = setTimeout(async () => {
      const seq = ++compileSeqRef.current;
      try {
        const res = await compileFirmwareApi(docArg);
        if (seq !== compileSeqRef.current) return;
        lastFirmwareKeyRef.current = key;
        if (res.success && res.hexBase64) {
          engine.setFirmware({ hexBase64: res.hexBase64, board: docArg.firmware.board, entry: docArg.firmware.entry });
        } else {
          const msg = res.diagnostics?.find((d: any) => d.severity === 'error')?.message ?? 'Firmware compile failed';
          engine.setFirmware({ board: docArg.firmware.board, entry: docArg.firmware.entry, error: msg });
        }
      } catch (e) {
        if (seq !== compileSeqRef.current) return;
        lastFirmwareKeyRef.current = key;
        engine.setFirmware({ board: docArg.firmware.board, entry: docArg.firmware.entry, error: (e as Error).message });
      }
    }, 180);
    return () => {
      compileSeqRef.current++;
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
    };
  }, [opts.active, opts.doc, manifest, engine]);

  useEffect(() => {
    return () => {
      compileSeqRef.current++;
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
      engine.dispose();
    };
  }, [engine]);

  return engine;
}

/** Subscribe to 60 Hz frame ticks (only use in small components). */
export function useSimTick(engine: SimEngineClient): number {
  return useSyncExternalStore(engine.subscribeTick, engine.getTick, engine.getTick);
}

/** Subscribe to rare engine state changes (status, arena, policy, firmware…). */
export function useSimState(engine: SimEngineClient): SimUiState {
  useSyncExternalStore(engine.subscribeState, engine.getStateVersion, engine.getStateVersion);
  return engine.state;
}
