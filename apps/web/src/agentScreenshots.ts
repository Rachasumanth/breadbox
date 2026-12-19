// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshot capture for agent visual verification.
 *
 * Two 3D canvases exist in the app:
 *  - DESIGN workbench: a Three.js WebGLRenderer mounted inside `.scene`
 *    (created with `preserveDrawingBuffer: true` so toDataURL() never reads a
 *    cleared buffer).
 *  - SIMULATE physics sandbox: a Three.js WebGPURenderer (WebGPU or WebGL2
 *    fallback) mounted inside `.sim-arena`. The renderer instance is exposed on
 *    `window.__simRenderer`; we call its `captureCanvas()` helper which renders
 *    the current frame synchronously before we read the pixels.
 *
 * Captures are flattened onto an opaque background and downscaled to max
 * 1280 px wide JPEG (quality 0.85) to keep attachment payloads well under
 * 1.5 MB.
 */

export type AgentScreenshotView = 'design' | 'simulate' | 'wire' | 'auto';
export type AgentScreenshotAngle = 'current' | 'iso' | 'top' | 'front' | 'side';

const MAX_WIDTH = 1280;
const JPEG_QUALITY = 0.85;
/** Opaque backdrop for flattening the transparent DESIGN canvas before JPEG encoding. */
const FLATTEN_BG = '#eef0ec';

interface RendererCaptureHost {
  captureCanvas?: (angle?: AgentScreenshotAngle) => HTMLCanvasElement | null;
}

function isVisibleCanvas(canvas: HTMLCanvasElement): boolean {
  if (canvas.width < 2 || canvas.height < 2) return false;
  const rect = canvas.getBoundingClientRect();
  return rect.width > 8 && rect.height > 8;
}

function findDesignCanvas(angle?: AgentScreenshotAngle): HTMLCanvasElement | null {
  const host = (window as unknown as { __designRenderer?: RendererCaptureHost }).__designRenderer;
  if (host?.captureCanvas) {
    try {
      const canvas = host.captureCanvas(angle);
      if (canvas) return canvas;
    } catch {
      /* fall through to DOM lookup */
    }
  }
  return document.querySelector<HTMLCanvasElement>('.scene canvas');
}

function findSimCanvas(angle?: AgentScreenshotAngle): HTMLCanvasElement | null {
  const host = (window as unknown as { __simRenderer?: RendererCaptureHost }).__simRenderer;
  if (host?.captureCanvas) {
    try {
      const canvas = host.captureCanvas(angle);
      if (canvas) return canvas;
    } catch {
      /* fall through to DOM lookup */
    }
  }
  return document.querySelector<HTMLCanvasElement>('.sim-arena canvas');
}

async function captureWireSvgDataUrl(): Promise<string | null> {
  const svg = document.querySelector<SVGSVGElement>('.w2d-wrap svg.w2d-svg, svg.w2d-svg, .wire2d svg, .wire-canvas svg, svg.wire-svg');
  if (!svg) return null;
  const rect = svg.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return null;
  try {
    const cloned = svg.cloneNode(true) as SVGSVGElement;
    if (!cloned.getAttribute('xmlns')) cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Inline computed dimensions so standalone SVG rasterizes cleanly
    cloned.setAttribute('width', String(Math.round(rect.width)));
    cloned.setAttribute('height', String(Math.round(rect.height)));
    if (!cloned.getAttribute('viewBox')) {
      cloned.setAttribute('viewBox', `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`);
    }
    const serialized = new XMLSerializer().serializeToString(cloned);
    const img = new Image();
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
      img.src = url;
    });
    const scale = Math.min(1, MAX_WIDTH / rect.width);
    const width = Math.max(1, Math.round(rect.width * scale));
    const height = Math.max(1, Math.round(rect.height * scale));
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fafaf7';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return out.toDataURL('image/jpeg', JPEG_QUALITY);
  } catch {
    return null;
  }
}

function canvasToJpegDataUrl(source: HTMLCanvasElement): string | null {
  if (source.width < 2 || source.height < 2) return null;
  const scale = Math.min(1, MAX_WIDTH / source.width);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  // Fill first so the transparent DESIGN viewport doesn't encode as black.
  ctx.fillStyle = FLATTEN_BG;
  ctx.fillRect(0, 0, width, height);
  try {
    ctx.drawImage(source, 0, 0, width, height);
  } catch {
    return null;
  }
  try {
    const dataUrl = out.toDataURL('image/jpeg', JPEG_QUALITY);
    if (!dataUrl.startsWith('data:image/')) return null;
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Capture a screenshot of the requested workbench view as a downscaled JPEG data URL.
 * Supports multi-angle 3D captures ('current' | 'iso' | 'top' | 'front' | 'side')
 * for DESIGN and SIMULATE, plus rasterized SVG capture for WIRE mode.
 */
export async function captureAgentScreenshot(
  view: AgentScreenshotView,
  angle: AgentScreenshotAngle = 'current',
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  if (view === 'wire') {
    return captureWireSvgDataUrl();
  }
  let canvas: HTMLCanvasElement | null = null;
  if (view === 'design') {
    canvas = findDesignCanvas(angle);
  } else if (view === 'simulate') {
    canvas = findSimCanvas(angle);
  } else {
    const sim = findSimCanvas(angle);
    if (sim && isVisibleCanvas(sim)) canvas = sim;
    else {
      const design = findDesignCanvas(angle);
      if (design && isVisibleCanvas(design)) canvas = design;
      else return captureWireSvgDataUrl();
    }
  }
  if (!canvas || !isVisibleCanvas(canvas)) return null;
  return canvasToJpegDataUrl(canvas);
}

/** Approximate decoded byte size of a base64 data URL. */
export function dataUrlByteSize(dataUrl: string): number {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  return Math.max(0, Math.round(b64.length * 0.75));
}

/** Best-effort label of which view is currently mounted (for attachment naming). */
export function currentScreenshotView(): 'design' | 'simulate' {
  const sim = findSimCanvas();
  return sim && isVisibleCanvas(sim) ? 'simulate' : 'design';
}
