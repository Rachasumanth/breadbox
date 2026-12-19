// SPDX-License-Identifier: AGPL-3.0-only
// Desktop drag/resize layout for the AI Agent panel window.
// Persists {x,y,width,height} in localStorage; null means "docked" (default rail slot).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export interface AgentPanelLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const AGENT_PANEL_LAYOUT_KEY = 'breadbox-agent-panel-layout-v1';
export const AGENT_PANEL_MIN_WIDTH = 360;
export const AGENT_PANEL_MIN_HEIGHT = 420;
const MAX_WIDTH_VW = 0.85;
const MAX_HEIGHT_VH = 0.95;
const TOPBAR_SAFE = 60;
const EDGE_PAD = 8;
const MIN_VISIBLE_BOTTOM = 72;

type ResizeEdge = 'right' | 'bottom' | 'corner';

interface Interaction {
  mode: 'move' | 'resize';
  edge?: ResizeEdge;
  startX: number;
  startY: number;
  origin: AgentPanelLayout;
}

function viewport() {
  return {
    vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
    vh: typeof window !== 'undefined' ? window.innerHeight : 800,
  };
}

function clampSize(width: number, height: number, vw: number, vh: number) {
  const minW = Math.min(AGENT_PANEL_MIN_WIDTH, Math.max(280, vw - EDGE_PAD * 2));
  const minH = Math.min(AGENT_PANEL_MIN_HEIGHT, Math.max(280, vh - TOPBAR_SAFE - EDGE_PAD));
  const maxW = Math.max(minW, Math.round(vw * MAX_WIDTH_VW));
  const maxH = Math.max(minH, Math.round(vh * MAX_HEIGHT_VH));
  return {
    width: Math.round(Math.min(Math.max(width, minW), maxW)),
    height: Math.round(Math.min(Math.max(height, minH), maxH)),
    minW,
    minH,
    maxW,
    maxH,
  };
}

export function clampAgentPanelLayout(layout: AgentPanelLayout, vw: number, vh: number): AgentPanelLayout {
  const { width, height } = clampSize(layout.width, layout.height, vw, vh);
  const maxX = Math.max(EDGE_PAD, vw - width - EDGE_PAD);
  const x = Math.min(Math.max(layout.x, EDGE_PAD), maxX);
  const maxY = Math.max(TOPBAR_SAFE, vh - MIN_VISIBLE_BOTTOM);
  const y = Math.min(Math.max(layout.y, TOPBAR_SAFE), maxY);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

function readStoredLayout(): AgentPanelLayout | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AGENT_PANEL_LAYOUT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AgentPanelLayout> | null;
    if (
      !parsed ||
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number' ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y) ||
      !Number.isFinite(parsed.width) ||
      !Number.isFinite(parsed.height)
    ) {
      return null;
    }
    const { vw, vh } = viewport();
    return clampAgentPanelLayout({ x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height }, vw, vh);
  } catch {
    return null;
  }
}

export function useAgentPanelLayout(enabled: boolean) {
  const [layout, setLayout] = useState<AgentPanelLayout | null>(() => (enabled ? readStoredLayout() : null));
  const panelRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const layoutRef = useRef<AgentPanelLayout | null>(layout);
  layoutRef.current = layout;

  // Persist layout (null removes the stored entry so the panel returns to its docked slot).
  useEffect(() => {
    if (!enabled) return;
    try {
      if (layout) window.localStorage.setItem(AGENT_PANEL_LAYOUT_KEY, JSON.stringify(layout));
      else window.localStorage.removeItem(AGENT_PANEL_LAYOUT_KEY);
    } catch {
      /* ignore quota / privacy mode errors */
    }
  }, [layout, enabled]);

  // Re-clamp when the viewport changes so the window never gets lost off-screen.
  useEffect(() => {
    if (!enabled) return;
    const onResize = () => {
      setLayout((prev) => (prev ? clampAgentPanelLayout(prev, window.innerWidth, window.innerHeight) : prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [enabled]);

  // If the panel becomes disabled (e.g. switched to mobile/IDE mount), drop any interaction.
  useEffect(() => {
    if (!enabled) {
      interactionRef.current = null;
      setLayout(null);
    }
  }, [enabled]);

  const resetLayout = useCallback(() => {
    interactionRef.current = null;
    setLayout(null);
  }, []);

  const beginInteraction = useCallback(
    (e: ReactPointerEvent, mode: Interaction['mode'], edge?: ResizeEdge) => {
      if (!enabled || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (mode === 'move' && target?.closest('button, select, input, textarea, a, label, [role="menu"], [data-no-drag]')) {
        return;
      }
      const rect = panelRef.current?.getBoundingClientRect();
      if (!rect) return;
      const origin: AgentPanelLayout = layoutRef.current ?? {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      };
      e.stopPropagation();
      interactionRef.current = { mode, edge, startX: e.clientX, startY: e.clientY, origin };
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
      document.body.classList.add('agent-panel-interacting');

      const onMove = (ev: PointerEvent) => {
        const active = interactionRef.current;
        if (!active) return;
        const { vw, vh } = viewport();
        const dx = ev.clientX - active.startX;
        const dy = ev.clientY - active.startY;
        if (active.mode === 'move') {
          const next = clampAgentPanelLayout(
            { x: active.origin.x + dx, y: active.origin.y + dy, width: active.origin.width, height: active.origin.height },
            vw,
            vh,
          );
          setLayout(next);
          return;
        }
        const limits = clampSize(active.origin.width, active.origin.height, vw, vh);
        // If the window is docked against the right/bottom viewport edge, grow
        // inward (anchor the opposite edge) so the user can widen it freely.
        const rightEdge = active.origin.x + active.origin.width;
        const bottomEdge = active.origin.y + active.origin.height;
        const anchorRight = rightEdge >= vw - 32;
        const anchorBottom = bottomEdge >= vh - 32;
        const limitW = Math.max(limits.minW, Math.min(limits.maxW, anchorRight ? rightEdge - EDGE_PAD : vw - active.origin.x - EDGE_PAD));
        const limitH = Math.max(limits.minH, Math.min(limits.maxH, anchorBottom ? bottomEdge - TOPBAR_SAFE : vh - active.origin.y - EDGE_PAD));
        let width = active.origin.width;
        let height = active.origin.height;
        if (active.edge === 'right' || active.edge === 'corner') {
          width = Math.min(Math.max(active.origin.width + dx, limits.minW), limitW);
        }
        if (active.edge === 'bottom' || active.edge === 'corner') {
          height = Math.min(Math.max(active.origin.height + dy, limits.minH), limitH);
        }
        let x = active.origin.x;
        let y = active.origin.y;
        if (anchorRight && width !== active.origin.width) x = rightEdge - width;
        if (anchorBottom && height !== active.origin.height) y = bottomEdge - height;
        x = Math.max(EDGE_PAD, x);
        y = Math.max(TOPBAR_SAFE, y);
        setLayout({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
      };

      const finish = () => {
        interactionRef.current = null;
        document.body.style.userSelect = prevUserSelect;
        document.body.classList.remove('agent-panel-interacting');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [enabled],
  );

  const onDragPointerDown = useCallback((e: ReactPointerEvent) => beginInteraction(e, 'move'), [beginInteraction]);
  const onResizePointerDown = useCallback(
    (edge: ResizeEdge) => (e: ReactPointerEvent) => beginInteraction(e, 'resize', edge),
    [beginInteraction],
  );
  const onResetDoubleClick = useCallback(
    (e: ReactMouseEvent) => {
      if (!enabled) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, select, input, textarea, a, label, [role="menu"], [data-no-drag]')) return;
      e.preventDefault();
      resetLayout();
    },
    [enabled, resetLayout],
  );

  const style: CSSProperties | undefined = layout
    ? {
        position: 'fixed',
        left: layout.x,
        top: layout.y,
        width: layout.width,
        height: layout.height,
        right: 'auto',
        bottom: 'auto',
        zIndex: 60,
      }
    : undefined;

  return {
    layout,
    style,
    isCustom: layout !== null,
    panelRef,
    resetLayout,
    dragHandleProps: {
      onPointerDown: onDragPointerDown,
      onDoubleClick: onResetDoubleClick,
    },
    resizeHandleProps: (edge: ResizeEdge) => ({
      onPointerDown: onResizePointerDown(edge),
      onDoubleClick: onResetDoubleClick,
    }),
  };
}
