import { useEffect, useMemo, useRef, useState } from 'react';
import { runFmea, type FmeaResponse, type FmeaRow } from '../../api';
import type { ProjectDoc } from '../../types';

function downloadMarkdown(filename: string, content: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function rpnColor(rpn: number): { fg: string; bg: string } {
  if (rpn >= 200) return { fg: '#b42318', bg: '#fef2f2' };
  if (rpn >= 100) return { fg: '#b45309', bg: '#fffbeb' };
  return { fg: '#0a6b42', bg: '#ecfdf5' };
}

function safeSlug(name: string): string {
  return (name || 'breadbox').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'breadbox';
}

function getDocSignature(doc: ProjectDoc | null): string {
  if (!doc) return 'none';
  return `${doc.id}:${doc.meta.rev}:${Object.keys(doc.components).length}:${Object.keys(doc.wires).length}:${Object.keys(doc.nets).length}`;
}

function isAbortErr(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError';
}

export function FmeaPanel({
  doc,
  active = true,
  onToast,
  onAskAgentToFix,
}: {
  doc: ProjectDoc | null;
  active?: boolean;
  onToast?: (msg: string) => void;
  onAskAgentToFix?: (row: FmeaRow, report: FmeaResponse) => void;
}) {
  const [result, setResult] = useState<FmeaResponse | null>(null);
  const [resultDocSig, setResultDocSig] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const inFlightRef = useRef(false);

  const docSig = useMemo(() => getDocSignature(doc), [doc]);
  const isStale = !!result && resultDocSig !== null && resultDocSig !== docSig;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  // Abort any in-flight request when the document changes so stale responses never overwrite state.
  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      runSeqRef.current += 1;
      if (mountedRef.current) setLoading(false);
    }
  }, [docSig]);

  // Abort any in-flight request when the tab becomes inactive (while keeping completed results cached).
  useEffect(() => {
    if (!active && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      runSeqRef.current += 1;
      if (mountedRef.current) setLoading(false);
    }
  }, [active]);

  const runMatrix = async () => {
    if (!doc || inFlightRef.current || loading) return;
    inFlightRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;
    const startedSig = docSig;

    setLoading(true);
    setError(null);
    try {
      const res = await runFmea(doc, undefined, { signal: controller.signal });
      if (!mountedRef.current || runSeqRef.current !== seq || controller.signal.aborted) return;
      setResult(res);
      setResultDocSig(startedSig);
      onToast?.(
        `FMEA complete: ${res.summary.detectionCoveragePct.toFixed(0)}% coverage, max RPN ${res.summary.maxRpn}.`,
      );
    } catch (e) {
      if (isAbortErr(e) || controller.signal.aborted || !mountedRef.current || runSeqRef.current !== seq) return;
      const msg = (e as Error).message || 'FMEA request failed';
      setError(msg);
      onToast?.(`FMEA failed: ${msg}`);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
      }
      if (mountedRef.current && runSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const sortedRows = useMemo(() => {
    if (!result) return [];
    return [...result.summary.rows].sort((a, b) => b.rpn - a.rpn);
  }, [result]);

  const topRpnRow = useMemo(() => {
    return sortedRows.find((r) => r.applicable) ?? sortedRows[0] ?? null;
  }, [sortedRows]);

  return (
    <div className="fmea-panel" data-testid="fmea-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="tele-card">
        <div className="tele-card-head">
          <span className="tele-card-title">FMEA Fault Matrix</span>
          <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
            S × O × D = RPN
          </span>
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          Injects 7 canonical hardware faults (open ground, short, floating sensor, missing resistor, overvoltage, regulator overload, brownout) against ERC &amp; power verifiers.
        </div>
        <button
          type="button"
          className="mini-btn is-on"
          onClick={() => void runMatrix()}
          disabled={!doc || loading}
          data-testid="fmea-run-btn"
          style={{
            width: '100%',
            justifyContent: 'center',
            height: 30,
            fontWeight: 700,
            background: loading ? 'var(--putty)' : 'var(--orange)',
            borderColor: loading ? 'var(--border)' : 'var(--orange)',
            color: loading ? 'var(--ink-2)' : '#fff',
          }}
        >
          {loading ? 'Injecting 7 faults…' : 'Run Fault Matrix (7 Faults)'}
        </button>
        {isStale && (
          <div
            role="status"
            data-testid="fmea-stale-banner"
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
        {error && (
          <div role="alert" style={{ fontSize: 10.5, color: 'var(--crimson)', fontWeight: 600 }}>
            {error}
          </div>
        )}
      </div>

      {result && (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 6,
            }}
            data-testid="fmea-kpis"
          >
            <div className="tele-card" style={{ padding: '7px 8px', gap: 2 }}>
              <span style={{ fontSize: 9, color: 'var(--ink-3)', textTransform: 'uppercase' }}>Coverage</span>
              <b
                className="mono"
                style={{
                  fontSize: 14,
                  color:
                    result.summary.detectionCoveragePct >= 85
                      ? 'var(--emerald)'
                      : result.summary.detectionCoveragePct >= 60
                        ? '#b45309'
                        : 'var(--crimson)',
                }}
              >
                {result.summary.detectionCoveragePct.toFixed(0)}%
              </b>
              <span style={{ fontSize: 9, color: 'var(--ink-3)' }}>
                {result.summary.detectedScenarios}/{result.summary.applicableScenarios} caught
              </span>
            </div>
            <div className="tele-card" style={{ padding: '7px 8px', gap: 2 }}>
              <span style={{ fontSize: 9, color: 'var(--ink-3)', textTransform: 'uppercase' }}>Max RPN</span>
              <b
                className="mono"
                style={{
                  fontSize: 14,
                  color: rpnColor(result.summary.maxRpn).fg,
                }}
              >
                {result.summary.maxRpn}
              </b>
              <span style={{ fontSize: 9, color: 'var(--ink-3)' }}>worst risk</span>
            </div>
            <div className="tele-card" style={{ padding: '7px 8px', gap: 2 }}>
              <span style={{ fontSize: 9, color: 'var(--ink-3)', textTransform: 'uppercase' }}>Mean RPN</span>
              <b className="mono" style={{ fontSize: 14, color: 'var(--ink)' }}>
                {result.summary.meanRpn.toFixed(0)}
              </b>
              <span style={{ fontSize: 9, color: 'var(--ink-3)' }}>
                {result.summary.totalScenarios} faults
              </span>
            </div>
          </div>

          <div className="tele-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
              <table
                className="fmea-table"
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 10,
                  lineHeight: 1.35,
                  minWidth: 560,
                  wordBreak: 'normal',
                  overflowWrap: 'normal',
                }}
              >
                <thead>
                  <tr style={{ background: '#efefea', textAlign: 'left', color: 'var(--ink-2)' }}>
                    <th style={{ padding: '7px 8px', fontWeight: 700, minWidth: 130, whiteSpace: 'nowrap', wordBreak: 'normal' }}>Fault</th>
                    <th style={{ padding: '7px 8px', fontWeight: 700, minWidth: 62, whiteSpace: 'nowrap', wordBreak: 'normal' }}>S×O×D</th>
                    <th style={{ padding: '7px 8px', fontWeight: 700, minWidth: 48, whiteSpace: 'nowrap', wordBreak: 'normal' }}>RPN</th>
                    <th style={{ padding: '7px 8px', fontWeight: 700, minWidth: 120, whiteSpace: 'nowrap', wordBreak: 'normal' }}>Triggered</th>
                    <th style={{ padding: '7px 8px', fontWeight: 700, minWidth: 190, wordBreak: 'normal' }}>Mitigation</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row) => {
                    const badge = rpnColor(row.rpn);
                    return (
                      <tr
                        key={row.faultId}
                        style={{
                          borderTop: '1px solid #e7e7e1',
                          opacity: row.applicable ? 1 : 0.62,
                          verticalAlign: 'top',
                        }}
                      >
                        <td style={{ padding: '7px 8px', minWidth: 130, wordBreak: 'normal', overflowWrap: 'normal' }}>
                          <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{row.title}</div>
                          <div style={{ fontSize: 9, color: 'var(--ink-3)' }}>
                            {row.applicable ? (row.detected ? 'Caught' : 'Missed') : 'N/A'}
                            {row.note ? ` · ${row.note}` : ''}
                          </div>
                        </td>
                        <td className="mono" style={{ padding: '7px 8px', minWidth: 62, whiteSpace: 'nowrap', wordBreak: 'normal', color: 'var(--ink-2)' }}>
                          {row.severity}×{row.occurrence}×{row.detection}
                        </td>
                        <td style={{ padding: '7px 8px', minWidth: 48, whiteSpace: 'nowrap', wordBreak: 'normal' }}>
                          <span
                            className="mono"
                            style={{
                              display: 'inline-block',
                              padding: '2px 6px',
                              borderRadius: 5,
                              background: badge.bg,
                              color: badge.fg,
                              fontWeight: 800,
                              fontSize: 9.5,
                              whiteSpace: 'nowrap',
                              wordBreak: 'normal',
                            }}
                          >
                            {row.rpn}
                          </span>
                        </td>
                        <td className="mono" style={{ padding: '7px 8px', minWidth: 120, fontSize: 9, color: 'var(--ink-2)', wordBreak: 'normal', overflowWrap: 'normal' }}>
                          {row.triggeredCodes.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                              {row.triggeredCodes.map((code) => (
                                <span key={code} style={{ whiteSpace: 'nowrap' }}>
                                  {code}
                                </span>
                              ))}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td style={{ padding: '7px 8px', minWidth: 190, color: 'var(--ink-2)', wordBreak: 'normal', overflowWrap: 'normal' }}>
                          {row.mitigation}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mini-btn"
              data-testid="fmea-download-md"
              onClick={() => {
                const name = `${safeSlug(result.summary.projectName)}-fmea-report.md`;
                downloadMarkdown(name, result.markdown);
                onToast?.(`Downloaded ${name}`);
              }}
            >
              Download Markdown Report
            </button>
            {onAskAgentToFix && topRpnRow && (
              <button
                type="button"
                className="mini-btn"
                data-testid="fmea-fix-top-btn"
                onClick={() => onAskAgentToFix(topRpnRow, result)}
              >
                Ask Agent to Fix Top RPN ({topRpnRow.rpn})
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
