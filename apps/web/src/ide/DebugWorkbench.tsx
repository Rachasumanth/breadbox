import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc } from '../types';
import type { BoardInstance } from './toolchains';
import type { PinDrift } from './pinsHeader';
import type { SimEngineClient } from '../sim/SimEngineClient';
import { Icon } from '../ui/icons';
import { downloadText } from '../serial';

export type DebugTab = 'build' | 'problems' | 'serial' | 'plotter' | 'logic' | 'debugger';

export interface IdeDiagnostic {
  file?: string;
  line?: number;
  column?: number;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  source: 'compile' | 'verify' | 'sync' | 'drift' | 'sim';
}

interface Props {
  doc: ProjectDoc;
  catalog: Part[];
  board: BoardInstance;
  compileRes: any;
  diagnostics: IdeDiagnostic[];
  drifts: PinDrift[];
  simEngine: SimEngineClient | null;
  debugSession: boolean;
  tab: DebugTab;
  onTab: (t: DebugTab) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  onJump: (file: string, line: number, column?: number) => void;
  onFixWithAI: (diag: IdeDiagnostic) => void;
  onUpdateWire: (drift: PinDrift) => void;
  onRevertCode: (drift: PinDrift) => void;
  breakpoints: number[];
  onRemoveBreakpoint: (line: number) => void;
  debugLine: number | null;
  onDebugControl: (action: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut' | 'reset') => void;
  watchExpressions: string[];
  onWatchExpressions: (list: string[]) => void;
  onToast: (msg: string) => void;
}

const DEBUG_TABS: Array<{ id: DebugTab; label: string; icon: any }> = [
  { id: 'build', label: 'Build & Output', icon: 'terminal' },
  { id: 'problems', label: 'Problems', icon: 'warning' },
  { id: 'serial', label: 'Serial Monitor', icon: 'activity' },
  { id: 'plotter', label: 'Serial Plotter', icon: 'gauge' },
  { id: 'logic', label: 'Logic Analyzer', icon: 'activity' },
  { id: 'debugger', label: 'Debugger', icon: 'bug' },
];

function parsePlotLines(lines: string[]): Array<{ t: number; values: Record<string, number> }> {
  const out: Array<{ t: number; values: Record<string, number> }> = [];
  for (const line of lines.slice(-240)) {
    const values: Record<string, number> = {};
    const kv = /([A-Za-z_][A-Za-z0-9_]*)\s*[:=]\s*(-?\d+(?:\.\d+)?)/g;
    let m: RegExpExecArray | null;
    while ((m = kv.exec(line))) values[m[1]] = Number(m[2]);
    if (Object.keys(values).length === 0 && line.includes(',')) {
      line.split(',').forEach((part, i) => {
        const n = Number(part.trim());
        if (Number.isFinite(n)) values[`ch${i}`] = n;
      });
    }
    if (Object.keys(values).length > 0) out.push({ t: out.length, values });
  }
  return out;
}

export function DebugWorkbench(props: Props) {
  const { doc, catalog, board, compileRes, diagnostics, drifts, simEngine, debugSession, tab, onTab, expanded, onToggleExpanded, onJump, onFixWithAI, onUpdateWire, onRevertCode, breakpoints, onRemoveBreakpoint, debugLine, onDebugControl, watchExpressions, onWatchExpressions, onToast } = props;

  // Poll the live simulation engine at ~8 Hz for the debug workbench (avoids 60 Hz React churn).
  const simState = simEngine?.state ?? null;
  const [rev, setRev] = useState(0);
  const [history, setHistory] = useState<Array<{ t: number; signals: Record<string, number> }>>([]);
  const [simClearOffset, setSimClearOffset] = useState(0);
  const historyRef = useRef(history);
  historyRef.current = history;
  useEffect(() => {
    setHistory([]);
    setSimClearOffset(0);
    if (!simEngine) return;
    const iv = setInterval(() => {
      const frame = simEngine.latestFrame;
      const signals: Record<string, number> = {};
      if (frame?.mcu?.pins) {
        for (const [k, v] of Object.entries(frame.mcu.pins)) signals[`pin:${k}`] = Number(v);
      }
      if (frame?.mcu?.activity) {
        for (const [k, v] of Object.entries(frame.mcu.activity)) signals[k] = v.signal;
      }
      if (frame?.mcu?.leds) for (const [k, v] of Object.entries(frame.mcu.leds)) signals[`led:${k}`] = v;
      if (frame?.electrical) {
        signals['rail5V'] = frame.electrical.rails?.['5V']?.voltageV ?? frame.electrical.batteryV;
        signals['batteryV'] = frame.electrical.batteryV;
        signals['currentA'] = frame.electrical.totalCurrentA;
      }
      if (Object.keys(signals).length > 0) {
        setHistory((prev) => [...prev.slice(-159), { t: frame?.simTime ?? prev.length, signals }]);
      }
      setRev((r) => (r + 1) % 100000);
    }, 120);
    return () => clearInterval(iv);
  }, [simEngine]);
  const rawSimSerial = simEngine ? simEngine.serial : [];
  const effectiveClearOffset = rawSimSerial.length < simClearOffset ? 0 : simClearOffset;
  const simSerialEntries = rawSimSerial.slice(effectiveClearOffset);
  const serialLines = simSerialEntries.map((s) => s.text);
  const [serialSource, setSerialSource] = useState<'sim' | 'usb'>('sim');
  const [baud, setBaud] = useState(115200);
  const [timestamps, setTimestamps] = useState(true);
  const [hexView, setHexView] = useState(false);
  const [autoscroll, setAutoscroll] = useState(true);
  const [serialFilter, setSerialFilter] = useState('');
  const [serialInput, setSerialInput] = useState('');
  const [localSerial, setLocalSerial] = useState<Array<{ t: number; text: string; dir: 'rx' | 'tx' | 'sys' }>>([]);
  const [plotPaused, setPlotPaused] = useState(false);
  const [pausedPlotData, setPausedPlotData] = useState<Array<{ t: number; values: Record<string, number> }> | null>(null);
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set());
  const [timebase, setTimebase] = useState<'auto' | '1s' | '500ms' | '100ms'>('auto');
  const [selectedChannels, setSelectedChannels] = useState<Set<string>>(new Set());
  const [newWatch, setNewWatch] = useState('');
  const serialEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoscroll) serialEndRef.current?.scrollIntoView({ block: 'end' });
  }, [serialLines.length, localSerial.length, autoscroll]);

  const allDiagnostics = useMemo(() => {
    const out = [...diagnostics];
    if (simEngine?.brownoutEvents?.length) {
      const last = simEngine.brownoutEvents[simEngine.brownoutEvents.length - 1];
      out.push({ severity: 'error', code: 'SIM_BROWNOUT', message: `Rail ${last.railNet} brownout at ${last.railV.toFixed(2)} V (threshold ${last.thresholdV} V)`, source: 'sim' });
    }
    if (simState?.firmware?.error) out.push({ severity: 'error', code: 'SIM_FIRMWARE', message: simState.firmware.error, source: 'sim' });
    return out;
  }, [diagnostics, simEngine, simState]);

  const errorCount = allDiagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = allDiagnostics.filter((d) => d.severity === 'warning').length + drifts.length;
  const infoCount = allDiagnostics.filter((d) => d.severity === 'info').length;
  const problemCount = allDiagnostics.length + drifts.length;

  // Serial plotter series
  const plotData = useMemo(() => {
    const source = serialSource === 'sim' ? serialLines : localSerial.map((l) => l.text);
    return parsePlotLines(source);
  }, [serialSource, serialLines, localSerial]);
  const plotted = plotPaused && pausedPlotData ? pausedPlotData : plotData;
  const seriesKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const d of plotted) for (const k of Object.keys(d.values)) keys.add(k);
    return [...keys];
  }, [plotted]);

  const windowedHistory = useMemo(() => {
    if (timebase === 'auto' || history.length === 0) return history;
    const spanSec = timebase === '1s' ? 10 : timebase === '500ms' ? 5 : 1;
    const latestT = history[history.length - 1].t;
    const sliced = history.filter((h) => latestT - h.t <= spanSec);
    return sliced.length > 0 ? sliced : history.slice(-1);
  }, [history, timebase]);

  // Logic analyzer channels
  const activityKeys = useMemo(() => {
    const keys = new Set<string>();
    const varying = new Set<string>();
    let prev: Record<string, number> | null = null;
    for (const h of history) {
      for (const [k, v] of Object.entries(h.signals)) {
        if (k.startsWith('led:') || k === 'rail5V' || k === 'batteryV' || k === 'currentA') continue;
        if (k.startsWith('pin:')) keys.add(k);
        if (prev && prev[k] !== undefined && Math.abs(prev[k] - v) > 0.05) varying.add(k);
      }
      prev = h.signals;
    }
    const all = [...keys];
    const pinKeys = all.filter((k) => k.startsWith('pin:'));
    const ordered = [...pinKeys.filter((k) => varying.has(k)), ...pinKeys.filter((k) => !varying.has(k)), ...all.filter((k) => !k.startsWith('pin:'))];
    return ordered.slice(0, 10);
  }, [history]);
  const channels = selectedChannels.size > 0 ? [...selectedChannels].filter((k) => history.some((h) => k in h.signals)) : activityKeys.slice(0, 4);

  const measureChannel = (key: string) => {
    const vals = windowedHistory.map((h) => h.signals[key] ?? 0);
    if (vals.length < 4) return { freqHz: 0, duty: 0 };
    let high = 0;
    let edges = 0;
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] > 0.5) high++;
      if (i > 0 && (vals[i] > 0.5) !== (vals[i - 1] > 0.5)) edges++;
    }
    const spanSec = Math.max(0.05, ((windowedHistory[windowedHistory.length - 1]?.t ?? 0) - (windowedHistory[0]?.t ?? 0)));
    const freqHz = spanSec > 0 ? edges / 2 / spanSec : 0;
    return { freqHz: Math.round(freqHz * 10) / 10, duty: Math.round((high / vals.length) * 1000) / 10 };
  };

  // Pin matrix
  const pinRows = useMemo(() => {
    const part = catalog.find((p) => p.id === board.boardId);
    const pins = part?.electrical.pins ?? [];
    const frame = simEngine?.latestFrame;
    return pins
      .filter((p) => p.role !== 'power' && p.role !== 'ground')
      .map((pin) => {
        const conn = Object.values(doc.nets).flatMap((n) => n.connections).find((c) => c.componentId === board.id && c.pinId === pin.id);
        const net = conn ? Object.values(doc.nets).find((n) => n.connections.some((c) => c.componentId === board.id && c.pinId === pin.id)) : undefined;
        const other = net?.connections.find((c) => c.componentId !== board.id);
        const activityEntry = other ? frame?.mcu?.activity?.[`${other.componentId}.${other.pinId}`] : undefined;
        const pinSignal = frame?.mcu?.pins?.[pin.id];
        const signal = pinSignal !== undefined ? pinSignal : activityEntry?.signal ?? 0;
        return {
          pin: pin.id,
          mode: pin.capabilities?.includes('pwm') ? 'PWM' : pin.capabilities?.includes('adc') ? 'ANALOG' : 'DIGITAL',
          connectedTo: other ? `${other.componentId}.${other.pinId}` : '—',
          state: signal > 0.5 ? 'HIGH' : 'LOW',
          duty: pin.capabilities?.includes('pwm') && other ? `${Math.round(signal * 100)}%` : '—',
          voltage: signal > 0.5 ? (pin.voltageDomain || 5).toFixed(1) + ' V' : '0.0 V',
        };
      });
  }, [doc, catalog, board, simEngine, rev]);

  const serialToShow =
    serialSource === 'sim'
      ? [
          ...simSerialEntries.map((s) => ({ t: s.t, text: s.text, dir: 'rx' as const })),
          ...(simEngine?.serialTx ?? []).map((s) => ({ t: s.t, text: s.text, dir: 'tx' as const })),
        ].sort((a, b) => a.t - b.t)
      : localSerial;
  const filteredSerial = serialToShow.filter((l) => !serialFilter || l.text.toLowerCase().includes(serialFilter.toLowerCase()));

  const sendSerial = () => {
    const text = serialInput.trim();
    if (!text) return;
    if (serialSource === 'sim') {
      if (!simEngine) {
        onToast('Simulation is not running.');
        return;
      }
      if (simEngine.sendSerialToMcu(text)) setSerialInput('');
      return;
    }
    const msg = 'Use the Hardware USB panel (right sidebar) to send serial data over WebSerial.';
    setLocalSerial((prev) => [...prev.slice(-200), { t: Date.now(), text: `[not sent] ${msg}`, dir: 'sys' }]);
    onToast(msg);
  };

  const renderBuild = () => (
    <div className="wb-build">
      <div className="wb-build-summary">
        <span className={`pill ${compileRes?.success ? 'is-ok' : compileRes ? 'is-bad' : ''}`}>{compileRes ? (compileRes.success ? 'BUILD PASS' : 'BUILD FAIL') : 'NOT BUILT'}</span>
        {compileRes && (
          <>
            <span className="mono">{compileRes.cached ? 'cached' : `${compileRes.durationMs ?? 0} ms`}</span>
            <span className="mono">{board.framework} · {board.language}</span>
          </>
        )}
        {compileRes?.memory && (
          <div className="mem-bars">
            <div className="mem-bar">
              <span>Flash {compileRes.memory.flashUsed}/{compileRes.memory.flashMax} B ({compileRes.memory.flashPct}%)</span>
              <div className="mem-track"><i style={{ width: `${Math.min(100, compileRes.memory.flashPct)}%` }} className={compileRes.memory.flashPct > 90 ? 'is-bad' : ''} /></div>
            </div>
            <div className="mem-bar">
              <span>SRAM {compileRes.memory.sramUsed}/{compileRes.memory.sramMax} B ({compileRes.memory.sramPct}%)</span>
              <div className="mem-track"><i style={{ width: `${Math.min(100, compileRes.memory.sramPct)}%` }} className={compileRes.memory.sramPct > 90 ? 'is-bad' : ''} /></div>
            </div>
          </div>
        )}
      </div>
      <div className="wb-log mono">
        {!compileRes && <div className="term-line dim">$ Click Verify &amp; Compile to run the real toolchain on the VFS snapshot.</div>}
        {compileRes?.buildLog?.length ? (
          compileRes.buildLog.map((line: string, i: number) => (
            <div key={i} className={`term-line ${/error/i.test(line) ? 'err' : /warning/i.test(line) ? 'warn' : /Sketch uses|Global variables/i.test(line) ? 'ok' : ''}`}>{line}</div>
          ))
        ) : compileRes?.diagnostics?.length ? (
          compileRes.diagnostics.map((d: any, i: number) => (
            <div key={i} className={`term-line ${d.severity === 'error' ? 'err' : 'warn'}`}>[{d.severity}] {d.code}: {d.message}</div>
          ))
        ) : null}
      </div>
    </div>
  );

  const renderProblems = () => (
    <div className="wb-problems">
      <div className="wb-problems-head">
        <b>{errorCount} errors</b> · <span>{warningCount} warnings</span>
        {infoCount > 0 && <span className="muted small">· {infoCount} info</span>}
        <span className="muted small">Compile, verify/power &amp; wiring diagnostics included</span>
      </div>
      {problemCount === 0 && <div className="empty-note">No problems — compile, verify and wiring checks are clean.</div>}
      {allDiagnostics.map((d, i) => (
        <div key={`${d.code}-${i}`} className={`problem-row is-${d.severity}`}>
          <button type="button" className="problem-main" onClick={() => d.file && onJump(d.file, d.line ?? 1, d.column)}>
            <span className={`diag-sev is-${d.severity}`}>{d.severity}</span>
            <span className="problem-text">
              <b>{d.message}</b>
              <em className="mono">{d.file ? `${d.file.split('/').pop()}:${d.line ?? 1}:${d.column ?? 1}` : d.source} · {d.code}</em>
            </span>
          </button>
          <button type="button" className="mini-btn" onClick={() => onFixWithAI(d)}>
            <Icon name="sparkles" size={11} /> Fix with AI
          </button>
        </div>
      ))}
      {drifts.map((drift) => (
        <div key={`${drift.path}-${drift.line}`} className="problem-row is-warning drift-row">
          <span className="diag-sev is-warning">drift</span>
          <span className="problem-text">
            <b>{drift.message}</b>
            <em className="mono">{drift.defineName} · {drift.path.split('/').pop()}:{drift.line + 1}</em>
          </span>
          <button type="button" className="btn btn-primary btn-xs" onClick={() => onUpdateWire(drift)}>
            Update Wire to {drift.codePinId}
          </button>
          <button type="button" className="btn btn-outline btn-xs" onClick={() => onRevertCode(drift)}>
            Revert Code to {drift.wirePinId}
          </button>
        </div>
      ))}
    </div>
  );

  const renderSerial = () => (
    <div className="wb-serial">
      <div className="wb-toolbar">
        <div className="seg">
          <button type="button" className={serialSource === 'sim' ? 'is-active' : ''} onClick={() => setSerialSource('sim')}>Simulated MCU</button>
          <button type="button" className={serialSource === 'usb' ? 'is-active' : ''} onClick={() => setSerialSource('usb')}>USB Hardware</button>
        </div>
        <select value={baud} onChange={(e) => setBaud(Number(e.target.value))} aria-label="Serial baud">
          {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((b) => <option key={b} value={b}>{b} baud</option>)}
        </select>
        <label className="check-row"><input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} /><span>Timestamps</span></label>
        <label className="check-row"><input type="checkbox" checked={hexView} onChange={(e) => setHexView(e.target.checked)} /><span>Hex</span></label>
        <label className="check-row"><input type="checkbox" checked={autoscroll} onChange={(e) => setAutoscroll(e.target.checked)} /><span>Autoscroll</span></label>
        <input className="wb-filter" placeholder="Search / filter…" value={serialFilter} onChange={(e) => setSerialFilter(e.target.value)} />
        <button
          type="button"
          className="mini-btn"
          onClick={() => {
            if (serialSource === 'sim') {
              setSimClearOffset(rawSimSerial.length);
              if (simEngine) simEngine.serialTx.splice(0, simEngine.serialTx.length);
            } else setLocalSerial([]);
            onToast('Serial buffer cleared.');
          }}
        >
          Clear
        </button>
        <button type="button" className="mini-btn" onClick={() => downloadText(`serial-${Date.now()}.log`, filteredSerial.map((l) => `${timestamps ? `[${serialSource === 'sim' ? `${l.t.toFixed(2)}s` : new Date(l.t).toISOString()}] ` : ''}${l.text}`).join('\n'), 'text/plain')}>Export .log</button>
      </div>
      <div className="wb-serial-body mono">
        {filteredSerial.length === 0 && (
          <div className="term-line dim">
            {serialSource === 'sim'
              ? 'No serial output yet. Compile & run the firmware in SIMULATE (or click Run & Debug in Sim).'
              : 'Live USB serial RX/TX is handled in the Hardware USB panel (right sidebar).'}
          </div>
        )}
        {filteredSerial.map((l, i) => (
          <div key={i} className={`wb-serial-line is-${l.dir}`}>
            {timestamps && <span className="wb-ts">{serialSource === 'sim' ? `${l.t.toFixed(2)}s` : new Date(l.t).toISOString().slice(11, 23)}</span>}
            {hexView ? Array.from(new TextEncoder().encode(l.text)).map((b) => b.toString(16).padStart(2, '0')).join(' ') : l.text}
          </div>
        ))}
        <div ref={serialEndRef} />
      </div>
      <div className="wb-serial-input">
        <input
          value={serialInput}
          onChange={(e) => setSerialInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendSerial()}
          placeholder={serialSource === 'sim' ? 'Send to simulated MCU (e.g. PING)…' : 'Use Hardware USB panel to transmit over WebSerial'}
          aria-label="Serial send box"
        />
        <button type="button" className="btn btn-primary btn-xs" onClick={sendSerial} title={serialSource === 'sim' ? 'Send to simulated MCU UART RX' : 'Use Hardware USB panel for USB TX'}><Icon name="send" size={12} /> Send</button>
      </div>
    </div>
  );

  const renderPlotter = () => {
    const W = 720;
    const H = 150;
    const visibleKeys = seriesKeys.filter((k) => !hiddenSeries.has(k));
    const allVals = plotted.flatMap((d) => visibleKeys.map((k) => d.values[k]).filter((v) => Number.isFinite(v)));
    const min = allVals.length ? Math.min(...allVals) : 0;
    const max = allVals.length ? Math.max(...allVals) : 1;
    const range = Math.max(1, max - min);
    const palette = ['#ff5500', '#2563eb', '#00b86b', '#9333ea', '#e02424', '#0891b2'];
    return (
      <div className="wb-plotter">
        <div className="wb-toolbar">
          <b>Serial Plotter</b>
          <button
            type="button"
            className="mini-btn"
            onClick={() => {
              if (!plotPaused) {
                setPausedPlotData(plotData);
                setPlotPaused(true);
              } else {
                setPausedPlotData(null);
                setPlotPaused(false);
              }
            }}
          >
            {plotPaused ? 'Resume' : 'Pause'}
          </button>
          {seriesKeys.map((k, i) => (
            <button key={k} type="button" className={`series-chip ${hiddenSeries.has(k) ? 'is-off' : ''}`} onClick={() => setHiddenSeries((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
              <i style={{ background: palette[i % palette.length] }} /> {k}
            </button>
          ))}
          <button type="button" className="mini-btn" onClick={() => downloadText(`telemetry-${Date.now()}.csv`, ['t,' + seriesKeys.join(',')].concat(plotted.map((d) => `${d.t},${seriesKeys.map((k) => d.values[k] ?? '').join(',')}`)).join('\n'), 'text/csv')}>Export CSV</button>
        </div>
        <svg className="wb-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <rect x={0} y={0} width={W} height={H} fill="#fbfbf9" />
          {[0, 0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="#e6e6e0" strokeWidth={1} />)}
          {visibleKeys.map((k, ki) => {
            const pts = plotted.map((d, i) => {
              const v = d.values[k];
              if (!Number.isFinite(v)) return null;
              const x = plotted.length <= 1 ? 0 : (i / (plotted.length - 1)) * W;
              const y = H - ((v - min) / range) * (H - 16) - 8;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).filter(Boolean) as string[];
            if (pts.length < 2) return null;
            return <polyline key={k} fill="none" stroke={palette[ki % palette.length]} strokeWidth={2} points={pts.join(' ')} />;
          })}
        </svg>
        <div className="wb-chart-meta mono">
          {plotted.length} samples · min {min.toFixed(1)} · max {max.toFixed(1)} · series: {seriesKeys.join(', ') || 'waiting for key:value serial lines'}
        </div>
      </div>
    );
  };

  const renderLogic = () => {
    const W = 720;
    const rowH = 34;
    const H = Math.max(120, channels.length * rowH + 30);
    const palette = ['#ff5500', '#2563eb', '#00b86b', '#9333ea', '#e02424', '#0891b2', '#b45309', '#374151'];
    const i2cParts = Object.values(doc.components)
      .map((c) => catalog.find((p) => p.id === c.partId))
      .filter((p) => p && (p.id.includes('ssd1306') || p.id.includes('lcd') || p.id.includes('mpu6050') || p.id.includes('bmp280')))
      .map((p) => ({ name: p!.name, addr: p!.id.includes('ssd1306') ? '0x3C' : p!.id.includes('lcd') ? '0x27' : p!.id.includes('mpu6050') ? '0x68' : '0x76' }));
    const spiParts = Object.values(doc.components)
      .map((c) => catalog.find((p) => p.id === c.partId))
      .filter((p) => p && (p.id.includes('tft') || p.id.includes('rfid') || p.id.includes('max7219')))
      .map((p) => p!.name);
    return (
      <div className="wb-logic">
        <div className="wb-toolbar">
          <b>Logic Analyzer &amp; Bus Decoder</b>
          <select value={timebase} onChange={(e) => setTimebase(e.target.value as any)} aria-label="Timebase">
            <option value="auto">Auto timebase</option><option value="1s">1 s/div</option><option value="500ms">500 ms/div</option><option value="100ms">100 ms/div</option>
          </select>
          {activityKeys.map((k) => (
            <button key={k} type="button" className={`series-chip ${channels.includes(k) ? '' : 'is-off'}`} onClick={() => setSelectedChannels((prev) => { const n = new Set(prev.size ? prev : activityKeys.slice(0, 4)); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
              {k}
            </button>
          ))}
          <button type="button" className="mini-btn" onClick={() => downloadText(`logic-${Date.now()}.csv`, ['t,' + channels.join(',')].concat(windowedHistory.map((h) => `${h.t},${channels.map((c) => h.signals[c] ?? 0).join(',')}`)).join('\n'), 'text/csv')}>Export CSV</button>
        </div>
        {windowedHistory.length === 0 && <div className="empty-note">No waveform samples yet — click Run &amp; Debug in Sim to stream GPIO traces.</div>}
        <svg className="wb-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <rect x={0} y={0} width={W} height={H} fill="#fbfbf9" />
          {channels.map((ch, ci) => {
            const yTop = 10 + ci * rowH;
            const yHi = yTop + 4;
            const yLo = yTop + rowH - 12;
            const pts: string[] = [];
            windowedHistory.forEach((h, i) => {
              const x = windowedHistory.length <= 1 ? 0 : (i / (windowedHistory.length - 1)) * W;
              const y = (h.signals[ch] ?? 0) > 0.5 ? yHi : yLo;
              if (pts.length === 0) pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
              else {
                const prevY = pts[pts.length - 1].split(',')[1];
                if (Number(prevY) !== y) pts.push(`${x.toFixed(1)},${prevY}`);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
              }
            });
            const m = measureChannel(ch);
            return (
              <g key={ch}>
                <text x={6} y={yTop - 1} fontSize={9} fontFamily="JetBrains Mono" fill="#5c5c57">{ch} · {m.freqHz} Hz · duty {m.duty}%</text>
                <polyline fill="none" stroke={palette[ci % palette.length]} strokeWidth={1.8} points={pts.join(' ')} />
              </g>
            );
          })}
        </svg>
        <div className="wb-decoders">
          <div className="wb-decoder-card">
            <b>UART</b>
            <div className="mono">{serialLines.slice(-4).map((l, i) => <div key={i}>{l.slice(0, 60)}</div>)}{serialLines.length === 0 && <span className="muted">No UART output yet</span>}</div>
          </div>
          <div className="wb-decoder-card">
            <b>I2C</b>
            <div className="mono">
              {i2cParts.length ? (
                <>
                  <span className="muted">Protocol decoder not yet implemented.</span>
                  {i2cParts.map((d, i) => <div key={i}>Detected: {d.name} (typical addr {d.addr})</div>)}
                </>
              ) : (
                <span className="muted">No I2C devices wired</span>
              )}
            </div>
          </div>
          <div className="wb-decoder-card">
            <b>SPI</b>
            <div className="mono">
              {spiParts.length ? (
                <>
                  <span className="muted">Protocol decoder not yet implemented.</span>
                  {spiParts.map((name, i) => <div key={i}>Detected: {name}</div>)}
                </>
              ) : (
                <span className="muted">No SPI devices wired</span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderDebugger = () => (
    <div className="wb-debugger">
      <div className="wb-toolbar">
        <b>Debugger</b>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('continue')} title="Continue (F5)"><Icon name="play" size={11} /> Continue</button>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('pause')} title="Pause (F6)"><Icon name="pause" size={11} /> Pause</button>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('stepOver')} title="Step Over (F10)">Step Over</button>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('stepInto')} title="Step Into (F11)">Step Into</button>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('stepOut')} title="Step Out (Shift+F11)">Step Out</button>
        <button type="button" className="mini-btn" onClick={() => onDebugControl('reset')} title="Reset MCU"><Icon name="reset" size={11} /> Reset MCU</button>
        <span className="mono muted small">{debugSession ? (simState?.paused ? 'Paused' : 'Running') : 'No debug session'} · {simEngine?.latestFrame?.simTime?.toFixed?.(2) ?? '0.00'} s</span>
      </div>
      <div className="wb-debug-grid">
        <div className="wb-debug-card">
          <div className="wb-debug-title">Breakpoints</div>
          {breakpoints.length === 0 && <div className="muted small">Click the gutter glyph margin in the editor to add a marker.</div>}
          <div className="muted small">Editor markers only — sim worker does not pause on source lines.</div>
          {breakpoints.map((line) => (
            <div key={line} className="bp-row mono">
              <span className="bp-dot" /> line {line}
              <button type="button" className="mini-icon" onClick={() => onRemoveBreakpoint(line)}><Icon name="x" size={11} /></button>
            </div>
          ))}
          <div className="wb-debug-title">Call Stack</div>
          <div className="mono small">
            {debugLine ? `marker line ${debugLine}` : 'Live PC / call stack unavailable'}
            <br />
            <span className="muted">Sim runtime exposes pin states, simTime &amp; serial only.</span>
          </div>
        </div>
        <div className="wb-debug-card">
          <div className="wb-debug-title">Watch</div>
          <div className="watch-add">
            <input value={newWatch} onChange={(e) => setNewWatch(e.target.value)} placeholder="millis(), digitalRead(9), batteryV, currentA" onKeyDown={(e) => { if (e.key === 'Enter' && newWatch.trim()) { onWatchExpressions([...watchExpressions, newWatch.trim()]); setNewWatch(''); } }} />
            <button type="button" className="mini-btn" onClick={() => { if (newWatch.trim()) { onWatchExpressions([...watchExpressions, newWatch.trim()]); setNewWatch(''); } }}>+</button>
          </div>
          {watchExpressions.map((expr, i) => {
            const frame = simEngine?.latestFrame;
            let val = '—';
            const trimmed = expr.trim();
            const pinMatch = trimmed.match(/^digitalRead\(\s*(\d+)\s*\)$/);
            if (!frame) {
              val = '— (no sim frame)';
            } else if (pinMatch) {
              const pinName = `D${pinMatch[1]}`;
              if (frame.mcu?.pins && pinName in frame.mcu.pins) {
                val = Number(frame.mcu.pins[pinName]) > 0.5 ? 'HIGH (1)' : 'LOW (0)';
              } else {
                const key = Object.keys(frame.mcu?.activity ?? {}).find((k) => k.endsWith(`.${pinName}`));
                val = key ? ((frame.mcu!.activity![key].signal ?? 0) > 0.5 ? 'HIGH (1)' : 'LOW (0)') : '— (untracked)';
              }
            } else if (trimmed === 'millis()' || trimmed === 'millis') {
              val = `${Math.round((frame.simTime ?? 0) * 1000)} ms`;
            } else if (/^batteryV$/i.test(trimmed) || /^voltage$/i.test(trimmed)) {
              val = frame.electrical ? `${frame.electrical.batteryV.toFixed(2)} V` : '—';
            } else if (/^currentA$/i.test(trimmed) || /^current$/i.test(trimmed)) {
              val = frame.electrical ? `${frame.electrical.totalCurrentA.toFixed(2)} A` : '—';
            } else {
              val = 'unsupported expr';
            }
            return (
              <div key={`${expr}-${i}`} className="watch-row mono">
                <span>{expr}</span>
                <b>{val}</b>
                <button type="button" className="mini-icon" onClick={() => onWatchExpressions(watchExpressions.filter((_, j) => j !== i))}><Icon name="x" size={10} /></button>
              </div>
            );
          })}
        </div>
        <div className="wb-debug-card wb-pin-matrix">
          <div className="wb-debug-title">GPIO Pin Matrix</div>
          <div className="pin-matrix-scroll">
            <table className="bom-table compact-table">
              <thead><tr><th>Pin</th><th>Mode</th><th>State</th><th>PWM</th><th>Voltage</th><th>Net</th></tr></thead>
              <tbody>
                {pinRows.slice(0, 16).map((r) => (
                  <tr key={r.pin}>
                    <td className="mono">{r.pin}</td><td>{r.mode}</td><td className={r.state === 'HIGH' ? 'ok-text' : ''}>{r.state}</td><td className="mono">{r.duty}</td><td className="mono">{r.voltage}</td><td className="mono">{r.connectedTo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="wb-debug-card">
          <div className="wb-debug-title">Memory Map</div>
          {compileRes?.memory ? (
            <>
              <div className="mem-bar"><span>Flash {compileRes.memory.flashUsed}/{compileRes.memory.flashMax} B</span><div className="mem-track"><i style={{ width: `${Math.min(100, compileRes.memory.flashPct)}%` }} /></div></div>
              <div className="mem-bar"><span>SRAM {compileRes.memory.sramUsed}/{compileRes.memory.sramMax} B</span><div className="mem-track"><i style={{ width: `${Math.min(100, compileRes.memory.sramPct)}%` }} /></div></div>
              {compileRes.memory.sections && (
                <div className="mem-sections mono">
                  {Object.entries(compileRes.memory.sections).map(([k, v]) => <div key={k}><span>{k}</span><b>{String(v)} B</b></div>)}
                </div>
              )}
            </>
          ) : <div className="muted small">Compile to inspect Flash / SRAM sections.</div>}
        </div>
      </div>
    </div>
  );

  return (
    <div className={`debug-workbench ${expanded ? 'is-expanded' : ''}`}>
      <div className="wb-tabs">
        {DEBUG_TABS.map((t) => (
          <button key={t.id} type="button" className={`wb-tab ${tab === t.id ? 'is-active' : ''}`} onClick={() => onTab(t.id)}>
            <Icon name={t.icon} size={12} /> {t.label}
            {t.id === 'problems' && problemCount > 0 && <span className={`wb-badge ${errorCount ? 'is-bad' : ''}`}>{problemCount}</span>}
          </button>
        ))}
        <span className="wb-tabs-spacer" />
        <button type="button" className="mini-icon" onClick={onToggleExpanded} title={expanded ? 'Collapse debug workbench' : 'Expand debug workbench'}>
          <Icon name="chevronDown" size={14} />
        </button>
      </div>
      <div className="wb-body">
        {tab === 'build' && renderBuild()}
        {tab === 'problems' && renderProblems()}
        {tab === 'serial' && renderSerial()}
        {tab === 'plotter' && renderPlotter()}
        {tab === 'logic' && renderLogic()}
        {tab === 'debugger' && renderDebugger()}
      </div>
    </div>
  );
}
