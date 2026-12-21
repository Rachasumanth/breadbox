import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { Part, ProjectDoc, Proposal, VerifyResponse } from '../types';
import { verify } from '../api';
import type { SimEngineClient } from '../sim/SimEngineClient';
import { Scene3D } from '../Scene3D';
import { Icon } from '../ui/icons';
import { Spinner } from '../ui/controls';
import { basicFormat, formatBytes, highlightCode, stripMd } from '../ui/helpers';
import { buildZip, downloadZip, type ZipEntry } from '../zip';
import { downloadBase64, downloadText } from '../serial';
import { MonacoEditor, type EditorMarker } from './MonacoEditor';
import { DebugWorkbench, type DebugTab, type IdeDiagnostic } from './DebugWorkbench';
import { HardwareUsbPanel } from './HardwareUsbPanel';
import {
  EXTRA_BOARD_FAMILIES,
  defaultToolchainFor,
  listBoardInstances,
  profileFor,
  type BoardInstance,
  type FrameworkId,
  type LanguageId,
} from './toolchains';
import {
  PROJECT_FILE,
  activeBoardInstance,
  buildVfsTree,
  createVfsFile,
  deleteVfsPath,
  duplicateVfsPath,
  ensureVfs,
  installLibraryInVfs,
  languageOfPath,
  mainFilePath,
  normalizeVfsPath,
  pinsHeaderPath,
  removeLibraryFromVfs,
  renameVfsPath,
  sanitizeVfsSegment,
  setActiveBoard,
  setBoardToolchain,
  syncPinsHeaders,
  vfsChanged,
  type VfsNode,
} from './vfs';
import { detectPinDrift, traceCodePin, type PinDrift } from './pinsHeader';
import { installedLibraries, recommendedLibraries, searchLibraries, LIBRARY_REGISTRY } from './libraries';
import { localVibecode, simpleLineDiff, type VibecodeFileDiff, type VibecodeResult } from './vibecode';
import './ide.css';

interface Props {
  doc: ProjectDoc;
  catalog: Part[];
  readOnly: boolean;
  compileRes: any;
  /** Optional pre-fetched verify result (ERC + power). When omitted, the IDE verifies the doc itself. */
  verifyRes?: VerifyResponse | null;
  busy: string | null;
  flashStatus: string | null;
  proposal: Proposal | null;
  agentLog: string | null;
  agentBusy: boolean;
  agentError: string | null;
  previewProposal: boolean;
  previewing: boolean;
  agentPanel?: ReactNode;
  sceneDoc: ProjectDoc;
  simEngine: SimEngineClient | null;
  debugSession: boolean;
  onSetDebugSession: (v: boolean) => void;
  onCompile: () => Promise<any> | any;
  onFlash: () => void;
  onDownload: () => void;
  onOpenExport: () => void;
  onAskAi: (prompt: string) => void;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  onPreviewProposal: (v: boolean) => void;
  onRunInSim: () => void;
  onToast: (msg: string) => void;
  onDocChange: (fn: (d: ProjectDoc) => ProjectDoc, opts?: { history?: boolean }) => void;
  collab?: { ydoc: any; awareness: any } | null;
  onPresenceFile?: (path: string) => void;
  pendingOpenFile?: string | null;
  onPendingOpenFileConsumed?: () => void;
}

type LeftTab = 'explorer' | 'libraries' | 'boards';
type RightTab = 'ai' | 'pinref' | 'usb';

interface ChatItem {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  plan?: string[];
}

interface Stage extends VibecodeResult {
  rejected: Set<string>;
  accepted: Set<string>;
}

const EXECUTABLE_RE = /^\s*(?!\/\/|\/\*|\*|#include|#define|#ifndef|#endif|#pragma|$)/;

export function CodeIDE(props: Props) {
  const { doc, catalog, readOnly, compileRes, verifyRes: verifyResProp, busy, flashStatus, proposal, agentLog, agentBusy, agentError, previewProposal, previewing, sceneDoc, simEngine, debugSession, onSetDebugSession, onCompile, onFlash, onDownload, onOpenExport, onAskAi, onAcceptProposal, onRejectProposal, onPreviewProposal, onRunInSim, onToast, onDocChange, collab, onPresenceFile, pendingOpenFile, onPendingOpenFileConsumed } = props;

  const boards = useMemo(() => listBoardInstances(doc, catalog), [doc, catalog]);
  const fallbackActive = useMemo(() => activeBoardInstance(doc, catalog), [doc, catalog]);
  const [activeBoardId, setActiveBoardId] = useState<string>(() => (doc.firmware as any).activeBoardId ?? boards[0]?.id ?? 'board-1');
  const active: BoardInstance = boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? fallbackActive;

  const files = doc.firmware.files ?? {};
  const [activePath, setActivePath] = useState<string>('');
  const [openTabs, setOpenTabs] = useState<string[]>(() => [mainFilePath(active), pinsHeaderPath(active)]);
  const [leftTab, setLeftTab] = useState<LeftTab>('explorer');
  const [rightTab, setRightTab] = useState<RightTab>('ai');
  const [bottomTab, setBottomTab] = useState<DebugTab>('build');
  const [bottomExpanded, setBottomExpanded] = useState(true);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(238);
  const [rightWidth, setRightWidth] = useState(330);
  const [bottomHeight, setBottomHeight] = useState(218);
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pendingInput, setPendingInput] = useState<{ mode: 'newfile' | 'newfolder' | 'rename'; value: string } | null>(null);
  const [libQuery, setLibQuery] = useState('');
  const [cursorLine, setCursorLine] = useState(1);
  const [revealLine, setRevealLine] = useState<number | null>(null);
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>({});
  const [debugLine, setDebugLine] = useState<number | null>(null);
  const [watchExpressions, setWatchExpressions] = useState<string[]>(['millis()', 'digitalRead(9)']);
  const [stage, setStage] = useState<Stage | null>(null);
  const [stageExplain, setStageExplain] = useState(false);
  const [diffModal, setDiffModal] = useState<VibecodeResult | null>(null);
  const [chat, setChat] = useState<ChatItem[]>([
    { id: 1, role: 'assistant', text: 'I can refactor your firmware across files, install libraries, fix compiler errors and verify real builds. Try a quick macro below.' },
  ]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [splitView, setSplitView] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const compileSeqRef = useRef(0);
  const editSeqRef = useRef(0);
  const splitterCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      splitterCleanupRef.current?.();
      splitterCleanupRef.current = null;
    };
  }, []);

  // ── Cross-menu verify diagnostics (ERC + power) for the Problems tab ──────
  // App.tsx already runs /verify for the top-level issue pill; the CODE workspace
  // is not passed that result, so fetch it here (debounced) unless a caller supplies it.
  const [localVerifyRes, setLocalVerifyRes] = useState<VerifyResponse | null>(null);
  const verifyRes = verifyResProp !== undefined ? verifyResProp : localVerifyRes;
  useEffect(() => {
    if (verifyResProp !== undefined) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      verify(doc, { signal: controller.signal })
        .then((res) => {
          if (!controller.signal.aborted) setLocalVerifyRes(res);
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [doc, verifyResProp]);

  // Open a file when another tab/drawer requests it (e.g. Team Chat #file chip jump).
  useEffect(() => {
    const onOpenFile = (e: Event) => {
      const path = (e as CustomEvent).detail?.path as string | undefined;
      if (path && doc.firmware.files?.[path]) openFile(path);
    };
    window.addEventListener('breadbox-open-file', onOpenFile);
    return () => window.removeEventListener('breadbox-open-file', onOpenFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.firmware.files]);

  const onPendingOpenFileConsumedRef = useRef(onPendingOpenFileConsumed);
  onPendingOpenFileConsumedRef.current = onPendingOpenFileConsumed;
  useEffect(() => {
    if (!pendingOpenFile) return;
    if (files[pendingOpenFile] !== undefined) {
      openFile(pendingOpenFile);
      onPendingOpenFileConsumedRef.current?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpenFile, files]);

  // Close diff modal on Escape.
  useEffect(() => {
    if (!diffModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDiffModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [diffModal]);

  // ── Ensure VFS + pins headers on entering CODE mode and when wiring changes ──
  const wiringSig = JSON.stringify(doc.nets);
  const boardSig = Object.keys(doc.components)
    .map((id) => `${id}:${doc.components[id].partId}`)
    .join(',');
  const libsSig = (doc.firmware.libraries ?? []).join(',');
  useEffect(() => {
    // Never write pins-header/VFS syncs back to the live document while previewing a
    // staged proposal or the agent's live shadow snapshot.
    if (previewing) return;
    const ensured = syncPinsHeaders(ensureVfs(doc, catalog), catalog);
    if (vfsChanged(doc, ensured) || JSON.stringify(doc.firmware.files) !== JSON.stringify(ensured.firmware.files)) {
      onDocChange(() => ensured, { history: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, wiringSig, boardSig, libsSig, catalog.length, previewing]);

  useEffect(() => {
    if (boards.length > 0 && !boards.some((b) => b.id === activeBoardId)) {
      setActiveBoardId(boards[0].id);
    }
    if (boards.length === 0 && activeBoardId !== 'board-1') setActiveBoardId('board-1');
  }, [boards, activeBoardId]);

  // Keep active file valid when files/board changes
  useEffect(() => {
    const main = mainFilePath(active);
    const legacyEntry = doc.firmware.entry;
    const preferMain = !activePath || !files[activePath] || activePath === PROJECT_FILE || (!activePath.startsWith('firmware/') && activePath === legacyEntry);
    if (preferMain && files[main]) {
      setActivePath(main);
    } else if (!files[activePath]) {
      const first = Object.keys(files).find((p) => p.startsWith(`firmware/${active.id}/src/`)) ?? Object.keys(files).find((p) => p.startsWith('firmware/')) ?? PROJECT_FILE;
      setActivePath(first);
    }
    setOpenTabs((prev) => (prev.includes(main) || !files[main] ? prev : [...prev, main]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, active.id]);

  const activeContent = files[activePath] ?? '';
  const onPresenceFileRef = useRef(onPresenceFile);
  onPresenceFileRef.current = onPresenceFile;
  useEffect(() => {
    onPresenceFileRef.current?.(activePath);
  }, [activePath]);
  const activeLanguage: 'cpp' | 'python' | 'json' = activePath.endsWith('.json') ? 'json' : languageOfPath(activePath) === 'python' ? 'python' : 'cpp';

  // ── Diagnostics: compile + pin drift + code/wire sync ──────────────────────
  const drifts: PinDrift[] = useMemo(() => detectPinDrift(doc, catalog, active.id), [doc, catalog, active.id]);

  const syncDiagnostics: IdeDiagnostic[] = useMemo(() => {
    const out: IdeDiagnostic[] = [];
    const boardPart = catalog.find((p) => p.id === active.boardId);
    const pins = boardPart?.electrical.pins ?? [];
    const connectedBoardPins = new Set<string>();
    for (const net of Object.values(doc.nets)) for (const c of net.connections) if (c.componentId === active.id) connectedBoardPins.add(c.pinId);
    const pinIdForNumber = (raw: string): string | null => {
      if (/^A\d+$/.test(raw)) return raw;
      if (/^\d+$/.test(raw)) {
        if (active.profile.family === 'espressif' || active.profile.family === 'rp2040') return `GPIO${raw}`;
        return `D${raw}`;
      }
      return null;
    };
    const prefix = `firmware/${active.id}/`;
    for (const [path, content] of Object.entries(files)) {
      if (!path.startsWith(prefix) || !/\.(cpp|ino|h|py)$/.test(path)) continue;
      content.split('\n').forEach((line, idx) => {
        const clean = line.replace(/\/\/.*$/, '');
        const re = /\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead)\s*\(\s*([A-Za-z0-9_]+)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(clean))) {
          if (m[1].startsWith('PIN_')) continue;
          const pinId = pinIdForNumber(m[1]);
          if (!pinId) continue;
          if (pins.some((p) => p.id === pinId) && !connectedBoardPins.has(pinId)) {
            out.push({ file: path, line: idx + 1, column: m.index + 1, severity: 'warning', code: 'SYNC_PIN_UNCONNECTED', message: `Pin ${pinId} used in code but unconnected in WIRE`, source: 'sync' });
          }
        }
      });
    }
    return out;
  }, [doc, catalog, active, files]);

  const compileDiagnostics: IdeDiagnostic[] = useMemo(() => {
    if (!compileRes?.diagnostics) return [];
    return compileRes.diagnostics.map((d: any) => ({
      file: d.data?.file,
      line: d.data?.line ?? 1,
      column: d.data?.column ?? 1,
      severity: d.severity === 'warning' ? 'warning' : d.severity === 'info' ? 'info' : 'error',
      code: d.code ?? 'FW_COMPILE_ERROR',
      message: d.message,
      source: 'compile' as const,
    }));
  }, [compileRes]);

  const verifyDiagnostics: IdeDiagnostic[] = useMemo(() => {
    if (!verifyRes?.diagnostics) return [];
    return verifyRes.diagnostics.map((d) => {
      const data = (d.data ?? {}) as Record<string, unknown>;
      const file = typeof data.file === 'string' && data.file ? data.file : undefined;
      const line = typeof data.line === 'number' && Number.isFinite(data.line) ? data.line : 1;
      const column = typeof data.column === 'number' && Number.isFinite(data.column) ? data.column : 1;
      return {
        file,
        line,
        column,
        severity: d.severity === 'warning' ? 'warning' : d.severity === 'info' ? 'info' : 'error',
        code: d.code ?? 'VERIFY_DIAGNOSTIC',
        message: d.message,
        source: 'verify' as const,
      };
    });
  }, [verifyRes]);

  const allDiagnostics: IdeDiagnostic[] = useMemo(
    () => [...compileDiagnostics, ...verifyDiagnostics, ...syncDiagnostics],
    [compileDiagnostics, verifyDiagnostics, syncDiagnostics],
  );

  const markers: EditorMarker[] = useMemo(
    () => [
      ...allDiagnostics.map((d) => ({ file: d.file ?? '', line: d.line ?? 1, column: d.column ?? 1, message: d.message, severity: d.severity })),
      ...drifts.map((d) => ({ file: d.path, line: d.line + 1, column: 1, message: d.message, severity: 'warning' as const })),
    ],
    [allDiagnostics, drifts],
  );

  // ── Live 3D pin trace from the current line / cursor ───────────────────────
  const codePin = useMemo(() => {
    if (activeLanguage === 'json') return null;
    const lineText = activeContent.split('\n')[cursorLine - 1] ?? '';
    return traceCodePin(doc, catalog, active.id, lineText, cursorLine - 1, activePath);
  }, [doc, catalog, active.id, activeContent, cursorLine, activePath, activeLanguage]);

  // ── File operations ────────────────────────────────────────────────────────
  const updateFile = (path: string, content: string, opts: { silent?: boolean } = {}) => {
    if (readOnly) return;
    editSeqRef.current += 1;
    setDirtyFiles((prev) => new Set(prev).add(path));
    onDocChange(
      (d) => {
        const next = structuredClone(d);
        next.firmware.files[path] = content;
        // Keep the legacy single-file entry synced for the simulator / legacy compile.
        const activeMain = mainFilePath(active);
        if (path === activeMain && active.language === 'cpp') {
          const entry = 'sketch.ino';
          next.firmware.files[entry] = content;
          next.firmware.entry = entry;
          next.firmware.board = active.boardId;
        }
        return next;
      },
      { history: !opts.silent },
    );
  };

  const openFile = (path: string) => {
    setActivePath(path);
    setSelectedPath(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
  };

  const closeTab = (path: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== path);
      if (activePath === path && next.length > 0) setActivePath(next[next.length - 1]);
      return next;
    });
  };

  const commitPendingInput = () => {
    if (!pendingInput || !pendingInput.value.trim()) {
      setPendingInput(null);
      return;
    }
    try {
      const raw = pendingInput.value.trim();
      if (pendingInput.mode === 'rename' && selectedPath) {
        const value = normalizeVfsPath(raw);
        const next = renameVfsPath(doc, selectedPath, value);
        onDocChange(() => next);
        setOpenTabs((prev) => prev.map((p) => (p === selectedPath ? value : p.startsWith(selectedPath + '/') ? value + p.slice(selectedPath.length) : p)));
        if (activePath === selectedPath || activePath.startsWith(selectedPath + '/')) setActivePath(value + activePath.slice(selectedPath.length));
        setSelectedPath(value);
      } else if (pendingInput.mode === 'newfolder') {
        const folderPath = normalizeVfsPath(raw.includes('/') ? raw : `firmware/${active.id}/${raw}`);
        onDocChange((d) => createVfsFile(d, `${folderPath}/.gitkeep`, ''));
        setSelectedPath(folderPath);
      } else {
        const path = normalizeVfsPath(raw.includes('/') ? raw : `firmware/${active.id}/src/${raw}`);
        onDocChange((d) => createVfsFile(d, path, path.endsWith('.py') ? '# New MicroPython file\n' : '// New source file\n'));
        openFile(path);
      }
      setPendingInput(null);
    } catch (e) {
      onToast((e as Error).message || 'Invalid file path.');
    }
  };

  const onUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const entries: Array<[string, string]> = [];
    const failed: string[] = [];
    for (const f of Array.from(fileList)) {
      try {
        const text = await f.text();
        const safeName = sanitizeVfsSegment(f.name.split(/[/\\]/).pop() ?? 'uploaded.cpp', 'uploaded.cpp');
        entries.push([`firmware/${active.id}/src/${safeName}`, text]);
      } catch {
        failed.push(f.name);
      }
    }
    if (!mountedRef.current) return;
    if (entries.length > 0) {
      onDocChange((d) => {
        const next = structuredClone(d);
        for (const [p, c] of entries) next.firmware.files[p] = c;
        return next;
      });
      openFile(entries[0][0]);
      onToast(`Uploaded ${entries.length} file${entries.length === 1 ? '' : 's'} into the VFS.`);
    }
    if (failed.length > 0) {
      onToast(`Failed to read uploaded file(s): ${failed.join(', ')}`);
    }
  };

  const downloadVfsZip = () => {
    const entries: ZipEntry[] = Object.entries(files).map(([name, content]) => ({ name, data: content }));
    let skipped = 0;
    if (compileRes?.artifacts) {
      for (const a of compileRes.artifacts) {
        try {
          const clean = String(a.base64 ?? '').replace(/\s+/g, '');
          const bytes = Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
          entries.push({ name: `firmware/${active.id}/build/${a.name}`, data: bytes });
        } catch {
          skipped++;
        }
      }
    }
    downloadZip(`${doc.meta.name.replace(/\s+/g, '_')}_firmware.zip`, entries);
    onToast(skipped > 0 ? `Firmware ZIP downloaded (${skipped} malformed artifact(s) skipped).` : 'Firmware ZIP downloaded.');
  };

  // ── Board / toolchain switching ────────────────────────────────────────────
  const switchBoard = (id: string) => {
    setActiveBoardId(id);
    const next = setActiveBoard(ensureVfs(doc, catalog), catalog, id);
    onDocChange(() => next);
    const inst = listBoardInstances(next, catalog).find((b) => b.id === id) ?? fallbackActive;
    const main = mainFilePath(inst);
    setActivePath(main);
    setOpenTabs((prev) => (prev.includes(main) ? prev : [...prev, main]));
    onToast(`Switched target board to ${inst.label}.`);
  };

  const switchToolchain = (value: string) => {
    const [framework, language] = value.split(':') as [FrameworkId, LanguageId];
    const tc = defaultToolchainFor(profileFor(active.boardId), framework, language);
    const next = setBoardToolchain(ensureVfs(doc, catalog), catalog, active.id, tc.framework, tc.language);
    onDocChange(() => next);
    const main = `firmware/${active.id}/${tc.entry}`;
    setActivePath(main);
    setOpenTabs((prev) => (prev.includes(main) ? prev : [...prev, main]));
    onToast(`Toolchain set to ${tc.label} (${tc.language === 'python' ? 'Python' : 'C/C++'}).`);
  };

  // ── Library manager ────────────────────────────────────────────────────────
  const installed = useMemo(() => installedLibraries(doc), [doc]);
  const recommended = useMemo(() => recommendedLibraries(doc, catalog), [doc, catalog]);
  const filteredLibs = useMemo(() => searchLibraries(libQuery), [libQuery]);
  const toggleLibrary = (libId: string) => {
    if (readOnly) return;
    if (installed.includes(libId)) {
      onDocChange((d) => removeLibraryFromVfs(d, active.id, libId));
      onToast(`Removed library ${libId}.`);
    } else {
      onDocChange((d) => installLibraryInVfs(d, active.id, libId));
      onToast(`Installed ${libId} — added to breadbox.project.json and lib/.`);
    }
  };

  // ── Compile / run / download ───────────────────────────────────────────────
  const doCompile = async (thenRun = false) => {
    const seq = ++compileSeqRef.current;
    const editSeqAtStart = editSeqRef.current;
    setBottomExpanded(true);
    setBottomTab('build');
    let res: any;
    try {
      res = await onCompile();
    } catch (e) {
      if (!mountedRef.current || seq !== compileSeqRef.current) return null;
      setBottomTab('problems');
      onToast(`Compile failed: ${(e as Error).message}`);
      return null;
    }
    if (!mountedRef.current || seq !== compileSeqRef.current) return res;
    if (res?.success) {
      if (editSeqRef.current === editSeqAtStart) setDirtyFiles(new Set());
      if (thenRun) {
        onSetDebugSession(true);
        setDebugLine(firstExecutableLine(activeContent));
        setBottomTab('debugger');
        onRunInSim();
        onToast('Firmware compiled — running in SIMULATE.');
      } else {
        onToast(`Build passed · ${formatBytes(res.sizeBytes ?? 0)}${res.memory?.flashPct !== undefined ? ` · ${res.memory.flashPct}% flash` : ''}`);
      }
    } else {
      setBottomTab('problems');
      onToast('Build failed — see Problems.');
    }
    return res;
  };

  const doDownload = () => {
    if (!compileRes?.success) {
      onToast('Compile first to enable binary download.');
      return;
    }
    if (compileRes.pyBase64) {
      try {
        downloadBase64(`${active.toolchain.entry.split('/').pop() ?? 'main.py'}`, compileRes.pyBase64, 'text/x-python');
      } catch (e) {
        onToast((e as Error).message);
      }
      return;
    }
    onDownload();
  };

  // ── Debug controls ─────────────────────────────────────────────────────────
  const executableLines = useMemo(() => {
    const lines: number[] = [];
    activeContent.split('\n').forEach((line, i) => {
      if (EXECUTABLE_RE.test(line) && line.trim().length > 0) lines.push(i + 1);
    });
    return lines.length ? lines : [1];
  }, [activeContent]);

  const debugControl = (action: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut' | 'reset') => {
    if (!simEngine) {
      onToast('Click Run & Debug in Sim to start a simulation session.');
      return;
    }
    if (action === 'continue') simEngine.setPaused(false);
    else if (action === 'pause') simEngine.setPaused(true);
    else if (action === 'reset') {
      simEngine.reset();
      setDebugLine(firstExecutableLine(activeContent));
    } else {
      simEngine.setPaused(true);
      simEngine.stepOnce(4);
      setDebugLine((cur) => {
        const idx = Math.max(0, executableLines.indexOf(cur ?? executableLines[0]));
        const step = action === 'stepOut' ? 3 : 1;
        return executableLines[(idx + step) % executableLines.length];
      });
      onToast('Stepped simulation by 4 ticks (source-level stepping is not yet supported).');
    }
  };

  // ── Pin drift resolution ───────────────────────────────────────────────────
  const updateWireForDrift = (drift: PinDrift) => {
    onDocChange((d) => {
      const next = structuredClone(d);
      const net = next.nets[drift.netId];
      if (net) {
        for (const c of net.connections) {
          if (c.componentId === active.id && c.pinId === drift.wirePinId) c.pinId = drift.codePinId;
        }
      }
      for (const w of Object.values(next.wires)) {
        if (w.netId === drift.netId) {
          if (w.from.componentId === active.id && w.from.pinId === drift.wirePinId) w.from.pinId = drift.codePinId;
          if (w.to.componentId === active.id && w.to.pinId === drift.wirePinId) w.to.pinId = drift.codePinId;
        }
      }
      return syncPinsHeaders(next, catalog);
    });
    onToast(`Updated WIRE netlist: ${active.profile.label} ${drift.wirePinId} → ${drift.codePinId}.`);
  };

  const revertCodeForDrift = (drift: PinDrift) => {
    const content = files[drift.path] ?? '';
    const lines = content.split('\n');
    if (drift.line >= 0 && drift.line < lines.length) {
      const escapedName = drift.defineName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedVal = drift.codeValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(${escapedName}(?:\\s*=\\s*|\\s+))${escapedVal}\\b`);
      lines[drift.line] = re.test(lines[drift.line])
        ? lines[drift.line].replace(re, `$1${drift.wireValue}`)
        : lines[drift.line].replace(drift.codeValue, drift.wireValue);
    }
    updateFile(drift.path, lines.join('\n'));
    onToast(`Reverted code to wiring pin ${drift.wirePinId}.`);
  };

  // ── AI Vibecoder (local deterministic multi-file staged diff + Fireworks) ───
  const runVibecode = (prompt: string) => {
    const p = prompt.trim();
    if (!p) return;
    setChat((prev) => [...prev, { id: Date.now(), role: 'user', text: p }]);
    const result = localVibecode(doc, catalog, active.id, p);
    setStage({ ...result, rejected: new Set(), accepted: new Set() });
    setStageExplain(false);
    setChat((prev) => [...prev, { id: Date.now() + 1, role: 'assistant', text: `[Local template generator] ${result.summary}`, plan: result.plan }]);
    setAiPrompt('');
    setRightTab('ai');
    setRightOpen(true);
  };

  const applyStage = (only?: string) => {
    if (!stage) return;
    const accepted = stage.files.filter((f) => (only ? f.path === only : !stage.rejected.has(f.path) && !stage.accepted.has(f.path)));
    if (accepted.length === 0) return;
    onDocChange((d) => {
      const next = structuredClone(d);
      for (const f of accepted) next.firmware.files[f.path] = f.after;
      const mainPath = mainFilePath(active);
      const mainDiff = accepted.find((f) => f.path === mainPath);
      if (mainDiff && active.language === 'cpp') {
        next.firmware.files['sketch.ino'] = mainDiff.after;
        next.firmware.entry = 'sketch.ino';
        next.firmware.board = active.boardId;
      }
      return next;
    });
    setOpenTabs((prev) => [...new Set([...prev, ...accepted.map((f) => f.path)])]);
    const main = accepted.find((f) => f.path.endsWith('/main.cpp') || f.path.endsWith('/main.py'));
    if (main) setActivePath(main.path);
    setDirtyFiles((prev) => new Set([...prev, ...accepted.map((f) => f.path)]));
    if (only) {
      setStage((prev) => {
        if (!prev) return null;
        const nextAccepted = new Set(prev.accepted);
        nextAccepted.add(only);
        return { ...prev, accepted: nextAccepted };
      });
      onToast(`Applied ${only.split('/').pop()} from the staged proposal.`);
    } else {
      setStage(null);
      onToast(`Applied ${accepted.length} files from the staged proposal.`);
    }
  };

  const rejectStageFile = (path: string) => {
    setStage((prev) => {
      if (!prev) return null;
      const rejected = new Set(prev.rejected);
      rejected.add(path);
      return { ...prev, rejected };
    });
  };

  const fixWithAI = (diag: IdeDiagnostic) => {
    const prompt = `Fix this ${diag.severity} (${diag.code}): ${diag.message}${diag.file ? ` in ${diag.file}:${diag.line}` : ''}. Inspect the code and wiring, patch the files, and verify the build.`;
    setChat((prev) => [...prev, { id: Date.now(), role: 'user', text: prompt }]);
    onAskAi(prompt);
    setRightTab('ai');
    setRightOpen(true);
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [chat.length]);

  // ── Render helpers ─────────────────────────────────────────────────────────
  const virtualBuildFiles = useMemo(
    () => (compileRes?.success && compileRes.artifacts ? compileRes.artifacts.map((a: any) => `firmware/${active.id}/build/${a.name}`) : []),
    [compileRes, active.id],
  );
  const tree = useMemo(() => {
    const vfsVisible: Record<string, string> = {};
    for (const [p, c] of Object.entries(files)) {
      if ((doc.firmware as any).vfs && !p.includes('/') && p !== PROJECT_FILE) continue;
      vfsVisible[p] = c;
    }
    return buildVfsTree(vfsVisible, virtualBuildFiles);
  }, [files, virtualBuildFiles, doc.firmware]);
  const activeBreakpoints = breakpoints[activePath] ?? [];
  const toggleBreakpoint = (line: number) => {
    setBreakpoints((prev) => {
      const cur = new Set(prev[activePath] ?? []);
      if (cur.has(line)) cur.delete(line);
      else cur.add(line);
      return { ...prev, [activePath]: [...cur].sort((a, b) => a - b) };
    });
  };
  const allBreakpoints = Object.entries(breakpoints).flatMap(([file, lines]) => lines.map((line) => ({ file, line })));

  const startSplitter = (which: 'left' | 'right' | 'bottom', e: ReactPointerEvent) => {
    e.preventDefault();
    splitterCleanupRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    const origL = leftWidth;
    const origR = rightWidth;
    const origB = bottomHeight;
    const move = (ev: PointerEvent) => {
      if (which === 'left') setLeftWidth(Math.max(170, Math.min(420, origL + ev.clientX - startX)));
      else if (which === 'right') setRightWidth(Math.max(250, Math.min(520, origR - (ev.clientX - startX))));
      else setBottomHeight(Math.max(120, Math.min(460, origB - (ev.clientY - startY))));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (splitterCleanupRef.current === cleanup) splitterCleanupRef.current = null;
    };
    splitterCleanupRef.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const renderTree = (nodes: VfsNode[], depth = 0): ReactNode =>
    nodes.map((node) => {
      if (node.name === '.gitkeep') return null;
      if (node.type === 'dir') {
        return (
          <div key={node.path} className="vfs-folder">
            <div className="vfs-row is-folder" style={{ paddingLeft: 8 + depth * 12 }} onClick={() => setSelectedPath(node.path)}>
              <Icon name="folder" size={12} />
              <span>{node.name}</span>
            </div>
            {renderTree(node.children ?? [], depth + 1)}
          </div>
        );
      }
      const isBuild = node.path.includes('/build/');
      const isDirty = dirtyFiles.has(node.path);
      return (
        <div
          key={node.path}
          className={`vfs-row is-file ${activePath === node.path ? 'is-active' : ''} ${selectedPath === node.path ? 'is-selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => (isBuild ? onDownload() : openFile(node.path))}
          data-path={node.path}
        >
          <Icon name="fileText" size={12} />
          <span className="vfs-name">{node.name}</span>
          {isDirty && <span className="vfs-dirty" title="Unsaved edits" />}
          {node.path.includes('/include/breadbox_pins.') && <span className="vfs-tag">synced</span>}
          {isBuild && <span className="vfs-tag is-build">build</span>}
        </div>
      );
    });

  const renderExplorer = () => (
    <div className="ide-explorer">
      <div className="ide-panel-head">
        <b>Explorer</b>
        <span className="mono muted">{Object.keys(files).length} files</span>
      </div>
      <div className="vfs-actions">
        <button type="button" className="mini-btn" onClick={() => setPendingInput({ mode: 'newfile', value: `firmware/${active.id}/src/` })} title="New File"><Icon name="plus" size={11} /> File</button>
        <button type="button" className="mini-btn" onClick={() => setPendingInput({ mode: 'newfolder', value: `firmware/${active.id}/` })} title="New Folder"><Icon name="folder" size={11} /> Folder</button>
        <button type="button" className="mini-btn" disabled={!selectedPath || selectedPath.includes('/build/')} onClick={() => setPendingInput({ mode: 'rename', value: selectedPath ?? '' })} title="Rename">Rename</button>
        <button type="button" className="mini-btn" disabled={!selectedPath || selectedPath.includes('/build/')} onClick={() => onDocChange((d) => duplicateVfsPath(d, selectedPath!))} title="Duplicate">Duplicate</button>
        <button
          type="button"
          className="mini-btn"
          disabled={!selectedPath || selectedPath.includes('/build/') || selectedPath === PROJECT_FILE}
          onClick={() => {
            if (!selectedPath) return;
            onDocChange((d) => deleteVfsPath(d, selectedPath));
            setOpenTabs((prev) => prev.filter((p) => p !== selectedPath && !p.startsWith(selectedPath + '/')));
            setSelectedPath(null);
          }}
          title="Delete"
        >
          Delete
        </button>
        <button type="button" className="mini-btn" onClick={() => uploadRef.current?.click()} title="Upload local files"><Icon name="upload" size={11} /> Upload</button>
        <button type="button" className="mini-btn" onClick={downloadVfsZip} title="Download Firmware ZIP"><Icon name="download" size={11} /> ZIP</button>
        <input ref={uploadRef} type="file" multiple hidden onChange={(e) => void onUploadFiles(e.target.files)} />
      </div>
      {pendingInput && (
        <div className="vfs-inline-input">
          <input
            autoFocus
            value={pendingInput.value}
            onChange={(e) => setPendingInput({ ...pendingInput, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitPendingInput();
              if (e.key === 'Escape') setPendingInput(null);
            }}
            placeholder="path/to/file.cpp"
            aria-label="VFS path input"
          />
          <button type="button" className="mini-btn" onClick={commitPendingInput}>OK</button>
          <button type="button" className="mini-btn" onClick={() => setPendingInput(null)}>×</button>
        </div>
      )}
      <div className="vfs-tree">{renderTree(tree)}</div>
      <div className="vfs-footer mono">
        {PROJECT_FILE} · {boards.length} board{boards.length === 1 ? '' : 's'} · {installed.length} libs
      </div>
    </div>
  );

  const renderLibraries = () => (
    <div className="ide-libraries">
      <div className="ide-panel-head">
        <b>Libraries</b>
        <span className="mono muted">{installed.length} installed</span>
      </div>
      <div className="search-box">
        <Icon name="search" size={13} />
        <input placeholder="Search libraries…" value={libQuery} onChange={(e) => setLibQuery(e.target.value)} aria-label="Search libraries" />
      </div>
      {recommended.length > 0 && !libQuery && (
        <div className="lib-recommended">
          <div className="lib-section-title">Recommended from placed parts</div>
          {recommended.map((lib) => (
            <div key={`rec-${lib.id}`} className="lib-row is-rec">
              <div className="lib-info">
                <b>{lib.name}</b>
                <em>{lib.description}</em>
              </div>
              <button type="button" className={`btn btn-xs ${installed.includes(lib.id) ? 'btn-outline' : 'btn-primary'}`} onClick={() => toggleLibrary(lib.id)}>
                {installed.includes(lib.id) ? 'Remove' : 'Install'}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="lib-section-title">Registry</div>
      <div className="lib-list">
        {filteredLibs.map((lib) => (
          <div key={lib.id} className="lib-row">
            <div className="lib-info">
              <b>{lib.name} {lib.builtin && <span className="lib-badge">built-in</span>}</b>
              <em>{lib.description}</em>
              <span className="mono lib-headers">{lib.headers.join(', ')} · {lib.platforms.join('/')}</span>
            </div>
            <button type="button" className={`btn btn-xs ${installed.includes(lib.id) ? 'btn-outline' : 'btn-primary'}`} onClick={() => toggleLibrary(lib.id)} disabled={readOnly}>
              {installed.includes(lib.id) ? 'Remove' : 'Install'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  const renderBoards = () => (
    <div className="ide-boards">
      <div className="ide-panel-head">
        <b>Boards &amp; Toolchains</b>
        <span className="mono muted">{boards.length} placed</span>
      </div>
      <div className="lib-section-title">Placed MCUs</div>
      {boards.length === 0 && <div className="empty-note">No MCU placed in DESIGN yet — showing virtual target {active.label}.</div>}
      {(boards.length ? boards : [active]).map((b) => (
        <div key={b.id} className={`board-card ${b.id === active.id ? 'is-active' : ''}`} onClick={() => switchBoard(b.id)}>
          <b>{b.label}</b>
          <span className="mono">{b.profile.mcu} · {b.profile.flashBytes ? `${Math.round(b.profile.flashBytes / 1024)} KB flash` : 'Linux'} · {b.profile.sramBytes ? `${Math.round(b.profile.sramBytes / 1024)} KB SRAM` : ''}</span>
          <div className="board-tc-list">
            {b.profile.toolchains.map((tc) => (
              <span key={`${b.id}-${tc.framework}`} className={`tc-pill ${b.framework === tc.framework ? 'is-on' : ''}`}>{tc.label}</span>
            ))}
          </div>
        </div>
      ))}
      <div className="lib-section-title">Supported families</div>
      <table className="bom-table compact-table">
        <thead><tr><th>Family</th><th>Targets</th><th>Languages</th><th>Output</th></tr></thead>
        <tbody>
          {EXTRA_BOARD_FAMILIES.map((f) => (
            <tr key={f.family}>
              <td><b>{f.family}</b></td>
              <td>{f.targets}</td>
              <td>{f.languages}</td>
              <td className="mono">{f.artifacts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderRightAi = () => (
    <div className="ide-ai">
      <div className="ide-panel-head">
        <b>AI Vibecoder</b>
        <span className={`pill ${agentBusy ? 'is-warn' : 'is-ok'}`}>{agentBusy ? 'Thinking…' : 'Ready'}</span>
      </div>
      <div className="ide-ai-quick">
        {['Vibecode a PID obstacle-avoiding rover with smooth PWM ramping + Serial Plotter telemetry', 'Add Serial Plotter telemetry', 'Refactor motor logic into modular files'].map((q) => (
          <button key={q} type="button" className="quick-chip" onClick={() => runVibecode(q)}>{q.slice(0, 42)}{q.length > 42 ? '…' : ''}</button>
        ))}
      </div>
      <div className="ide-chat">
        {chat.map((m) => (
          <div key={m.id} className={`chat-msg is-${m.role}`}>
            <div className="chat-role">{m.role === 'user' ? 'You' : 'Breadbox AI'}</div>
            <div className="chat-text">{m.text}</div>
            {m.plan && (
              <ol className="chat-plan">
                {m.plan.map((s, i) => <li key={i}>{s}</li>)}
              </ol>
            )}
          </div>
        ))}
        {agentBusy && <div className="chat-msg is-assistant"><Spinner small /> Inspecting VFS, wiring and compiler diagnostics…</div>}
        {agentError && <div className="fix-error">{agentError}</div>}
        {agentLog && <div className="agent-log">{agentLog}</div>}
        <div ref={chatEndRef} />
      </div>

      {stage && (
        <div className="staged-diff-card" data-testid="staged-diff">
          <div className="staged-head">
            <b>Staged Multi-File Diff</b>
            <span className="pill is-warn">{stage.files.filter((f) => !stage.rejected.has(f.path) && !stage.accepted.has(f.path)).length} pending</span>
          </div>
          <p className="staged-summary">{stage.summary}</p>
          {stage.files.map((f) => {
            const rejected = stage.rejected.has(f.path);
            const accepted = stage.accepted.has(f.path);
            const lines = simpleLineDiff(f.before, f.after);
            const added = lines.filter((l) => l.startsWith('+')).length;
            const removed = lines.filter((l) => l.startsWith('-')).length;
            return (
              <div key={f.path} className={`staged-file ${rejected ? 'is-rejected' : ''} ${accepted ? 'is-accepted' : ''}`}>
                <div className="staged-file-head">
                  <span className="mono">{f.path.replace(`firmware/${active.id}/`, '')}</span>
                  <span className="mono staged-stat">
                    {accepted ? <i className="ok-text">applied</i> : <><i className="ok-text">+{added}</i> <i className="bad-text">-{removed}</i></>}
                  </span>
                </div>
                <div className="staged-file-sub">{f.summary}</div>
                {stageExplain && (
                  <pre className="staged-diff-lines mono">
                    {lines.slice(0, 12).map((l, i) => (
                      <div key={i} className={l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : ''}>{l}</div>
                    ))}
                  </pre>
                )}
                <div className="staged-file-actions">
                  <button type="button" className="mini-btn" onClick={() => applyStage(f.path)} disabled={rejected || accepted}>Accept file</button>
                  <button type="button" className="mini-btn" onClick={() => rejectStageFile(f.path)} disabled={rejected || accepted}>Reject</button>
                </div>
              </div>
            );
          })}
          <div className="staged-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => applyStage()} disabled={stage.files.every((f) => stage.rejected.has(f.path) || stage.accepted.has(f.path))}>Accept All</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setStage(null)}>Reject All</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setStageExplain(!stageExplain)}>Explain Changes</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setDiffModal(stage)}>Inspect Full Diff</button>
          </div>
        </div>
      )}

      {proposal && (
        <div className="staged-diff-card proposal-card">
          <div className="staged-head">
            <b>Fireworks Agent Proposal</b>
            <span className={`pill ${proposal.verifier.errors === 0 ? 'is-ok' : 'is-bad'}`}>{proposal.verifier.errors} errors · {proposal.verifier.warnings} warnings</span>
          </div>
          {proposal.summary && <p className="staged-summary">{stripMd(proposal.summary)}</p>}
          <ul className="diff-lines compact">
            {proposal.diff.summaryLines.slice(0, 10).map((l, i) => (
              <li key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('~') ? 'mod' : ''}>{l}</li>
            ))}
          </ul>
          {proposal.toolCalls?.length > 0 && (
            <div className="tool-trace-list">
              {proposal.toolCalls.map((t, i) => (
                <div key={i} className={`tool-trace-row ${t.ok ? 'is-ok' : 'is-bad'}`}><span className="mono">{t.name}</span><span>{t.ok ? 'PASS' : t.error ?? 'FAIL'}</span></div>
              ))}
            </div>
          )}
          <label className="check-row">
            <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
            <span>Preview proposal in 3D</span>
          </label>
          <div className="staged-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={onAcceptProposal} disabled={!!busy}>Accept &amp; Apply</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={onRejectProposal} disabled={!!busy}>Reject</button>
          </div>
        </div>
      )}

      <div className="ide-ai-composer">
        <textarea
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              runVibecode(aiPrompt);
            }
          }}
          placeholder="Describe a firmware change… e.g. Vibecode a PID obstacle-avoiding rover"
          aria-label="AI Vibecoder prompt"
        />
        <div className="ide-ai-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => runVibecode(aiPrompt)} disabled={!aiPrompt.trim() || readOnly}>
            <Icon name="sparkles" size={13} /> Vibecode
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { if (aiPrompt.trim()) { setChat((prev) => [...prev, { id: Date.now(), role: 'user', text: aiPrompt }]); onAskAi(aiPrompt); } }} disabled={!aiPrompt.trim() || agentBusy || readOnly}>
            {agentBusy ? <Spinner small /> : null} Ask Fireworks Agent
          </button>
        </div>
      </div>
    </div>
  );

  const renderRightPinRef = () => (
    <div className="ide-pinref">
      <div className="ide-panel-head">
        <b>Live 3D Pin Reference</b>
        {codePin && <button type="button" className="mini-btn" onClick={() => setCursorLine(0)}><Icon name="x" size={11} /> clear</button>}
      </div>
      <div className="ide-pinref-stage">
        <Scene3D
          doc={sceneDoc}
          catalog={catalog}
          selectedId={previewing ? null : codePin?.componentId ?? null}
          onSelect={() => {}}
          pendingPin={codePin?.componentId && codePin.pinId ? { componentId: codePin.componentId, pinId: codePin.pinId } : null}
          ghost={previewing}
          layers={{ xray: false, pinLabels: true, sensorCones: false }}
        />
        {codePin && (
          <div className="pin-callout is-right">
            <span className="pin-callout-dot" />
            <span className="pin-callout-tag mono">
              {codePin.label}
              <em> · {activePath.split('/').pop()}:{codePin.line + 1}</em>
            </span>
          </div>
        )}
        <div className="pin-ref-hint mono">
          {codePin ? `${activePath.split('/').pop()}:${codePin.line + 1} · ${codePin.defineName} → ${codePin.pinId}` : 'Click a #define / pinMode / digitalWrite / Pin() line to trace it on the 3D board'}
        </div>
      </div>
      <div className="pinref-info">
        <div className="lib-section-title">Pin annotations</div>
        {Object.entries(files)
          .filter(([p]) => p === pinsHeaderPath(active))
          .flatMap(([, content]) => content.split('\n').map((line, i) => ({ line, i })))
          .filter(({ line }) => line.includes('PIN_'))
          .slice(0, 14)
          .map(({ line, i }) => (
            <button key={i} type="button" className={`pinref-row mono ${cursorLine === i + 1 ? 'is-active' : ''}`} onClick={() => { openFile(pinsHeaderPath(active)); setCursorLine(i + 1); setRevealLine(i + 1); }}>
              <span>{i + 1}</span>
              <span>{line.replace(/^\s*#define\s+/, '').replace(/^\s*/, '')}</span>
            </button>
          ))}
      </div>
    </div>
  );

  const renderCenterEditor = () => (
    <div className="ide-editor-area">
      <div className="ide-file-tabs">
        {openTabs.filter((p) => files[p] !== undefined).map((path) => (
          <button key={path} type="button" className={`ide-file-tab ${path === activePath ? 'is-active' : ''}`} onClick={() => openFile(path)}>
            {dirtyFiles.has(path) && <span className="dirty-dot" />}
            <Icon name="fileText" size={12} />
            <span>{path.split('/').pop()}</span>
            <span
              className="tab-close"
              role="button"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(path);
              }}
            >
              ×
            </span>
          </button>
        ))}
        <span className="ide-file-tabs-spacer" />
        <button type="button" className={`mini-btn ${splitView ? 'is-active' : ''}`} onClick={() => setSplitView(!splitView)} title="Toggle split/diff view">
          <Icon name="layers" size={11} /> {splitView ? 'Editor' : 'Split / Diff'}
        </button>
        <span className="mono ide-path">{activePath}</span>
      </div>
      <div className={`ide-editor-body ${splitView ? 'is-split' : ''}`}>
        {splitView ? (
          <div className="ide-diff-view">
            <div className="ide-diff-pane">
              <div className="ide-diff-title mono">Saved / original</div>
              <pre className="ide-diff-pre mono" dangerouslySetInnerHTML={{ __html: highlightCode(stage ? stage.files.find((f) => f.path === activePath)?.before ?? activeContent : activeContent) }} />
            </div>
            <div className="ide-diff-pane">
              <div className="ide-diff-title mono">Proposed / current</div>
              <pre className="ide-diff-pre mono" dangerouslySetInnerHTML={{ __html: highlightCode(stage ? stage.files.find((f) => f.path === activePath)?.after ?? activeContent : activeContent) }} />
            </div>
          </div>
        ) : (
          <MonacoEditor
            value={activeContent}
            language={activeLanguage}
            readOnly={readOnly}
            filePath={activePath}
            onChange={(v) => updateFile(activePath, v, { silent: true })}
            onCursor={(line) => setCursorLine(line)}
            onSave={() => void doCompile(false)}
            markers={markers}
            breakpoints={activeBreakpoints}
            onToggleBreakpoint={toggleBreakpoint}
            revealLine={revealLine}
            activeLine={debugLine}
            collab={collab && activeLanguage !== 'json' ? collab : null}
          />
        )}
      </div>
      <DebugWorkbench
        doc={doc}
        catalog={catalog}
        board={active}
        compileRes={compileRes}
        diagnostics={allDiagnostics}
        drifts={drifts}
        simEngine={simEngine}
        debugSession={debugSession}
        tab={bottomTab}
        onTab={(t) => { setBottomTab(t); setBottomExpanded(true); }}
        expanded={bottomExpanded}
        onToggleExpanded={() => setBottomExpanded(!bottomExpanded)}
        onJump={(file, line, column) => {
          const match = Object.keys(files).find((p) => p === file || p.endsWith('/' + file) || p.split('/').pop() === file);
          if (match) openFile(match);
          setCursorLine(line);
          setRevealLine(line);
        }}
        onFixWithAI={fixWithAI}
        onUpdateWire={updateWireForDrift}
        onRevertCode={revertCodeForDrift}
        breakpoints={allBreakpoints.map((b) => b.line)}
        onRemoveBreakpoint={(line) => {
          const target = allBreakpoints.find((b) => b.line === line);
          if (target) setBreakpoints((prev) => ({ ...prev, [target.file]: (prev[target.file] ?? []).filter((l) => l !== line) }));
        }}
        debugLine={debugLine}
        onDebugControl={debugControl}
        watchExpressions={watchExpressions}
        onWatchExpressions={setWatchExpressions}
        onToast={onToast}
      />
    </div>
  );

  const binaryReady = !!(compileRes?.success && (compileRes.hexBase64 || compileRes.binBase64 || compileRes.uf2Base64 || compileRes.pyBase64));

  return (
    <div className="ide-shell">
      <div className="ide-toolbar">
        <div className="ide-target">
          <span className="ide-kicker">Target Board</span>
          <select value={active.id} onChange={(e) => switchBoard(e.target.value)} aria-label="Target board switcher">
            {(boards.length ? boards : [active]).map((b) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>
        </div>
        <div className="ide-target">
          <span className="ide-kicker">Framework</span>
          <select value={`${active.framework}:${active.language}`} onChange={(e) => switchToolchain(e.target.value)} aria-label="Framework and language selector">
            {active.profile.toolchains.map((tc) => (
              <option key={`${tc.framework}:${tc.language}`} value={`${tc.framework}:${tc.language}`}>{tc.label} ({tc.language === 'python' ? '.py' : '.cpp'})</option>
            ))}
          </select>
        </div>
        <div className="ide-actions">
          <button type="button" className="btn btn-emerald btn-sm" onClick={() => void doCompile(false)} disabled={!!busy || readOnly}>
            {busy === 'Compiling…' ? <Spinner small /> : <Icon name="check" size={14} />} Verify &amp; Compile
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void doCompile(true)} disabled={!!busy || readOnly}>
            <Icon name="play" size={13} /> Run &amp; Debug in Sim
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setRightTab('usb'); setRightOpen(true); onToast('Hardware USB panel opened — connect a board or use a fallback option.'); }}>
            <Icon name="plug" size={13} /> Flash via USB
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={doDownload} disabled={!binaryReady} title="Download compiled binary (.hex/.bin/.uf2/.py)">
            <Icon name="download" size={13} /> Download Binary ({active.toolchain.artifact})
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => runVibecode('Auto-generate clean modular firmware from the current wiring with Serial telemetry')} disabled={readOnly}>
            <Icon name="code" size={13} /> Auto-Gen from Wiring
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              if (readOnly) return;
              updateFile(activePath, basicFormat(activeContent));
              onToast(`Formatted ${activePath.split('/').pop()}.`);
            }}
            disabled={readOnly || activeLanguage === 'json'}
          >
            <Icon name="sliders" size={13} /> Format
          </button>
        </div>
        <div className="ide-collapse-btns">
          <button type="button" className={`mini-icon ${leftOpen ? 'is-on' : ''}`} onClick={() => setLeftOpen(!leftOpen)} title="Toggle Explorer sidebar"><Icon name="panelLeft" size={14} /></button>
          <button type="button" className={`mini-icon ${rightOpen ? 'is-on' : ''}`} onClick={() => setRightOpen(!rightOpen)} title="Toggle right panel"><Icon name="panelRight" size={14} /></button>
        </div>
      </div>

      <div className="ide-main">
        {leftOpen && (
          <aside className="ide-left" style={{ width: leftWidth }}>
            <div className="ide-side-tabs">
              {(['explorer', 'libraries', 'boards'] as LeftTab[]).map((t) => (
                <button key={t} type="button" className={`ide-side-tab ${leftTab === t ? 'is-active' : ''}`} onClick={() => setLeftTab(t)}>
                  {t === 'explorer' ? 'Explorer' : t === 'libraries' ? 'Libraries' : 'Boards'}
                </button>
              ))}
            </div>
            {leftTab === 'explorer' && renderExplorer()}
            {leftTab === 'libraries' && renderLibraries()}
            {leftTab === 'boards' && renderBoards()}
            <div className="ide-splitter is-vertical" onPointerDown={(e) => startSplitter('left', e)} />
          </aside>
        )}
        <section className="ide-center" style={{ ['--bottom-h' as string]: bottomExpanded ? `${bottomHeight}px` : '34px' }}>
          {renderCenterEditor()}
          <div className="ide-splitter is-horizontal" onPointerDown={(e) => startSplitter('bottom', e)} />
        </section>
        {rightOpen && (
          <aside className="ide-right" style={{ width: rightWidth }}>
            <div className="ide-side-tabs">
              <button type="button" className={`ide-side-tab ${rightTab === 'ai' ? 'is-active' : ''}`} onClick={() => setRightTab('ai')}>AI Agent</button>
              <button type="button" className={`ide-side-tab ${rightTab === 'pinref' ? 'is-active' : ''}`} onClick={() => setRightTab('pinref')}>Live 3D Pin Ref</button>
              <button type="button" className={`ide-side-tab ${rightTab === 'usb' ? 'is-active' : ''}`} onClick={() => setRightTab('usb')}>Hardware USB</button>
            </div>
            {rightTab === 'ai' && (props.agentPanel ?? renderRightAi())}
            {rightTab === 'pinref' && renderRightPinRef()}
            {rightTab === 'usb' && (
              <HardwareUsbPanel
                doc={doc}
                board={active}
                compileRes={compileRes}
                flashStatus={flashStatus}
                onFlash={onFlash}
                onDownloadBinary={doDownload}
                onToast={onToast}
              />
            )}
            <div className="ide-splitter is-vertical" onPointerDown={(e) => startSplitter('right', e)} />
          </aside>
        )}
      </div>

      {diffModal && (
        <div className="modal-backdrop" onClick={() => setDiffModal(null)}>
          <div className="modal modal-wide ide-diff-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <b>Inspect Full Diff · {diffModal.files.length} files</b>
              <button type="button" className="mini-icon" onClick={() => setDiffModal(null)} aria-label="Close"><Icon name="x" size={16} /></button>
            </div>
            <div className="ide-diff-modal-body">
              {diffModal.files.map((f) => (
                <div key={f.path} className="ide-diff-file">
                  <div className="ide-diff-file-head mono">{f.path} <span className="muted">· {f.summary}</span></div>
                  <div className="ide-diff-panes">
                    <pre className="ide-diff-pre mono">{f.before || '// (new file)'}</pre>
                    <pre className="ide-diff-pre mono">{f.after}</pre>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function firstExecutableLine(content: string): number {
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.startsWith('//') || l.startsWith('#') || l.startsWith('/*') || l.startsWith('*')) continue;
    return i + 1;
  }
  return 1;
}
