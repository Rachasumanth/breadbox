import { useEffect, useRef } from 'react';
import type { SimEngineClient } from '../SimEngineClient';
import { useSimState } from '../useSimEngine';
import { arenaUi, useArenaUi } from '../arena/arenaStore';
import { SimRenderer, type CameraMode } from './SimRenderer';

/**
 * Hosts the WebGPURenderer arena for the active simulation engine.
 * The renderer reads frames directly from the engine in its own rAF loop, so
 * this component does not re-render at 60 Hz.
 */
export function SimArena({ engine, cameraMode = 'orbit' }: { engine: SimEngineClient; cameraMode?: CameraMode }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<SimRenderer | null>(null);
  const state = useSimState(engine);
  const ui = useArenaUi();
  const hasManifest = !!state.manifest;
  const manifestRef = useRef(state.manifest);
  manifestRef.current = state.manifest;
  const arenaRef = useRef(state.arena);
  arenaRef.current = state.arena;
  const readyRef = useRef(false);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;

  // Create the renderer once a manifest is available.
  useEffect(() => {
    if (!hasManifest || !mountRef.current) return;
    const manifest = manifestRef.current;
    const arena = arenaRef.current;
    if (!manifest || !arena) return;
    let cancelled = false;
    const renderer = new SimRenderer(mountRef.current, engine, manifest, arena, {
      onBackend: (backend, gpuRaycast) => engine.setClientBackend(backend, gpuRaycast),
    });
    rendererRef.current = renderer;
    readyRef.current = false;
    (window as any).__simRenderer = renderer;
    void renderer.init().then(() => {
      if (cancelled) return;
      readyRef.current = true;
      renderer.setCameraMode(cameraModeRef.current);
      renderer.syncToolState();
      // catch up if arena/manifest changed while initializing
      const curArena = arenaRef.current;
      if (curArena && curArena !== arena) renderer.setArena(curArena);
    });
    return () => {
      cancelled = true;
      readyRef.current = false;
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [hasManifest, engine]);

  // Hot-swap robot assembly when the compiled manifest changes (AI fix / doc edit)
  useEffect(() => {
    if (!readyRef.current || !state.manifest || !rendererRef.current) return;
    rendererRef.current.updateManifest(state.manifest);
  }, [state.manifest]);

  // Hot-swap arena geometry on arena edits
  useEffect(() => {
    if (!readyRef.current || !state.arena || !rendererRef.current) return;
    rendererRef.current.setArena(state.arena);
  }, [state.arena]);

  // Tool / selection sync
  useEffect(() => {
    if (readyRef.current) rendererRef.current?.syncToolState();
  }, [ui.tool, ui.selectedId]);

  // Camera mode sync
  useEffect(() => {
    if (readyRef.current) rendererRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  // Performance / low-power mode sync (reduced pixel ratio + no shadow pass)
  useEffect(() => {
    if (readyRef.current) rendererRef.current?.setLowPower(!!state.lowPower);
  }, [state.lowPower]);

  // Reset selection when leaving the component
  useEffect(() => {
    return () => {
      if (arenaUi.state.selectedId) arenaUi.select(null);
    };
  }, []);

  return <div className="sim-arena" ref={mountRef} aria-label="3D physics arena" />;
}
