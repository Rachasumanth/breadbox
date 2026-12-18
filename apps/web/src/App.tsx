import { useEffect, useMemo, useRef, useState } from 'react';
import {
  acceptProposal,
  applyFix,
  compile,
  createProject,
  getBom,
  getCatalog,
  getGuide,
  generateCad,
  getShare,
  shareProject,
  getClassroom,
  getComments,
  addComment,
  getHealth,
  getProject,
  getProjects,
  getTemplates,
  rejectProposal,
  runAgent,
  saveProject,
  simulate,
  syncSourcing,
  verify,
} from './api';
import { Scene3D } from './Scene3D';
import { downloadBase64, downloadText, flashHexViaWebSerial } from './serial';
import { CollabClient, type CollabStatus } from './collab';
import { connectHil, type HilConnection } from './hil';
import { instrumentFirmware } from '@breadbox/telemetry';
import type { PeerInfo } from '@breadbox/collab';
import type { BomItem, Diagnostic, Part, ProjectDoc, Proposal, TemplateSummary, VerifyResponse } from './types';
import { connectPins, disconnectPin, nextComponentId, nextFreePosition, removeComponent, type PinRef } from './wiring';

type Tab = 'checks' | 'firmware' | 'sim' | 'bom' | 'cad' | 'agent';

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
  const [pricing, setPricing] = useState<{ source: string; fetchedAt?: string; status?: Array<{ vendor: string; ok: boolean; matched: number; error?: string }> } | null>(null);
  const [sourcingBusy, setSourcingBusy] = useState(false);
  const [sourcingMsg, setSourcingMsg] = useState<string | null>(null);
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
  const [previewProposal, setPreviewProposal] = useState(true);
  const [guideBusy, setGuideBusy] = useState(false);
  const [flashStatus, setFlashStatus] = useState<string | null>(null);
  const [cadKind, setCadKind] = useState<'enclosure' | 'plate'>('enclosure');
  const [cadWallMm, setCadWallMm] = useState(2.4);
  const [cadThicknessMm, setCadThicknessMm] = useState(3);
  const [cadMarginMm, setCadMarginMm] = useState(8);
  const [cadRes, setCadRes] = useState<any>(null);
  const [cadBusy, setCadBusy] = useState(false);
  const [showCadPreview, setShowCadPreview] = useState(true);
  const [hilStatus, setHilStatus] = useState<string>('not connected');
  const [hilFrame, setHilFrame] = useState<any>(null);
  const hilConnRef = useRef<HilConnection | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [collabStatus, setCollabStatus] = useState<CollabStatus>('off');
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [showClassroom, setShowClassroom] = useState(false);
  const [classroom, setClassroom] = useState<Awaited<ReturnType<typeof getClassroom>> | null>(null);
  const [classroomError, setClassroomError] = useState<string | null>(null);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [comments, setComments] = useState<Array<{ id: string; author: string; text: string; createdAt: string }>>([]);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(localStorage.getItem('breadbox-name') || 'Student');

  const lastSavedRef = useRef<string>('');
  const savingRef = useRef(false);
  const collabRef = useRef<CollabClient | null>(null);
  const applyingRemoteRef = useRef(false);

  // ── Initial load (normal workspace or read-only share link) ───────────────
  useEffect(() => {
    (async () => {
      try {
        const shareMatch = /^\/share\/([^/]+)/.exec(window.location.pathname);
        const [h, c, t] = await Promise.all([getHealth(), getCatalog(), getTemplates()]);
        setHealth(h);
        setCatalog(c.parts);
        setTemplates(t.templates);
        if (shareMatch) {
          const token = decodeURIComponent(shareMatch[1]);
          const shared = await getShare(token);
          setReadOnly(true);
          setShareToken(token);
          setComments(shared.comments);
          lastSavedRef.current = JSON.stringify(shared.project);
          setDoc(shared.project);
          return;
        }
        const p = await getProjects();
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

  // ── Yjs real-time collaboration (one room per project) ────────────────────
  useEffect(() => {
    if (!doc || readOnly) return;
    const projectId = doc.id;
    const client = new CollabClient(projectId, doc, {
      onDoc: (remote) => {
        applyingRemoteRef.current = true;
        setDoc((prev) => {
          if (!prev || prev.id !== remote.id) return prev;
          const merged = { ...remote, meta: { ...remote.meta, rev: prev.meta.rev, createdAt: prev.meta.createdAt, ownerId: prev.meta.ownerId } };
          lastSavedRef.current = JSON.stringify(merged);
          return merged;
        });
        setTimeout(() => (applyingRemoteRef.current = false), 0);
      },
      onPeers: (p) => setPeers(p),
      onStatus: (st) => setCollabStatus(st),
    });
    collabRef.current = client;
    return () => {
      client.close();
      collabRef.current = null;
      setPeers([]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, readOnly]);

  // Push local edits to the shared Y.Doc
  useEffect(() => {
    if (!doc || readOnly || applyingRemoteRef.current) return;
    collabRef.current?.pushDoc(doc);
  }, [doc, readOnly]);

  // Broadcast selection presence
  useEffect(() => {
    if (readOnly) return;
    collabRef.current?.setSelection(selectedId);
  }, [selectedId, readOnly]);

  // ── Verify + BOM on doc change (debounced) ────────────────────────────────
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => {
      verify(doc).then(setVerifyRes).catch(() => {});
      getBom(doc).then((r) => { if (r.ok) { setBom(r.data); setPricing(r.pricing ?? null); } }).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [doc]);

  // ── Autosave (REST fallback; collaboration server persists when connected) ─
  useEffect(() => {
    if (!doc || readOnly) return;
    if (collabRef.current) {
      setSaveState('saved');
      return;
    }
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
  }, [doc, readOnly]);

  // ── Escape cancels pending wiring ─────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingPin(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const updateDoc = (fn: (d: ProjectDoc) => ProjectDoc) => {
    if (readOnly) return;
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




  const addTelemetryToFirmware = () => {
    updateDoc((d) => {
      d.firmware.files = instrumentFirmware(d.firmware.files, d.firmware.entry);
      return d;
    });
    setFlashStatus('HIL telemetry helper added — Serial switched to 115200 baud. Compile, flash, then connect in the Simulate tab.');
  };

  const hilConnectAction = async () => {
    if (hilConnRef.current) {
      hilConnRef.current.close();
      hilConnRef.current = null;
      setHilStatus('disconnected');
      return;
    }
    try {
      const conn = await connectHil(
        (_ev, latest) => {
          if (latest) setHilFrame(latest);
        },
        (st) => setHilStatus(st),
      );
      hilConnRef.current = conn;
    } catch (e) {
      setHilStatus(`error: ${(e as Error).message}`);
    }
  };

  const shareProjectAction = async () => {
    if (!doc) return;
    setShareBusy(true);
    try {
      const res = await shareProject(doc.id);
      const url = `${window.location.origin}${res.path}`;
      setShareLink(url);
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        /* clipboard may be unavailable */
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setShareBusy(false);
    }
  };

  const openClassroom = async () => {
    setShowClassroom(true);
    setClassroomError(null);
    try {
      setClassroom(await getClassroom());
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  const openProjectFromClassroom = async (id: string) => {
    try {
      const res = await getProject(id);
      collabRef.current?.close();
      collabRef.current = null;
      lastSavedRef.current = JSON.stringify(res.project);
      setDoc(res.project);
      setSelectedId(null);
      setProposal(null);
      setShowClassroom(false);
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  const loadComments = async (projectId: string) => {
    setCommentsFor(projectId);
    try {
      const res = await getComments(projectId);
      setComments(res.comments);
    } catch {
      setComments([]);
    }
  };

  const submitComment = async () => {
    const pid = commentsFor;
    if (!pid || !commentText.trim()) return;
    try {
      const res = await addComment(pid, { author: commentAuthor.trim() || 'Student', text: commentText.trim() });
      setComments((c) => [...c, res.comment]);
      setCommentText('');
      if (classroom) {
        setClassroom({ ...classroom, projects: classroom.projects.map((p) => (p.id === pid ? { ...p, comments: p.comments + 1 } : p)) });
      }
    } catch (e) {
      setClassroomError((e as Error).message);
    }
  };

  const downloadGuideFile = async () => {
    if (!doc) return;
    setGuideBusy(true);
    try {
      const g = await getGuide(doc);
      const base = doc.meta.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      downloadText(`${base}-guide.md`, g.markdown, 'text/markdown');
      downloadText(`${base}-wiring.csv`, g.wiringCsv, 'text/csv');
      downloadText(`${base}-bom.csv`, g.bomCsv, 'text/csv');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuideBusy(false);
    }
  };

  const downloadHex = () => {
    if (!doc || !compileRes?.success) return;
    const base = doc.firmware.entry.replace(/\.ino$/i, '');
    if (compileRes.hexBase64) downloadText(base + '.hex', atob(compileRes.hexBase64), 'text/plain');
    else if (compileRes.uf2Base64) downloadBase64(base + '.uf2', compileRes.uf2Base64, 'application/octet-stream');
    else if (compileRes.binBase64) downloadBase64(base + '.bin', compileRes.binBase64, 'application/octet-stream');
  };

  const flashFirmware = async () => {
    if (!doc) return;
    setFlashStatus('Compiling…');
    try {
      let res = compileRes;
      if (!res?.success || !res.hexBase64) {
        res = await compile(doc);
        setCompileRes(res);
      }
      if (!res.success) {
        setFlashStatus('Compile failed — fix the errors first.');
        return;
      }
      if (!res.hexBase64) {
        setFlashStatus(
          res.uf2Base64
            ? 'Pico firmware compiled — download the .uf2 and drag it onto the RPI-RP2 USB drive (hold BOOTSEL while plugging in).'
            : 'This board uses a binary image — download it and flash with the board toolchain (esptool / UF2).',
        );
        return;
      }
      const hexText = atob(res.hexBase64);
      const result = await flashHexViaWebSerial(hexText, (p) => setFlashStatus(`Flashing page ${p.pagesWritten}/${p.pagesTotal}…`));
      setFlashStatus(`✓ Flashed ${result.pagesWritten} pages (${result.bytesWritten} bytes)${result.signature ? ` · signature ${result.signature}` : ''}`);
    } catch (e) {
      setFlashStatus(`Flash failed: ${(e as Error).message}`);
    }
  };



  const syncSourcingAction = async () => {
    setSourcingBusy(true);
    setSourcingMsg('Contacting Robocraze and Zbotic…');
    try {
      const res = await syncSourcing();
      const parts = res.status.map((s) => `${s.vendor}: ${s.ok ? `${s.matched} matched` : `unavailable (${s.error})`}`).join(' · ');
      setSourcingMsg(res.applied ? `Updated ${res.partsWithOffers} parts · ${parts}` : `No live prices fetched — ${parts}. Using curated prices.`);
      if (doc) {
        const r = await getBom(doc);
        if (r.ok) {
          setBom(r.data);
          setPricing(r.pricing ?? null);
        }
      }
    } catch (e) {
      setSourcingMsg(`Sync failed: ${(e as Error).message}`);
    } finally {
      setSourcingBusy(false);
    }
  };

  const runCadAction = async () => {
    if (!doc) return;
    setCadBusy(true);
    setError(null);
    try {
      const options: Record<string, number> = cadKind === 'enclosure' ? { wallMm: cadWallMm, marginMm: cadMarginMm, clearanceMm: 0.3 } : { thicknessMm: cadThicknessMm, marginMm: cadMarginMm };
      const res = await generateCad(doc, cadKind, options);
      setCadRes(res);
      if (!res.ok) setError(res.error ?? 'CAD generation failed');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCadBusy(false);
    }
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
  const previewing = !!(proposal && previewProposal);
  const sceneDoc = previewing ? proposal!.stagedDoc : doc;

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
            readOnly={readOnly}
          />
          {!readOnly && (
            <select className="tpl-select" value="" onChange={(e) => newFromTemplate(e.target.value)} aria-label="New from template">
              <option value="">＋ New from template…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          {readOnly && <span className="pill">read-only share link</span>}
        </div>
        <div className="topbar-right">
          {!readOnly && (
            <>
              <span className={`pill ${collabStatus === 'online' ? 'ok' : collabStatus === 'offline' ? 'bad' : ''}`} title={peers.map((p) => p.name).join(', ')}>
                {collabStatus === 'online' ? `● ${peers.length} online` : collabStatus === 'offline' ? '○ offline' : collabStatus === 'connecting' ? '… connecting' : '○ solo'}
              </span>
              <button className="btn tiny" onClick={shareProjectAction} disabled={shareBusy}>
                {shareBusy ? '…' : '🔗 Share'}
              </button>
              <button className="btn tiny" onClick={openClassroom}>
                🏫 Classroom
              </button>
            </>
          )}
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

      <div className={`layout ${readOnly ? 'readonly' : ''}`}>
        {/* ── Catalog ─────────────────────────────────────────────────────── */}
        {!readOnly && (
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
        )}

        {/* ── 3D Canvas ───────────────────────────────────────────────────── */}
        <main className="canvas-area">
          <div className="canvas-wrap">
            <Scene3D
              doc={sceneDoc}
              catalog={catalog}
              selectedId={previewing ? null : selectedId}
              onSelect={(id) => {
                if (!previewing) setSelectedId(id);
              }}
              pendingPin={previewing || readOnly ? null : pendingPin}
              onPinClick={(ref) => {
                if (!previewing && !readOnly) handlePinAction(ref);
              }}
              ghost={previewing}
              previewStlBase64={!previewing && showCadPreview && cadRes?.ok ? cadRes.stlBase64 : null}
            />
            <div className="canvas-hint">click a part to select · click pins to wire · drag to orbit · scroll to zoom</div>
            {pendingPin && !previewing && (
              <div className="pending-banner">
                Wiring from <b>{pendingPin.componentId}.{pendingPin.pinId}</b> — click another pin in 3D or its <b>Connect</b> button (Esc to cancel)
              </div>
            )}
            {previewing && (
              <div className="pending-banner ghost-banner">
                👻 Previewing AI proposal — staged changes shown in green, not applied yet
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
                  {!readOnly && (
                    <button className="btn danger small-btn" onClick={deleteSelected}>
                      Delete
                    </button>
                  )}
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
                        disabled={readOnly}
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
                        {!readOnly && (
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
                        )}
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
            <button className={tab === 'cad' ? 'active' : ''} onClick={() => setTab('cad')}>
              CAD
            </button>
            {!readOnly && (
              <button className={tab === 'agent' ? 'active' : ''} onClick={() => setTab('agent')}>
                ✨ AI
              </button>
            )}
          </div>

          <div className="tab-body">
            {readOnly && comments.length > 0 && (
              <div className="shared-comments">
                <div className="proposal-section-title">Teacher comments</div>
                {comments.map((c) => (
                  <div key={c.id} className="comment-row">
                    <b>{c.author}</b>: {c.text}
                  </div>
                ))}
              </div>
            )}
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
                  readOnly={readOnly}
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
                  <button
                    className="btn"
                    onClick={downloadHex}
                    disabled={!compileRes?.success || !(compileRes?.hexBase64 || compileRes?.uf2Base64 || compileRes?.binBase64)}
                    title="Download the compiled firmware image"
                  >
                    ⬇ {compileRes?.uf2Base64 ? 'UF2' : compileRes?.hexBase64 ? 'HEX' : 'BIN'}
                  </button>
                  <button className="btn" onClick={flashFirmware} disabled={!!busy} title="Flash over USB using WebSerial (Chrome/Edge desktop)">
                    ⚡ Flash via USB
                  </button>
                  {!readOnly && (
                    <button className="btn" onClick={addTelemetryToFirmware} title="Add the @B: telemetry helper to the sketch for HIL bench debugging">
                      ＋ HIL telemetry
                    </button>
                  )}
                  {compileRes && (
                    <span className={`compile-status ${compileRes.success ? 'ok-text' : 'bad-text'}`}>
                      {compileRes.success ? `✓ ${compileRes.sizeBytes ?? '?'} bytes · ${compileRes.durationMs} ms${compileRes.cached ? ' (cached)' : ''}` : '✗ compile failed'}
                    </span>
                  )}
                </div>
                {flashStatus && <div className="flash-status">{flashStatus}</div>}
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
                <div className="sim-section-title">HIL bench (real board over USB)</div>
                <div className="fw-actions">
                  <button className="btn small-btn" onClick={hilConnectAction}>
                    {hilConnRef.current ? 'Disconnect HIL' : '🔌 Connect real board'}
                  </button>
                  <span className="muted small">serial: {hilStatus}</span>
                </div>
                {hilFrame && (
                  <pre className="serial small-pre">{JSON.stringify(hilFrame, null, 2)}</pre>
                )}
              </div>
            )}

            {tab === 'bom' && (
              <div className="bom">
                {!bom ? (
                  <div className="empty">Loading BOM…</div>
                ) : (
                  <>
                    <div className="bom-actions">
                      <button className="btn primary small-btn" onClick={downloadGuideFile} disabled={guideBusy}>
                        {guideBusy ? 'Preparing…' : '⬇ Build guide + CSV files'}
                      </button>
                      <button className="btn small-btn" onClick={syncSourcingAction} disabled={sourcingBusy}>
                        {sourcingBusy ? 'Syncing…' : '↻ Sync vendor prices'}
                      </button>
                    </div>
                    {pricing && (
                      <div className="muted small sourcing-note">
                        {pricing.source === 'live-snapshot'
                          ? `Live vendor snapshot · ${pricing.fetchedAt ? new Date(pricing.fetchedAt).toLocaleString() : ''}`
                          : 'Curated INR catalog prices (click Sync to fetch live vendor prices)'}
                      </div>
                    )}
                    {sourcingMsg && <div className="sourcing-note">{sourcingMsg}</div>}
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

            {tab === 'cad' && (
              <div className="cad">
                <div className="sim-controls">
                  <label>
                    Part{' '}
                    <select value={cadKind} onChange={(e) => setCadKind(e.target.value as 'enclosure' | 'plate')}>
                      <option value="enclosure">Enclosure + lid</option>
                      <option value="plate">Mounting plate</option>
                    </select>
                  </label>
                  <button className="btn primary" onClick={runCadAction} disabled={cadBusy || !!busy}>
                    {cadBusy ? 'Generating…' : '⚙ Generate'}
                  </button>
                </div>
                <div className="xyz-row">
                  {cadKind === 'enclosure' ? (
                    <label>
                      Wall mm
                      <input type="number" step={0.4} min={0.8} value={cadWallMm} onChange={(e) => setCadWallMm(Number(e.target.value))} />
                    </label>
                  ) : (
                    <label>
                      Thick mm
                      <input type="number" step={0.5} min={0.8} value={cadThicknessMm} onChange={(e) => setCadThicknessMm(Number(e.target.value))} />
                    </label>
                  )}
                  <label>
                    Margin mm
                    <input type="number" step={1} min={2} value={cadMarginMm} onChange={(e) => setCadMarginMm(Number(e.target.value))} />
                  </label>
                </div>
                <label className="preview-toggle">
                  <input type="checkbox" checked={showCadPreview} onChange={(e) => setShowCadPreview(e.target.checked)} /> Preview part in 3D
                </label>
                {cadRes?.ok && (
                  <>
                    <div className="cad-stats">
                      <span className={`pill ${cadRes.dfm.watertight && cadRes.dfm.isVolume ? 'ok' : 'bad'}`}>{cadRes.dfm.watertight && cadRes.dfm.isVolume ? 'watertight' : 'mesh problem'}</span>
                      <span className="pill">{cadRes.dfm.bodies} bodies</span>
                      <span className="pill">{cadRes.dfm.triangles} tris</span>
                      <span className="pill">overhang {cadRes.dfm.overhangAreaPct}%</span>
                      <span className="pill">wall {cadRes.dfm.minWallMm} mm</span>
                      <span className="pill">{cadRes.dfm.bboxMm.map((n: number) => Math.round(n)).join('×')} mm</span>
                    </div>
                    <div className="fw-actions">
                      <button className="btn small-btn" onClick={() => downloadBase64(`${doc.meta.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${cadKind}.stl`, cadRes.stlBase64, 'model/stl')}>
                        ⬇ STL
                      </button>
                      <button className="btn small-btn" onClick={() => downloadBase64(`${doc.meta.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${cadKind}.step`, cadRes.stepBase64, 'model/step')}>
                        ⬇ STEP
                      </button>
                    </div>
                    {cadRes.diagnostics.length === 0 && <div className="all-clear"><div className="check-mark">✓</div><div><b>DFM checks pass</b><div className="muted small">Ready to slice and print.</div></div></div>}
                    {cadRes.diagnostics.map((d: any, i: number) => (
                      <div key={i} className={`diag ${d.severity}`}>
                        <div className="diag-head"><span className={`sev ${d.severity}`}>{d.severity}</span><span className="diag-code">{d.code}</span></div>
                        <div className="diag-title">{d.title}</div>
                        <div className="diag-msg">{d.message}</div>
                        {d.why && <div className="diag-why">{d.why}</div>}
                      </div>
                    ))}
                  </>
                )}
                {!cadRes && !cadBusy && <div className="empty">Generate a parametric enclosure (with lid, screw bosses and USB cutout) or a mounting plate with holes matched to your component mount frames. Outputs: STL + STEP, validated with build123d + trimesh.</div>}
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
                    <label className="preview-toggle">
                      <input type="checkbox" checked={previewProposal} onChange={(e) => setPreviewProposal(e.target.checked)} /> Preview proposal in 3D
                    </label>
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

      {shareLink && (
        <div className="modal-backdrop" onClick={() => setShareLink(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <b>Read-only share link</b>
              <button className="btn tiny" onClick={() => setShareLink(null)}>✕</button>
            </div>
            <p className="muted small">Anyone with this link can view the 3D scene, checks, firmware and BOM in read-only mode.</p>
            <div className="share-row">
              <input readOnly value={shareLink} onFocus={(e) => e.target.select()} />
              <button
                className="btn primary small-btn"
                onClick={() => {
                  navigator.clipboard?.writeText(shareLink).catch(() => {});
                }}
              >
                Copy
              </button>
              <a className="btn small-btn" href={shareLink} target="_blank" rel="noreferrer">
                Open ↗
              </a>
            </div>
          </div>
        </div>
      )}

      {showClassroom && (
        <div className="modal-backdrop" onClick={() => setShowClassroom(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <b>🏫 Classroom</b>
              <button className="btn tiny" onClick={() => setShowClassroom(false)}>✕</button>
            </div>
            {classroomError && <div className="diag error">{classroomError}</div>}
            {!classroom ? (
              <div className="empty">Loading classroom…</div>
            ) : (
              <>
                <div className="proposal-section-title">Assignments</div>
                <div className="assignment-grid">
                  {classroom.assignments.map((a) => (
                    <div key={a.id} className="assignment-card">
                      <div className="assignment-title">{a.title}</div>
                      <div className="muted small">Due {a.dueDate}</div>
                      <p className="small">{a.description}</p>
                      <button
                        className="btn tiny primary"
                        onClick={() => {
                          setShowClassroom(false);
                          newFromTemplate(a.templateId);
                        }}
                      >
                        Start from template
                      </button>
                    </div>
                  ))}
                </div>
                <div className="proposal-section-title">Student projects</div>
                <table className="bom-table classroom-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Parts</th>
                      <th>Checks</th>
                      <th>Comments</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {classroom.projects.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div>{p.name}</div>
                          <div className="muted small">{new Date(p.updatedAt).toLocaleString()}</div>
                        </td>
                        <td>{p.components}</td>
                        <td>
                          <span className={p.errors > 0 ? 'bad-text' : 'ok-text'}>{p.errors} err</span> · <span className={p.warnings > 0 ? 'warn-text' : 'ok-text'}>{p.warnings} warn</span>
                        </td>
                        <td>{p.comments}</td>
                        <td className="classroom-actions">
                          <button className="btn tiny" onClick={() => openProjectFromClassroom(p.id)}>
                            Open
                          </button>
                          <button className="btn tiny" onClick={() => loadComments(p.id)}>
                            💬
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {commentsFor && (
                  <div className="comments-panel">
                    <div className="proposal-section-title">Comments · {classroom.projects.find((p) => p.id === commentsFor)?.name}</div>
                    {comments.length === 0 && <div className="muted small">No comments yet.</div>}
                    {comments.map((c) => (
                      <div key={c.id} className="comment-row">
                        <b>{c.author}</b> <span className="muted small">{new Date(c.createdAt).toLocaleString()}</span>
                        <div>{c.text}</div>
                      </div>
                    ))}
                    <div className="comment-form">
                      <input placeholder="Your name" value={commentAuthor} onChange={(e) => setCommentAuthor(e.target.value)} style={{ width: 110 }} />
                      <input placeholder="Leave feedback for the student…" value={commentText} onChange={(e) => setCommentText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitComment()} />
                      <button className="btn primary tiny" onClick={submitComment} disabled={!commentText.trim()}>
                        Post
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
