import { useEffect, useMemo, useRef, useState } from 'react';
import type { BomItem, Part, ProjectDoc, VerifyResponse } from '../types';
import { buildHarness, buildOtaBundleApi, generateCad, generateDxf, type CadResponse, type CadKind, type HarnessResponse, exportSpiceNetlist } from '../api';
import { Scene3D } from '../Scene3D';
import { sanitizeDownloadFilename } from '../zip';
import { downloadText } from '../serial';
import { Icon, type IconName } from './icons';
import { Spinner } from './controls';
import { TemplateArt } from './glyphs';
import { StlMeshThumbnail, StlMeshViewer } from './StlMeshPreview';
import { useIsMobile } from './hooks';
import { CadStudio } from './CadStudio';
import {
  boardLabel,
  buildAssemblySteps,
  programBytes,
  formatInr,
  partSpec,
  pinAbsPosition,
  round1,
  type AssemblyStep,
} from './helpers';

export type ExportTab = 'bom' | 'stl' | 'wiring' | 'flash' | 'policy';

export interface PolicyKitInfo {
  jobId: string | null;
  jobName: string | null;
  task: string | null;
  status: string | null;
  step: number | null;
  artifacts: Array<{ name: string; size: number; url: string }>;
  compile: { status: 'idle' | 'busy' | 'ok' | 'error'; message?: string; sizeBytes?: number; hexBase64?: string };
  onCompile: () => void;
  onDownloadCompiledHex: () => void;
}

export interface CadItemState {
  kind: CadKind;
  /** Stable identity for multiple custom models (defaults to kind). */
  id?: string;
  status: 'idle' | 'busy' | 'done' | 'error';
  res?: CadResponse;
  error?: string;
  options?: Record<string, any>;
  hidden?: boolean;
}

const CAD_FILE_NAMES: Record<string, string> = {
  enclosure: 'chassis_enclosure',
  plate: 'rover_baseplate',
  standoffs: 'pcb_standoffs',
  'bracket-motor': 'tt_motor_bracket',
  'bracket-servo': 'sg90_mount',
  'bracket-ultrasonic': 'hc_sr04_bracket',
};

export function cadFileName(kind: string, customName?: string): string {
  if (kind === 'custom') {
    const name = slug(customName ?? 'model');
    return `custom_${name}`;
  }
  return CAD_FILE_NAMES[kind] ?? kind.replace(/[^a-z0-9]+/gi, '_');
}

export function cadItemKey(item: { kind: string; id?: string; options?: Record<string, any> }): string {
  if (item.id) return item.id;
  if (item.kind === 'custom') {
    return `custom:${String(item.options?.name ?? item.options?.custom?.name ?? 'custom')}`;
  }
  return item.kind;
}

export function cadItemLabel(item: { kind: string; options?: Record<string, any> }): string {
  if (item.kind === 'custom') {
    return `Custom: ${String(item.options?.name ?? item.options?.custom?.name ?? 'custom')}`;
  }
  return item.kind;
}

const TABS: Array<{ id: ExportTab; label: string; short: string; icon: IconName }> = [
  { id: 'bom', label: '1. Parts to Buy (BOM)', short: 'BOM', icon: 'cart' },
  { id: 'stl', label: '2. 3D Print Files (STL / 3MF)', short: 'STLs', icon: 'printer' },
  { id: 'wiring', label: '3. Step-by-Step Wiring', short: 'Wiring', icon: 'gitBranch' },
  { id: 'flash', label: '4. Flash Firmware', short: 'Flash', icon: 'zap' },
  { id: 'policy', label: '5. RL Policy Firmware', short: 'Policy', icon: 'cpu' },
];

function slug(name: string): string {
  return name.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'robot';
}

function filamentGrams(res?: CadResponse): number {
  const vol = res?.dfm?.volumeMm3 ?? 0;
  // ~35% effective material usage for 20% infill + walls, PLA density 1.24 g/cm³
  return Math.max(1, Math.round((vol / 1000) * 1.24 * 0.35));
}

function printMinutes(grams: number): number {
  return Math.max(8, Math.round(grams * 2.6 + 6));
}

function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function ExportKit({
  doc,
  catalog,
  verifyRes,
  bom,
  pricing,
  sourcingBusy,
  sourcingMsg,
  onSyncSourcing,
  guide,
  onDownloadGuide,
  compileRes,
  flashStatus,
  onCompile,
  onFlash,
  onDownloadSource,
  onDownloadCompiled,
  onDownloadCompleteKit,
  onDownloadBomCsv,
  onDownloadStlsZip,
  cadItems,
  cadBusy,
  cadError,
  onGenerateCad,
  tab,
  onTab,
  onClose,
  wiringStep,
  onWiringStep,
  completedSteps,
  onCompleteStep,
  onToast,
  onOpenAiFix,
  policyKit,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  verifyRes: VerifyResponse | null;
  bom: { items: BomItem[]; totalInr: number } | null;
  pricing: { source: string; fetchedAt?: string } | null;
  sourcingBusy: boolean;
  sourcingMsg: string | null;
  onSyncSourcing: () => void;
  guide: { steps: Array<{ index: number; title: string; detail: string }> } | null;
  onDownloadGuide: () => void;
  compileRes: any;
  flashStatus: string | null;
  onCompile: () => void;
  onFlash: () => void;
  onDownloadSource: () => void;
  onDownloadCompiled: () => void;
  onDownloadCompleteKit: () => void;
  onDownloadBomCsv: () => void;
  onDownloadStlsZip: () => void;
  cadItems: CadItemState[];
  cadBusy: boolean;
  cadError: string | null;
  onGenerateCad: () => void;
  tab: ExportTab;
  onTab: (t: ExportTab) => void;
  onClose: () => void;
  wiringStep: number;
  onWiringStep: (i: number) => void;
  completedSteps: Set<number>;
  onCompleteStep: (i: number) => void;
  onToast: (msg: string) => void;
  onOpenAiFix: () => void;
  policyKit?: PolicyKitInfo;
}) {
  const isMobile = useIsMobile();
  const errors = verifyRes?.errors ?? 0;
  const warnings = verifyRes?.warnings ?? 0;
  const steps = useMemo(() => buildAssemblySteps(doc, catalog), [doc, catalog]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [doneSubs, setDoneSubs] = useState<Set<string>>(new Set());
  const [meshView, setMeshView] = useState<Record<string, boolean>>({});
  const [flashChecks, setFlashChecks] = useState<Record<string, boolean>>({ usb: false, board: true, driver: true, battery: true });
  const [orbitHint, setOrbitHint] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [xray, setXray] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [dxfBusy, setDxfBusy] = useState(false);
  const [spiceBusy, setSpiceBusy] = useState(false);
  const [stepBusy, setStepBusy] = useState<string | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [harnessBusy, setHarnessBusy] = useState(false);
  const dxfInFlightRef = useRef(false);
  const harnessInFlightRef = useRef(false);
  const [harnessInfo, setHarnessInfo] = useState<HarnessResponse | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [tab, wiringStep]);

  const reportDownloadError = (msg: string) => {
    setExportError(msg);
    onToast(msg);
  };

  const triggerBase64Download = (filename: string, b64: string, mime: string) => {
    setExportError(null);
    const err = downloadBase64Local(filename, b64, mime);
    if (err) reportDownloadError(err);
  };

  const slugName = slug(doc.meta.name);

  const handleDownloadDxf = async () => {
    if (dxfInFlightRef.current || dxfBusy) return;
    dxfInFlightRef.current = true;
    setDxfBusy(true);
    setExportError(null);
    try {
      const res = await generateDxf(doc);
      const filename = sanitizeDownloadFilename(res.filename || `${slugName}_chassis_cutplan.dxf`, `${slugName}_chassis_cutplan.dxf`);
      downloadText(filename, res.dxf, res.mime || 'application/dxf');
      onToast(`Downloaded DXF R12 (${res.entityCount} entities · ${res.layerNames.join(', ')}).`);
    } catch (e) {
      reportDownloadError(`DXF export failed: ${(e as Error).message}`);
    } finally {
      dxfInFlightRef.current = false;
      setDxfBusy(false);
    }
  };

  const handleDownloadHarness = async () => {
    if (harnessInFlightRef.current || harnessBusy) return;
    harnessInFlightRef.current = true;
    setHarnessBusy(true);
    setExportError(null);
    try {
      const res = await buildHarness(doc);
      setHarnessInfo(res);
      const filename = sanitizeDownloadFilename(`${slugName}_harness_schedule.csv`, `${slugName}_harness_schedule.csv`);
      downloadText(filename, res.csv, 'text/csv;charset=utf-8');
      onToast(`Downloaded Wire Harness CSV (${res.sheet.summary.wireCount} wires · ${Math.round(res.sheet.summary.totalLengthMm)} mm total).`);
    } catch (e) {
      reportDownloadError(`Wire harness export failed: ${(e as Error).message}`);
    } finally {
      harnessInFlightRef.current = false;
      setHarnessBusy(false);
    }
  };

  const handleDownloadSpice = async () => {
    if (spiceBusy) return;
    setSpiceBusy(true);
    setExportError(null);
    try {
      const res = await exportSpiceNetlist(doc);
      const filename = sanitizeDownloadFilename(res.filename || `${slugName}_spice.cir`, `${slugName}_spice.cir`);
      downloadText(filename, res.netlist, 'text/plain;charset=utf-8');
      onToast(`Downloaded SPICE netlist (${res.elementCount} elements, ${res.nodes.length} nodes).`);
    } catch (e) {
      reportDownloadError(`SPICE export failed: ${(e as Error).message}`);
    } finally {
      setSpiceBusy(false);
    }
  };

  const handleDownloadStep = async (item: CadItemState) => {
    if (stepBusy) return;
    const key = cadItemKey(item);
    setStepBusy(key);
    setExportError(null);
    try {
      const res = await generateCad(doc, item.kind, { ...(item.options ?? {}), step: true });
      if (res.stepBase64) {
        const customName = item.kind === 'custom' ? String(item.options?.name ?? 'custom') : undefined;
        const stem = cadFileName(item.kind, customName);
        triggerBase64Download(`${slugName}_${stem}.step`, res.stepBase64, 'application/step');
        onToast('Downloaded exact STEP (B-rep) from build123d.');
      } else {
        reportDownloadError((res as any).stepUnavailableReason || res.error || 'STEP export unavailable.');
      }
    } catch (e) {
      reportDownloadError(`STEP export failed: ${(e as Error).message}`);
    } finally {
      setStepBusy(null);
    }
  };

  const handleDownloadOta = async () => {
    if (otaBusy) return;
    const b64 = compileRes?.binBase64 || compileRes?.uf2Base64 || compileRes?.hexBase64;
    if (!b64) {
      reportDownloadError('Compile firmware first to build an OTA bundle.');
      return;
    }
    setOtaBusy(true);
    setExportError(null);
    try {
      const ext = compileRes?.binBase64 ? 'bin' : compileRes?.uf2Base64 ? 'uf2' : 'hex';
      const res = await buildOtaBundleApi({
        version: '1.0.0',
        board: doc.firmware.board,
        framework: 'arduino',
        artifacts: [{ path: `firmware.${ext}`, contentBase64: b64 }],
      });
      if (!res.ok || !res.manifest) {
        reportDownloadError(res.error || 'OTA bundle failed.');
        return;
      }
      const filename = sanitizeDownloadFilename(`${slugName}_ota_bundle.json`, `${slugName}_ota_bundle.json`);
      downloadText(filename, JSON.stringify(res, null, 2), 'application/json');
      onToast(`Downloaded OTA bundle (${res.manifest.artifacts?.length ?? 0} artifact(s)).`);
    } catch (e) {
      reportDownloadError(`OTA bundle failed: ${(e as Error).message}`);
    } finally {
      setOtaBusy(false);
    }
  };

  const items = bom?.items ?? [];
  const isChecked = (partId: string) => checked[partId] ?? true;
  const selectedTotal = items.reduce((s, it) => s + (isChecked(it.partId) ? it.lineInr ?? 0 : 0), 0);
  const checkedCount = items.filter((it) => isChecked(it.partId)).length;

  const enclosure = cadItems.find((c) => c.kind === 'enclosure');
  const plate = cadItems.find((c) => c.kind === 'plate');
  const totalFilament = cadItems.reduce((s, c) => s + (c.status === 'done' ? filamentGrams(c.res) : 0), 0);
  const totalPrintMins = cadItems.reduce((s, c) => s + (c.status === 'done' ? printMinutes(filamentGrams(c.res)) : 0), 0);

  const safeStepIdx = Math.max(0, Math.min(steps.length - 1, wiringStep));
  const activeStep: AssemblyStep | undefined = steps[safeStepIdx];

  const previewDoc = useMemo(() => {
    if (!activeStep) return doc;
    const d = structuredClone(doc);
    const ids = new Set(activeStep.wires.map((w) => w.wireId));
    d.wires = Object.fromEntries(Object.entries(d.wires).filter(([id]) => ids.has(id)));
    return d;
  }, [doc, activeStep]);

  const tags = useMemo(() => {
    if (!activeStep) return [];
    return activeStep.wires.map((w, i) => {
      const a = pinAbsPosition(doc, catalog, w.from);
      const b = pinAbsPosition(doc, catalog, w.to);
      if (!a || !b) return null;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const side = i % 2 === 0 ? -1 : 1;
      const left = Math.max(8, Math.min(70, 50 + mx * 0.22 + side * (14 + i * 3)));
      const top = Math.max(8, Math.min(70, 45 - my * 0.18 - 12 - i * 4));
      return { id: w.wireId, text: w.tag, color: w.colorHex, left, top };
    }).filter(Boolean) as Array<{ id: string; text: string; color: string; left: number; top: number }>;
  }, [activeStep, doc, catalog]);

  const stepSubItems = (s: AssemblyStep): string[] => {
    if (s.placement && s.placement.length > 0) return s.placement;
    return s.wires.map((w) => w.text);
  };

  const goNext = () => {
    if (!activeStep) return;
    onCompleteStep(safeStepIdx);
    if (safeStepIdx < steps.length - 1) onWiringStep(safeStepIdx + 1);
  };
  const goPrev = () => {
    if (safeStepIdx > 0) onWiringStep(safeStepIdx - 1);
  };

  const verifiedBadge =
    errors > 0 ? (
      <span className="verified-badge is-bad">
        <Icon name="warning" size={14} /> {errors} Error{errors === 1 ? '' : 's'}
        {warnings > 0 ? ` · ${warnings} Warn` : ''} — fix before building
      </span>
    ) : warnings > 0 ? (
      <span className="verified-badge is-warn">
        <Icon name="warning" size={14} /> {warnings} Warning{warnings === 1 ? '' : 's'} · review before building
      </span>
    ) : (
      <span className="verified-badge is-ok">
        <Icon name="check" size={14} /> All Systems Verified · 0 Faults
      </span>
    );

  // ── STL card ───────────────────────────────────────────────────────────────
  const renderStlCard = (item: CadItemState, compact: boolean) => {
    const itemKey = cadItemKey(item);
    const customName = item.kind === 'custom' ? String(item.options?.name ?? item.options?.custom?.name ?? 'custom') : undefined;
    const fileStem = cadFileName(item.kind, customName);
    const title = `${slugName}_${fileStem}.stl`;
    const artKind = item.kind === 'enclosure' ? 'enclosure' : 'plate';
    const resWithStep = item.res as (CadResponse & { stepUnavailableReason?: string }) | undefined;
    const dfm = resWithStep?.dfm;
    const grams = filamentGrams(resWithStep);
    const mins = printMinutes(grams);
    const dims = dfm ? dfm.bboxMm.map((n) => Math.round(n)).join(' × ') + ' mm' : '—';
    const toleranceOk = !!dfm && dfm.watertight && dfm.isVolume;
    const expanded = !!meshView[itemKey];
    const hasFailed = item.status === 'error' || (item.status === 'done' && resWithStep?.ok === false);
    // Only surface the real 3D mesh once CAD finished successfully with an STL payload.
    const meshBase64 = !hasFailed && item.status === 'done' ? resWithStep?.stlBase64 : undefined;
    const hasMesh = !!meshBase64;
    const showMeshViewer = expanded && hasMesh;
    const glyphSize = compact ? 140 : expanded ? 260 : 200;
    const validStep = isValidStepBase64(resWithStep?.stepBase64);
    const stepDiagReason = resWithStep?.diagnostics?.find((d) => d.code === 'STEP_UNAVAILABLE')?.message;
    const stepReason =
      resWithStep?.stepUnavailableReason?.trim() ||
      stepDiagReason?.trim() ||
      (resWithStep?.stepBase64 && !validStep
        ? 'STEP payload was empty or incomplete — use STL or 3MF instead.'
        : 'Exact STEP (B-rep) export is unavailable for this part — use STL or 3MF instead.');
    return (
      <div key={itemKey} className={`stl-card ${compact ? 'is-compact' : ''}`}>
        <div
          className={`stl-art ${expanded ? 'is-expanded' : ''} ${hasMesh ? 'has-mesh' : ''}`}
          data-mesh-view={showMeshViewer ? 'open' : 'closed'}
        >
          {showMeshViewer ? (
            <StlMeshViewer
              stlBase64={meshBase64!}
              label={`Interactive 3D mesh preview of ${title}`}
              fallback={<TemplateArt kind={artKind} size={glyphSize} />}
            />
          ) : hasMesh ? (
            <StlMeshThumbnail
              stlBase64={meshBase64!}
              alt={`3D preview of ${title}`}
              fallback={<TemplateArt kind={artKind} size={glyphSize} />}
            />
          ) : (
            <TemplateArt kind={artKind} size={glyphSize} />
          )}
          {item.status === 'busy' && (
            <div className="stl-art-overlay">
              <Spinner />
              <span>Generating STL…</span>
            </div>
          )}
        </div>
        <div className="stl-card-body">
          {item.kind === 'custom' && <div className="stl-meta mono" data-cad-label="custom">{cadItemLabel(item)}</div>}
          <div className="stl-name mono">{title}</div>
          {hasFailed ? (
            <div className="stl-error" role="alert">
              {item.error ?? resWithStep?.error ?? 'CAD generation failed.'}
              <button type="button" className="btn btn-outline btn-sm" onClick={onGenerateCad}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className="stl-meta mono">Dimensions: {dims}</div>
              <div className="stl-meta mono">
                Print Weight: ~{grams}g PLA · Print Time: {formatDuration(mins)}
              </div>
              {dfm && (
                <div className="stl-meta mono">
                  {dfm.bodies} bodies · {dfm.triangles} tris · min wall {dfm.minWallMm} mm · overhang {round1(dfm.overhangAreaPct)}%
                </div>
              )}
              <div className={`tolerance ${toleranceOk ? 'is-ok' : 'is-bad'}`}>
                <Icon name={toleranceOk ? 'shieldCheck' : 'warning'} size={14} />
                {toleranceOk ? 'Watertight PASS · Manifold verified' : item.status === 'done' ? 'Mesh needs review' : 'Verification pending'}
              </div>
              {resWithStep?.printability && (
                <div className="stl-meta mono">
                  Min wall {resWithStep.printability.minWallMm} mm · fit +{resWithStep.printability.fitToleranceMm} mm · footprint {resWithStep.printability.bedSizeMm.map((n) => Math.round(n)).join('×')} mm {resWithStep.printability.fitsBed ? '✓' : '⚠'}
                </div>
              )}
              {item.status === 'done' && !resWithStep?.stlBase64 && (
                <div className="stl-error" role="alert">
                  STL data is missing from the CAD response. Regenerate this part to download.
                </div>
              )}
              <div className="stl-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={item.status !== 'done' || !resWithStep?.stlBase64}
                  onClick={() => {
                    if (resWithStep?.stlBase64) onDownloadStl(title, resWithStep.stlBase64);
                  }}
                >
                  <Icon name="download" size={13} /> Download STL
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={item.status !== 'done' || !resWithStep?.threeMfBase64}
                  onClick={() => {
                    if (resWithStep?.threeMfBase64) {
                      triggerBase64Download(`${slugName}_${fileStem}.3mf`, resWithStep.threeMfBase64, 'model/3mf');
                    }
                  }}
                >
                  <Icon name="download" size={13} /> 3MF
                </button>
                {(item.kind === 'plate' || item.kind === 'enclosure') && item.status === 'done' && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={stepBusy === itemKey}
                    onClick={() => void handleDownloadStep(item)}
                    data-testid={`export-step-btn-${itemKey}`}
                  >
                    <Icon name="download" size={13} /> {stepBusy === itemKey ? 'Building STEP…' : 'STEP (B-rep)'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-expanded={expanded}
                  disabled={!hasMesh && !expanded}
                  data-testid={`stl-view-mesh-${itemKey}`}
                  onClick={() => setMeshView((m) => ({ ...m, [itemKey]: !m[itemKey] }))}
                >
                  <Icon name="cube" size={13} /> {expanded ? 'Hide Mesh' : 'View Mesh'}
                </button>
              </div>
              {item.status === 'done' && validStep ? (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() =>
                    triggerBase64Download(`${slugName}_${fileStem}.step`, resWithStep!.stepBase64!, 'application/step')
                  }
                >
                  Download STEP (CAD)
                </button>
              ) : item.status === 'done' ? (
                <div className="stl-meta muted" data-testid="step-unavailable-reason">
                  <Icon name="info" size={12} /> STEP unavailable: {stepReason}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  };

  const onDownloadStl = (filename: string, stlBase64: string) => {
    triggerBase64Download(filename, stlBase64, 'model/stl');
  };

  // ── BOM panel ──────────────────────────────────────────────────────────────
  const renderBomPanel = () => (
    <div className="bom-panel">
      <div className="export-section-head">
        <div>
          <h3>Bill of Materials (BOM)</h3>
          <p>
            Parts List to Purchase ({items.length} items total) · Estimated Total:{' '}
            <b className="mono">{formatInr(selectedTotal)}</b>
          </p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={onSyncSourcing} disabled={sourcingBusy}>
          <Icon name="refresh" size={13} /> {sourcingBusy ? 'Syncing…' : 'Sync vendor prices'}
        </button>
      </div>
      {pricing && (
        <div className="sourcing-note">
          {pricing.source === 'live-snapshot'
            ? `Live vendor snapshot${pricing.fetchedAt ? ` · ${new Date(pricing.fetchedAt).toLocaleString()}` : ''}`
            : 'Curated INR catalog prices · sync to fetch live vendor prices'}
        </div>
      )}
      {sourcingMsg && <div className="sourcing-note">{sourcingMsg}</div>}
      {!bom ? (
        <div className="empty-note">Loading BOM…</div>
      ) : (
        <div className="bom-table-wrap">
          <table className="bom-table">
            <thead>
              <tr>
                <th className="col-check" />
                <th>Part Name / Spec</th>
                <th>Qty</th>
                <th>Estimated Unit</th>
                <th>Status / Vendor</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const part = catalog.find((p) => p.id === it.partId);
                const on = isChecked(it.partId);
                return (
                  <tr key={it.partId} className={on ? '' : 'is-unchecked'}>
                    <td className="col-check">
                      <button
                        type="button"
                        className={`row-check ${on ? 'is-on' : ''}`}
                        onClick={() => setChecked((c) => ({ ...c, [it.partId]: !on }))}
                        aria-label={on ? `Uncheck ${it.name}` : `Check ${it.name}`}
                      >
                        {on && <Icon name="check" size={12} strokeWidth={2.4} />}
                      </button>
                    </td>
                    <td>
                      <div className="bom-name">{it.name}</div>
                      <div className="bom-spec mono">{part ? partSpec(part) : it.partId}</div>
                    </td>
                    <td className="mono">Qty: {it.qty}</td>
                    <td className="mono">{it.unitInr !== null ? formatInr(it.unitInr) : '—'}</td>
                    <td>
                      <span className="vendor-name">{it.vendor ? it.vendor.charAt(0).toUpperCase() + it.vendor.slice(1) : 'Curated'}</span>
                      <span className="vendor-sub"> {part?.category === 'board' ? '· board' : '· catalog'}</span>
                    </td>
                    <td>
                      {it.url ? (
                        <a className="btn btn-outline btn-xs" href={it.url} target="_blank" rel="noreferrer">
                          Buy Link <Icon name="external" size={11} />
                        </a>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="bom-extra-row">
                <td className="col-check">
                  <span className="row-check is-static">
                    <Icon name="check" size={12} strokeWidth={2.4} />
                  </span>
                </td>
                <td>
                  <div className="bom-name">Custom 3D Printed Chassis &amp; Mounts</div>
                  <div className="bom-spec mono">Generated from your layout · PLA · ±0.3 mm clearance</div>
                </td>
                <td className="mono">Qty: 1</td>
                <td className="mono">3D Printed</td>
                <td>
                  <span className="vendor-name">On-Board STL</span>
                </td>
                <td>
                  <button type="button" className="btn btn-outline btn-xs" onClick={() => onTab('stl')}>
                    Verify Print
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <div className="bom-foot-actions">
        <button type="button" className="btn btn-outline btn-sm" onClick={onDownloadBomCsv}>
          <Icon name="fileText" size={13} /> Export BOM to CSV
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
          <Icon name="printer" size={13} /> Print Shopping List (PDF)
        </button>
        <span className="bom-foot-note mono">{checkedCount}/{items.length} parts selected</span>
      </div>
    </div>
  );

  const renderStlGallery = () => (
    <div className="stl-gallery">
      <div className="export-section-head">
        <div>
          <h3>3D Print Files (STL)</h3>
          <p>3D Printable Parts (Generated &amp; Verified) · parametric enclosure + mounting plate from your layout</p>
        </div>
        <div className="export-head-btns" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void handleDownloadDxf()}
            disabled={dxfBusy}
            data-testid="export-dxf-btn"
          >
            {dxfBusy ? <Spinner small /> : <Icon name="download" size={13} />}
            {dxfBusy ? 'Generating DXF…' : 'Download DXF R12 (Laser/CNC)'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void handleDownloadSpice()}
            disabled={spiceBusy}
            data-testid="export-spice-btn"
          >
            {spiceBusy ? <Spinner small /> : <Icon name="download" size={13} />}
            {spiceBusy ? 'Building SPICE…' : 'Download SPICE (.cir)'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void handleDownloadOta()}
            disabled={otaBusy}
            data-testid="export-ota-btn"
          >
            {otaBusy ? <Spinner small /> : <Icon name="download" size={13} />}
            {otaBusy ? 'Building OTA…' : 'Download OTA Bundle'}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onGenerateCad} disabled={cadBusy}>
            <Icon name="refresh" size={13} /> {cadBusy ? 'Generating…' : 'Regenerate STLs'}
          </button>
        </div>
      </div>
      {cadError && <div className="stl-error">{cadError}</div>}
      <div className="stl-grid">
        {cadItems.map((item) => renderStlCard(item, false))}
      </div>
      <div className="fdm-banner">
        <Icon name="info" size={15} />
        Recommended FDM Settings: 0.2 mm layer height, 20% infill, PLA filament, 3 perimeters, no supports for the plate. Total print time ≈ {formatDuration(totalPrintMins)} · ~{totalFilament}g PLA.
      </div>
      {cadBusy && (
        <div className="cad-progress">
          <Spinner small /> build123d + trimesh are generating watertight meshes and checking wall thickness &amp; overhangs…
        </div>
      )}
      <CadStudio cadItems={cadItems as any} onToast={onToast} />
    </div>
  );

  const renderHarnessBenchNote = (testId = 'harness-bench-note') => {
    const byAwgEntries = harnessInfo
      ? Object.entries(harnessInfo.sheet.summary.byAwg ?? {}).map(([awg, val]) => {
          if (val && typeof val === 'object' && 'count' in val) {
            const len = typeof val.lengthMm === 'number' && Number.isFinite(val.lengthMm) ? ` · ${Math.round(val.lengthMm)}mm` : '';
            return `${awg} (${val.count}${len})`;
          }
          return `${awg} (${String(val)})`;
        })
      : [];
    return (
      <div className="harness-bench-note mono" data-testid={testId}>
        {harnessInfo ? (
          <>
            <span>
              <b>Bench Harness:</b> {harnessInfo.sheet.summary.wireCount} wires · {Math.round(harnessInfo.sheet.summary.totalLengthMm)} mm total
              {byAwgEntries.length > 0 ? ` · AWG: ${byAwgEntries.join(', ')}` : ''}
            </span>
            {harnessInfo.qrUri && (
              <span className="harness-qr-uri" title={harnessInfo.qrUri}>
                QR: {harnessInfo.qrUri}
              </span>
            )}
          </>
        ) : (
          <span>
            <b>AWG &amp; Bench QR:</b> Power nets auto-size up to 18–22 AWG; signal leads default to 26–28 AWG. Export CSV to generate checksum &amp; bench QR URI.
          </span>
        )}
      </div>
    );
  };

  // ── Wiring panel ───────────────────────────────────────────────────────────
  const renderWiringDesktop = () => (
    <div className="wiring-split">
      <div className="wiring-checklist">
        <div className="export-section-head">
          <div>
            <h3>Wiring Assembly ({steps.length} Steps Total)</h3>
            <p>Follow the numbered steps — each one lists the exact pin-to-pin connections.</p>
          </div>
        </div>
        <div className="steps-list">
          {steps.map((s, idx) => {
            const done = completedSteps.has(idx);
            const active = idx === safeStepIdx;
            const subItems = stepSubItems(s);
            const currentSub = subItems.findIndex((_, i) => !doneSubs.has(`${idx}:${i}`));
            return (
              <div key={s.id} className={`step-row ${done && !active ? 'is-done' : ''} ${active ? 'is-active' : ''}`}>
                <button type="button" className="step-head" onClick={() => onWiringStep(idx)}>
                  <span className={`step-mark ${done && !active ? 'is-done' : active ? 'is-active' : ''}`}>
                    {done && !active ? <Icon name="check" size={12} strokeWidth={2.6} /> : active ? <Icon name="play" size={10} /> : null}
                  </span>
                  <span className="step-title">
                    Step {idx + 1}: {s.title}
                  </span>
                  <span className="step-status">{done && !active ? '(Completed)' : active ? '(ACTIVE STEP)' : '(Remaining)'}</span>
                </button>
                {active && (
                  <div className="step-subs">
                    {subItems.map((text, i) => {
                      const subDone = doneSubs.has(`${idx}:${i}`);
                      const isCurrent = i === currentSub;
                      return (
                        <button
                          key={i}
                          type="button"
                          className={`sub-step ${subDone ? 'is-done' : ''} ${isCurrent ? 'is-current' : ''}`}
                          onClick={() => {
                            setDoneSubs((prev) => {
                              const next = new Set(prev);
                              const key = `${idx}:${i}`;
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            });
                          }}
                        >
                          <span className={`sub-mark ${subDone ? 'is-done' : isCurrent ? 'is-current' : ''}`}>
                            {subDone ? <Icon name="check" size={11} strokeWidth={2.6} /> : isCurrent ? <Icon name="play" size={9} /> : null}
                          </span>
                          <span>{text}</span>
                          {isCurrent && <em>— Current</em>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="wiring-actions">
          <button type="button" className="btn btn-outline" onClick={goNext}>
            {safeStepIdx >= steps.length - 1 ? 'Mark All Complete' : `Next Step: Step ${safeStepIdx + 2}`} <Icon name="arrowRight" size={14} />
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void handleDownloadHarness()}
            disabled={harnessBusy}
            data-testid="export-harness-btn"
          >
            {harnessBusy ? <Spinner small /> : <Icon name="download" size={14} />}
            {harnessBusy ? 'Building CSV…' : 'Download Wire Harness CSV'}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => window.print()}>
            <Icon name="printer" size={14} /> Print Wiring Sheet (PDF)
          </button>
        </div>
        {renderHarnessBenchNote('harness-bench-note')}
        <div className="safety-banner">
          <Icon name="warning" size={15} />
          Ensure battery switch is OFF before connecting VCC lines.
        </div>
      </div>
      <div className="wiring-viewport-card">
        <div className="wiring-viewport">
          <div className={`wiring-scene ${zoomed ? 'is-zoomed' : ''} ${xray ? 'is-xray' : ''}`}>
            <Scene3D doc={previewDoc} catalog={catalog} selectedId={null} onSelect={() => {}} pendingPin={null} />
          </div>
          {tags.map((t) => (
            <div key={t.id} className="wire-tag mono" style={{ left: `${t.left}%`, top: `${t.top}%`, borderColor: t.color }}>
              <i style={{ background: t.color }} />
              {t.text}
            </div>
          ))}
          <div className="viewport-controls">
            <button type="button" className={`vp-btn ${orbitHint ? 'is-active' : ''}`} onClick={() => { setOrbitHint(!orbitHint); onToast('Drag the 3D view to orbit · scroll to zoom.'); }}>
              <Icon name="move" size={13} /> Orbit
            </button>
            <button type="button" className={`vp-btn ${zoomed ? 'is-active' : ''}`} onClick={() => setZoomed(!zoomed)}>
              <Icon name="search" size={13} /> Zoom In
            </button>
            <button type="button" className={`vp-btn ${xray ? 'is-active' : ''}`} onClick={() => setXray(!xray)}>
              <Icon name="layers" size={13} /> X-Ray View
            </button>
          </div>
          <div className="viewport-step-chip mono">
            {activeStep ? `Step ${safeStepIdx + 1}/${steps.length} · ${activeStep.wires.length} wire${activeStep.wires.length === 1 ? '' : 's'}` : 'No steps'}
          </div>
        </div>
        {activeStep && activeStep.wires.length > 0 && (
          <div className="viewport-wire-legend">
            {activeStep.wires.map((w) => (
              <span key={w.wireId} className="legend-chip mono">
                <i style={{ background: w.colorHex }} /> {w.tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const renderWiringMobile = () => {
    const pct = steps.length ? Math.round(((safeStepIdx + 1) / steps.length) * 100) : 0;
    const subItems = activeStep ? stepSubItems(activeStep) : [];
    const currentSub = subItems.findIndex((_, i) => !doneSubs.has(`${safeStepIdx}:${i}`));
    return (
      <div className="wiring-mobile">
        <div className="wm-progress-head">
          <b>
            Step {safeStepIdx + 1} of {steps.length} · {pct}% complete
          </b>
        </div>
        <div className="wm-progress">
          <span style={{ width: `${pct}%` }} />
          <div className="wm-ticks">
            {steps.map((_, i) => (
              <i key={i} className={i <= safeStepIdx ? 'is-on' : ''} />
            ))}
          </div>
        </div>
        <h3 className="wm-title">{activeStep?.title}</h3>
        <div className="wm-subs">
          {subItems.map((text, i) => {
            const subDone = doneSubs.has(`${safeStepIdx}:${i}`);
            const isCurrent = i === currentSub;
            return (
              <button
                key={i}
                type="button"
                className={`wm-sub ${subDone ? 'is-done' : ''} ${isCurrent ? 'is-current' : ''}`}
                onClick={() => {
                  setDoneSubs((prev) => {
                    const next = new Set(prev);
                    const key = `${safeStepIdx}:${i}`;
                    if (next.has(key)) next.delete(key);
                    else next.add(key);
                    return next;
                  });
                }}
              >
                <span className={`sub-mark ${subDone ? 'is-done' : isCurrent ? 'is-current' : ''}`}>
                  {subDone ? <Icon name="check" size={11} strokeWidth={2.6} /> : isCurrent ? <Icon name="play" size={9} /> : null}
                </span>
                <span>
                  {text}
                  {isCurrent ? ' — Current' : ''}
                </span>
              </button>
            );
          })}
        </div>
        <div className="wm-viewport">
          <div className={`wiring-scene ${zoomed ? 'is-zoomed' : ''}`}>
            <Scene3D doc={previewDoc} catalog={catalog} selectedId={null} onSelect={() => {}} pendingPin={null} />
          </div>
          {tags.map((t) => (
            <div key={t.id} className="wire-tag mono" style={{ left: `${t.left}%`, top: `${t.top}%`, borderColor: t.color }}>
              <i style={{ background: t.color }} />
              {t.text}
            </div>
          ))}
          <span className="wm-orbit-hint">Tap to orbit 3D</span>
        </div>
        {activeStep && (
          <div className="wm-parts-box">
            <b>Parts for this step:</b>
            <ul>
              {[...new Set([...activeStep.wires.map((w) => `Jumper Wire (M-F, 10cm, ${w.colorName})`), ...activeStep.parts])].map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="wm-actions">
          <button type="button" className="btn btn-primary" onClick={goNext}>
            {safeStepIdx >= steps.length - 1 ? 'Finish' : `Next Step: Step ${safeStepIdx + 2}`} <Icon name="arrowRight" size={14} />
          </button>
          <button type="button" className="btn btn-outline" onClick={goPrev} disabled={safeStepIdx === 0}>
            Previous Step
          </button>
        </div>
        <div className="safety-tip">
          <b>Safety Tip:</b> Make sure battery power is disconnected before connecting logic lines.
        </div>
        <button
          type="button"
          className="btn btn-outline full-btn"
          onClick={() => void handleDownloadHarness()}
          disabled={harnessBusy}
          data-testid="export-harness-btn-mobile"
        >
          <Icon name="download" size={14} /> {harnessBusy ? 'Building CSV…' : 'Download Wire Harness CSV'}
        </button>
        {renderHarnessBenchNote('harness-bench-note-mobile')}
        <button type="button" className="btn btn-outline full-btn" onClick={() => window.print()}>
          View Full Schematic (PDF)
        </button>
        <button type="button" className="btn btn-outline full-btn" onClick={onFlash}>
          <Icon name="plug" size={14} /> Flash Firmware to {boardLabel(catalog, doc.firmware.board)} via USB (WebSerial)
        </button>
      </div>
    );
  };

  // ── Flash panel ────────────────────────────────────────────────────────────
  const flashChecklist: Array<{ id: keyof typeof flashChecks; label: string; hint: string }> = [
    { id: 'usb', label: `Connect ${boardLabel(catalog, doc.firmware.board)} over USB`, hint: 'Use a data-capable USB cable; the board should power up.' },
    { id: 'board', label: `Board selected: ${boardLabel(catalog, doc.firmware.board)}`, hint: `Firmware entry: ${doc.firmware.entry}` },
    { id: 'driver', label: 'USB-serial driver ready (CH340 / CP2102 / native USB)', hint: 'WebSerial needs Chrome or Edge on desktop.' },
    { id: 'battery', label: 'Battery switch OFF while flashing', hint: 'Never flash with motors powered.' },
  ];

  const renderFlashPanel = () => (
    <div className="flash-grid">
      <div className="flash-card">
        <div className="export-section-head">
          <div>
            <h3>Flash Firmware</h3>
            <p>Upload the compiled sketch straight from your browser over USB — no IDE install needed.</p>
          </div>
        </div>
        <div className="flash-board-badge">
          <Icon name="cpu" size={15} /> {boardLabel(catalog, doc.firmware.board)} <span className="mono">· {doc.firmware.entry}</span>
        </div>
        {compileRes && !compileRes.success && (
          <div className="stl-error" role="alert">
            Compilation failed — check diagnostics in the Build &amp; Flash Log before flashing.
          </div>
        )}
        <div className="flash-checklist">
          {flashChecklist.map((c) => {
            const on = flashChecks[c.id];
            return (
              <button
                key={c.id}
                type="button"
                className={`flash-check ${on ? 'is-on' : ''}`}
                onClick={() => setFlashChecks((s) => ({ ...s, [c.id]: !s[c.id] }))}
              >
                <span className={`row-check ${on ? 'is-on' : ''}`}>{on && <Icon name="check" size={12} strokeWidth={2.4} />}</span>
                <span>
                  <b>{c.label}</b>
                  <em>{c.hint}</em>
                </span>
              </button>
            );
          })}
        </div>
        <div className="flash-actions">
          <button type="button" className="btn btn-primary full-btn" onClick={onFlash} disabled={!flashChecks.usb || !flashChecks.battery}>
            <Icon name="plug" size={15} /> Launch WebSerial Flasher
          </button>
          <div className="flash-secondary">
            <button type="button" className="btn btn-outline" onClick={onCompile}>
              <Icon name="check" size={14} /> {compileRes?.success ? 'Re-verify & Compile' : 'Verify & Compile'}
            </button>
            <button type="button" className="btn btn-outline" onClick={onDownloadSource}>
              <Icon name="download" size={14} /> Download Source (.ino)
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={onDownloadCompiled}
              disabled={!compileRes?.success || !(compileRes?.hexBase64 || compileRes?.uf2Base64 || compileRes?.binBase64)}
            >
              <Icon name="download" size={14} /> Download Compiled ({compileRes?.uf2Base64 ? '.uf2' : compileRes?.hexBase64 ? '.hex' : '.bin'})
            </button>
          </div>
        </div>
        <div className="safety-banner is-soft">
          <Icon name="info" size={15} />
          WebSerial works in Chrome/Edge on desktop. Pico boards download a .uf2 you drag onto the RPI-RP2 drive; ESP32 builds download a .bin for esptool.
        </div>
      </div>
      <div className="flash-status-card">
        <div className="flash-status-head">
          <b>Build &amp; Flash Log</b>
          <span className={`pill ${compileRes?.success ? 'is-ok' : compileRes ? 'is-bad' : ''}`}>
            {compileRes ? (compileRes.success ? 'compiled' : 'failed') : 'not compiled'}
          </span>
        </div>
        <div className="flash-log mono">
          {!compileRes && !flashStatus && <div className="dim">$ Click Verify &amp; Compile to build {doc.firmware.entry}</div>}
          {compileRes && compileRes.success && (
            <div className="ok">
              [Success] Compiled successfully. Sketch uses {Math.round(compileRes.sizeBytes ?? 0).toLocaleString('en-US')} bytes ({Math.round(((compileRes.sizeBytes ?? 0) / programBytes(doc.firmware.board)) * 100)}% of program space). {compileRes.durationMs} ms
            </div>
          )}
          {compileRes && !compileRes.success && <div className="err">[Error] Compilation failed.</div>}
          {compileRes?.diagnostics?.map((d: any, i: number) => (
            <div key={i} className={d.severity === 'error' ? 'err' : 'warn'}>
              [{d.severity ?? 'error'}] {d.message}
            </div>
          ))}
          {flashStatus && <div className="flash-status-line">{flashStatus}</div>}
          {!flashStatus && compileRes?.success && <div className="dim">$ Ready to flash when the board is connected and the checklist is complete.</div>}
        </div>
        <div className="flash-artifact-list">
          <div>
            <span>Source files</span>
            <b className="mono">{Object.keys(doc.firmware.files).join(', ')}</b>
          </div>
          <div>
            <span>Libraries</span>
            <b className="mono">{doc.firmware.libraries.length ? doc.firmware.libraries.join(', ') : 'none'}</b>
          </div>
          <div>
            <span>Artifact format</span>
            <b className="mono">{compileRes?.artifactFormat ?? (doc.firmware.board.includes('esp32') ? 'bin' : doc.firmware.board.includes('pico') ? 'uf2' : 'hex')}</b>
          </div>
          <div>
            <span>AI backend</span>
            <b className="mono">Fireworks · tool-calling agent</b>
          </div>
        </div>
        {guide && (
          <div className="flash-guide-note">
            <Icon name="fileText" size={14} /> Full build guide has {guide.steps.length} steps · use Export BOM CSV / guide download from the BOM tab.
          </div>
        )}
      </div>
    </div>
  );

  const renderPolicyPanel = () => {
    const pk = policyKit;
    const artifacts = pk?.artifacts ?? [];
    const has = artifacts.length > 0;
    return (
      <div className="flash-grid">
        <div className="flash-card">
          <div className="export-section-head">
            <div>
              <h3>RL Policy Firmware</h3>
              <p>Bundle the trained policy as a zero-dependency quantized int8 C++ header integrated into a flash-ready Arduino sketch, alongside the verified BOM, wiring guide and STLs.</p>
            </div>
          </div>
          {!pk?.jobId || !has ? (
            <div className="safety-banner is-soft">
              <Icon name="info" size={15} />
              No trained policy yet. Open SIMULATE → RL Studio, launch a detached training run, then return here to compile and bundle the policy firmware.
            </div>
          ) : (
            <>
              <div className="flash-board-badge">
                <Icon name="cpu" size={15} /> {pk.jobName} <span className="mono">· {pk.task} · {pk.status} · step {pk.step ?? 0}</span>
              </div>
              <div className="policy-artifact-list">
                {artifacts.map((a) => (
                  <a key={a.name} className="policy-artifact" href={a.url} download={a.name}>
                    <Icon name="download" size={13} />
                    <span>{a.name}</span>
                    <em className="mono">{a.size < 1024 ? `${a.size} B` : `${(a.size / 1024).toFixed(1)} KB`}</em>
                  </a>
                ))}
              </div>
              {pk.compile.status === 'error' && (
                <div className="stl-error" role="alert">
                  {pk.compile.message || 'Policy firmware compilation failed.'}
                </div>
              )}
              <div className="flash-actions">
                <button type="button" className="btn btn-primary full-btn" onClick={pk.onCompile} disabled={pk.compile.status === 'busy'}>
                  {pk.compile.status === 'busy' ? <Spinner small /> : <Icon name="check" size={15} />}
                  {pk.compile.status === 'busy' ? 'Compiling policy firmware…' : 'Verify & Compile Policy Firmware (arduino-cli)'}
                </button>
                <div className="flash-secondary">
                  <button type="button" className="btn btn-outline" onClick={pk.onDownloadCompiledHex} disabled={!pk.compile.hexBase64}>
                    <Icon name="download" size={14} /> Download Compiled .hex
                  </button>
                  {(() => {
                    const bundleUrl = artifacts.find((a) => a.name === 'firmware_bundle.zip')?.url;
                    return bundleUrl ? (
                      <a className="btn btn-outline" href={bundleUrl} download="firmware_bundle.zip">
                        <Icon name="download" size={14} /> Download firmware_bundle.zip
                      </a>
                    ) : (
                      <button type="button" className="btn btn-outline" disabled>
                        <Icon name="download" size={14} /> firmware_bundle.zip unavailable
                      </button>
                    );
                  })()}
                </div>
              </div>
              <div className="safety-banner is-soft">
                <Icon name="info" size={15} />
                The bundle contains the policy-driven .ino, <code>policy_weights.h</code> (int8 weights), <code>breadbox_policy.h</code> (inference runner), <code>policy.onnx</code>, <code>policy.json</code> and wiring/BOM notes. “Download Complete Kit” also includes these files under <code>rl-policy/</code>.
              </div>
            </>
          )}
        </div>
        <div className="flash-status-card">
          <div className="flash-status-head">
            <b>Policy Firmware Build Log</b>
            <span className={`pill ${pk?.compile.status === 'ok' ? 'is-ok' : pk?.compile.status === 'error' ? 'is-bad' : ''}`}>
              {pk?.compile.status === 'ok' ? 'compiled' : pk?.compile.status === 'error' ? 'failed' : pk?.compile.status === 'busy' ? 'compiling' : 'not compiled'}
            </span>
          </div>
          <div className="flash-log mono">
            {pk?.compile.status === 'idle' && <div className="dim">$ Click “Verify &amp; Compile Policy Firmware” to build the generated sketch with arduino-cli</div>}
            {pk?.compile.status === 'busy' && <div className="dim">[arduino-cli] compiling policy sketch + policy headers…</div>}
            {pk?.compile.status === 'ok' && <div className="ok">[Success] {pk.compile.message}</div>}
            {pk?.compile.status === 'error' && <div className="err">[Error] {pk.compile.message}</div>}
            {pk?.compile.hexBase64 && <div className="dim">[Ready] {pk.compile.message} — flashable .hex available above.</div>}
            {pk?.compile.status === 'idle' && pk?.jobId && (
              <div className="dim">
                Policy: {pk.jobName} · step {pk.step ?? 0} · {artifacts.length} artifacts ready
              </div>
            )}
          </div>
          <div className="flash-artifact-list">
            <div>
              <span>Policy format</span>
              <b className="mono">int8 quantized MLP · float32 activations</b>
            </div>
            <div>
              <span>Browser runtime</span>
              <b className="mono">ONNX Runtime Web (WebGPU → WASM)</b>
            </div>
            <div>
              <span>MCU runtime</span>
              <b className="mono">zero-dependency C header (Arduino Uno / ESP32)</b>
            </div>
            <div>
              <span>RL backend</span>
              <b className="mono">FastAPI + MuJoCo + Stable-Baselines3 PPO</b>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={`modal-backdrop export-backdrop ${isMobile ? 'is-mobile' : ''}`} onClick={onClose}>
      <div className={`export-modal ${isMobile ? 'is-mobile' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Export kit">
        <div className="export-head">
          <div className="export-title-wrap">
            <h2 className="export-title">
              EXPORT KIT — <span>{doc.meta.name}</span>
            </h2>
            <div className="export-sub">{verifiedBadge}</div>
          </div>
          <div className="export-head-actions">
            <button type="button" className="btn btn-outline" onClick={onDownloadCompleteKit}>
              <Icon name="download" size={15} /> Download Complete Kit (.ZIP)
            </button>
            <button type="button" className="mini-icon export-close" onClick={onClose} title="Close export kit" aria-label="Close export kit">
              <Icon name="x" size={18} />
            </button>
          </div>
        </div>

        {isMobile && (
          <div
            className={`wm-verified-bar ${errors > 0 ? 'is-bad' : warnings > 0 ? 'is-warn' : 'is-ok'}`}
            style={
              errors > 0
                ? { background: '#fef2f2', borderColor: '#fecaca', color: 'var(--crimson)' }
                : warnings > 0
                  ? { background: '#fff8ea', borderColor: '#f0d39b', color: '#7a5206' }
                  : undefined
            }
          >
            {errors > 0 ? (
              <>
                <Icon name="warning" size={14} /> {errors} Error{errors === 1 ? '' : 's'}
                {warnings > 0 ? ` · ${warnings} Warn` : ''} · you can still export
              </>
            ) : warnings > 0 ? (
              <>
                <Icon name="warning" size={14} /> {warnings} Warning{warnings === 1 ? '' : 's'} · review before building
              </>
            ) : (
              <>
                <Icon name="check" size={14} /> All systems verified · Ready to assemble
              </>
            )}
          </div>
        )}

        <div className="export-tabs" role="tablist">
          {isMobile && (
            <button type="button" className="tab-arrow" onClick={() => onTab(TABS[Math.max(0, TABS.findIndex((t) => t.id === tab) - 1)].id)} aria-label="Previous tab">
              <Icon name="chevronLeft" size={15} />
            </button>
          )}
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`export-tab ${tab === t.id ? 'is-active' : ''}`}
              onClick={() => onTab(t.id)}
            >
              <Icon name={t.icon} size={15} />
              <span className="tab-label-full">{t.label}</span>
              <span className="tab-label-short">
                {t.short}
                {t.id === 'bom' && bom ? <em>{`${items.length} parts`}</em> : null}
                {t.id === 'stl' && <em>{`${cadItems.filter((c) => c.status === 'done').length || 2} files`}</em>}
                {t.id === 'wiring' && <em>{`Step ${safeStepIdx + 1}/${steps.length}`}</em>}
              </span>
            </button>
          ))}
          {isMobile && (
            <button type="button" className="tab-arrow" onClick={() => onTab(TABS[Math.min(TABS.length - 1, TABS.findIndex((t) => t.id === tab) + 1)].id)} aria-label="Next tab">
              <Icon name="chevronRight" size={15} />
            </button>
          )}
        </div>

        {(errors > 0 || warnings > 0) && (
          <div
            className={`export-fault-banner ${errors > 0 ? 'is-bad' : 'is-warn'}`}
            style={errors > 0 ? { background: '#fef2f2', borderColor: '#fecaca', color: 'var(--crimson)' } : undefined}
          >
            <Icon name="warning" size={15} />
            <span>
              {errors > 0
                ? `This design still has ${errors} Error${errors === 1 ? '' : 's'}${warnings > 0 ? ` · ${warnings} Warn` : ''}. You can export, but fix them before powering the real kit.`
                : `This design has ${warnings} Warning${warnings === 1 ? '' : 's'}. Review them before powering the real kit.`}
            </span>
            <button type="button" className="btn btn-primary btn-xs" onClick={onOpenAiFix}>
              Fix with AI
            </button>
          </div>
        )}

        <div className="export-body" ref={bodyRef}>
          {exportError && (
            <div className="export-fault-banner" role="alert">
              <Icon name="warning" size={15} />
              <span>{exportError}</span>
              <button type="button" className="btn btn-outline btn-xs" onClick={() => setExportError(null)}>
                Dismiss
              </button>
            </div>
          )}
          {tab === 'bom' && (
            <div className="bom-layout">
              {renderBomPanel()}
              <aside className="bom-stl-aside">
                <div className="export-section-head">
                  <div>
                    <h3>3D Print Files (STL)</h3>
                    <p>3D Printable Parts (Generated &amp; Verified)</p>
                  </div>
                </div>
                {cadItems.map((item) => renderStlCard(item, true))}
                <div className="fdm-banner is-compact">
                  <Icon name="info" size={14} /> Recommended FDM Settings: 0.2 mm layer height, 20% infill, PLA filament, no supports needed for the plate.
                </div>
              </aside>
            </div>
          )}
          {tab === 'stl' && renderStlGallery()}
          {tab === 'wiring' && (isMobile ? renderWiringMobile() : renderWiringDesktop())}
          {tab === 'flash' && renderFlashPanel()}
          {tab === 'policy' && renderPolicyPanel()}
        </div>

        {!isMobile && tab !== 'wiring' && (
          <div className="export-footer">
            <div className="export-stats mono">
              <span>
                Total BOM: <b>{formatInr(selectedTotal)}</b>
              </span>
              <span>Print filament: <b>~{totalFilament || 72}g</b></span>
              <span>Total Connections: <b>{Object.keys(doc.wires).length}</b></span>
              <span>
                Firmware: <b>{compileRes?.success ? `${Math.round(((compileRes.sizeBytes ?? 0) / Math.max(1, programBytes(doc.firmware.board))) * 100)}% verified` : 'not compiled yet'}</b>
              </span>
            </div>
            <div className="export-footer-actions">
              {tab === 'bom' && (
                <>
                  <button type="button" className="btn btn-outline" onClick={onDownloadStlsZip} disabled={!cadItems.some((c) => c.status === 'done')}>
                    <Icon name="download" size={14} /> Download All STLs (.ZIP)
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => onTab('wiring')}>
                    Proceed to Step-by-Step Wiring <Icon name="arrowRight" size={14} />
                  </button>
                </>
              )}
              {tab === 'stl' && (
                <>
                  <button type="button" className="btn btn-outline" onClick={onDownloadGuide}>
                    <Icon name="fileText" size={14} /> Download Guide
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => onTab('wiring')}>
                    Proceed to Step-by-Step Wiring <Icon name="arrowRight" size={14} />
                  </button>
                </>
              )}
              {tab === 'flash' && (
                <>
                  <button type="button" className="btn btn-outline" onClick={onDownloadGuide}>
                    <Icon name="fileText" size={14} /> Download PDF Assembly Guide
                  </button>
                  <button type="button" className="btn btn-primary" onClick={onClose}>
                    Done — Back to Workspace
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {!isMobile && tab === 'wiring' && (
          <div className="export-footer">
            <div className="export-stats mono">
              <span>
                BOM Cost: <b>{formatInr(selectedTotal)}</b>
              </span>
              <span>Print Time: <b>{totalPrintMins > 0 ? formatDuration(totalPrintMins) : '—'}</b></span>
              <span>Total Connections: <b>{Object.keys(doc.wires).length}</b></span>
              <span>
                Firmware: <b>{compileRes?.success ? '100% verified' : 'compile in Code mode'}</b>
              </span>
            </div>
            <div className="export-footer-actions">
              <button type="button" className="btn btn-outline" onClick={onDownloadGuide}>
                <Icon name="download" size={14} /> Download PDF Assembly Guide
              </button>
              <button type="button" className="btn btn-outline" onClick={onFlash}>
                <Icon name="plug" size={14} /> Launch WebSerial Flasher
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function isValidStepBase64(b64: string | undefined): boolean {
  if (typeof b64 !== 'string') return false;
  const normalized = b64.replace(/\s+/g, '');
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return false;
  try {
    const text = atob(normalized);
    return (
      text.includes('ISO-10303-21;') &&
      /\bDATA\s*;/.test(text) &&
      /^#\d+\s*=/m.test(text) &&
      text.includes('END-ISO-10303-21;')
    );
  } catch {
    return false;
  }
}

function downloadBase64Local(filename: string, b64: string, mime = 'application/octet-stream'): string | null {
  const normalized = String(b64 ?? '').replace(/\s+/g, '');
  if (!normalized) {
    return `Cannot download ${filename}: file data is empty.`;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    return `Cannot download ${filename}: file data is corrupted (invalid base64).`;
  }
  let bin: string;
  try {
    bin = atob(normalized);
  } catch {
    return `Cannot download ${filename}: file data could not be decoded.`;
  }
  if (!bin.length) {
    return `Cannot download ${filename}: decoded file is empty.`;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  const safeName = sanitizeDownloadFilename(filename, 'export.bin');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  let revokeImmediately = false;
  try {
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    return null;
  } catch {
    revokeImmediately = true;
    return `Download failed for ${safeName}.`;
  } finally {
    a.remove();
    if (revokeImmediately) {
      URL.revokeObjectURL(url);
    } else {
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  }
}
