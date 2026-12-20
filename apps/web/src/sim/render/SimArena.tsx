import { useEffect, useMemo, useRef } from 'react';
import type { SimEngineClient } from '../SimEngineClient';
import { useSimState } from '../useSimEngine';
import { arenaUi, useArenaUi } from '../arena/arenaStore';
import { SimRenderer, type CadPreviewItem, type CameraMode } from './SimRenderer';

/**
 * Hosts the WebGPURenderer arena for the active simulation engine.
 * The renderer reads frames directly from the engine in its own rAF loop, so
 * this component does not re-render at 60 Hz.
 */
export function SimArena({
  engine,
  cameraMode = 'orbit',
  onCameraModeChange,
  cadPreviews,
  selectedComponentId = null,
  onSelectComponent,
}: {
  engine: SimEngineClient;
  cameraMode?: CameraMode;
  onCameraModeChange?: (mode: CameraMode) => void;
  cadPreviews?: CadPreviewItem[];
  selectedComponentId?: string | null;
  onSelectComponent?: (componentId: string | null) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<SimRenderer | null>(null);
  const state = useSimState(engine);
  const ui = useArenaUi();
  const hasManifest = !!state.manifest;
  const manifestRef = useRef(state.manifest);
  manifestRef.current = state.manifest;
  const arenaRef = useRef(state.arena);
  arenaRef.current = state.arena;
  const cadRef = useRef<CadPreviewItem[]>(cadPreviews ?? []);
  cadRef.current = cadPreviews ?? [];
  const selectedCompRef = useRef<string | null>(selectedComponentId ?? null);
  selectedCompRef.current = selectedComponentId ?? null;
  const onSelectCompRef = useRef(onSelectComponent);
  onSelectCompRef.current = onSelectComponent;
  const onCamChangeRef = useRef(onCameraModeChange);
  onCamChangeRef.current = onCameraModeChange;
  const readyRef = useRef(false);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;

  const cadKey = useMemo(
    () =>
      (cadPreviews ?? [])
        .map(
          (c) =>
            `${c.id ?? c.name ?? ''}:${c.visible === false ? 0 : 1}:${c.color ?? ''}:${c.stlBase64.length}:${c.stlBase64.slice(0, 24)}:${c.stlBase64.slice(-24)}`,
        )
        .join('|'),
    [cadPreviews],
  );

  // Create the renderer once a manifest is available.
  useEffect(() => {
    if (!hasManifest || !mountRef.current) return;
    const manifest = manifestRef.current;
    const arena = arenaRef.current;
    if (!manifest || !arena) return;
    let cancelled = false;
    const renderer = new SimRenderer(
      mountRef.current,
      engine,
      manifest,
      arena,
      {
        onBackend: (backend, gpuRaycast) => engine.setClientBackend(backend, gpuRaycast),
        onSelectComponent: (cid) => onSelectCompRef.current?.(cid),
      },
      cadRef.current,
    );
    rendererRef.current = renderer;
    readyRef.current = false;
    (window as any).__simRenderer = renderer;
    void renderer.init().then(() => {
      if (cancelled) return;
      readyRef.current = true;
      // Preserve SimRenderer's automatic 'follow' default for walking spider/dog rigs
      // until the user explicitly switches cameraMode in the toolbar.
      const rType = (manifest as { rigType?: string }).rigType;
      const shouldKeepFollow =
        (rType === 'rl-robot-spider' || rType === 'robot-dog') && cameraModeRef.current === 'orbit';
      if (shouldKeepFollow) {
        onCamChangeRef.current?.('follow');
      } else {
        renderer.setCameraMode(cameraModeRef.current);
      }
      renderer.syncToolState();
      // catch up if arena/manifest/cad/selection changed while initializing
      const curArena = arenaRef.current;
      if (curArena && curArena !== arena) renderer.setArena(curArena);
      renderer.setCadPreviews(cadRef.current);
      renderer.setSelectedComponent(selectedCompRef.current);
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

  // Hot-swap custom CAD STL previews when Design/agent updates them
  useEffect(() => {
    if (!readyRef.current || !rendererRef.current) return;
    rendererRef.current.setCadPreviews(cadRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadKey]);

  // Hot-swap arena geometry on arena edits
  useEffect(() => {
    if (!readyRef.current || !state.arena || !rendererRef.current) return;
    rendererRef.current.setArena(state.arena);
  }, [state.arena]);

  // Selected component highlight sync
  useEffect(() => {
    if (!readyRef.current || !rendererRef.current) return;
    rendererRef.current.setSelectedComponent(selectedComponentId ?? null);
  }, [selectedComponentId]);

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
