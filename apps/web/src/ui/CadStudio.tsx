import { useState } from 'react';
import { adviseOrientationApi, buildEnclosurePlanApi, dfmHeatmapApi, packPartsOnBedApi } from '../api';
import { Icon } from './icons';
import { Spinner } from './controls';

export interface CadStudioItem {
  id?: string;
  kind: string;
  options?: Record<string, any>;
  status: string;
  res?: { stlBase64?: string; dfm?: { bboxMm?: number[] } } | null;
}

const itemId = (i: CadStudioItem, idx: number) => i.id ?? `${i.kind}-${idx}`;
const itemLabel = (i: CadStudioItem) => `${i.kind}${i.options?.name ? ` · ${i.options.name}` : ''}`;

export function CadStudio({ cadItems, onToast }: { cadItems: CadStudioItem[]; onToast: (msg: string) => void }) {
  const ready = cadItems.filter((i) => i.status === 'done' && i.res?.stlBase64);
  const [selectedKey, setSelectedKey] = useState('');
  const selected = ready.find((i, idx) => itemId(i, idx) === selectedKey) ?? ready[0] ?? null;

  const [busy, setBusy] = useState<string | null>(null);
  const [pack, setPack] = useState<any>(null);
  const [orient, setOrient] = useState<any>(null);
  const [heat, setHeat] = useState<any>(null);
  const [enc, setEnc] = useState<any>(null);
  const [inner, setInner] = useState({ w: 70, d: 50, h: 30, wall: 2.4 });

  const runPack = async () => {
    if (ready.length === 0) {
      onToast('Generate CAD parts first.');
      return;
    }
    const parts = ready.map((i, idx) => ({
      id: itemId(i, idx),
      name: i.options?.name ?? i.kind,
      sizeMm: (i.res?.dfm?.bboxMm ?? [40, 30, 15]) as [number, number, number],
    }));
    setBusy('pack');
    try {
      const r = await packPartsOnBedApi(parts);
      setPack(r);
      onToast(`Packed ${r.totalPartsPlaced}/${r.totalPartsRequested} parts on ${r.plateCount} plate(s).`);
    } catch (e) {
      onToast('Bed packing failed: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runOrient = async () => {
    if (!selected?.res?.stlBase64) {
      onToast('Generate a CAD part first.');
      return;
    }
    setBusy('orient');
    try {
      const r = await adviseOrientationApi(selected.res.stlBase64);
      setOrient(r);
      onToast(`Recommended: ${r.recommended.label} (score ${Math.round(r.recommended.score)}/100).`);
    } catch (e) {
      onToast('Orientation advice failed: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runHeat = async () => {
    if (!selected?.res?.stlBase64) {
      onToast('Generate a CAD part first.');
      return;
    }
    setBusy('heat');
    try {
      const r = await dfmHeatmapApi(selected.res.stlBase64);
      setHeat(r);
      onToast(`DFM heatmap: ${r.summary.criticalFaces} critical · ${r.summary.warningFaces} warning faces.`);
    } catch (e) {
      onToast('DFM heatmap failed: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runEnclosure = async () => {
    setBusy('enc');
    try {
      const r = await buildEnclosurePlanApi({
        innerWidthMm: inner.w,
        innerDepthMm: inner.d,
        innerHeightMm: inner.h,
        wallMm: inner.wall,
      });
      setEnc(r);
      onToast(r.plan.valid ? 'Enclosure plan is valid.' : `Enclosure has ${r.plan.errors.length} issue(s).`);
    } catch (e) {
      onToast('Enclosure plan failed: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="cad-studio" data-testid="cad-studio" style={{ marginTop: 16, border: '1px solid #e5e7eb', borderRadius: 12, padding: 14 }}>
      <div className="export-section-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>CAD Studio</h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#6b7280' }}>Bed packing · orientation advisor · enclosure studio · DFM heatmap</p>
        </div>
        <select
          aria-label="Select CAD part"
          value={selected ? itemId(selected, ready.indexOf(selected)) : ''}
          onChange={(e) => setSelectedKey(e.target.value)}
          style={{ maxWidth: 220 }}
        >
          {ready.length === 0 && <option value="">No CAD parts yet</option>}
          {ready.map((i, idx) => (
            <option key={itemId(i, idx)} value={itemId(i, idx)}>
              {itemLabel(i)}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 12 }}>
        <div className="stl-card" style={{ padding: 12 }}>
          <b>Bed Packing</b>
          <p style={{ fontSize: 12, color: '#6b7280', margin: '4px 0 8px' }}>Arrange all generated parts on 220×220 mm plates.</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void runPack()} disabled={busy === 'pack'}>
            {busy === 'pack' ? <Spinner small /> : <Icon name="cube" size={13} />} Pack parts
          </button>
          {pack && (
            <div className="mono" style={{ fontSize: 12, marginTop: 8 }} data-testid="cad-pack-result">
              {pack.totalPartsPlaced}/{pack.totalPartsRequested} placed · {pack.plateCount} plate(s)
              {pack.rejected?.length > 0 && <div>Rejected: {pack.rejected.map((r: any) => r.name ?? r.id).join(', ')}</div>}
              {pack.plates?.[0] && <div>Plate 1 utilization: {Math.round(pack.plates[0].utilizationPct)}%</div>}
            </div>
          )}
        </div>

        <div className="stl-card" style={{ padding: 12 }}>
          <b>Orientation Advisor</b>
          <p style={{ fontSize: 12, color: '#6b7280', margin: '4px 0 8px' }}>Best print orientation for the selected part.</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void runOrient()} disabled={busy === 'orient'}>
            {busy === 'orient' ? <Spinner small /> : <Icon name="refresh" size={13} />} Advise orientation
          </button>
          {orient && (
            <div className="mono" style={{ fontSize: 12, marginTop: 8 }} data-testid="cad-orient-result">
              {orient.recommended.label} · score {Math.round(orient.recommended.score)}/100 · overhang {orient.recommended.overhangAreaPct.toFixed(1)}%
              {orient.warnings?.length > 0 && <div>{orient.warnings.join(' ')}</div>}
            </div>
          )}
        </div>

        <div className="stl-card" style={{ padding: 12 }}>
          <b>Enclosure Studio</b>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
            <label style={{ fontSize: 11 }}>
              W
              <input type="number" value={inner.w} min={5} max={400} onChange={(e) => setInner({ ...inner, w: Number(e.target.value) })} style={{ width: 56, marginLeft: 4 }} />
            </label>
            <label style={{ fontSize: 11 }}>
              D
              <input type="number" value={inner.d} min={5} max={400} onChange={(e) => setInner({ ...inner, d: Number(e.target.value) })} style={{ width: 56, marginLeft: 4 }} />
            </label>
            <label style={{ fontSize: 11 }}>
              H
              <input type="number" value={inner.h} min={5} max={400} onChange={(e) => setInner({ ...inner, h: Number(e.target.value) })} style={{ width: 56, marginLeft: 4 }} />
            </label>
            <label style={{ fontSize: 11 }}>
              Wall
              <input type="number" value={inner.wall} min={0.8} max={10} step={0.2} onChange={(e) => setInner({ ...inner, wall: Number(e.target.value) })} style={{ width: 52, marginLeft: 4 }} />
            </label>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void runEnclosure()} disabled={busy === 'enc'}>
            {busy === 'enc' ? <Spinner small /> : <Icon name="check" size={13} />} Validate &amp; plan
          </button>
          {enc && (
            <div className="mono" style={{ fontSize: 12, marginTop: 8 }} data-testid="cad-enclosure-result">
              {enc.plan.valid ? 'Valid' : `${enc.plan.errors.length} error(s)`}
              {enc.plan.warnings?.length > 0 && <div>{enc.plan.warnings.length} warning(s)</div>}
              {enc.plan.geometry?.outerMm && <div>Outer: {enc.plan.geometry.outerMm.map((n: number) => Math.round(n)).join(' × ')} mm</div>}
              {enc.plan.errors?.slice(0, 3).map((err: any, i: number) => (
                <div key={i}>⚠ {err.message}</div>
              ))}
            </div>
          )}
        </div>

        <div className="stl-card" style={{ padding: 12 }}>
          <b>DFM Heatmap</b>
          <p style={{ fontSize: 12, color: '#6b7280', margin: '4px 0 8px' }}>Thin-wall, overhang and bed-contact risk on the selected part.</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void runHeat()} disabled={busy === 'heat'}>
            {busy === 'heat' ? <Spinner small /> : <Icon name="warning" size={13} />} Analyze DFM
          </button>
          {heat && (
            <div className="mono" style={{ fontSize: 12, marginTop: 8 }} data-testid="cad-heatmap-result">
              {heat.summary.criticalFaces} critical · {heat.summary.warningFaces} warning · {heat.summary.cautionFaces} caution · {heat.summary.okFaces} ok
              {heat.summary.minMeasuredWallMm != null && <div>Min wall: {heat.summary.minMeasuredWallMm.toFixed(2)} mm</div>}
              {heat.fixes?.slice(0, 2).map((f: any, i: number) => (
                <div key={i}>· {f.message ?? f.code ?? 'fix available'}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
