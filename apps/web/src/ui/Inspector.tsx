import { useEffect, useMemo, useState } from 'react';
import { quatToEulerDeg, eulerDegToQuat } from '../design/utils';
import type { Part, ProjectDoc, VerifyResponse } from '../types';
import type { PinRef } from '../wiring';
import { findNetOfPin } from '../wiring';
import { Icon } from './icons';
import { IconButton, Kbd } from './controls';
import {
  buildNetGroups,
  compShort,
  estimateResistanceOhm,
  netSignalType,
  netWireColor,
  partCurrent,
  partSpec,
  partVoltage,
  pinAbsPosition,
  powerSnapshot,
  round1,
  wireLengthMm,
} from './helpers';

// ── Units conversion (persisted doc data is strictly in mm) ──────────────────

export type LengthUnits = 'metric' | 'imperial';

const MM_PER_INCH = 25.4;
const PRINTER_BED_MM = [220, 220, 250] as const;

export function mmToInches(mm: number): number {
  return mm / MM_PER_INCH;
}

export function inchesToMm(inches: number): number {
  return inches * MM_PER_INCH;
}

function unitSuffix(units: LengthUnits): 'mm' | 'in' {
  return units === 'imperial' ? 'in' : 'mm';
}

function formatLen(mm: number, units: LengthUnits, metricDecimals = 1, imperialDecimals = 2): string {
  if (units === 'imperial') return mmToInches(mm).toFixed(imperialDecimals);
  return metricDecimals === 0 ? String(Math.round(mm)) : Number(mm).toFixed(metricDecimals);
}

function formatDraftLen(mm: number, units: LengthUnits): string {
  if (!Number.isFinite(mm)) return '';
  return units === 'imperial'
    ? String(Math.round(mmToInches(mm) * 1000) / 1000)
    : String(Math.round(mm * 100) / 100);
}

function toMmRounded(value: number, units: LengthUnits): number {
  const mm = units === 'imperial' ? inchesToMm(value) : value;
  return Math.round(mm * 10000) / 10000;
}

// ── Inspector (Design / Simulate) ────────────────────────────────────────────

const CAD_PARAM_LABELS: Record<string, string> = {
  thicknessMm: 'Thickness',
  wallMm: 'Wall thickness',
  marginMm: 'Margin',
  clearanceMm: 'Fit clearance',
  filletMm: 'Corner fillet',
  slotCount: 'Wire slots',
  ventCount: 'Vent slots',
  pillarHeightMm: 'Pillar height',
  holeDiameterMm: 'Hole diameter',
};

const CAD_COUNT_KEYS = new Set(['slotCount', 'ventCount']);

function isCadCountKey(key: string): boolean {
  return CAD_COUNT_KEYS.has(key) || /count$/i.test(key);
}

export function InspectorPanel({
  doc,
  catalog,
  selectedId,
  readOnly,
  units = 'metric',
  onMove,
  onDelete,
  onAutoWire,
  onConnectPin,
  onDisconnectPin,
  pendingPin,
  onCollapse,
  onRotate,
  onDropToFloor,
  onSnapSurface,
  onResetOrientation,
  multiCount = 0,
  onAlign,
  onMirror,
  onDuplicate,
  selectedCad,
  cadOptions,
  onCadOption,
  onRegenerateCad,
  onDeleteCad,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  selectedId: string | null;
  readOnly: boolean;
  units?: LengthUnits;
  onMove: (axis: 0 | 1 | 2, value: number) => void;
  onDelete: () => void;
  onAutoWire: () => void;
  onConnectPin: (ref: PinRef) => void;
  onDisconnectPin: (ref: PinRef) => void;
  pendingPin: PinRef | null;
  onCollapse?: () => void;
  onRotate?: (rxDeg: number, ryDeg: number, rzDeg: number) => void;
  onDropToFloor?: () => void;
  onSnapSurface?: () => void;
  onResetOrientation?: () => void;
  multiCount?: number;
  onAlign?: (mode: 'left' | 'centerX' | 'right' | 'front' | 'centerY' | 'back') => void;
  onMirror?: () => void;
  onDuplicate?: () => void;
  selectedCad?: { kind: string; status: string; res?: any; error?: string } | null;
  cadOptions?: Record<string, any>;
  onCadOption?: (patch: Record<string, any>) => void;
  onRegenerateCad?: () => void;
  onDeleteCad?: () => void;
}) {
  const [cadDrafts, setCadDrafts] = useState<Record<string, string>>({});
  const [cadErrors, setCadErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setCadDrafts({});
    setCadErrors({});
  }, [selectedCad?.kind, units]);

  const uLabel = unitSuffix(units);
  const hasCadErrors = Object.keys(cadErrors).length > 0;

  const handleCadInputChange = (key: string, raw: string) => {
    setCadDrafts((prev) => ({ ...prev, [key]: raw }));
    const trimmed = raw.trim();
    const isCount = isCadCountKey(key);

    if (trimmed === '') {
      setCadErrors((prev) => ({ ...prev, [key]: 'Required' }));
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setCadErrors((prev) => ({ ...prev, [key]: 'Enter a finite number' }));
      return;
    }

    if (isCount) {
      if (!Number.isInteger(parsed) || parsed < 0) {
        setCadErrors((prev) => ({ ...prev, [key]: 'Must be an integer ≥ 0' }));
        return;
      }
      setCadErrors((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      onCadOption?.({ [key]: parsed });
      return;
    }

    const mm = toMmRounded(parsed, units);
    if (key === 'wallMm') {
      if (!Number.isFinite(mm) || mm < 0.2 || mm > 1000) {
        setCadErrors((prev) => ({
          ...prev,
          [key]: units === 'imperial' ? 'Must be 0.008–39.37 in (0.2–1000 mm)' : 'Must be 0.2–1000 mm',
        }));
        return;
      }
    } else if (!Number.isFinite(mm) || mm <= 0) {
      setCadErrors((prev) => ({ ...prev, [key]: 'Must be > 0' }));
      return;
    }

    setCadErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    onCadOption?.({ [key]: mm });
  };

  const handleCadInputBlur = (key: string) => {
    if (cadErrors[key]) return;
    setCadDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const comp = selectedId ? doc.components[selectedId] : undefined;
  const part = comp ? catalog.find((p) => p.id === comp.partId) : undefined;

  const cadCard = selectedCad ? (
    <div className="inspector cad-inspector">
      <div className="insp-head">
        <div className="insp-head-text">
          <div className="insp-name">
            Printable CAD · {selectedCad.kind === 'custom' ? `Custom: ${String(cadOptions?.name ?? cadOptions?.custom?.name ?? 'custom')}` : selectedCad.kind}
          </div>
          <div className="insp-sub mono">{selectedCad.status === 'done' ? 'manifold-3d watertight solid' : selectedCad.status}</div>
        </div>
        {onDeleteCad && !readOnly && <IconButton icon="trash" label="Delete CAD part" onClick={onDeleteCad} className="danger-hover" />}
      </div>
      <section className="insp-card">
        <div className="insp-card-title">Parametric Dimensions ({uLabel})</div>
        <div className="cad-params">
          {Object.entries(cadOptions ?? {}).filter(([, value]) => typeof value === 'number').map(([key, value]) => {
            const isCount = isCadCountKey(key);
            const draft = cadDrafts[key];
            const displayValue = draft !== undefined ? draft : isCount ? String(value) : formatDraftLen(value, units);
            const err = cadErrors[key];
            return (
              <div key={key}>
                <label className="cad-param-row">
                  <span>{CAD_PARAM_LABELS[key] ?? key}{!isCount ? ` (${uLabel})` : ''}</span>
                  <input
                    type="number"
                    step={isCount ? 1 : units === 'imperial' ? 0.01 : 0.5}
                    min={isCount ? 0 : undefined}
                    className="mono"
                    value={displayValue}
                    disabled={readOnly}
                    aria-invalid={err ? true : undefined}
                    onChange={(e) => handleCadInputChange(key, e.target.value)}
                    onBlur={() => handleCadInputBlur(key)}
                  />
                </label>
                {err && <div className="cad-diag is-error" role="alert">{err}</div>}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-primary full-btn"
          onClick={onRegenerateCad}
          disabled={readOnly || selectedCad.status === 'busy' || hasCadErrors}
        >
          <Icon name="printer" size={14} /> {selectedCad.status === 'busy' ? 'Generating…' : 'Regenerate CAD'}
        </button>
      </section>
      {selectedCad.res?.printability && (
        <section className="insp-card">
          <div className="insp-card-title">Printability Report</div>
          <div className="spec-row"><span className="spec-k">Watertight</span><span className={`spec-v mono ${selectedCad.res.printability.watertight ? 'ok-text' : 'bad-text'}`}>{selectedCad.res.printability.watertight ? 'PASS' : 'FAIL'}</span></div>
          <div className="spec-row"><span className="spec-k">Min Wall</span><span className="spec-v mono">{units === 'imperial' ? formatLen(selectedCad.res.printability.minWallMm, units, 1, 3) : selectedCad.res.printability.minWallMm} {uLabel}</span></div>
          <div className="spec-row"><span className="spec-k">Fit Tolerance</span><span className="spec-v mono">+{units === 'imperial' ? formatLen(selectedCad.res.printability.fitToleranceMm, units, 2, 3) : selectedCad.res.printability.fitToleranceMm} {uLabel}</span></div>
          <div className="spec-row"><span className="spec-k">Part Footprint</span><span className="spec-v mono">{selectedCad.res.printability.bedSizeMm.map((n: number) => formatLen(n, units, 0, 2)).join(' × ')} {uLabel}</span></div>
          <div className="spec-row"><span className="spec-k">Printer Bed</span><span className="spec-v mono">{PRINTER_BED_MM.map((n) => formatLen(n, units, 0, 2)).join(' × ')} {uLabel}</span></div>
          <div className="spec-row"><span className="spec-k">Bodies / Tris</span><span className="spec-v mono">{selectedCad.res.dfm?.bodies} / {selectedCad.res.dfm?.triangles}</span></div>
          <div className="spec-row"><span className="spec-k">Flat base (Y=0)</span><span className="spec-v mono">{selectedCad.res.printability.flatBase ? 'PASS' : 'WARN'}</span></div>
          {selectedCad.res.diagnostics?.filter((d: any) => d.severity !== 'info').map((d: any) => (
            <div key={d.code} className={`cad-diag is-${d.severity}`}>{d.title}</div>
          ))}
        </section>
      )}
      {selectedCad.error && <div className="cad-diag is-error">{selectedCad.error}</div>}
    </div>
  ) : null;

  if ((!comp || !part) && selectedCad) return cadCard;
  if (!comp || !part) {
    return (
      <div className="inspector-empty">
        <div className="inspector-empty-art">
          <Icon name="cube" size={34} />
        </div>
        <div className="inspector-empty-title">Nothing selected</div>
        <p>Select a part in the 3D scene or add one from the Parts library to inspect its transform, specs and pinout.</p>
        <div className="inspector-empty-stats">
          <div>
            <b className="mono">{Object.keys(doc.components).length}</b>
            <span>components</span>
          </div>
          <div>
            <b className="mono">{Object.keys(doc.nets).length}</b>
            <span>nets</span>
          </div>
          <div>
            <b className="mono">{Object.keys(doc.wires).length}</b>
            <span>wires</span>
          </div>
        </div>
        {onCollapse && (
          <button type="button" className="btn btn-ghost" onClick={onCollapse}>
            <Icon name="chevronRight" size={14} /> Collapse panel
          </button>
        )}
      </div>
    );
  }

  const locked = !!comp.locked || readOnly;
  const euler = quatToEulerDeg(comp.transform.rotation);
  const instanceName = comp.label ?? part.name;

  return (
    <div className="inspector">
      <div className="insp-head">
        <div className="insp-head-text">
          <div className="insp-name">{part.name.replace(/\s*\(.*\)\s*$/, '')}</div>
          <div className="insp-sub mono">
            ({comp.label ?? selectedId}) · {partSpec(part)}
          </div>
        </div>
        {!readOnly && (
          <IconButton icon="trash" label="Delete component" onClick={onDelete} className="danger-hover" />
        )}
      </div>
      {part.education?.summary && <p className="insp-summary">{part.education.summary}</p>}

      <section className="insp-card">
        <div className="insp-card-title">
          <span>Transform</span>
          {comp.locked && (
            <span className="insp-lock">
              <Icon name="lock" size={12} /> locked
            </span>
          )}
        </div>
        <div className="xyz-row">
          {(['X', 'Y', 'Z'] as const).map((label, i) => (
            <label key={label} className="xyz-field">
              <span>{label}:</span>
              <input
                type="number"
                step={units === 'imperial' ? 0.25 : 5}
                className="mono"
                value={
                  units === 'imperial'
                    ? Math.round(mmToInches(comp.transform.position[i]) * 1000) / 1000
                    : Math.round(comp.transform.position[i] * 10) / 10
                }
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw.trim() === '') return;
                  const parsed = Number(raw);
                  if (!Number.isFinite(parsed)) return;
                  onMove(i as 0 | 1 | 2, toMmRounded(parsed, units));
                }}
                disabled={locked}
                aria-label={`${label} position in ${units === 'imperial' ? 'inches' : 'millimetres'}`}
              />
              <span className="unit">{uLabel}</span>
            </label>
          ))}
        </div>
        <div className="xyz-row rot-row">
          {(['RX', 'RY', 'RZ'] as const).map((label, i) => (
            <label key={label} className="xyz-field">
              <span>{label}:</span>
              <input
                type="number"
                step={15}
                className="mono"
                value={i === 0 ? euler.rx : i === 1 ? euler.ry : euler.rz}
                onChange={(e) => {
                  if (!onRotate) return;
                  const next = [euler.rx, euler.ry, euler.rz];
                  next[i] = Number(e.target.value);
                  onRotate(next[0], next[1], next[2]);
                }}
                disabled={locked}
                aria-label={`${label} rotation in degrees`}
              />
              <span className="unit">°</span>
            </label>
          ))}
        </div>
        <div className="insp-btn-row">
          <button type="button" className="btn btn-outline btn-xs" onClick={onDropToFloor} disabled={locked} title="Drop to floor (D)">
            Drop to Floor
          </button>
          <button type="button" className="btn btn-outline btn-xs" onClick={onSnapSurface} disabled={locked} title="Snap onto the surface below">
            Snap to Surface
          </button>
          <button type="button" className="btn btn-outline btn-xs" onClick={() => onRotate?.(euler.rx, euler.ry + 90, euler.rz)} disabled={locked}>
            Rotate Y +90°
          </button>
          <button type="button" className="btn btn-outline btn-xs" onClick={onResetOrientation} disabled={locked}>
            Reset Orientation
          </button>
        </div>
      </section>

      {multiCount > 1 && (
        <section className="insp-card align-card">
          <div className="insp-card-title">Align {multiCount} selected parts</div>
          <div className="insp-btn-row">
            {([
              ['left', 'Left'],
              ['centerX', 'Center'],
              ['right', 'Right'],
              ['front', 'Front'],
              ['centerY', 'Middle'],
              ['back', 'Back'],
            ] as const).map(([mode, label]) => (
              <button key={mode} type="button" className="btn btn-outline btn-xs" onClick={() => onAlign?.(mode)} disabled={readOnly}>
                {label}
              </button>
            ))}
          </div>
          <div className="insp-btn-row">
            <button type="button" className="btn btn-outline btn-xs" onClick={onMirror} disabled={readOnly}>
              Mirror Left ↔ Right
            </button>
            <button type="button" className="btn btn-outline btn-xs" onClick={onDuplicate} disabled={readOnly}>
              Duplicate (Ctrl+D)
            </button>
          </div>
        </section>
      )}

      <section className="insp-card">
        <div className="insp-card-title">Market Dimensions (1:1 {uLabel})</div>
        <div className="spec-row"><span className="spec-k">L × W × H</span><span className="spec-v mono">{part.mechanical.bbox.map((n) => formatLen(Number(n), units, 1, 2)).join(' × ')} {uLabel}</span></div>
        {part.mechanical.mountingHoles?.length ? (
          <div className="spec-row"><span className="spec-k">Mounting holes</span><span className="spec-v mono">{part.mechanical.mountingHoles.length} × Ø{units === 'imperial' ? formatLen(part.mechanical.mountingHoles[0].diameterMm, units, 1, 3) : part.mechanical.mountingHoles[0].diameterMm} {uLabel}</span></div>
        ) : null}
        {part.mechanical.keepOut?.length ? (
          <div className="spec-row"><span className="spec-k">Keep-out zones</span><span className="spec-v mono">{part.mechanical.keepOut.map((k: any) => k.kind).join(', ')}</span></div>
        ) : null}
      </section>

      <section className="insp-card">
        <div className="insp-card-title">Electrical Specs</div>
        <div className="spec-row">
          <span className="spec-k">Vin</span>
          <span className="spec-v mono">{partVoltage(part)}</span>
        </div>
        <div className="spec-row">
          <span className="spec-k">Current</span>
          <span className="spec-v mono">{partCurrent(part)}</span>
        </div>
        <div className="spec-row">
          <span className="spec-k">Pins</span>
          <span className="spec-v mono">{part.electrical.pins.length} pins</span>
        </div>
      </section>

      <section className="insp-card pinout-card">
        <div className="insp-card-title">Pinout</div>
        <div className="pinout">
          {part.electrical.pins.map((pin) => {
            const ref = { componentId: comp.id, pinId: pin.id };
            const netId = findNetOfPin(doc, ref);
            const net = netId ? doc.nets[netId] : undefined;
            const others = net?.connections.filter((c) => !(c.componentId === comp.id && c.pinId === pin.id)) ?? [];
            const isPending = pendingPin && pendingPin.componentId === comp.id && pendingPin.pinId === pin.id;
            const target = others.length > 0 ? `${compShort(doc, catalog, others[0].componentId)} ${others[0].pinId}` : 'Unconnected';
            return (
              <div key={pin.id} className={`pinout-row ${net ? 'is-connected' : 'is-open'} ${isPending ? 'is-pending' : ''}`}>
                <span className="pinout-pin mono">{pin.id}</span>
                <span className="pinout-arrow" aria-hidden="true">→</span>
                <span className={`pinout-target mono ${others.length ? '' : 'is-open'}`} title={others.map((o) => `${o.componentId}.${o.pinId}`).join(', ')}>
                  {target}
                  {others.length > 1 ? ` +${others.length - 1}` : ''}
                </span>
                {!readOnly && (
                  <span className="pinout-actions">
                    {net && (
                      <button type="button" className="mini-icon" title="Disconnect pin" onClick={() => onDisconnectPin(ref)}>
                        <Icon name="x" size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`mini-icon ${isPending ? 'is-active' : ''}`}
                      title={isPending ? 'Cancel wiring' : net ? 'Rewire this pin' : 'Wire this pin'}
                      onClick={() => onConnectPin(ref)}
                    >
                      <Icon name="wire" size={12} />
                    </button>
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {!readOnly && (
          <button type="button" className="btn btn-outline full-btn" onClick={onAutoWire}>
            <Icon name="zap" size={14} /> Auto-wire to Controller
          </button>
        )}
      </section>
    </div>
  );
}

// ── Netlist & Pins (Wire mode left panel) ────────────────────────────────────

export function NetlistPanel({
  doc,
  catalog,
  selectedNetId,
  onSelectNet,
  onSelectComponent,
  onFocusPin,
  filter,
  onFilter,
  onCollapse,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  selectedNetId: string | null;
  onSelectNet: (netId: string) => void;
  onSelectComponent: (id: string) => void;
  onFocusPin?: (ref: { componentId: string; pinId: string }) => void;
  filter: string;
  onFilter: (v: string) => void;
  onCollapse?: () => void;
}) {
  const groups = useMemo(() => buildNetGroups(doc, catalog, selectedNetId), [doc, catalog, selectedNetId]);
  const q = filter.trim().toLowerCase();
  const filtered = groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => !q || `${r.title} ${r.sub} ${r.id} ${g.title}`.toLowerCase().includes(q)) }))
    .filter((g) => g.rows.length > 0);

  return (
    <div className="netlist">
      <div className="search-box">
        <Icon name="search" size={15} />
        <input placeholder="Filter pins…" value={filter} onChange={(e) => onFilter(e.target.value)} aria-label="Filter pins" />
        {onCollapse && (
          <button type="button" className="mini-icon" onClick={onCollapse} title="Collapse panel">
            <Icon name="chevronLeft" size={14} />
          </button>
        )}
      </div>
      <div className="netlist-scroll">
        {filtered.map((g) => (
          <div key={g.id} className="net-group">
            <div className="net-group-title">
              <Icon name={groupIcon(g.id)} size={13} />
              {g.title}
            </div>
            {g.rows.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`net-row ${r.status === 'active' ? 'is-active' : ''} ${r.status === 'floating' ? 'is-floating' : ''}`}
                onClick={() => {
                  if (r.componentId && r.pinId) {
                    if (r.netId) onSelectNet(r.netId);
                    onSelectComponent(r.componentId);
                    onFocusPin?.({ componentId: r.componentId, pinId: r.pinId });
                  } else if (r.netId) {
                    onSelectNet(r.netId);
                    const net = doc.nets[r.netId];
                    if (net?.connections[0]) {
                      onSelectComponent(net.connections[0].componentId);
                      onFocusPin?.({ componentId: net.connections[0].componentId, pinId: net.connections[0].pinId });
                    }
                  } else if (r.componentId) onSelectComponent(r.componentId);
                }}
              >
                <span className="net-row-title">{r.title}</span>
                <span className="net-row-foot">
                  <span className="net-row-sub mono">{r.sub}</span>
                  <span className={`net-status status-${r.status}`}>
                    <Icon name={r.status === 'connected' ? 'check' : r.status === 'active' ? 'wire' : 'warning'} size={12} />
                    {r.status === 'connected' ? 'Connected' : r.status === 'active' ? 'Active Route' : 'Floating'}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ))}
        {filtered.length === 0 && <div className="empty-note">No pins match “{filter}”.</div>}
      </div>
    </div>
  );
}

function groupIcon(id: string): 'zap' | 'plug' | 'cpu' | 'sensor' | 'motor' | 'wire' | 'warning' {
  if (id === 'power') return 'zap';
  if (id === 'ground') return 'plug';
  if (id === 'driver') return 'cpu';
  if (id === 'sensors') return 'sensor';
  if (id === 'io') return 'motor';
  if (id === 'floating') return 'warning';
  return 'wire';
}

// ── Net inspector (Wire mode right panel) ────────────────────────────────────

export function NetInspector({
  doc,
  catalog,
  selectedNetId,
  verifyRes,
  onAutoComplete,
  onRecolorNet,
  onDeleteNet,
  onCollapse,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  selectedNetId: string | null;
  verifyRes: VerifyResponse | null;
  onAutoComplete: () => void;
  onRecolorNet?: (netId: string, hex: string) => void;
  onDeleteNet?: (netId: string) => void;
  onCollapse?: () => void;
}) {
  const net = selectedNetId ? doc.nets[selectedNetId] : undefined;
  if (!net || !selectedNetId) {
    return (
      <div className="inspector-empty">
        <div className="inspector-empty-art">
          <Icon name="wire" size={34} />
        </div>
        <div className="inspector-empty-title">Select a net</div>
        <p>Pick a rail or signal from the Netlist &amp; Pins panel to inspect its wire colour, length, resistance and expected current.</p>
        <div className="net-legend">
          <span><i className="legend-dot" style={{ background: '#E02424' }} /> Red · +5V / VIN</span>
          <span><i className="legend-dot" style={{ background: '#1A1A1A' }} /> Black · GND</span>
          <span><i className="legend-dot" style={{ background: '#E8B100' }} /> Yellow · Signal</span>
          <span><i className="legend-dot" style={{ background: '#0070F3' }} /> Blue · PWM</span>
        </div>
        {onCollapse && (
          <button type="button" className="btn btn-ghost" onClick={onCollapse}>
            <Icon name="chevronRight" size={14} /> Collapse panel
          </button>
        )}
      </div>
    );
  }

  const color = netWireColor(net, selectedNetId);
  const wires = Object.values(doc.wires).filter((w) => w.netId === selectedNetId);
  let lengthMm = wires.reduce((s, w) => s + wireLengthMm(doc, catalog, w), 0);
  if (wires.length === 0 && net.connections.length >= 2) {
    const a = pinAbsPosition(doc, catalog, net.connections[0]);
    const b = pinAbsPosition(doc, catalog, net.connections[1]);
    if (a && b) lengthMm = Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) + 12);
  }
  const snap = powerSnapshot(verifyRes);
  const maxCurrent =
    net.kind === 'power' || net.kind === 'ground'
      ? `${round1(Math.max(snap.railCurrentMa, snap.batteryCurrentA * 1000))} mA`
      : '15 mA';
  const resistance = estimateResistanceOhm(lengthMm);

  return (
    <div className="inspector net-inspector">
      <div className="insp-head">
        <div className="insp-head-text">
          <div className="insp-kicker">Selected Net:</div>
          <div className="insp-net-id mono">{selectedNetId.toUpperCase()}</div>
        </div>
        {onCollapse && <IconButton icon="chevronRight" label="Collapse panel" onClick={onCollapse} />}
      </div>
      <div className="net-spec">
        <div className="net-spec-row">
          <span className="spec-k">Color:</span>
          <span className="net-color-val">
            <i className="swatch-lg" style={{ background: color.hex }} />
            <span className="mono">{color.hex.toUpperCase()}</span>
          </span>
        </div>
        <div className="net-spec-row">
          <span className="spec-k">Length:</span>
          <span className="spec-v mono">{lengthMm} mm</span>
        </div>
        <div className="net-spec-row">
          <span className="spec-k">Signal Type:</span>
          <span className="spec-v">{netSignalType(net, doc, catalog)}</span>
        </div>
        <div className="net-spec-row">
          <span className="spec-k">Estimated resistance:</span>
          <span className="spec-v mono">{resistance.toFixed(2)} Ω</span>
        </div>
        <div className="net-spec-row">
          <span className="spec-k">Expected max current:</span>
          <span className="spec-v mono">{maxCurrent}</span>
        </div>
        <div className="net-spec-row">
          <span className="spec-k">Connections:</span>
          <span className="spec-v mono">{net.connections.length} pins</span>
        </div>
      </div>
      <div className="net-connections">
        {net.connections.map((c, i) => (
          <div key={i} className="net-conn-row mono">
            <span className="conn-dot" style={{ background: color.hex }} />
            {compShort(doc, catalog, c.componentId)}.{c.pinId}
          </div>
        ))}
      </div>
      {onRecolorNet && (
        <>
          <div className="insp-divider" />
          <div className="insp-kicker">Wire colour:</div>
          <div className="net-swatches">
            {[
              { id: 'red', hex: '#E02424', label: 'Red +5V' },
              { id: 'black', hex: '#1A1A1A', label: 'Black GND' },
              { id: 'yellow', hex: '#E8B100', label: 'Yellow Signal' },
              { id: 'green', hex: '#00A651', label: 'Green Signal' },
              { id: 'blue', hex: '#0070F3', label: 'Blue PWM' },
              { id: 'white', hex: '#9CA3AF', label: 'White Logic' },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                className={`net-swatch-btn ${color.hex.toLowerCase() === c.hex.toLowerCase() ? 'is-active' : ''}`}
                title={c.label}
                onClick={() => onRecolorNet(selectedNetId, c.hex)}
              >
                <i style={{ background: c.hex }} />
              </button>
            ))}
          </div>
        </>
      )}
      <div className="insp-divider" />
      <div className="insp-kicker">Quick action:</div>
      <button type="button" className="btn btn-outline full-btn" onClick={onAutoComplete}>
        <Icon name="sparkles" size={14} /> Auto-Complete Netlist with AI
      </button>
      {onDeleteNet && (
        <button type="button" className="btn btn-outline full-btn danger-hover" onClick={() => onDeleteNet(selectedNetId)} style={{ marginTop: 6 }}>
          <Icon name="trash" size={14} /> Delete net &amp; wires (X)
        </button>
      )}
      <div className="net-hint">
        <Kbd>W</Kbd> toggles wire mode · click pins on the 2D canvas or the inspector to route point-to-point.
      </div>
    </div>
  );
}
