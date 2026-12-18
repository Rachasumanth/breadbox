import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc, Proposal } from '../types';
import { Scene3D } from '../Scene3D';
import { Icon } from './icons';
import { Spinner } from './controls';
import {
  basicFormat,
  boardLabel,
  compShort,
  formatBytes,
  highlightCode,
  parsePinDefines,
  programBytes,
  resolvePinDefine,
  stripMd,
} from './helpers';

export interface CodePinRef {
  line: number;
  defineName: string;
  pinId: string;
  componentId?: string;
  targetPinId?: string;
  label: string;
  tagSide: 'left' | 'right';
}

export function CodeView({
  doc,
  catalog,
  readOnly,
  compileRes,
  busy,
  flashStatus,
  onCompile,
  onFlash,
  onDownload,
  onEditFile,
  onAskAi,
  proposal,
  agentLog,
  agentBusy,
  agentError,
  onAcceptProposal,
  onRejectProposal,
  previewProposal,
  onPreviewProposal,
  onOpenExport,
  onToast,
  sceneDoc,
  previewing,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  readOnly: boolean;
  compileRes: any;
  busy: string | null;
  flashStatus: string | null;
  onCompile: () => void;
  onFlash: () => void;
  onDownload: () => void;
  onEditFile: (name: string, content: string) => void;
  onAskAi: (prompt: string) => void;
  proposal: Proposal | null;
  agentLog: string | null;
  agentBusy: boolean;
  agentError: string | null;
  onAcceptProposal: () => void;
  onRejectProposal: () => void;
  previewProposal: boolean;
  onPreviewProposal: (v: boolean) => void;
  onOpenExport: () => void;
  onToast: (msg: string) => void;
  sceneDoc: ProjectDoc;
  previewing: boolean;
}) {
  const files = Object.keys(doc.firmware.files);
  const [activeFile, setActiveFile] = useState<string>(doc.firmware.entry);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [codePin, setCodePin] = useState<CodePinRef | null>(null);
  const [assistantHidden, setAssistantHidden] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!files.includes(activeFile)) setActiveFile(doc.firmware.entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.firmware.entry, files.join('|')]);

  const file = files.includes(activeFile) ? activeFile : doc.firmware.entry;
  const code = doc.firmware.files[file] ?? '';
  const lines = code.split('\n');
  const highlighted = useMemo(() => highlightCode(code), [code]);
  const defines = useMemo(() => parsePinDefines(code), [code]);
  // If several pins are declared on one line, trace the first one.
  const defineByLine = useMemo(() => new Map(defines.slice().reverse().map((d) => [d.line, d])), [defines]);

  const selectLine = (lineIdx: number) => {
    const def = defineByLine.get(lineIdx);
    if (!def) {
      setCodePin(null);
      return;
    }
    const resolved = resolvePinDefine(doc, catalog, doc.firmware.board, def.value, def.name);
    if (!resolved) {
      setCodePin({ line: lineIdx, defineName: def.name, pinId: `D${def.value}`, label: `Pin ${def.value} (${def.name})`, tagSide: 'left' });
      return;
    }
    const side = resolved.componentId && (doc.components[resolved.componentId]?.transform.position[0] ?? 0) < 0 ? 'left' : 'right';
    setCodePin({
      line: lineIdx,
      defineName: def.name,
      pinId: resolved.pinId,
      componentId: resolved.componentId,
      targetPinId: resolved.targetPinId,
      label: resolved.label,
      tagSide: side,
    });
  };

  const syncScroll = () => {
    const ta = taRef.current;
    const pre = preRef.current;
    const gut = gutterRef.current;
    if (!ta || !pre) return;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
    if (gut) gut.scrollTop = ta.scrollTop;
  };

  const caretLine = () => {
    const ta = taRef.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? 0;
    const lineIdx = code.slice(0, pos).split('\n').length - 1;
    selectLine(lineIdx);
  };

  const board = doc.firmware.board;
  const pct = compileRes?.success ? Math.min(100, Math.round(((compileRes.sizeBytes ?? 0) / programBytes(board)) * 100)) : 0;
  const otherFiles = files.filter((f) => f !== file);
  const suggestion = 'Add motor speed ramping to avoid current spikes on start.';
  const pinLabel = codePin ? `${codePin.label}` : '';

  return (
    <div className="code-view">
      <div className="code-context-bar">
        <span className="context-badge">
          <Icon name="cpu" size={14} /> {boardLabel(catalog, board)}
        </span>
        <label className="context-select">
          <span className="muted">Language:</span>
          <select value="arduino" onChange={() => onToast('Only Arduino C++ is supported for this board in this build.')} aria-label="Firmware language">
            <option value="arduino">Arduino C++ (.ino)</option>
            <option value="micropython" disabled>
              MicroPython (coming soon)
            </option>
          </select>
        </label>
        <div className="code-context-actions">
          <button type="button" className="btn btn-emerald" onClick={onCompile} disabled={!!busy || readOnly}>
            {busy === 'Compiling…' ? <Spinner small /> : <Icon name="check" size={15} />} Verify &amp; Compile
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onAskAi('Generate complete Arduino firmware from the current wiring. Match every net and pin, add clear comments, and verify it compiles.')} disabled={!!busy || agentBusy || readOnly}>
            {agentBusy ? <Spinner small /> : <Icon name="code" size={15} />} Auto-Gen Code from Wiring
          </button>
          <button type="button" className="btn btn-outline" onClick={onOpenExport}>
            <Icon name="download" size={15} /> Export Kit
          </button>
        </div>
      </div>

      <div className="code-split">
        <section className="code-pane">
          <div className="file-tabs">
            {files.map((f) => (
              <button key={f} type="button" className={`file-tab ${f === file ? 'is-active' : ''}`} onClick={() => setActiveFile(f)}>
                <Icon name="fileText" size={14} /> {f}
              </button>
            ))}
            <span className="file-tabs-spacer" />
            <span className="file-meta mono">{doc.firmware.entry === file ? 'entry' : 'source'}</span>
          </div>
          <div className="code-action-strip">
            <button type="button" className="strip-btn" onClick={onCompile} disabled={!!busy || readOnly}>
              <Icon name="play" size={12} /> Verify / Compile
            </button>
            <button type="button" className="strip-btn" onClick={onFlash} disabled={!!busy || readOnly}>
              <Icon name="zap" size={13} /> Flash via USB
            </button>
            <button type="button" className="strip-btn" onClick={onDownload} disabled={!compileRes?.success || !(compileRes?.hexBase64 || compileRes?.uf2Base64 || compileRes?.binBase64)} title="Download the compiled firmware image">
              <Icon name="download" size={13} /> {compileRes?.uf2Base64 ? 'UF2' : compileRes?.hexBase64 ? 'HEX' : 'BIN'}
            </button>
            <button
              type="button"
              className="strip-btn"
              onClick={() => {
                if (readOnly) return;
                onEditFile(file, basicFormat(code));
                onToast('Formatted whitespace in ' + file);
              }}
              disabled={readOnly}
            >
              <Icon name="sliders" size={13} /> Format
            </button>
            <button type="button" className="strip-btn" onClick={() => onAskAi(`Review ${file} and suggest one improvement.`)} disabled={!!busy || agentBusy || readOnly}>
              <Icon name="sparkles" size={13} /> AI Assist
            </button>
            {compileRes && (
              <span className={`compile-chip ${compileRes.success ? 'is-ok' : 'is-bad'}`}>
                {compileRes.success ? `✓ ${formatBytes(compileRes.sizeBytes ?? 0)} · ${pct}% flash` : '✗ compile failed'}
              </span>
            )}
          </div>

          <div className="code-editor">
            <div className="code-gutter" ref={gutterRef}>
              {lines.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  className={`gutter-line ${defineByLine.has(i) ? 'has-pin' : ''} ${codePin?.line === i ? 'is-active' : ''}`}
                  onClick={() => selectLine(i)}
                  title={defineByLine.has(i) ? 'Trace this pin on the 3D board' : undefined}
                  tabIndex={-1}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <div className="code-area">
              <pre className="code-highlight" ref={preRef} aria-hidden="true">
                <code dangerouslySetInnerHTML={{ __html: highlighted + '\n' }} />
              </pre>
              <textarea
                ref={taRef}
                className="code-input"
                value={code}
                readOnly={readOnly}
                spellCheck={false}
                wrap="off"
                onChange={(e) => onEditFile(file, e.target.value)}
                onScroll={syncScroll}
                onClick={caretLine}
                onKeyUp={caretLine}
                aria-label={`Code editor for ${file}`}
              />
            </div>
          </div>

          <div className={`output-terminal ${terminalOpen ? 'is-open' : ''}`}>
            <button type="button" className="terminal-head" onClick={() => setTerminalOpen(!terminalOpen)}>
              <span>Output Terminal</span>
              <span className="terminal-meta mono">{compileRes ? (compileRes.success ? 'build ok' : 'build failed') : 'idle'}</span>
              <Icon name="chevronDown" size={14} />
            </button>
            {terminalOpen && (
              <div className="terminal-body mono">
                {!compileRes && !flashStatus && <div className="term-line dim">$ Ready. Compile {doc.firmware.entry} to check syntax, libraries and flash usage.</div>}
                {compileRes && compileRes.success && (
                  <div className="term-line ok">
                    [Success] Compiled successfully. Sketch uses {formatBytes(compileRes.sizeBytes ?? 0)} ({pct}% of program space). {compileRes.cached ? 'cached' : `${compileRes.durationMs} ms`}
                  </div>
                )}
                {compileRes && !compileRes.success && (
                  <div className="term-line err">[Error] Compilation failed with {compileRes.diagnostics?.length ?? 1} diagnostic(s).</div>
                )}
                {compileRes?.diagnostics?.map((d: any, i: number) => (
                  <div key={i} className={`term-line ${d.severity === 'error' ? 'err' : 'warn'}`}>
                    [{d.severity ?? 'error'}] {d.code ? `${d.code}: ` : ''}
                    {d.message}
                  </div>
                ))}
                {flashStatus && <div className="term-line">{flashStatus}</div>}
                {!flashStatus && compileRes?.success && (
                  <div className="term-line dim">$ Next: Flash via USB (WebSerial, Chrome/Edge desktop) or export the compiled image from Export Kit.</div>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="pin-ref-pane">
          <div className="pane-head">
            <div>
              <b>Live 3D Pin Reference</b>
              <span>Click a highlighted line number or #define to trace its pin</span>
            </div>
            {codePin && (
              <button type="button" className="mini-btn" onClick={() => setCodePin(null)} title="Clear pin highlight">
                <Icon name="x" size={12} /> clear
              </button>
            )}
          </div>
          <div className="pin-ref-stage">
            <Scene3D
              doc={sceneDoc}
              catalog={catalog}
              selectedId={previewing ? null : codePin?.componentId ?? null}
              onSelect={() => {}}
              pendingPin={null}
              ghost={previewing}
            />
            {codePin && (
              <div className={`pin-callout is-${codePin.tagSide}`}>
                <span className="pin-callout-dot" />
                <span className="pin-callout-tag mono">
                  {pinLabel}
                  {codePin.componentId && codePin.targetPinId ? (
                    <em>
                      {' '}
                      · {compShort(doc, catalog, codePin.componentId)} {codePin.targetPinId}
                    </em>
                  ) : null}
                </span>
              </div>
            )}
            <div className="pin-ref-hint mono">
              {codePin ? `${file}:${codePin.line + 1} · ${codePin.defineName} → ${codePin.pinId}` : `${doc.firmware.entry} · ${otherFiles.length} more file(s)`}
            </div>

            <div className="ai-code-card">
              <div className="ai-code-head">
                <span className="ai-code-title">
                  <Icon name="sparkles" size={15} /> AI Code Assistant
                </span>
                {!proposal && (
                  <button type="button" className="mini-icon" onClick={() => setAssistantHidden(true)} title="Hide suggestion" aria-label="Hide suggestion">
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
              {proposal ? (
                <>
                  <div className="ai-code-proposal-head">
                    <b>Staged proposal</b>
                    <span className={`pill ${proposal.verifier.errors === 0 ? 'is-ok' : 'is-bad'}`}>
                      {proposal.verifier.errors} errors · {proposal.verifier.warnings} warnings
                    </span>
                  </div>
                  {proposal.summary && <p className="ai-code-summary">{stripMd(proposal.summary)}</p>}
                  <ul className="diff-lines compact">
                    {proposal.diff.summaryLines.slice(0, 8).map((l, i) => (
                      <li key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('~') ? 'mod' : ''}>
                        {l}
                      </li>
                    ))}
                  </ul>
                  <label className="check-row">
                    <input type="checkbox" checked={previewProposal} onChange={(e) => onPreviewProposal(e.target.checked)} />
                    <span>Preview proposal in 3D</span>
                  </label>
                  {agentLog && <div className="agent-log">{agentLog}</div>}
                  <div className="ai-code-actions">
                    <button type="button" className="btn btn-primary" onClick={onAcceptProposal} disabled={!!busy}>
                      {busy === 'Applying proposal…' ? 'Applying…' : 'Accept & Apply'}
                    </button>
                    <button type="button" className="btn btn-outline" onClick={onRejectProposal} disabled={!!busy}>
                      Reject
                    </button>
                  </div>
                </>
              ) : assistantHidden ? (
                <button type="button" className="strip-btn" onClick={() => setAssistantHidden(false)}>
                  <Icon name="sparkles" size={13} /> Show AI suggestion
                </button>
              ) : (
                <>
                  <div className="ai-code-row">
                    <span>
                      <b>AI suggestion:</b> {suggestion}
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => onAskAi(`Apply this optimization to the firmware: ${suggestion} Keep the code compiling.`)}
                      disabled={!!busy || agentBusy || readOnly}
                    >
                      {agentBusy ? <Spinner small /> : null} Apply Suggestion
                    </button>
                  </div>
                  {agentBusy && <div className="ai-code-busy"><Spinner small /> AI is inspecting the firmware and wiring…</div>}
                  {agentError && <div className="fix-error">{agentError}</div>}
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
