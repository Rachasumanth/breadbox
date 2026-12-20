import { useEffect, useMemo, useRef, useState } from 'react';
import type { DigitalTwinManifest } from '@breadbox/digital-twin';
import {
  downloadSurvivalCertificateJson,
  downloadSurvivalCertificateSvg,
  runMonteCarloSurvival,
  type SurvivalCertificate,
} from '../../sim/monteCarlo';

function statusPalette(cert: SurvivalCertificate): { fg: string; bg: string; border: string; label: string } {
  if (cert.noSourceModeled) {
    return { fg: '#1659a4', bg: '#eef6ff', border: '#c7e0fb', label: 'USB / NO SOURCE' };
  }
  if (cert.survivalPct >= 90) return { fg: '#0a6b42', bg: '#ecfdf5', border: '#a7f3d0', label: 'CERTIFIED' };
  if (cert.survivalPct >= 60) return { fg: '#b45309', bg: '#fffbeb', border: '#fde68a', label: 'MARGINAL' };
  return { fg: '#b42318', bg: '#fef2f2', border: '#fecaca', label: 'AT RISK' };
}

function getManifestSignature(manifest: DigitalTwinManifest | null): string {
  if (!manifest) return 'none';
  const motors = manifest.robot.motors.map((m) => `${m.id}@${m.supplyNetId ?? ''}`).join(',');
  return [
    manifest.meta.projectId,
    manifest.meta.sourceRev,
    manifest.electrical.sources.length,
    manifest.electrical.regulators.length,
    manifest.sensors.length,
    manifest.electrical.board?.mainRailNetId ?? '',
    motors,
  ].join(':');
}

function parseSeedInput(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 1337;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : 1337;
}

export function SurvivalCertificatePanel({
  manifest,
  onToast,
  onAskAgent,
}: {
  manifest: DigitalTwinManifest | null;
  onToast?: (msg: string) => void;
  onAskAgent?: (prompt: string) => void;
}) {
  const [cert, setCert] = useState<SurvivalCertificate | null>(null);
  const [certManifestSig, setCertManifestSig] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [seedInput, setSeedInput] = useState('1337');
  const [trials, setTrials] = useState(100);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const timerRef = useRef<number | null>(null);
  const runSeqRef = useRef(0);

  const manifestSig = useMemo(() => getManifestSignature(manifest), [manifest]);
  const isStale = !!cert && certManifestSig !== null && certManifestSig !== manifestSig;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // Cancel any pending deferred sweep if the manifest changes mid-run.
  useEffect(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
      runSeqRef.current += 1;
      if (mountedRef.current) setRunning(false);
    }
  }, [manifestSig]);

  const runSweep = () => {
    if (!manifest || running) return;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const seed = parseSeedInput(seedInput);
    const seq = ++runSeqRef.current;
    const targetManifest = manifest;
    const startedSig = manifestSig;

    setRunning(true);
    setError(null);
    // Defer one frame so button disabled/busy state paints cleanly before compute.
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!mountedRef.current || runSeqRef.current !== seq) return;
      try {
        const result = runMonteCarloSurvival(targetManifest, { trials, seed });
        if (!mountedRef.current || runSeqRef.current !== seq) return;
        setCert(result);
        setCertManifestSig(startedSig);
        onToast?.(
          result.noSourceModeled
            ? `Survival sweep done in ${result.durationMs} ms — no power source modeled (USB-powered bench board).`
            : `Survival sweep done in ${result.durationMs} ms: ${result.survivalPct.toFixed(1)}% (${result.survivalCount}/${result.trials}) survived.`,
        );
      } catch (e) {
        if (!mountedRef.current || runSeqRef.current !== seq) return;
        const msg = (e as Error).message || 'Monte Carlo sweep failed';
        setError(msg);
        onToast?.(`Survival sweep failed: ${msg}`);
      } finally {
        if (mountedRef.current && runSeqRef.current === seq) {
          setRunning(false);
        }
      }
    }, 16);
  };

  const palette = cert ? statusPalette(cert) : null;

  const gaugeDash = useMemo(() => {
    if (!cert) return { c: 157, offset: 157 };
    const r = 25;
    const c = 2 * Math.PI * r;
    const pct = cert.noSourceModeled ? 100 : Math.max(0, Math.min(100, cert.survivalPct));
    return { c, offset: c * (1 - pct / 100) };
  }, [cert]);

  const maxBinCount = useMemo(() => {
    if (!cert || cert.histogram.length === 0) return 1;
    return Math.max(1, ...cert.histogram.map((b) => b.count));
  }, [cert]);

  return (
    <div className="survival-panel" data-testid="survival-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="tele-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Survival Certificate</span>
          <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
            Monte Carlo
          </span>
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          Sweeps battery SoC (20–100%), R_int aging (1.0–1.8×), friction (±25%), torque (±15%), mass (±10%), and sensor noise.
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--ink-2)' }}>
            Trials
            <select
              value={trials}
              onChange={(e) => setTrials(Number(e.target.value))}
              aria-label="Sweep trial count"
              style={{
                height: 24,
                borderRadius: 6,
                border: '1px solid var(--border)',
                background: '#fff',
                fontSize: 10.5,
                padding: '0 4px',
              }}
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={250}>250</option>
              <option value={500}>500</option>
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--ink-2)' }}>
            Seed
            <input
              type="text"
              inputMode="numeric"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              onBlur={() => {
                if (seedInput.trim() === '') setSeedInput('1337');
                else setSeedInput(String(parseSeedInput(seedInput)));
              }}
              aria-label="PRNG seed"
              placeholder="1337"
              className="mono"
              style={{
                width: 72,
                height: 24,
                borderRadius: 6,
                border: '1px solid var(--border)',
                background: '#fff',
                fontSize: 10.5,
                padding: '0 5px',
              }}
            />
          </label>
        </div>
        <button
          type="button"
          className="mini-btn is-on"
          onClick={runSweep}
          disabled={!manifest || running}
          data-testid="survival-run-btn"
          style={{
            width: '100%',
            justifyContent: 'center',
            height: 30,
            fontWeight: 700,
            background: running ? 'var(--putty)' : 'var(--orange)',
            borderColor: running ? 'var(--border)' : 'var(--orange)',
            color: running ? 'var(--ink-2)' : '#fff',
          }}
        >
          {running ? 'Running sweep…' : `Run Survival Sweep (${trials} trials)`}
        </button>
        {isStale && (
          <div
            role="status"
            data-testid="survival-stale-banner"
            style={{
              fontSize: 10,
              fontWeight: 600,
              color: '#92400e',
              background: '#fffbeb',
              border: '1px solid #fde68a',
              borderRadius: 6,
              padding: '4px 7px',
            }}
          >
            Design changed since last run — re-run for fresh results.
          </div>
        )}
        {!manifest && (
          <div style={{ fontSize: 10, color: 'var(--ink-3)' }}>Waiting for digital twin manifest…</div>
        )}
        {error && (
          <div role="alert" style={{ fontSize: 10.5, color: 'var(--crimson)', fontWeight: 600 }}>
            {error}
          </div>
        )}
      </div>

      {cert && palette && (
        <>
          <div
            className="tele-card"
            data-testid="survival-results"
            style={{ background: palette.bg, borderColor: palette.border }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <svg width={64} height={64} viewBox="0 0 64 64" aria-label={cert.noSourceModeled ? 'No source modeled' : `Survival ${cert.survivalPct.toFixed(1)}%`}>
                <circle cx="32" cy="32" r="25" fill="none" stroke="rgba(0,0,0,0.09)" strokeWidth="7" />
                <circle
                  cx="32"
                  cy="32"
                  r="25"
                  fill="none"
                  stroke={palette.fg}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={gaugeDash.c}
                  strokeDashoffset={gaugeDash.offset}
                  transform="rotate(-90 32 32)"
                />
                <text
                  x="32"
                  y="36"
                  textAnchor="middle"
                  fontSize={cert.noSourceModeled ? '10' : '12'}
                  fontWeight="800"
                  fill={palette.fg}
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                >
                  {cert.noSourceModeled ? 'N/A' : `${Math.round(cert.survivalPct)}%`}
                </text>
              </svg>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 800,
                      letterSpacing: '0.05em',
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: palette.fg,
                      color: '#fff',
                    }}
                  >
                    {palette.label}
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-2)' }}>
                    {cert.durationMs} ms
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink)' }}>
                  {cert.noSourceModeled
                    ? 'USB / No Source Modeled'
                    : `${cert.survivalPct.toFixed(1)}% (${cert.survivalCount}/${cert.trials})`}
                </div>
                <div style={{ fontSize: 10, color: 'var(--ink-2)' }}>
                  Brownouts: <b>{cert.brownoutCount}</b> · Collisions: <b>{cert.collisionCount}</b>
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 6,
                marginTop: 2,
              }}
            >
              <div style={{ background: 'rgba(255,255,255,0.8)', borderRadius: 7, padding: '5px 6px' }}>
                <div style={{ fontSize: 8.5, color: 'var(--ink-3)', textTransform: 'uppercase' }}>Worst Rail</div>
                <div
                  className="mono"
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: !cert.noSourceModeled && cert.worstRailV < cert.brownoutV ? 'var(--crimson)' : 'var(--ink)',
                  }}
                >
                  {cert.noSourceModeled ? 'N/A' : `${cert.worstRailV.toFixed(2)}V`}
                </div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.8)', borderRadius: 7, padding: '5px 6px' }}>
                <div style={{ fontSize: 8.5, color: 'var(--ink-3)', textTransform: 'uppercase' }}>Peak Current</div>
                <div className="mono" style={{ fontSize: 11.5, fontWeight: 700 }}>
                  {cert.peakCurrentA.toFixed(2)}A
                </div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.8)', borderRadius: 7, padding: '5px 6px' }}>
                <div style={{ fontSize: 8.5, color: 'var(--ink-3)', textTransform: 'uppercase' }}>BO SoC Max</div>
                <div className="mono" style={{ fontSize: 11.5, fontWeight: 700 }}>
                  {cert.brownoutSocThreshold !== null ? `${Math.round(cert.brownoutSocThreshold * 100)}%` : 'None'}
                </div>
              </div>
            </div>
          </div>

          <div className="tele-card">
            <div className="tele-card-head">
              <span className="tele-card-title">Min Rail Voltage Histogram</span>
              <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                limit {cert.brownoutV.toFixed(2)}V
              </span>
            </div>
            <svg
              viewBox="0 0 240 86"
              width="100%"
              style={{ display: 'block', height: 'auto', maxHeight: 92 }}
              role="img"
              aria-label="Minimum rail voltage distribution histogram"
            >
              <line x1="8" y1="68" x2="232" y2="68" stroke="#d9d9d2" strokeWidth="1" />
              {cert.histogram.map((bin, idx) => {
                const bw = 224 / Math.max(1, cert.histogram.length);
                const h = (bin.count / maxBinCount) * 56;
                const fh = (bin.brownoutCount / maxBinCount) * 56;
                const x = 8 + idx * bw + 1.5;
                const w = Math.max(4, bw - 3);
                return (
                  <g key={`${bin.loV}-${idx}`}>
                    <rect
                      x={x}
                      y={68 - h}
                      width={w}
                      height={Math.max(0, h)}
                      rx="2"
                      fill="#0f8a5f"
                      opacity={bin.count === 0 ? 0.1 : 0.72}
                    >
                      <title>{`${bin.loV.toFixed(2)}–${bin.hiV.toFixed(2)}V: ${bin.count} trials (${bin.brownoutCount} brownout)`}</title>
                    </rect>
                    {fh > 0 && (
                      <rect x={x} y={68 - fh} width={w} height={fh} rx="2" fill="#c0392b" />
                    )}
                  </g>
                );
              })}
              {cert.histogram.length > 0 && (
                <>
                  <text x="8" y="81" fontSize="8.5" fill="#6b6b64" fontFamily="ui-monospace, monospace">
                    {cert.histogram[0].loV.toFixed(2)}V
                  </text>
                  <text x="232" y="81" textAnchor="end" fontSize="8.5" fill="#6b6b64" fontFamily="ui-monospace, monospace">
                    {cert.histogram[cert.histogram.length - 1].hiV.toFixed(2)}V
                  </text>
                </>
              )}
            </svg>
          </div>

          <div className="tele-card">
            <div className="tele-card-head">
              <span className="tele-card-title">Sensitivity Drivers</span>
              <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                |corr|
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {cert.sensitivities.slice(0, 5).map((s) => {
                const pct = Math.round(Math.min(1, Math.abs(s.correlation)) * 100);
                const dirHint = s.direction === 'lower_hurts' ? '↓ hurts' : s.direction === 'higher_hurts' ? '↑ hurts' : 'flat';
                return (
                  <div key={s.param} style={{ display: 'grid', gridTemplateColumns: '86px 1fr 48px', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {s.label}
                    </span>
                    <div className="budget-bar" style={{ height: 6 }}>
                      <span
                        style={{
                          width: `${pct}%`,
                          background: s.direction === 'neutral' ? '#b8b8b0' : Math.abs(s.correlation) > 0.35 ? 'var(--crimson)' : 'var(--orange)',
                        }}
                      />
                    </div>
                    <span className="mono" style={{ fontSize: 9, color: 'var(--ink-3)', textAlign: 'right' }}>
                      {dirHint}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="tele-card">
            <span className="tele-card-title">Recommendation</span>
            <div style={{ fontSize: 10.5, color: 'var(--ink-2)', lineHeight: 1.45 }}>
              {cert.recommendation}
            </div>
            {cert.sampleFailures.length > 0 && (
              <details style={{ fontSize: 10, color: 'var(--ink-2)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                  Sample failures ({cert.sampleFailures.length})
                </summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                  {cert.sampleFailures.map((f) => (
                    <div
                      key={f.trial}
                      className="mono"
                      style={{
                        fontSize: 9.5,
                        background: '#fff',
                        border: '1px solid #e7e7e1',
                        borderRadius: 6,
                        padding: '4px 6px',
                      }}
                    >
                      #{f.trial} {f.reason} · SoC {Math.round(f.soc * 100)}% · R×{f.rintScale.toFixed(2)} · {f.minRailV.toFixed(2)}V
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              <button
                type="button"
                className="mini-btn"
                data-testid="survival-download-json"
                onClick={() => {
                  downloadSurvivalCertificateJson(cert);
                  onToast?.('Downloaded survival certificate JSON');
                }}
              >
                Download JSON
              </button>
              <button
                type="button"
                className="mini-btn"
                data-testid="survival-download-svg"
                onClick={() => {
                  downloadSurvivalCertificateSvg(cert);
                  onToast?.('Downloaded survival certificate SVG');
                }}
              >
                Download SVG Certificate
              </button>
              {onAskAgent && !cert.noSourceModeled && cert.survivalPct < 90 && (
                <button
                  type="button"
                  className="mini-btn"
                  data-testid="survival-ask-agent-btn"
                  onClick={() =>
                    onAskAgent(
                      `My Monte Carlo survival sweep scored ${cert.survivalPct.toFixed(1)}% (${cert.brownoutCount} brownouts, ${cert.collisionCount} collisions, worst rail ${cert.worstRailV.toFixed(2)}V vs ${cert.brownoutV.toFixed(2)}V limit). Recommendation: ${cert.recommendation} Please propose the minimal wiring/part fix.`,
                    )
                  }
                >
                  Ask Agent to Fix
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
