import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { decodeStlBase64, fitCameraDistanceForBox, stlCacheKey } from './stlMeshGeometry';
import './stlMeshPreview.css';

const THUMB_WIDTH = 600;
const THUMB_HEIGHT = 320;
const VIEW_FOV = 34;
/** Angled three-quarter view direction (after geometry is normalized to Y-up). */
const VIEW_DIR = new THREE.Vector3(0.62, 0.55, 1).normalize();
const MESH_COLOR = 0xff7d3a;

// ── Shared offscreen thumbnail renderer ─────────────────────────────────────
// One WebGL context shared by every STL card thumbnail, so a page with many CAD
// cards never exhausts the browser's WebGL context limit. Thumbnails are rendered
// one at a time and cached as PNG data URLs.

interface SharedThumbRenderer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  canvas: HTMLCanvasElement;
}

let sharedThumb: SharedThumbRenderer | null = null;

const thumbCache = new Map<string, string>();
const THUMB_CACHE_MAX = 48;
const pendingThumbs = new Map<string, Promise<string | null>>();
const thumbQueue: Array<{ key: string; stlBase64: string; resolve: (url: string | null) => void }> = [];
let thumbPumpScheduled = false;

function createSharedThumbRenderer(): SharedThumbRenderer | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(VIEW_FOV, THUMB_WIDTH / THUMB_HEIGHT, 0.01, 5000);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8f8f86, 1.25);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.15);
    keyLight.position.set(2.4, 3.6, 2.6);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xdbe7ff, 0.85);
    fillLight.position.set(-2.8, 1.5, -2.2);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xfff1e2, 0.55);
    rimLight.position.set(-1.4, 2.4, 2.8);
    scene.add(rimLight);

    const material = new THREE.MeshStandardMaterial({
      color: MESH_COLOR,
      roughness: 0.46,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    scene.add(mesh);

    const shared: SharedThumbRenderer = { renderer, scene, camera, mesh, canvas };
    canvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      disposeSharedThumbRenderer();
    });
    return shared;
  } catch {
    return null;
  }
}

function getSharedThumbRenderer(): SharedThumbRenderer | null {
  if (!sharedThumb) sharedThumb = createSharedThumbRenderer();
  return sharedThumb;
}

function disposeSharedThumbRenderer() {
  const shared = sharedThumb;
  sharedThumb = null;
  if (!shared) return;
  try {
    shared.mesh.geometry.dispose();
    shared.mesh.material.dispose();
    shared.renderer.dispose();
    shared.renderer.forceContextLoss();
  } catch {
    /* ignore cleanup errors on a lost context */
  }
}

function cacheThumb(key: string, url: string) {
  thumbCache.delete(key);
  thumbCache.set(key, url);
  while (thumbCache.size > THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === undefined) break;
    thumbCache.delete(oldest);
  }
}

export function getCachedStlThumbnail(key: string): string | null {
  return thumbCache.get(key) ?? null;
}

function renderThumbSync(stlBase64: string): string | null {
  const shared = getSharedThumbRenderer();
  if (!shared) return null;
  const decoded = decodeStlBase64(stlBase64);
  if (!decoded) return null;
  const { renderer, scene, camera, mesh, canvas } = shared;
  const prevGeometry = mesh.geometry;
  try {
    mesh.geometry = decoded.geometry;
    const dist = fitCameraDistanceForBox(decoded.size, VIEW_DIR, VIEW_FOV, THUMB_WIDTH / THUMB_HEIGHT, 1.06);
    camera.position.copy(VIEW_DIR).multiplyScalar(dist);
    camera.near = Math.max(dist / 100, 0.001);
    camera.far = dist * 12;
    camera.updateProjectionMatrix();
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    mesh.geometry = prevGeometry;
    decoded.geometry.dispose();
  }
}

function scheduleThumbPump() {
  if (thumbPumpScheduled) return;
  thumbPumpScheduled = true;
  // Yield between jobs so mounting many cards never blocks the UI thread.
  setTimeout(pumpThumbs, 0);
}

function pumpThumbs() {
  thumbPumpScheduled = false;
  const job = thumbQueue.shift();
  if (!job) return;
  let url: string | null = null;
  try {
    url = renderThumbSync(job.stlBase64);
  } catch {
    url = null;
  }
  if (url) cacheThumb(job.key, url);
  pendingThumbs.delete(job.key);
  job.resolve(url);
  if (thumbQueue.length) scheduleThumbPump();
}

export function requestStlThumbnail(stlBase64: string, key = stlCacheKey(stlBase64)): Promise<string | null> {
  const cached = thumbCache.get(key);
  if (cached) return Promise.resolve(cached);
  const inflight = pendingThumbs.get(key);
  if (inflight) return inflight;
  const promise = new Promise<string | null>((resolve) => {
    thumbQueue.push({ key, stlBase64, resolve });
  });
  pendingThumbs.set(key, promise);
  scheduleThumbPump();
  return promise;
}

export function useStlThumbnail(stlBase64: string | null | undefined): {
  src: string | null;
  loading: boolean;
  failed: boolean;
} {
  const key = stlBase64 ? stlCacheKey(stlBase64) : null;
  const [state, setState] = useState<{ key: string | null; src: string | null; failed: boolean }>(() => ({
    key,
    src: key ? getCachedStlThumbnail(key) : null,
    failed: false,
  }));

  useEffect(() => {
    if (!stlBase64 || !key) {
      setState((prev) => (prev.key === null && prev.src === null && !prev.failed ? prev : { key: null, src: null, failed: false }));
      return;
    }
    const cached = getCachedStlThumbnail(key);
    if (cached) {
      setState((prev) => (prev.key === key && prev.src === cached ? prev : { key, src: cached, failed: false }));
      return;
    }
    let cancelled = false;
    setState((prev) => (prev.key === key && !prev.src && !prev.failed ? prev : { key, src: null, failed: false }));
    void requestStlThumbnail(stlBase64, key).then((src) => {
      if (cancelled) return;
      setState({ key, src, failed: !src });
    });
    return () => {
      cancelled = true;
    };
  }, [key, stlBase64]);

  const active = state.key === key;
  return {
    src: active ? state.src : null,
    failed: active ? state.failed : false,
    loading: !!key && (!active || (!state.src && !state.failed)),
  };
}

// ── Thumbnail component ─────────────────────────────────────────────────────

/**
 * Renders a real 3D thumbnail of an STL payload via the shared offscreen WebGL
 * renderer. Shows `fallback` (the 2D template glyph) while the thumbnail is
 * pending or when the mesh cannot be rendered.
 */
export function StlMeshThumbnail({
  stlBase64,
  alt,
  fallback,
}: {
  stlBase64: string;
  alt: string;
  fallback?: ReactNode;
}) {
  const thumb = useStlThumbnail(stlBase64);
  if (thumb.src) {
    return (
      <img
        className="stl-mesh-thumb"
        src={thumb.src}
        alt={alt}
        draggable={false}
        data-testid="stl-mesh-thumb"
        data-mesh-state="ready"
      />
    );
  }
  return <>{fallback ?? null}</>;
}

// ── Interactive expanded viewer ─────────────────────────────────────────────

/**
 * Dedicated WebGL canvas for the expanded "View Mesh" viewer: orbit (drag),
 * zoom (wheel / pinch), and slow auto-rotation. Disposes its context on close.
 */
export function StlMeshViewer({
  stlBase64,
  label = 'Interactive 3D mesh preview',
  fallback,
}: {
  stlBase64: string;
  label?: string;
  fallback?: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !stlBase64) return;
    setError(false);

    const decoded = decodeStlBase64(stlBase64);
    if (!decoded) {
      setError(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      decoded.geometry.dispose();
      setError(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const canvas = renderer.domElement;
    canvas.className = 'stl-mesh-canvas';
    canvas.setAttribute('data-testid', 'stl-mesh-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', label);
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(VIEW_FOV, 1, 0.01, 5000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8f8f86, 1.25));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.15);
    keyLight.position.set(2.4, 3.6, 2.6);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xdbe7ff, 0.85);
    fillLight.position.set(-2.8, 1.5, -2.2);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xfff1e2, 0.55);
    rimLight.position.set(-1.4, 2.4, 2.8);
    scene.add(rimLight);

    const material = new THREE.MeshStandardMaterial({
      color: MESH_COLOR,
      roughness: 0.46,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(decoded.geometry, material);
    scene.add(mesh);

    let interacted = false;
    let fitted = false;
    const applyCameraFit = () => {
      const dist = fitCameraDistanceForBox(decoded.size, VIEW_DIR, VIEW_FOV, camera.aspect, 1.1);
      camera.position.copy(VIEW_DIR).multiplyScalar(dist);
      camera.near = Math.max(dist / 100, 0.001);
      camera.far = dist * 12;
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      fitted = true;
    };
    applyCameraFit();

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.rotateSpeed = 0.9;
    controls.zoomSpeed = 0.85;
    controls.minDistance = decoded.radius * 1.05;
    controls.maxDistance = decoded.radius * 9;
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    controls.autoRotate = !reduceMotion;
    controls.autoRotateSpeed = 1.35;
    controls.addEventListener('start', () => {
      interacted = true;
    });
    controls.update();

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      const aspect = w / h;
      if (!fitted || (!interacted && Math.abs(aspect - camera.aspect) > 0.01)) {
        camera.aspect = aspect;
        applyCameraFit();
        controls.update();
      } else if (Math.abs(aspect - camera.aspect) > 0.01) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
    };
    resize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resize);
      ro.observe(host);
    }

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      decoded.geometry.dispose();
      material.dispose();
      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {
        /* ignore */
      }
      if (canvas.parentElement === host) host.removeChild(canvas);
    };
  }, [stlBase64, label]);

  return (
    <div className="stl-mesh-viewer" ref={hostRef} data-testid="stl-mesh-viewer" data-mesh-viewer="open">
      {error ? (
        <div className="stl-mesh-error" role="status">
          {fallback ?? '3D mesh preview is unavailable.'}
        </div>
      ) : (
        <span className="stl-mesh-hint">Drag to orbit · scroll / pinch to zoom</span>
      )}
    </div>
  );
}
