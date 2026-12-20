import type { Diagnostic, Part, ProjectDoc } from '../types';
import { Icon, type IconName } from './icons';
import { Toggle } from './controls';
import { diagnosticCalloutBody, diagnosticHeadline, WIRE_COLORS } from './helpers';

export type Tool = 'select' | 'move' | 'rotate' | 'wire' | 'measure';

export type ViewCubeView = 'top' | 'front' | 'right' | 'back' | 'left' | 'iso';

const VIEW_LABELS: Array<{ id: ViewCubeView; label: string }> = [
  { id: 'top', label: 'Top' },
  { id: 'front', label: 'Front' },
  { id: 'right', label: 'Right' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'iso', label: 'Iso' },
];

export function OrientationGizmo({ onView }: { onView?: (view: ViewCubeView) => void }) {
  return (
    <div className="gizmo-card viewcube" title="ViewCube — click a view to animate the camera, or drag the scene to orbit">
      <svg width="66" height="66" viewBox="0 0 66 66" aria-label="3D ViewCube">
        <path d="M33 13l15 8v17l-15 9-15-9V21l15-8z" fill="#fff" stroke="#1A1A1A" strokeWidth="1.3" onClick={() => onView?.('top')} style={{ cursor: 'pointer' }} />
        <path d="M18 21l15 9 15-9M33 30v17" fill="none" stroke="#1A1A1A" strokeWidth="1.3" />
        <path d="M18 21l15 9v17l-15-9V21z" fill="#f4f4f2" stroke="#1A1A1A" strokeWidth="1.1" onClick={() => onView?.('left')} style={{ cursor: 'pointer' }} />
        <path d="M48 21l-15 9v17l15-9V21z" fill="#ebebe6" stroke="#1A1A1A" strokeWidth="1.1" onClick={() => onView?.('right')} style={{ cursor: 'pointer' }} />
        <circle cx="33" cy="30" r="2.4" fill="#FF5500" />
        <path d="M33 30V11" stroke="#00B86B" strokeWidth="1.5" />
        <circle cx="33" cy="10" r="2.4" fill="#00B86B" />
        <path d="M33 30L15 40" stroke="#E02424" strokeWidth="1.5" />
        <circle cx="14" cy="40.5" r="2.4" fill="#E02424" />
        <path d="M33 30l17-9" stroke="#2563EB" strokeWidth="1.5" />
        <circle cx="50.5" cy="20.5" r="2.4" fill="#2563EB" />
      </svg>
      <div className="viewcube-btns">
        {VIEW_LABELS.map((v) => (
          <button key={v.id} type="button" onClick={() => onView?.(v.id)} title={`${v.label} view`}>
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LayersCard({
  layers,
  onChange,
}: {
  layers: { xray: boolean; pinLabels: boolean; sensorCones: boolean };
  onChange: (patch: Partial<{ xray: boolean; pinLabels: boolean; sensorCones: boolean }>) => void;
}) {
  return (
    <div className="layers-card">
      <Toggle checked={layers.xray} onChange={(v) => onChange({ xray: v })} label="X-Ray Chassis" />
      <Toggle checked={layers.pinLabels} onChange={(v) => onChange({ pinLabels: v })} label="Pin Labels" />
      <Toggle checked={layers.sensorCones} onChange={(v) => onChange({ sensorCones: v })} label="Sensor Cones" />
    </div>
  );
}

const TOOLS: Array<{ id: Tool; label: string; icon: IconName; key: string }> = [
  { id: 'select', label: 'Select', icon: 'cursor', key: 'V' },
  { id: 'move', label: 'Move', icon: 'move', key: 'G' },
  { id: 'rotate', label: 'Rotate', icon: 'rotate', key: 'R' },
  { id: 'wire', label: 'Wire', icon: 'wire', key: 'W' },
  { id: 'measure', label: 'Measure', icon: 'ruler', key: 'M' },
];

export function ToolDock({
  tool,
  onTool,
  snapOn,
  onSnap,
  onDelete,
  compact = false,
}: {
  tool: Tool;
  onTool: (t: Tool) => void;
  snapOn: boolean;
  onSnap: (v: boolean) => void;
  onDelete: () => void;
  compact?: boolean;
}) {
  return (
    <div className={`tool-dock ${compact ? 'is-compact' : ''}`}>
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`tool-btn ${tool === t.id ? 'is-active' : ''}`}
          onClick={() => onTool(t.id)}
          title={`${t.label} (${t.key})`}
        >
          <span className="tool-icon">
            <Icon name={t.icon} size={17} />
            <span className="tool-key">{t.key}</span>
          </span>
          <span className="tool-label">{t.label}</span>
        </button>
      ))}
      <button type="button" className="tool-btn" onClick={onDelete} title="Delete selected (X / Del)">
        <span className="tool-icon">
          <Icon name="trash" size={17} />
          <span className="tool-key">X</span>
        </span>
        <span className="tool-label">Delete</span>
      </button>
      <span className="tool-divider" />
      <button type="button" className={`tool-btn ${snapOn ? 'is-active' : ''}`} onClick={() => onSnap(!snapOn)} title="Toggle magnetic snap">
        <span className="tool-icon">
          <Icon name="magnet" size={17} />
        </span>
        <span className="tool-label">Snap: {snapOn ? 'On' : 'Off'}</span>
      </button>
    </div>
  );
}

export function WireToolBar({
  colorId,
  onColor,
  snapOn,
  onSnap,
  orthogonal,
  onOrthogonal,
  autoRoute,
  onAutoRoute,
}: {
  colorId: string;
  onColor: (id: string) => void;
  snapOn: boolean;
  onSnap: (v: boolean) => void;
  orthogonal: boolean;
  onOrthogonal: (v: boolean) => void;
  autoRoute: boolean;
  onAutoRoute: (v: boolean) => void;
}) {
  return (
    <div className="wire-bar">
      <div className="wire-bar-title">
        <b>Wire Tool Active</b>
        <span className="wire-bar-hint">Click or drag between pins · green glow = best match · Esc cancels</span>
      </div>
      <div className="wire-swatches">
        {WIRE_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`wire-swatch ${colorId === c.id ? 'is-active' : ''}`}
            onClick={() => onColor(c.id)}
            title={c.label}
          >
            <i style={{ background: c.hex }} />
            {c.label}
          </button>
        ))}
      </div>
      <div className="wire-checks">
        <label className="check-row">
          <input type="checkbox" checked={snapOn} onChange={(e) => onSnap(e.target.checked)} />
          <span>Snap to Pins: {snapOn ? 'ON' : 'OFF'}</span>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={orthogonal} onChange={(e) => onOrthogonal(e.target.checked)} />
          <span>Wire Style: {orthogonal ? 'Orthogonal 90°' : 'Curved'}</span>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={autoRoute} onChange={(e) => onAutoRoute(e.target.checked)} />
          <span>Auto-Route Netlist (AI)</span>
        </label>
      </div>
    </div>
  );
}

interface Callout {
  code: string;
  severity: 'error' | 'warning';
  title: string;
  body: string;
  anchor: [number, number];
  card: { left: number; top: number };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function FaultCallouts({
  doc,
  diagnostics,
  visible = true,
  compact = false,
}: {
  doc: ProjectDoc;
  catalog?: Part[];
  diagnostics: Diagnostic[];
  visible?: boolean;
  compact?: boolean;
}) {
  if (!visible) return null;
  const ordered = [...diagnostics]
    .filter((d) => d.severity !== 'info')
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
  const seen = new Set<string>();
  const callouts: Callout[] = [];
  for (const d of ordered) {
    if (seen.has(d.code)) continue;
    seen.add(d.code);
    const anchorComp = d.anchors?.find((a) => a.componentId)?.componentId;
    const pos = (anchorComp ? doc.components[anchorComp]?.transform.position : undefined) ?? [0, 0, 0];
    const ax = 50 + pos[0] * 0.22;
    const ay = 45 - pos[1] * 0.18;
    let left: number;
    let top: number;
    if (callouts.length === 0) {
      left = clamp(ax - 40, 5, 56);
      top = clamp(ay - 36, 5, 40);
    } else if (callouts.length === 1) {
      left = clamp(ax + 12, 30, 68);
      top = clamp(ay - 34, 5, 42);
    } else {
      left = clamp(ax - 20, 8, 62);
      top = clamp(ay + 18, 42, 68);
    }
    callouts.push({
      code: d.code,
      severity: d.severity === 'error' ? 'error' : 'warning',
      title: diagnosticHeadline(d),
      body: diagnosticCalloutBody(d),
      anchor: [ax, ay],
      card: { left, top },
    });
    if (callouts.length >= (compact ? 1 : 3)) break;
  }
  if (callouts.length === 0) return null;

  return (
    <div className={`callouts-layer ${compact ? 'is-compact' : ''}`} aria-live="polite">
      <svg className="callout-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {callouts.map((c) => {
          const dotRight = c.anchor[0] > c.card.left + 11;
          const dotBelow = c.anchor[1] > c.card.top + 8;
          const ex = dotRight ? c.card.left + 21 : c.card.left;
          const ey = dotBelow ? c.card.top + 6 : c.card.top + 13;
          return (
            <line
              key={c.code}
              x1={c.anchor[0]}
              y1={c.anchor[1]}
              x2={ex}
              y2={ey}
              stroke={c.severity === 'error' ? '#E02424' : '#F59E0B'}
              strokeWidth="1.4"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      {callouts.map((c) => (
        <div key={`dot-${c.code}`} className={`callout-anchor is-${c.severity}`} style={{ left: `${c.anchor[0]}%`, top: `${c.anchor[1]}%` }}>
          <span className="callout-ring" />
          <span className="callout-core" />
        </div>
      ))}
      {callouts.map((c) => (
        <div key={c.code} className={`callout-card is-${c.severity}`} style={{ left: `${c.card.left}%`, top: `${c.card.top}%` }}>
          <span className="callout-icon">
            <Icon name="warning" size={16} />
          </span>
          <span className="callout-text">
            <span className="callout-title">{c.title}</span>
            <span className="callout-body">{c.body}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
