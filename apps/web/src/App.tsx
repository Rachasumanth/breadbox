import { useEffect, useMemo, useRef, useState } from 'react';
import {
  acceptProposal,
  applyFix,
  compile,
  createProject,
  getBom,
  getCatalog,
  getHealth,
  getProject,
  getProjects,
  getTemplates,
  rejectProposal,
  runAgent,
  saveProject,
  simulate,
  verify,
} from './api';
import { Scene3D } from './Scene3D';
import type { BomItem, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';
import { connectPins, disconnectPin, nextComponentId, nextFreePosition, removeComponent, type PinRef } from './wiring';

type Tab = 'checks' | 'firmware' | 'sim' | 'bom' | 'agent';

const CATEGORIES = ['all', 'board', 'sensor', 'actuator', 'driver', 'display', 'power', 'passive', 'mechanical'];

export default function App() {
  const [health, setHealth] = useState<any>(null);
  const [catalog, setCatalog] = useState<Part[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [doc, setDoc] = useState<ProjectDoc | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<PinRef | null>(null);
  const [tab, setTab] = useState<Tab>('checks');
  const [verifyRes, setVerifyRes] = useState<VerifyResponse | null>(null);
  const [bom, setBom] = useState<{ items: BomItem[]; totalInr: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');

  const [catQuery, setCatQuery] = useState('');
  const [catCategory, setCatCategory] = useState('all');

  const [compileRes, setCompileRes] = useState<any>(null);
  const [simRes, setSimRes] = useState<any>(null);
  const [simDuration, setSimDuration] = useState(1500);
  const [simInputs, setSimInputs] = useState<Record<string, number>>({});

  const [agentPrompt, setAgentPrompt] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [agentLog, setAgentLog] = useState<string | null>(null);

  const lastSavedRef = useRef<string>('');
  const savingRef = useRef(false);

  // ── Initial load ──────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const [h, c, t, p] = await Promise.all([getHealth(), getCatalog(), getTemplates(), getProjects()]);
        setHealth(h);
        setCatalog(c.parts);
        setTemplates(t.templates);
        let loaded: ProjectDoc;
        if (p.projects.length > 0) {
          loaded = (await getProject(p.projects[0].id)).project;
        } else {
          loaded = (await createProject({ templateId: 'tpl-line-follower' })).project;
        }
        lastSavedRef.current = JSON.stringify(loaded);
        setDoc(loaded);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, []);

  // ── Verify + BOM on doc change (debounced) ────────────────────────────────
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => {
      verify(doc).then(setVerifyRes).catch(() => {});
      getBom(doc).then((r) => r.ok && setBom(r.data)).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [doc]);

  // ── Autosave ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!doc) return;
    const snapshot = JSON.stringify(doc);
    if (snapshot === lastSavedRef.current) return;
    setSaveState('dirty');
    const t = setTimeout(async () => {
      if (savingRef.current) return;
      savingRef.current = true;
      setSaveState('saving');
      try {
        const res = await saveProject(doc.id, doc);
        lastSavedRef.current = JSON.stringify({ ...doc, meta: res.project.meta });
        setDoc((prev) =>
          prev && prev.id === res.project.id ? { ...prev, meta: { ...prev.meta, rev: res.project.meta.rev, updatedAt: res.project.meta.updatedAt } } : prev,
        );
        setSaveState('saved');
      } catch (e) {
        setError((e as Error).message);
      } finally {
        savingRef.current = false;
      }
    }, 800);
    return () => clearTimeout(t);
  }, [doc]);

  // ── Escape cancels pending wiring ─────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingPin(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const updateDoc = (fn: (d: ProjectDoc) => ProjectDoc) => {
    setDoc((prev) => (prev ? fn(structuredClone(prev)) : prev));
  };

  const selectedComp = doc && selectedId ? doc.components[selectedId] : null;
  const selectedPart = selectedComp ? catalog.find((p) => p.id === selectedComp.partId) : null;

  const filteredParts = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    return catalog.filter(
      (p) =>
        (catCategory === 'all' || p.category === catCategory) &&
        (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)),
    );
  }, [catalog, catQuery, catCategory]);

  const errorCount = verifyRes?.errors ?? 0;
  const warningCount = verifyRes?.warnings ?? 0;

  // ── Actions ───────────────────────────────────────────────────────────────
  const newFromTemplate = async (templateId: string) => {
    if (!templateId) return;
    setBusy('Creating project…');
    try {
      const res = await createProject({ templateId });
      lastSavedRef.current = JSON.stringify(res.project);
      setDoc(res.project);
      setSelectedId(null);
      setPendingPin(null);
      setProposal(null);
      setSimRes(null);
      setCompileRes(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const addPart = (partId: string) => {
    if (!doc) return;
    const id = nextComponentId(doc, partId);
    const position = nextFreePosition(doc, catalog, partId);
    updateDoc((d) => {
      d.components[id] = { id, partId, transform: { position, rotation: [0, 0, 0, 1] } };
      return d;
    });
    setSelectedId(id);
  };

  const handlePinAction = (ref: PinRef) => {
    if (!doc) return;
    if (!pendingPin) {
      setPendingPin(ref);
      return;
    }
    if (pendingPin.componentId === ref.componentId && pendingPin.pinId === ref.pinId) {
      setPendingPin(null);
      return;
    }
    updateDoc((d) => connectPins(d, catalog, pendingPin, ref));
    setPendingPin(null);
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    updateDoc((d) => removeComponent(d, selectedId));
    setSelectedId(null);
    setPendingPin(null);
  };

  const moveSelected = (axis: 0 | 1 | 2, value: number) => {
    if (!selectedId || Number.isNaN(value)) return;
    updateDoc((d) => {
      const comp = d.components[selectedId];
      if (comp) comp.transform.position[axis] = value;
      return d;
    });
  };

  const applyDiagnosticFix = async (diag: Diagnostic) => {
    if (!doc || !diag.fix?.patch) return;
    setBusy('Applying fix…');
    try {
      const res = await applyFix(doc, diag.fix.patch);
      setDoc(res.doc);
      setSelectedId(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runCompile = async () => {
    if (!doc) return;
    setBusy('Compiling…');
    setCompileRes(null);
    try {
      setCompileRes(await compile(doc));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runSimulation = async () => {
    if (!doc) return;
    setBusy('Running simulation…');
    setSimRes(null);
    try {
      const inputs: Array<{ atMs: number; componentId: string; pinId: string; value: number }> = [];
      for (const [cid, comp] of Object.entries(doc.components)) {
        const part = catalog.find((p) => p.id === comp.partId);
        const kind = part?.behavioral?.kind;
        if (kind === 'button') {
          inputs.push({ atMs: 300, componentId: cid, pinId: 'A', value: simInputs[cid] ?? 1 });
        } else if (kind === 'analog_sensor') {
          const outPin = part?.electrical.pins.find((p) => p.id === 'OUT') ? 'OUT' : 'AO';
          inputs.push({ atMs: 300, componentId: cid, pinId: outPin, value: simInputs[cid] ?? 0 });
        }
      }
      const res = await simulate(doc, simDuration, inputs);
      setSimRes(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runAgentAction = async () => {
    if (!doc || !agentPrompt.trim()) return;
    setBusy('AI agent is working…');
    setError(null);
    setProposal(null);
    setAgentLog(null);
    try {
      const res = await runAgent({ doc, projectId: doc.id, prompt: agentPrompt.trim(), maxTurns: 24 });
      setProposal(res.proposal);
      setAgentLog(
        `${res.proposal.turns} turns · ${res.proposal.toolCalls.length} tool calls · ${res.proposal.usage.totalTokens} tokens · $${res.proposal.usage.costUsd.toFixed(4)} · ${res.proposal.model}`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const acceptProposalAction = async () => {
    if (!doc || !proposal) return;
    setBusy('Applying proposal…');
    try {
      const res = await acceptProposal(proposal.id, doc);
      if (res.doc) {
        lastSavedRef.current = JSON.stringify(res.doc);
        setDoc(res.doc);
      }
      setProposal(null);
      setSelectedId(null);
      setPendingPin(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const rejectProposalAction = async () => {
    if (!proposal) return;
    try {
      await rejectProposal(proposal.id);
    } catch {
      /* ignore */
    }
    setProposal(null);
  };

  if (!doc) {
    return (
      <div className="loading">
        <div className="spinner" />
        <p>{error ? `Failed to load: ${error}` : 'Loading Breadbox…'}</p>
      </div>
    );
  }

  const firmwareText = doc.firmware.files[doc.firmware.entry] ?? '';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">▦</span>
          <span className="brand-name">Breadbox</span>
          <span className="brand-tag">verified IoT robot studio</span>
        </div>
        <div className="topbar-mid">
          <input
            className="project-name"
            value={doc.meta.name}
            onChange={(e) => updateDoc((d) => ((d.meta.name = e.target.value), d))}
            aria-label="Project name"
          />
          <select className="tpl-select" value="" onChange={(e) => newFromTemplate(e.target.value)} aria-label="New from template">
            <option value="">＋ New from template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="topbar-right">
          <span className={`pill ${health?.fireworks?.configured ? 'ok' : 'bad'}`} title="AI backend (Fireworks)">
            AI · {health?.fireworks?.configured ? String(health.fireworks.model).split('/').pop() : 'not configured'}
          </span>
          <span className="pill">{catalog.length} parts</span>
          <span className={`pill save-${saveState}`}>{saveState === 'saved' ? 'saved' : saveState === 'saving' ? 'saving…' : 'unsaved'}</span>
        </div>
      </header>

      {error && (
        <div className="error-bar">
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      <div className="layout">
        {/* ── Catalog ─────────────────────────────────────────────────────── */}
        <aside className="catalog-panel">
          <div className="panel-title">
            Parts <span className="muted">{filteredParts.length}</span>
          </div>
          <input className="search" placeholder="Search parts…" value={catQuery} onChange={(e) => setCatQuery(e.target.value)} />
          <div className="chips">
            {CATEGORIES.map((c) => (
              <button key={c} className={`chip ${catCategory === c ? 'active' : ''}`} onClick={() => setCatCategory(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="part-list">
            {filteredParts.map((p) => {
              const inr = p.sourcing.offers.filter((o) => o.currency === 'INR').sort((a, b) => a.priceMinor - b.priceMinor)[0];
              return (
                <button key={p.id} className="part-card" onClick={() => addPart(p.id)} title={p.education?.summary}>
                  <span className="part-swatch" style={{ background: p.shape?.color ?? '#7d8fa3' }} />
                  <span className="part-info">
                    <span className="part-name">{p.name}</span>
                    <span className="part-meta">
                      {p.category}
                      {inr ? ` · ₹${Math.round(inr.priceMinor / 100)}` : ''}
                    </span>
                  </span>
                  <span className="part-add">＋</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* ── 3D Canvas ───────────────────────────────────────────────────── */}
        <main className="canvas-area">
          <div className="canvas-wrap">
            <Scene3D
              doc={doc}
              catalog={catalog}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId(id)}
              pendingPin={pendingPin}
            />
            <div className="canvas-hint">click a part to select · drag to orbit · scroll to zoom</div>
            {pendingPin && (
              <div className="pending-banner">
                Wiring from <b>{pendingPin.componentId}.{pendingPin.pinId}</b> — select another part and click a pin's <b>Connect</b> button (Esc to cancel)
              </div>
            )}
            <div className="canvas-stats">
              <span>{Object.keys(doc.components).length} components</span>
              <span>{Object.keys(doc.nets).length} nets</span>
              <span className={errorCount > 0 ? 'bad-text' : 'ok-text'}>
                {errorCount} errors · {warningCount} warnings
              </span>
            </div>
          </div>
        </main>

        {/* ── Inspector + tabs ────────────────────────────────────────────── */}
        <aside className="side-panel">
          <div className="inspector">
            <div className="panel-title">Inspector</div>
            {!selectedComp || !selectedPart ? (
              <div className="empty">Select a part in the 3D scene or add one from the catalog.</div>
            ) : (
              <div className="inspector-body">
                <div className="insp-head">
                  <span className="part-swatch" style={{ background: selectedPart.shape?.color ?? '#7d8fa3' }} />
                  <div>
                    <div className="insp-name">{selectedComp.label ?? selectedPart.name}</div>
                    <div className="muted small">
                      {selectedComp.id} · {selectedPart.id}
                    </div>
                  </div>
                  <button className="btn danger small-btn" onClick={deleteSelected}>
                    Delete
                  </button>
                </div>
                {selectedPart.education?.summary && <p className="insp-summary">{selectedPart.education.summary}</p>}
                <div className="xyz-row">
                  {(['X', 'Y', 'Z'] as const).map((label, i) => (
                    <label key={label}>
                      {label}
                      <input
                        type="number"
                        step={5}
                        value={selectedComp.transform.position[i]}
                        onChange={(e) => moveSelected(i as 0 | 1 | 2, Number(e.target.value))}
                      />
                    </label>
                  ))}
                </div>
                <div className="pins-title">Pins ({selectedPart.electrical.pins.length})</div>
                <div className="pins-list">
                  {selectedPart.electrical.pins.map((pin) => {
                    const ref = { componentId: selectedComp.id, pinId: pin.id };
                    const netId = Object.entries(doc.nets).find(([, n]) =>
                      n.connections.some((c) => c.componentId === selectedComp.id && c.pinId === pin.id),
                    )?.[0];
                    const net = netId ? doc.nets[netId] : undefined;
                    const others = net?.connections.filter((c) => !(c.componentId === selectedComp.id && c.pinId === pin.id)) ?? [];
                    const isPending = pendingPin && pendingPin.componentId === selectedComp.id && pendingPin.pinId === pin.id;
                    return (
                      <div key={pin.id} className={`pin-row ${net ? 'connected' : ''} ${isPending ? 'pending' : ''}`}>
                        <div className="pin-main">
                          <span className={`pin-id role-${pin.role}`}>{pin.id}</span>
                          <span className="pin-role">{pin.role}</span>
                          {net && (
                            <span className="pin-net">
                              {netId} · {others.length > 0 ? others.map((o) => `${o.componentId}.${o.pinId}`).join(', ') : 'no other pins'}
                            </span>
                          )}
                        </div>
                        <div className="pin-actions">
                          <button className={`btn tiny ${pendingPin ? 'primary' : ''}`} onClick={() => handlePinAction(ref)}>
                            {isPending ? 'cancel' : pendingPin ? 'Connect' : net ? 'Rewire' : 'Wire'}
                          </button>
                          {net && (
                            <button
                              className="btn tiny"
                              onClick={() => {
                                updateDoc((d) => disconnectPin(d, ref));
                                setPendingPin(null);
                              }}
                            >
                              Disconnect
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="tabs">
            <button className={tab === 'checks' ? 'active' : ''} onClick={() => setTab('checks')}>
              Checks {errorCount + warningCount > 0 && <span className="badge">{errorCount + warningCount}</span>}
            </button>
            <button className={tab === 'firmware' ? 'active' : ''} onClick={() => setTab('firmware')}>
              Firmware
            </button>
            <button className={tab === 'sim' ? 'active' : ''} onClick={() => setTab('sim')}>
              Simulate
            </button>
            <button className={tab === 'bom' ? 'active' : ''} onClick={() => setTab('bom')}>
              BOM
            </button>
            <button className={tab === 'agent' ? 'active' : ''} onClick={() => setTab('agent')}>
              ✨ AI
            </button>
          </div>

          <div className="tab-body">
            {tab === 'checks' && (
              <div className="checks">
                {verifyRes && verifyRes.diagnostics.length === 0 && (
                  <div className="all-clear">
                    <div className="check-mark">✓</div>
                    <div>
                      <b>All checks pass</b>
                      <div className="muted small">ERC, power budget and mechanical checks found no issues.</div>
                    </div>
                  </div>
                )}
                {(verifyRes?.diagnostics ?? []).map((d, i) => (
                  <div key={i} className={`diag ${d.severity}`}>
                    <div className="diag-head">
                      <span className={`sev ${d.severity}`}>{d.severity}</span>
                      <span className="diag-code">{d.code}</span>
                    </div>
                    <div className="diag-title">{d.title}</div>
                    <div className="diag-msg">{d.message}</div>
                    {d.why && <div className="diag-why">{d.why}</div>}
                    {d.fix && (
                      <div className="diag-fix">
                        {d.fix.kind === 'deterministic' && d.fix.patch ? (
                          <button className="btn primary small-btn" onClick={() => applyDiagnosticFix(d)} disabled={!!busy}>
                            ⚡ {d.fix.label}
                          </button>
                        ) : (
                          <span className="muted small">Suggested: {d.fix.label}</span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {verifyRes?.power && verifyRes.power.length > 0 && (
                  <details className="power-details">
                    <summary>Power rail simulation</summary>
                    {verifyRes.power.map((p) => (
                      <div key={p.scenario} className="power-row">
                        <b>{p.scenario}</b>
                        {p.rail5V && (
                          <span>
                            {' '}
                            5V rail {p.rail5V.voltageV.toFixed(2)} V · {p.rail5V.currentMa}/{p.rail5V.maxMa} mA
                          </span>
                        )}
                        {p.sources.map((s: any) => (
                          <span key={s.componentId}>
                            {' '}
                            · {s.componentId}: {s.vUnderLoad.toFixed(2)} V @ {s.currentA.toFixed(2)} A
                          </span>
                        ))}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            )}

            {tab === 'firmware' && (
              <div className="firmware">
                <div className="fw-head">
                  <span className="mono">{doc.firmware.entry}</span>
                  <span className="muted small">board: {doc.firmware.board}</span>
                </div>
                <textarea
                  className="fw-editor"
                  spellCheck={false}
                  value={firmwareText}
                  onChange={(e) =>
                    updateDoc((d) => {
                      d.firmware.files[d.firmware.entry] = e.target.value;
                      return d;
                    })
                  }
                />
                <div className="fw-actions">
                  <button className="btn primary" onClick={runCompile} disabled={!!busy}>
                    {busy === 'Compiling…' ? 'Compiling…' : '⚙ Compile'}
                  </button>
                  {compileRes && (
                    <span className={`compile-status ${compileRes.success ? 'ok-text' : 'bad-text'}`}>
                      {compileRes.success ? `✓ ${compileRes.sizeBytes ?? '?'} bytes · ${compileRes.durationMs} ms${compileRes.cached ? ' (cached)' : ''}` : '✗ compile failed'}
                    </span>
                  )}
                </div>
                {compileRes?.diagnostics?.length > 0 && (
                  <div className="compile-diags">
                    {compileRes.diagnostics.map((d: any, i: number) => (
                      <div key={i} className={`diag ${d.severity}`}>
                        <div className="diag-code">{d.code}</div>
                        <div className="diag-msg">{d.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'sim' && (
              <div className="sim">
                <div className="sim-controls">
                  <label>
                    Run for{' '}
                    <select value={simDuration} onChange={(e) => setSimDuration(Number(e.target.value))}>
                      <option value={800}>0.8 s</option>
                      <option value={1500}>1.5 s</option>
                      <option value={3000}>3 s</option>
                    </select>
                  </label>
                  <button className="btn primary" onClick={runSimulation} disabled={!!busy}>
                    {busy === 'Running simulation…' ? 'Running…' : '▶ Run simulation'}
                  </button>
                </div>
                <div className="sim-inputs">
                  {Object.entries(doc.components)
                    .map(([cid, comp]) => ({ cid, comp, part: catalog.find((p) => p.id === comp.partId) }))
                    .filter((x) => ['button', 'analog_sensor'].includes(x.part?.behavioral?.kind ?? ''))
                    .map(({ cid, comp, part }) => {
                      const isButton = part?.behavioral?.kind === 'button';
                      const value = simInputs[cid] ?? (isButton ? 1 : 0);
                      return (
                        <button
                          key={cid}
                          className={`sim-input ${value ? 'on' : ''}`}
                          onClick={() => setSimInputs((s) => ({ ...s, [cid]: value ? 0 : 1 }))}
                        >
                          {comp.label ?? part?.name ?? cid}: {isButton ? (value === 0 ? 'Pressed' : 'Released') : value ? 'HIGH' : 'LOW'}
                        </button>
                      );
                    })}
                </div>
                {simRes && !simRes.ok && <div className="diag error">{simRes.error ?? 'Simulation failed'}</div>}
                {simRes?.ok && (
                  <>
                    <div className="sim-section-title">Serial monitor</div>
                    <pre className="serial">{simRes.data.serial || '(no serial output)'}</pre>
                    <div className="sim-section-title">Actuators</div>
                    <pre className="serial small-pre">
                      {JSON.stringify(
                        { motors: simRes.data.motors, servos: simRes.data.servos, leds: simRes.data.leds, buzzers: simRes.data.buzzers, displays: simRes.data.displays },
                        null,
                        2,
                      )}
                    </pre>
                  </>
                )}
                {!simRes && <div className="empty">Compile and run real firmware in the AVR emulator. Toggle inputs above to test sensors and buttons.</div>}
              </div>
            )}

            {tab === 'bom' && (
              <div className="bom">
                {!bom ? (
                  <div className="empty">Loading BOM…</div>
                ) : (
                  <>
                    <table className="bom-table">
                      <thead>
                        <tr>
                          <th>Part</th>
                          <th>Qty</th>
                          <th>Unit</th>
                          <th>Line</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bom.items.map((it) => (
                          <tr key={it.partId}>
                            <td>
                              <div>{it.name}</div>
                              {it.url && (
                                <a href={it.url} target="_blank" rel="noreferrer" className="vendor-link">
                                  {it.vendor} ↗
                                </a>
                              )}
                            </td>
                            <td>{it.qty}</td>
                            <td>{it.unitInr !== null ? `₹${it.unitInr}` : '—'}</td>
                            <td>{it.lineInr !== null ? `₹${it.lineInr}` : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="bom-total">Total: ₹{bom.totalInr}</div>
                  </>
                )}
              </div>
            )}

            {tab === 'agent' && (
              <div className="agent">
                <textarea
                  className="agent-prompt"
                  placeholder={'Describe what you want to build or fix…\ne.g. "Add a buzzer on D8 that beeps when the button on D2 is pressed."'}
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  rows={4}
                />
                <button className="btn primary" onClick={runAgentAction} disabled={!!busy || !agentPrompt.trim()}>
                  {busy === 'AI agent is working…' ? '✨ Agent working…' : '✨ Ask Breadbox AI'}
                </button>
                {busy === 'AI agent is working…' && (
                  <div className="agent-working">
                    <div className="spinner small" /> Inspecting project, editing a staged copy and running verifiers…
                  </div>
                )}
                {agentLog && <div className="muted small agent-log">{agentLog}</div>}
                {proposal && (
                  <div className="proposal">
                    <div className="proposal-head">
                      <b>Staged proposal</b>
                      <span className={`pill ${proposal.verifier.errors === 0 ? 'ok' : 'bad'}`}>
                        {proposal.verifier.errors} errors · {proposal.verifier.warnings} warnings
                      </span>
                    </div>
                    {proposal.summary && <p className="proposal-summary">{proposal.summary}</p>}
                    <div className="proposal-section-title">Changes</div>
                    <ul className="diff-lines">
                      {proposal.diff.summaryLines.map((l, i) => (
                        <li key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('~') ? 'mod' : ''}>
                          {l}
                        </li>
                      ))}
                    </ul>
                    {proposal.verifier.diagnostics.length > 0 && (
                      <>
                        <div className="proposal-section-title">Verifier diagnostics</div>
                        {proposal.verifier.diagnostics.slice(0, 8).map((d, i) => (
                          <div key={i} className={`diag ${d.severity}`}>
                            <div className="diag-code">{d.code}</div>
                            <div className="diag-msg">{d.message}</div>
                          </div>
                        ))}
                      </>
                    )}
                    {proposal.lastSimulation && (
                      <>
                        <div className="proposal-section-title">Agent's last simulation</div>
                        <pre className="serial small-pre">{JSON.stringify(proposal.lastSimulation).slice(0, 700)}</pre>
                      </>
                    )}
                    <div className="proposal-actions">
                      <button className="btn primary" onClick={acceptProposalAction} disabled={!!busy}>
                        Accept
                      </button>
                      <button className="btn" onClick={rejectProposalAction} disabled={!!busy}>
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
