import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentInstance, Part, ProjectDoc, Vec3, Wire } from '../types';
import {
  classifyPinMatch,
  pickSmartWireColor,
  suggestConnectionsForPin,
  type PinMatchKind,
  type PinRef,
} from '../wiring';
import type { Tool } from '../ui/CanvasOverlays';
import { WIRE_COLORS, netWireColor } from '../ui/helpers';
import { FootprintBody, computePinAnchors, footprintSize, partGraphicUrl, type PinAnchor } from './footprints';
import {
  compRect,
  normalizeRotation,
  project3DTo2D,
  rotateLocal,
  type Layout2D,
  type Rect,
} from './layout2d';
import {
  curvedPath,
  findCrossings,
  minimumSpanningEdges,
  orthogonalPathWithBridges,
  routeOrthogonal,
  type Crossing,
  type Pt,
  type WireGeom,
} from './routing';
import './wire2d.css';

interface Props {
  doc: ProjectDoc;
  catalog: Part[];
  readOnly: boolean;
  selectedId: string | null;
  selectedNetId: string | null;
  pendingPin: PinRef | null;
  tool: Tool;
  snapOn: boolean;
  wireColorId: string;
  wireSnap: boolean;
  wireOrthogonal: boolean;
  wireAutoRoute: boolean;
  focusPin?: { componentId: string; pinId: string; nonce: number } | null;
  fitRequest?: number;
  leftInset?: number;
  rightInset?: number;
  remoteCursors?: Array<{ id: string; name: string; color: string; x: number; y: number }>;
  onCursorMove?: (pt: { x: number; y: number } | null) => void;
  onSelectComponent: (id: string | null) => void;
  onSelectNet: (netId: string | null) => void;
  onPinClick: (ref: PinRef, waypoints?: Vec3[]) => void;
  onQuickConnect?: (a: PinRef, b: PinRef) => void;
  onAutoWire?: () => void;
  onCommitDoc: (fn: (d: ProjectDoc) => ProjectDoc) => void;
  onCancelPending: () => void;
  onToast: (msg: string) => void;
}

interface View {
  tx: number;
  ty: number;
  scale: number;
}

interface DragState {
  id: string;
  startWorld: Pt;
  orig: Layout2D;
}

interface PanState {
  startX: number;
  startY: number;
  tx: number;
  ty: number;
}

const ROLE_FILL: Record<string, string> = {
  power: '#e02424',
  ground: '#1f2937',
  gpio: '#2563eb',
  pwm: '#7c3aed',
  adc: '#0f766e',
  motor_out: '#d97706',
  i2c: '#0891b2',
  spi: '#9333ea',
  uart: '#ea580c',
};

function isLightBody(part: Part | undefined): boolean {
  if (!part) return true;
  const dark = [
    'arduino-uno-r3',
    'arduino-uno-r4-wifi',
    'arduino-nano-v3',
    'esp32-devkit-v1',
    'raspberry-pi-pico',
    'l298n-module',
    'tb6612fng-module',
    'hc-sr04',
    'sg90-servo',
    'mg996r-servo',
    'tt-gear-motor',
    'relay-module-5v',
  ];
  if (dark.includes(part.id)) return false;
  if (part.id.startsWith('esp32') || part.id.startsWith('battery-') || part.id === 'lipo-battery-3v7') return false;
  return true;
}

function snapValue(v: number, on: boolean, step = 10): number {
  return on ? Math.round(v / step) * step : Math.round(v);
}

export function Wire2D(props: Props) {
  const {
    doc,
    catalog,
    readOnly,
    selectedId,
    selectedNetId,
    pendingPin,
    tool,
    snapOn,
    wireColorId,
    wireSnap,
    wireOrthogonal,
    wireAutoRoute,
    focusPin = null,
    fitRequest,
    leftInset = 340,
    rightInset = 352,
    remoteCursors,
    onCursorMove,
    onSelectComponent,
    onSelectNet,
    onPinClick,
    onQuickConnect,
    onAutoWire,
    onCommitDoc,
    onToast,
  } = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ tx: 420, ty: 260, scale: 1 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dragLayout, setDragLayout] = useState<Layout2D | null>(null);
  const dragWireRef = useRef<{ source: PinRef; startClientX: number; startClientY: number; pointerId: number } | null>(null);
  const [dragWireSource, setDragWireSource] = useState<PinRef | null>(null);
  const panRef = useRef<PanState | null>(null);
  const [mouseWorld, setMouseWorld] = useState<Pt>({ x: 0, y: 0 });
  const [hoverPin, setHoverPin] = useState<{ componentId: string; pinId: string; sx: number; sy: number } | null>(null);
  const [draftWaypoints, setDraftWaypoints] = useState<Pt[]>([]);
  const [measurePts, setMeasurePts] = useState<Pt[]>([]);
  const [pulsePin, setPulsePin] = useState<{ componentId: string; pinId: string } | null>(null);
  const [panning, setPanning] = useState(false);
  // Wiring graphics support both faces of every component. Top is the default;
  // the toggle switches every footprint to its underside illustration while
  // keeping logical pin anchors and wires intact.
  const [viewSide, setViewSide] = useState<'top' | 'bottom'>(() => {
    try {
      return localStorage.getItem('breadbox-wiring-view-side') === 'bottom' ? 'bottom' : 'top';
    } catch {
      return 'top';
    }
  });
  const [failedGraphics, setFailedGraphics] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    try {
      localStorage.setItem('breadbox-wiring-view-side', viewSide);
    } catch {
      /* ignore storage failures */
    }
  }, [viewSide]);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; scale: number; tx: number; ty: number } | null>(null);
  const lastCursorSentRef = useRef(0);
  const fittedRef = useRef(false);

  const partById = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);

  const layoutOf = useCallback(
    (comp: ComponentInstance): Layout2D => {
      if (drag && dragLayout && drag.id === comp.id) return dragLayout;
      const l = comp.layout2D;
      if (l) return { x: l.x, y: l.y, rotationDeg: normalizeRotation(l.rotationDeg ?? 0) };
      return project3DTo2D(comp);
    },
    [drag, dragLayout],
  );

  const anchorCache = useMemo(() => {
    const map = new Map<string, Record<string, PinAnchor>>();
    for (const p of catalog) map.set(p.id, computePinAnchors(p));
    return map;
  }, [catalog]);

  const pinWorld = useCallback(
    (componentId: string, pinId: string, layoutOverride?: Layout2D): { pt: Pt; side: string; part?: Part } | null => {
      const comp = doc.components[componentId];
      if (!comp) return null;
      const part = partById.get(comp.partId);
      const anchors = anchorCache.get(comp.partId) ?? {};
      const a = anchors[pinId];
      if (!a) return null;
      const layout = layoutOverride ?? layoutOf(comp);
      const rotated = rotateLocal({ x: a.x, y: a.y }, layout.rotationDeg);
      return { pt: { x: layout.x + rotated.x, y: layout.y + rotated.y }, side: a.side, part };
    },
    [doc.components, partById, anchorCache, layoutOf],
  );

  // Fit view to all components on first mount / project change
  const docId = doc.id;
  useEffect(() => {
    fittedRef.current = false;
  }, [docId]);

  // Escape clears the local measure ruler / draft bends; B flips top/bottom view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        setMeasurePts([]);
        setDraftWaypoints([]);
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'b' || e.key === 'B')) {
        setViewSide((s) => (s === 'top' ? 'bottom' : 'top'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fitToContent = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const comps = Object.values(doc.components);
    if (comps.length === 0) {
      setView({ tx: wrap.clientWidth / 2, ty: wrap.clientHeight / 2, scale: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const comp of comps) {
      const part = partById.get(comp.partId);
      const r = compRect(layoutOf(comp), part);
      minX = Math.min(minX, r.x - 30);
      minY = Math.min(minY, r.y - 30);
      maxX = Math.max(maxX, r.x + r.w + 30);
      maxY = Math.max(maxY, r.y + r.h + 30);
    }
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const availW = Math.max(280, w - leftInset - rightInset - 24);
    const availH = Math.max(240, h - 210);
    const cw = Math.max(1, maxX - minX);
    const ch = Math.max(1, maxY - minY);
    const scale = Math.max(0.3, Math.min(1.25, Math.min(availW / cw, availH / ch)));
    setView({
      tx: leftInset + availW / 2 - ((minX + maxX) / 2) * scale,
      ty: 90 + availH / 2 - ((minY + maxY) / 2) * scale,
      scale,
    });
    fittedRef.current = true;
  }, [doc.components, partById, layoutOf, leftInset, rightInset]);

  useEffect(() => {
    if (!fittedRef.current && wrapRef.current && wrapRef.current.clientWidth > 0) {
      fitToContent();
    }
  });

  // Clear draft waypoints when pending pin ends
  useEffect(() => {
    if (!pendingPin) setDraftWaypoints([]);
  }, [pendingPin]);

  // Re-fit when explicitly requested (e.g. Auto-Arrange 2D)
  useEffect(() => {
    if (fitRequest && wrapRef.current) {
      const t = window.setTimeout(() => fitToContent(), 30);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequest]);

  // Focus / pulse a pin when selected from the netlist panel
  useEffect(() => {
    if (!focusPin) return;
    const hit = pinWorld(focusPin.componentId, focusPin.pinId);
    if (!hit || !wrapRef.current) return;
    const wrap = wrapRef.current;
    const scale = Math.max(view.scale, 1.1);
    const availW = Math.max(280, wrap.clientWidth - leftInset - rightInset - 24);
    setView({
      tx: leftInset + availW / 2 - hit.pt.x * scale,
      ty: wrap.clientHeight / 2 - hit.pt.y * scale,
      scale,
    });
    setPulsePin({ componentId: focusPin.componentId, pinId: focusPin.pinId });
    const t = window.setTimeout(() => setPulsePin(null), 2000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPin?.nonce]);

  const toWorld = useCallback(
    (clientX: number, clientY: number): Pt => {
      const rect = svgRef.current?.getBoundingClientRect();
      const sx = clientX - (rect?.left ?? 0);
      const sy = clientY - (rect?.top ?? 0);
      return { x: (sx - view.tx) / view.scale, y: (sy - view.ty) / view.scale };
    },
    [view],
  );

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    const sx = e.clientX - (rect?.left ?? 0);
    const sy = e.clientY - (rect?.top ?? 0);
    const factor = Math.exp(-e.deltaY * 0.0014);
    setView((v) => {
      const scale = Math.max(0.32, Math.min(2.6, v.scale * factor));
      const k = scale / v.scale;
      return { scale, tx: sx - (sx - v.tx) * k, ty: sy - (sy - v.ty) * k };
    });
  };

  const beginPan = (e: React.PointerEvent) => {
    panRef.current = { startX: e.clientX, startY: e.clientY, tx: view.tx, ty: view.ty };
    setPanning(true);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button === 1 || e.button === 2) {
      beginPan(e);
      return;
    }
    if (pendingPin && !readOnly) {
      if (wireAutoRoute) {
        // With Auto-Route ON, clicking empty canvas cancels cleanly instead of dropping stray bends.
        setDraftWaypoints([]);
        props.onCancelPending();
        return;
      }
      const w = toWorld(e.clientX, e.clientY);
      const pt = { x: snapValue(w.x, snapOn), y: snapValue(w.y, snapOn) };
      setDraftWaypoints((prev) => [...prev, pt]);
      return;
    }
    if (tool === 'measure' && !readOnly) {
      const w = toWorld(e.clientX, e.clientY);
      setMeasurePts((prev) => (prev.length >= 2 ? [w] : [...prev, w]));
      return;
    }
    if (!e.shiftKey) {
      onSelectComponent(null);
      onSelectNet(null);
    }
    beginPan(e);
  };

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPointersRef.current.size === 2) {
      const [a, b] = [...touchPointersRef.current.values()];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      pinchRef.current = { dist: Math.max(1, dist), midX, midY, scale: view.scale, tx: view.tx, ty: view.ty };
      panRef.current = null;
      setPanning(false);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size >= 2 && pinchRef.current) {
        const [a, b] = [...touchPointersRef.current.values()];
        const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const p = pinchRef.current;
        const nextScale = Math.max(0.32, Math.min(2.6, p.scale * (dist / p.dist)));
        const k = nextScale / p.scale;
        const rect = svgRef.current?.getBoundingClientRect();
        const lx = p.midX - (rect?.left ?? 0);
        const ly = p.midY - (rect?.top ?? 0);
        setView({
          scale: nextScale,
          tx: lx + (midX - p.midX) - (lx - p.tx) * k,
          ty: ly + (midY - p.midY) - (ly - p.ty) * k,
        });
        return;
      }
    }
    const w = toWorld(e.clientX, e.clientY);
    setMouseWorld(w);
    const now = performance.now();
    if (now - lastCursorSentRef.current > 60) {
      lastCursorSentRef.current = now;
      onCursorMove?.({ x: w.x, y: w.y });
    }
    if (panRef.current) {
      const p = panRef.current;
      setView((v) => ({ ...v, tx: p.tx + (e.clientX - p.startX), ty: p.ty + (e.clientY - p.startY) }));
      return;
    }
    if (drag) {
      const dx = w.x - drag.startWorld.x;
      const dy = w.y - drag.startWorld.y;
      setDragLayout({
        x: snapValue(drag.orig.x + dx, snapOn),
        y: snapValue(drag.orig.y + dy, snapOn),
        rotationDeg: drag.orig.rotationDeg,
      });
    }
  };

  const findMagneticPin = useCallback(
    (worldPt: Pt, exclude: PinRef | null): { ref: PinRef; pt: Pt; kind: PinMatchKind } | null => {
      if (!wireSnap) return null;
      // Generous screen-space snap radius (28 px) converted to world units so users never miss small pins.
      const maxWorldDist = 28 / Math.max(0.32, view.scale);
      let best: { ref: PinRef; pt: Pt; kind: PinMatchKind; score: number } | null = null;
      for (const comp of Object.values(doc.components)) {
        const part = partById.get(comp.partId);
        if (!part) continue;
        const l = layoutOf(comp);
        const anchors = computePinAnchors(part);
        for (const pinId of Object.keys(anchors)) {
          if (exclude && comp.id === exclude.componentId && pinId === exclude.pinId) continue;
          const local = anchors[pinId];
          const rot = rotateLocal({ x: local.x, y: local.y }, l.rotationDeg);
          const pt = { x: l.x + rot.x, y: l.y + rot.y };
          const d = Math.hypot(pt.x - worldPt.x, pt.y - worldPt.y);
          if (d > maxWorldDist) continue;
          const ref: PinRef = { componentId: comp.id, pinId };
          const kind: PinMatchKind = exclude ? classifyPinMatch(doc, catalog, exclude, ref) : 'compatible';
          // Prefer recommended pins slightly when two header pins sit close together.
          const bias = kind === 'recommended' ? -4 / Math.max(0.32, view.scale) : 0;
          const score = d + bias;
          if (!best || score < best.score) best = { ref, pt, kind, score };
        }
      }
      return best ? { ref: best.ref, pt: best.pt, kind: best.kind } : null;
    },
    [catalog, doc, layoutOf, partById, view.scale, wireSnap],
  );

  const activeWireSource = dragWireSource ?? pendingPin;

  const snapTarget = useMemo(() => {
    if (!activeWireSource || readOnly) return null;
    return findMagneticPin(mouseWorld, activeWireSource);
  }, [activeWireSource, findMagneticPin, mouseWorld, readOnly]);

  const pinSuggestions = useMemo(() => {
    if (!pendingPin || readOnly) return [];
    return suggestConnectionsForPin(doc, catalog, pendingPin, 3);
  }, [catalog, doc, pendingPin, readOnly]);

  const endPointer = (e?: React.PointerEvent) => {
    if (e && e.pointerType === 'touch') {
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2) pinchRef.current = null;
    }
    if (dragWireRef.current && e) {
      const dw = dragWireRef.current;
      dragWireRef.current = null;
      setDragWireSource(null);
      const movedPx = Math.hypot(e.clientX - dw.startClientX, e.clientY - dw.startClientY);
      if (movedPx >= 10) {
        const w = toWorld(e.clientX, e.clientY);
        const hit = findMagneticPin(w, dw.source);
        if (hit && hit.kind !== 'self') {
          if (onQuickConnect) onQuickConnect(dw.source, hit.ref);
          else {
            onPinClick(dw.source);
            onPinClick(hit.ref);
          }
          setDraftWaypoints([]);
          return;
        }
      }
    }
    if (panRef.current) {
      panRef.current = null;
      setPanning(false);
    }
    if (drag && dragLayout) {
      const id = drag.id;
      const l = dragLayout;
      onCommitDoc((d) => {
        if (d.components[id]) d.components[id].layout2D = l;
        return d;
      });
    }
    setDrag(null);
    setDragLayout(null);
  };

  const startComponentDrag = (e: React.PointerEvent, comp: ComponentInstance, layout: Layout2D) => {
    if (readOnly || comp.locked) return;
    if (tool === 'wire') return;
    e.stopPropagation();
    onSelectComponent(comp.id);
    if (tool === 'rotate') {
      const next = normalizeRotation(layout.rotationDeg + 90);
      onCommitDoc((d) => {
        if (d.components[comp.id]) d.components[comp.id].layout2D = { ...layout, rotationDeg: next };
        return d;
      });
      return;
    }
    if (tool === 'measure') return;
    const w = toWorld(e.clientX, e.clientY);
    setDrag({ id: comp.id, startWorld: w, orig: layout });
    setDragLayout(layout);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const handlePinClick = (e: React.PointerEvent, comp: ComponentInstance, pinId: string) => {
    e.stopPropagation();
    if (readOnly) return;
    if (tool === 'measure') return;
    const ref: PinRef = { componentId: comp.id, pinId };
    if (pendingPin && pendingPin.componentId === ref.componentId && pendingPin.pinId === ref.pinId) {
      setDraftWaypoints([]);
      onPinClick(ref);
      return;
    }
    if (!pendingPin) {
      // Allow either click-then-click OR click-and-drag directly onto a destination pin.
      dragWireRef.current = { source: ref, startClientX: e.clientX, startClientY: e.clientY, pointerId: e.pointerId };
      setDragWireSource(ref);
      setMouseWorld(toWorld(e.clientX, e.clientY));
      onPinClick(ref);
      return;
    }
    const waypoints = draftWaypoints.map((p) => [p.x, p.y, 0] as Vec3);
    onPinClick(ref, waypoints);
    setDraftWaypoints([]);
  };

  const rotateSelected = () => {
    if (!selectedId || readOnly) return;
    const comp = doc.components[selectedId];
    if (!comp) return;
    const l = layoutOf(comp);
    onCommitDoc((d) => {
      if (d.components[selectedId]) d.components[selectedId].layout2D = { ...l, rotationDeg: normalizeRotation(l.rotationDeg + 90) };
      return d;
    });
  };

  // Wire geometry computation
  const obstacles: Rect[] = useMemo(
    () =>
      Object.values(doc.components).map((comp) => {
        const r = compRect(layoutOf(comp), partById.get(comp.partId));
        return r;
      }),
    [doc.components, partById, layoutOf],
  );

  const wireGeometry = useMemo(() => {
    const geoms: WireGeom[] = [];
    const colors = new Map<string, string>();
    const compRects = Object.values(doc.components).map((comp) => ({
      id: comp.id,
      rect: compRect(layoutOf(comp), partById.get(comp.partId)),
    }));
    // Keep every component body as an obstacle; routeOrthogonal carves a tiny
    // exit/entry corridor around the two pin anchors so wires route around boards.
    const obstaclesFor = (_aId?: string, _bId?: string) => compRects.map((r) => r.rect);

    const routedPolylines: Pt[][] = [];
    const routePoints = (a: Pt, b: Pt, aId?: string, bId?: string): Pt[] => {
      if (!wireOrthogonal) return [a, b];
      const pts = routeOrthogonal(a, b, obstaclesFor(aId, bId), 7, routedPolylines);
      routedPolylines.push(pts);
      return pts;
    };

    const explicitWiresByNet = new Map<string, Wire[]>();
    for (const wire of Object.values(doc.wires)) {
      const list = explicitWiresByNet.get(wire.netId) ?? [];
      list.push(wire);
      explicitWiresByNet.set(wire.netId, list);
    }

    const netIds = new Set<string>();
    for (const id of Object.keys(doc.nets)) netIds.add(id);
    for (const id of explicitWiresByNet.keys()) netIds.add(id);

    const netRank = (netId: string) => {
      const kind = doc.nets[netId]?.kind;
      if (kind === 'ground') return 0;
      if (kind === 'power') return 1;
      return 2;
    };
    const orderedNetIds = [...netIds].sort((a, b) => {
      const ra = netRank(a);
      const rb = netRank(b);
      if (ra !== rb) return ra - rb;
      const ca = doc.nets[a]?.connections.length ?? explicitWiresByNet.get(a)?.length ?? 0;
      const cb = doc.nets[b]?.connections.length ?? explicitWiresByNet.get(b)?.length ?? 0;
      return cb - ca || a.localeCompare(b);
    });

    for (const netId of orderedNetIds) {
      const net = doc.nets[netId];
      const wires = explicitWiresByNet.get(netId) ?? [];
      const hex = wires[0]?.color || netWireColor(net, netId).hex;

      // Preserve manual bends: render explicit wires individually when any carry waypoints.
      const hasManualBends = wires.some((w) => (w.waypoints ?? []).some((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
      if (hasManualBends) {
        for (const wire of wires) {
          const a = pinWorld(wire.from.componentId, wire.from.pinId);
          const b = pinWorld(wire.to.componentId, wire.to.pinId);
          if (!a || !b) continue;
          const wp = (wire.waypoints ?? []).filter((w) => Number.isFinite(w[0]) && Number.isFinite(w[1]));
          let points: Pt[];
          if (wireOrthogonal) {
            const pts: Pt[] = [a.pt];
            let cur = a.pt;
            for (const w of wp) {
              const target = { x: w[0], y: w[1] };
              if (Math.abs(cur.x - target.x) > 0.5 && Math.abs(cur.y - target.y) > 0.5) {
                pts.push({ x: target.x, y: cur.y });
              }
              pts.push(target);
              cur = target;
            }
            if (Math.abs(cur.x - b.pt.x) > 0.5 && Math.abs(cur.y - b.pt.y) > 0.5) {
              pts.push({ x: b.pt.x, y: cur.y });
            }
            pts.push(b.pt);
            points = pts;
            routedPolylines.push(points);
          } else {
            points = [a.pt, ...wp.map((w) => ({ x: w[0], y: w[1] })), b.pt];
          }
          colors.set(wire.id, wire.color || hex);
          geoms.push({ id: wire.id, netId, points });
        }
        continue;
      }

      // Collect unique pin endpoints from both the netlist and stored wires.
      const refs: PinRef[] = [];
      const seen = new Set<string>();
      const addRef = (ref: PinRef) => {
        const key = `${ref.componentId}.${ref.pinId}`;
        if (seen.has(key)) return;
        seen.add(key);
        refs.push(ref);
      };
      for (const conn of net?.connections ?? []) addRef(conn);
      for (const wire of wires) {
        addRef(wire.from);
        addRef(wire.to);
      }
      const points: Array<{ ref: PinRef; pt: Pt }> = [];
      for (const ref of refs) {
        const hit = pinWorld(ref.componentId, ref.pinId);
        if (hit) points.push({ ref, pt: hit.pt });
      }
      if (points.length < 2) continue;

      const prefix = wires.length > 0 ? 'tree' : 'implicit';
      if (points.length === 2) {
        const [a, b] = points;
        const pts = routePoints(a.pt, b.pt, a.ref.componentId, b.ref.componentId);
        const id = wires[0]?.id ?? `${prefix}:${netId}:0`;
        colors.set(id, hex);
        geoms.push({ id, netId, points: pts });
        continue;
      }

      // Multi-pin nets (ground, 5V rails, shared buses) are drawn as a Manhattan
      // minimum spanning tree instead of a star, so power/ground stop criss-crossing
      // the whole schematic from one corner pin.
      const edges = minimumSpanningEdges(points);
      edges.sort((e1, e2) => {
        const d1 = Math.abs(e1[0].pt.x - e1[1].pt.x) + Math.abs(e1[0].pt.y - e1[1].pt.y);
        const d2 = Math.abs(e2[0].pt.x - e2[1].pt.x) + Math.abs(e2[0].pt.y - e2[1].pt.y);
        return d1 - d2;
      });
      edges.forEach(([a, b], i) => {
        const pts = routePoints(a.pt, b.pt, a.ref.componentId, b.ref.componentId);
        const id = `${prefix}:${netId}:${i}`;
        colors.set(id, hex);
        geoms.push({ id, netId, points: pts });
      });
    }

    const crossings = wireOrthogonal ? findCrossings(geoms) : new Map<string, Crossing[]>();
    const paths = new Map<string, string>();
    for (const g of geoms) {
      if (wireOrthogonal) {
        paths.set(g.id, orthogonalPathWithBridges(g.points, crossings.get(g.id) ?? []));
      } else {
        paths.set(g.id, curvedPath(g.points[0], g.points[g.points.length - 1]));
      }
    }
    return { geoms, colors, paths };
  }, [doc.wires, doc.nets, doc.components, wireOrthogonal, pinWorld, layoutOf, partById]);

  // Draft wire preview points (magnetically snaps onto nearest valid target pin)
  const previewPoints = useMemo(() => {
    if (!activeWireSource) return null;
    const a = pinWorld(activeWireSource.componentId, activeWireSource.pinId);
    if (!a) return null;
    const endPt = snapTarget?.pt ?? mouseWorld;
    if (draftWaypoints.length > 0) {
      return [a.pt, ...draftWaypoints, endPt];
    }
    return [a.pt, endPt];
  }, [activeWireSource, draftWaypoints, mouseWorld, pinWorld, snapTarget]);

  const selectedColor = useMemo(() => {
    if (wireColorId === 'auto' && activeWireSource && snapTarget) {
      return pickSmartWireColor(doc, catalog, activeWireSource, snapTarget.ref);
    }
    if (wireColorId === 'auto' && activeWireSource) {
      return pickSmartWireColor(doc, catalog, activeWireSource, activeWireSource);
    }
    return WIRE_COLORS.find((c) => c.id === wireColorId)?.hex ?? '#0070F3';
  }, [activeWireSource, catalog, doc, snapTarget, wireColorId]);
  const hoverComp = hoverPin ? doc.components[hoverPin.componentId] : undefined;
  const hoverPart = hoverComp ? partById.get(hoverComp.partId) : undefined;
  const hoverPinObj = hoverPart?.electrical.pins.find((p) => p.id === hoverPin?.pinId);
  const hoverNetId = hoverPin ? Object.values(doc.nets).find((n) => n.connections.some((c) => c.componentId === hoverPin.componentId && c.pinId === hoverPin.pinId))?.id : undefined;
  const hoverMatchKind: PinMatchKind | null =
    hoverPin && activeWireSource ? classifyPinMatch(doc, catalog, activeWireSource, { componentId: hoverPin.componentId, pinId: hoverPin.pinId }) : null;
  const selectedCompIsModule =
    !!selectedId && !!doc.components[selectedId] && !partById.get(doc.components[selectedId].partId)?.electrical.boardRules;

  const pulsePt = pulsePin ? pinWorld(pulsePin.componentId, pulsePin.pinId)?.pt : null;
  const measureDist = measurePts.length === 2 ? Math.hypot(measurePts[1].x - measurePts[0].x, measurePts[1].y - measurePts[0].y) : null;

  return (
    <div className={`w2d-wrap ${panning ? 'is-panning' : ''}`} ref={wrapRef}>
      <svg
        ref={svgRef}
        className="w2d-svg"
        onWheel={onWheel}
        onPointerDown={onBackgroundDown}
        onPointerDownCapture={onPointerDownCapture}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerLeave={(e) => {
          endPointer(e);
          setHoverPin(null);
          onCursorMove?.(null);
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern
            id="w2d-dot-grid"
            patternUnits="userSpaceOnUse"
            width={18 * view.scale}
            height={18 * view.scale}
            x={view.tx % (18 * view.scale)}
            y={view.ty % (18 * view.scale)}
          >
            <circle cx={1.2 * view.scale} cy={1.2 * view.scale} r={1.15 * view.scale} fill="#cfcfc8" />
          </pattern>
        </defs>
        <rect x={0} y={0} width="100%" height="100%" fill="#f4f4f2" />
        <rect x={0} y={0} width="100%" height="100%" fill="url(#w2d-dot-grid)" />

        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
          {/* Components */}
          {Object.values(doc.components).map((comp) => {
            const part = partById.get(comp.partId);
            if (!part) return null;
            const layout = layoutOf(comp);
            const size = footprintSize(part);
            const rot = layout.rotationDeg;
            const bw = rot === 90 || rot === 270 ? size.h : size.w;
            const bh = rot === 90 || rot === 270 ? size.w : size.h;
            const anchors = anchorCache.get(comp.partId) ?? {};
            const light = isLightBody(part);
            const labelFill = part.id === 'tt-gear-motor' ? '#1f2937' : light ? '#334155' : '#f8fafc';
            const pinFont = part.electrical.pins.length > 22 ? 5.6 : part.electrical.pins.length > 12 ? 6.2 : part.electrical.pins.length > 6 ? 6.8 : 7.4;
            const isSelected = selectedId === comp.id;
            const dragging = drag?.id === comp.id;
            const graphicKey = `${viewSide}:${part.id}`;
            const showGraphic = !failedGraphics.has(graphicKey);
            return (
              <g
                key={comp.id}
                transform={`translate(${layout.x} ${layout.y}) rotate(${rot})`}
                className={`w2d-comp ${isSelected ? 'is-selected' : ''} ${dragging ? 'is-dragging' : ''}`}
                data-component-id={comp.id}
                onPointerDown={(e) => startComponentDrag(e, comp, layout)}
              >
                {isSelected && (
                  <rect
                    x={-size.w / 2 - 9}
                    y={-size.h / 2 - 9}
                    width={size.w + 18}
                    height={size.h + 18}
                    rx={10}
                    fill="none"
                    stroke="#ff5500"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    className="w2d-select-outline"
                  />
                )}
                <rect x={-bw / 2 - 4} y={-bh / 2 - 4} width={bw + 8} height={bh + 8} fill="transparent" />
                {showGraphic ? (
                  <image
                    href={partGraphicUrl(part.id, viewSide)}
                    x={-size.w / 2}
                    y={-size.h / 2}
                    width={size.w}
                    height={size.h}
                    preserveAspectRatio="xMidYMid meet"
                    className="w2d-part-img"
                    data-graphic-side={viewSide}
                    data-graphic-part={part.id}
                    pointerEvents="none"
                    onError={() =>
                      setFailedGraphics((prev) => {
                        if (prev.has(graphicKey)) return prev;
                        const next = new Set(prev);
                        next.add(graphicKey);
                        return next;
                      })
                    }
                  />
                ) : (
                  <FootprintBody part={part} />
                )}
                {/* component label */}
                {!part.electrical.boardRules && part.electrical.pins.length <= 6 && (
                  <text x={0} y={-size.h / 2 - 14} textAnchor="middle" fontSize={8.5} fontFamily="'JetBrains Mono', monospace" fontWeight={700} fill="#1a1a1a">
                    {comp.label ?? part.name.replace(/\s*\(.*\)\s*$/, '')}
                  </text>
                )}
                {/* pins */}
                {Object.entries(anchors).map(([pinId, a]) => {
                  const pin = part.electrical.pins.find((p) => p.id === pinId);
                  const isPending = activeWireSource?.componentId === comp.id && activeWireSource.pinId === pinId;
                  const isSnapTarget = snapTarget?.ref.componentId === comp.id && snapTarget.ref.pinId === pinId;
                  const matchKind: PinMatchKind | null = activeWireSource
                    ? classifyPinMatch(doc, catalog, activeWireSource, { componentId: comp.id, pinId })
                    : null;
                  const isRecommended = matchKind === 'recommended';
                  const isShort = matchKind === 'warning-short';
                  const isDimmed =
                    !!activeWireSource && !isPending && !isSnapTarget && (matchKind === 'same-component' || matchKind === 'already-connected');
                  const isHover = hoverPin?.componentId === comp.id && hoverPin.pinId === pinId;
                  const isPulse = pulsePin?.componentId === comp.id && pulsePin.pinId === pinId;
                  const netId = Object.values(doc.nets).find((n) => n.connections.some((c) => c.componentId === comp.id && c.pinId === pinId))?.id;
                  const connected = !!netId;
                  const r = Math.max(3.4, 4.4 / view.scale);
                  return (
                    <g
                      key={pinId}
                      className={`w2d-pin ${isPending ? 'is-pending' : ''} ${isHover || isSnapTarget ? 'is-hover' : ''} ${isRecommended ? 'is-recommended' : ''} ${isShort ? 'is-short' : ''} ${isDimmed ? 'is-dimmed' : ''} ${isPulse ? 'is-pulse' : ''}`}
                    >
                      {(isRecommended || isShort || isSnapTarget) && (
                        <circle
                          className="w2d-pin-halo"
                          cx={a.x}
                          cy={a.y}
                          r={isSnapTarget ? r * 2.5 : r * 2.05}
                          fill="none"
                          stroke={isShort ? '#e02424' : '#10b981'}
                          strokeWidth={isSnapTarget ? 2.4 : 1.7}
                          pointerEvents="none"
                        />
                      )}
                      <text
                        x={a.labelX}
                        y={a.labelY}
                        textAnchor={a.anchor}
                        fontSize={pinFont}
                        fontFamily="'JetBrains Mono', monospace"
                        fontWeight={700}
                        fill={isPending ? '#ff5500' : isShort ? '#b42318' : isRecommended ? '#065f46' : labelFill}
                        stroke={isPending ? '#fff7ed' : light ? '#ffffff' : '#0f172a'}
                        strokeWidth={2.1}
                        strokeOpacity={0.86}
                        strokeLinejoin="round"
                        paintOrder="stroke"
                        pointerEvents="none"
                      >
                        {pinId}
                      </text>
                      {isPulse && pulsePt && <circle cx={a.x} cy={a.y} r={16} fill="none" stroke="#ff5500" strokeWidth={2.5} className="w2d-pulse-ring" />}
                      <circle
                        cx={a.x}
                        cy={a.y}
                        r={isHover || isPending || isSnapTarget ? r * 1.48 : isRecommended ? r * 1.22 : r}
                        fill={
                          isPending
                            ? '#ff5500'
                            : isSnapTarget
                              ? isShort
                                ? '#e02424'
                                : '#10b981'
                              : isHover
                                ? '#ff5500'
                                : isRecommended
                                  ? '#10b981'
                                  : isShort
                                    ? '#fecaca'
                                    : connected
                                      ? ROLE_FILL[pin?.role ?? 'gpio'] ?? '#64748b'
                                      : '#e2e8f0'
                        }
                        stroke={isHover || isPending ? '#7a2b00' : isShort ? '#e02424' : isRecommended ? '#065f46' : '#475569'}
                        strokeWidth={1.1}
                        pointerEvents="none"
                      />
                      <circle
                        cx={a.x}
                        cy={a.y}
                        r={Math.max(12, 15 / view.scale)}
                        fill="transparent"
                        className="w2d-pin-hit"
                        data-pin-id={pinId}
                        onPointerDown={(e) => handlePinClick(e, comp, pinId)}
                        onPointerEnter={(e) => {
                          const rect = wrapRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          setHoverPin({ componentId: comp.id, pinId, sx: e.clientX - rect.left, sy: e.clientY - rect.top });
                        }}
                        onPointerMove={(e) => {
                          const rect = wrapRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          setHoverPin((h) => (h ? { ...h, sx: e.clientX - rect.left, sy: e.clientY - rect.top } : h));
                        }}
                        onPointerLeave={() => setHoverPin(null)}
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}

          {/* Wires */}
          {wireGeometry.geoms.map((g) => {
            const d = wireGeometry.paths.get(g.id) ?? '';
            const hex = wireGeometry.colors.get(g.id) ?? '#0070F3';
            const selected = selectedNetId === g.netId;
            const isImplicit = g.id.startsWith('implicit:');
            return (
              <g key={g.id} className={`w2d-wire ${selected ? 'is-selected' : ''} ${isImplicit ? 'is-implicit' : ''}`}>
                <path d={d} fill="none" stroke="#f4f4f2" strokeWidth={selected ? 8 : 6.5} strokeLinecap="round" strokeLinejoin="round" opacity={0.92} />
                <path
                  d={d}
                  fill="none"
                  stroke={hex}
                  strokeWidth={selected ? 3.6 : 2.7}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={isImplicit ? '5 4' : undefined}
                />
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectComponent(null);
                    onSelectNet(g.netId);
                  }}
                />
              </g>
            );
          })}

          {/* Same-net junction dots at pins with >1 connection */}
          {Object.values(doc.nets).map((net) =>
            net.connections.map((c, i) => {
              const hit = pinWorld(c.componentId, c.pinId);
              if (!hit) return null;
              return <circle key={`${net.id}:${i}`} cx={hit.pt.x} cy={hit.pt.y} r={2.4} fill={netWireColor(net, net.id).hex} pointerEvents="none" />;
            }),
          )}

          {/* Live wire preview */}
          {previewPoints && previewPoints.length >= 2 && (
            <g className="w2d-preview">
              {wireOrthogonal ? (
                <path
                  d={orthogonalPathWithBridges(
                    draftWaypoints.length
                      ? previewPoints
                      : routeOrthogonal(previewPoints[0], previewPoints[1], obstacles, 7),
                  )}
                  fill="none"
                  stroke={selectedColor}
                  strokeWidth={2.4}
                  strokeDasharray="7 5"
                  strokeLinecap="round"
                  opacity={0.9}
                />
              ) : (
                <path d={curvedPath(previewPoints[0], previewPoints[1])} fill="none" stroke={selectedColor} strokeWidth={2.4} strokeDasharray="7 5" opacity={0.9} />
              )}
              {draftWaypoints.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={4.5} fill="#fff" stroke={selectedColor} strokeWidth={2} />
              ))}
              <circle cx={snapTarget ? snapTarget.pt.x : mouseWorld.x} cy={snapTarget ? snapTarget.pt.y : mouseWorld.y} r={snapTarget ? 6 : 4} fill={snapTarget?.kind === 'warning-short' ? '#e02424' : selectedColor} />
            </g>
          )}

          {/* Live remote collaborator cursors */}
          {(remoteCursors ?? []).map((c) => (
            <g key={`cursor-${c.id}`} transform={`translate(${c.x} ${c.y})`} pointerEvents="none" className="w2d-remote-cursor">
              <path d="M 0 0 L 0 16 L 4.5 12 L 8 19 L 11 17.5 L 7.5 10.5 L 13 10.5 Z" fill={c.color || '#ff5500'} stroke="#fff" strokeWidth={1.2} />
              <rect x={12} y={10} width={Math.max(46, c.name.length * 6.2 + 14)} height={17} rx={5} fill={c.color || '#ff5500'} />
              <text x={19} y={22} fontSize={9.5} fontFamily="'JetBrains Mono', monospace" fontWeight={700} fill="#fff">{c.name.slice(0, 14)}</text>
            </g>
          ))}

          {/* Measure tool */}
          {measurePts.length > 0 && (
            <g className="w2d-measure" pointerEvents="none">
              {measurePts.length === 2 && (
                <>
                  <line x1={measurePts[0].x} y1={measurePts[0].y} x2={measurePts[1].x} y2={measurePts[1].y} stroke="#ff5500" strokeWidth={2} strokeDasharray="6 4" />
                  <text
                    x={(measurePts[0].x + measurePts[1].x) / 2}
                    y={(measurePts[0].y + measurePts[1].y) / 2 - 8}
                    textAnchor="middle"
                    fontSize={11}
                    fontFamily="'JetBrains Mono', monospace"
                    fontWeight={700}
                    fill="#1a1a1a"
                  >
                    {((measureDist ?? 0) / 2.2).toFixed(1)} mm
                  </text>
                </>
              )}
              {measurePts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={5} fill="#ff5500" stroke="#fff" strokeWidth={1.5} />
              ))}
            </g>
          )}
        </g>
      </svg>

      {hoverPin && hoverPart && hoverComp && (
        <div className="w2d-tooltip" style={{ left: Math.min(hoverPin.sx + 14, (wrapRef.current?.clientWidth ?? 600) - 250), top: hoverPin.sy + 14 }}>
          <b>{hoverPart.name.replace(/\s*\(.*\)\s*$/, '')}</b> • <span className="mono">{hoverPin.pinId}</span>
          {hoverPinObj?.capabilities?.length ? <span className="mono"> ({hoverPinObj.capabilities.join(', ')})</span> : null} •{' '}
          {hoverMatchKind === 'warning-short' ? (
            <span className="w2d-tip-bad">⚠ Short circuit (Power ↔ GND)</span>
          ) : hoverMatchKind === 'recommended' ? (
            <span className="w2d-tip-ok">✓ Recommended match</span>
          ) : hoverNetId ? (
            <span className="w2d-tip-ok">Connected</span>
          ) : (
            <span className="w2d-tip-open">Unconnected</span>
          )}
        </div>
      )}

      <div className="w2d-hud">
        <span className="mono">2D PLANE · z = 0</span>
        <span className="w2d-hud-sep" aria-hidden="true" />
        <div className="w2d-side-toggle" data-testid="wiring-side-toggle" role="group" aria-label="Component graphic side">
          <button
            type="button"
            className={viewSide === 'top' ? 'is-active' : ''}
            aria-pressed={viewSide === 'top'}
            data-testid="wiring-view-top"
            title="Show component top faces (B)"
            onClick={() => setViewSide('top')}
          >
            Top
          </button>
          <button
            type="button"
            className={viewSide === 'bottom' ? 'is-active' : ''}
            aria-pressed={viewSide === 'bottom'}
            data-testid="wiring-view-bottom"
            title="Show component undersides (B)"
            onClick={() => setViewSide('bottom')}
          >
            Bottom
          </button>
        </div>
        <span className="mono w2d-hud-side" data-testid="wiring-side-label">{viewSide === 'top' ? 'TOP VIEW' : 'BOTTOM VIEW'}</span>
        <span className="mono">{Math.round(view.scale * 100)}%</span>
      </div>

      <div className="w2d-zoom">
        <button type="button" onClick={() => setView((v) => ({ ...v, scale: Math.min(2.6, v.scale * 1.2) }))} title="Zoom in">
          +
        </button>
        <button type="button" onClick={() => setView((v) => ({ ...v, scale: Math.max(0.32, v.scale / 1.2) }))} title="Zoom out">
          −
        </button>
        <button type="button" onClick={fitToContent} title="Fit all components">
          Fit
        </button>
        <button type="button" onClick={rotateSelected} title="Rotate selected component 90°" disabled={!selectedId || readOnly}>
          ↻ 90°
        </button>
      </div>

      {wireAutoRoute && (
        <div className="w2d-autoroute-note">
          <span>Auto-Route: obstacle avoidance active</span>
          {selectedCompIsModule && onAutoWire && !readOnly && (
            <button type="button" className="mini-btn is-on" onClick={onAutoWire} data-testid="w2d-autowire-btn">
              Auto-Wire {selectedId}
            </button>
          )}
          <button
            type="button"
            className="mini-btn"
            onClick={() => {
              onCommitDoc((d) => {
                for (const w of Object.values(d.wires)) delete w.waypoints;
                return d;
              });
              onToast('Netlist auto-routed on the 2D plane with obstacle avoidance.');
            }}
          >
            Re-route all wires
          </button>
        </div>
      )}

      {pendingPin && (
        <div className="w2d-wiring-hint" data-testid="w2d-wiring-hint">
          <span>
            From <b className="mono">{pendingPin.componentId}.{pendingPin.pinId}</b>
            {pinSuggestions.length > 0 ? ' — quick connect:' : wireAutoRoute ? ' — drag or click a glowing pin' : ' — click destination or canvas to bend'}
          </span>
          {pinSuggestions.map((s) => (
            <button
              key={s.label}
              type="button"
              className="w2d-suggest-chip mono"
              title={`${s.reason} — connect immediately`}
              data-testid={`w2d-suggest-${s.target.componentId}-${s.target.pinId}`}
              onClick={() => {
                if (onQuickConnect) onQuickConnect(pendingPin, s.target);
                else onPinClick(s.target);
                setDraftWaypoints([]);
              }}
            >
              → {s.label} ({s.reason})
            </button>
          ))}
          <button type="button" className="mini-btn" onClick={props.onCancelPending}>
            Cancel (Esc)
          </button>
        </div>
      )}

      {tool === 'measure' && !pendingPin && (
        <div className="w2d-wiring-hint is-measure">
          Measure tool — click two points on the 2D plane {measurePts.length === 2 ? `(${((measureDist ?? 0) / 2.2).toFixed(1)} mm)` : `(${measurePts.length}/2)`}
          <button type="button" className="mini-btn" onClick={() => setMeasurePts([])}>
            Clear (Esc)
          </button>
        </div>
      )}

      {readOnly && <div className="w2d-readonly">Read-only view — editing is disabled</div>}
    </div>
  );
}
