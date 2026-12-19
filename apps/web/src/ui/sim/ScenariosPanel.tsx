import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import {
  ENV_KEYS,
  FAULT_OPTIONS,
  applyEnvKeyCompat,
  applyFaultCompat,
  listVfsTestScripts,
  type ScenarioAssertionCheck,
  type ScenarioEventType,
  type SimEngineExt,
  type SimEnvKey,
  type SimFault,
  type SimFrameExt,
  type SimScenario,
  type SimScenarioAssertion,
  type SimScenarioEvent,
} from './simHelpers';

interface AssertionResult {
  id: string;
  label: string;
  pass: boolean;
  actual: string;
}

const ASSERTION_CHECKS: Array<{ id: ScenarioAssertionCheck; label: string }> = [
  { id: 'no_brownout', label: 'No brownout' },
  { id: 'serial_contains', label: 'Serial contains' },
  { id: 'serial_not_contains', label: 'Serial excludes' },
  { id: 'min_rail_v', label: 'Min rail V' },
  { id: 'max_current_a', label: 'Max current A' },
  { id: 'pin_high', label: 'Pin HIGH' },
  { id: 'pin_low', label: 'Pin LOW' },
  { id: 'pwm_range', label: 'PWM range' },
  { id: 'pump_on', label: 'Pump ON' },
  { id: 'pump_off', label: 'Pump OFF' },
];

function makeTemplate(kind: 'day_night' | 'dry_wet' | 'brownout'): SimScenario {
  if (kind === 'dry_wet') {
    return {
      name: 'Dry → Wet Irrigation',
      durationMs: 4000,
      environment: {},
      events: [
        { id: 'e1', atMs: 0, type: 'env', key: 'waterLevel', value: 0.1 },
        { id: 'e2', atMs: 2000, type: 'env', key: 'waterLevel', value: 0.9 },
      ],
      assertions: [
        { id: 'a1', check: 'no_brownout', description: 'No brownout during pump cycle' },
        { id: 'a2', check: 'pump_off', description: 'Pump turns OFF when wet' },
      ],
    };
  }
  if (kind === 'brownout') {
    return {
      name: 'Power & Brownout Check',
      durationMs: 3000,
      environment: {},
      events: [{ id: 'e1', atMs: 0, type: 'env', key: 'light', value: 0.8 }],
      assertions: [
        { id: 'a1', check: 'no_brownout', description: 'Zero brownout events' },
        { id: 'a2', check: 'min_rail_v', min: 4.3, description: 'Rail stays ≥ 4.3V' },
      ],
    };
  }
  return {
    name: 'Day ↔ Night Cycle',
    durationMs: 5000,
    environment: {},
    events: [
      { id: 'e1', atMs: 0, type: 'env', key: 'light', value: 0.92 },
      { id: 'e2', atMs: 1800, type: 'env', key: 'light', value: 0.08 },
      { id: 'e3', atMs: 3600, type: 'env', key: 'light', value: 0.92 },
    ],
    assertions: [
      { id: 'a1', check: 'no_brownout', description: 'No brownout on transitions' },
      { id: 'a2', check: 'serial_contains', expected: 'DAY', description: 'Logs DAY mode' },
      { id: 'a3', check: 'serial_contains', expected: 'NIGHT', description: 'Logs NIGHT mode' },
    ],
  };
}

function eventColor(t: ScenarioEventType): string {
  if (t === 'env') return '#2563eb';
  if (t === 'button') return '#16a34a';
  if (t === 'fault') return '#dc2626';
  return '#d97706';
}

function evaluateAssertions(
  scenario: SimScenario,
  serialAll: string,
  minRailV: number,
  maxCurrentA: number,
  sawBrownout: boolean,
  frame: SimFrameExt | null,
): AssertionResult[] {
  const pins = frame?.mcu?.pins ?? {};
  const pumps = frame?.electrical?.pumps ?? {};
  return scenario.assertions.map((a, idx) => {
    const raw = a as SimScenarioAssertion & { type?: ScenarioAssertionCheck; value?: string | number };
    const check = (raw.check ?? raw.type ?? 'no_brownout') as ScenarioAssertionCheck;
    const expectedStr = raw.expected ?? (typeof raw.value === 'string' ? raw.value : undefined);
    const id = a.id ?? `a${idx + 1}`;
    const label = a.description?.trim() || `${check}${a.target ? `(${a.target})` : ''}${expectedStr ? ` "${expectedStr}"` : ''}`;
    let pass = false;
    let actual = '';
    switch (check) {
      case 'no_brownout':
        pass = !sawBrownout;
        actual = sawBrownout ? 'BROWNOUT' : 'OK';
        break;
      case 'serial_contains': {
        const needle = String(expectedStr ?? a.target ?? '');
        pass = needle.length > 0 && serialAll.toLowerCase().includes(needle.toLowerCase());
        actual = pass ? `found "${needle}"` : `missing "${needle}"`;
        break;
      }
      case 'serial_not_contains': {
        const needle = String(expectedStr ?? a.target ?? '');
        pass = needle.length > 0 && !serialAll.toLowerCase().includes(needle.toLowerCase());
        actual = pass ? `clean` : `found "${needle}"`;
        break;
      }
      case 'min_rail_v': {
        const thr = Number(a.min ?? (typeof raw.value === 'number' ? raw.value : 4.3));
        pass = Number.isFinite(minRailV) && minRailV >= thr;
        actual = Number.isFinite(minRailV) ? `${minRailV.toFixed(2)}V` : 'n/a';
        break;
      }
      case 'max_current_a': {
        const lim = Number(a.max ?? (typeof raw.value === 'number' ? raw.value : 2.5));
        pass = Number.isFinite(maxCurrentA) && maxCurrentA <= lim;
        actual = Number.isFinite(maxCurrentA) ? `${maxCurrentA.toFixed(2)}A` : 'n/a';
        break;
      }
      case 'pin_high': {
        const v = pins[a.target ?? ''] ?? 0;
        pass = v > 0.5;
        actual = `${v.toFixed(2)}`;
        break;
      }
      case 'pin_low': {
        const v = pins[a.target ?? ''] ?? 0;
        pass = v <= 0.5;
        actual = `${v.toFixed(2)}`;
        break;
      }
      case 'pwm_range': {
        const v = pins[a.target ?? ''];
        pass = v !== undefined && v >= (a.min ?? 0) && v <= (a.max ?? 1);
        actual = v !== undefined ? `${(v * 100).toFixed(0)}%` : 'n/a';
        break;
      }
      case 'pump_on': {
        const entry = a.target ? pumps[a.target] : Object.values(pumps)[0];
        pass = !!entry?.on;
        actual = entry?.on ? 'ON' : 'OFF';
        break;
      }
      case 'pump_off': {
        const entry = a.target ? pumps[a.target] : Object.values(pumps)[0];
        pass = !entry?.on;
        actual = entry?.on ? 'ON' : 'OFF';
        break;
      }
    }
    return { id, label, pass, actual };
  });
}

export function ScenariosPanel({
  doc,
  engine,
  onSaveTestScript,
  onToast,
}: {
  doc: ProjectDoc | null;
  engine: SimEngineClient;
  onSaveTestScript?: (path: string, content: string) => void;
  onToast?: (msg: string) => void;
}) {
  const eng = engine as SimEngineExt;
  const savedScripts = useMemo(() => listVfsTestScripts(doc), [doc?.firmware?.files]);
  const componentIds = useMemo(() => Object.keys(doc?.components ?? {}), [doc?.components]);

  const [selectedPath, setSelectedPath] = useState<string>(savedScripts[0]?.path ?? 'tests/day_night.json');
  const [scenario, setScenario] = useState<SimScenario>(() => savedScripts[0]?.scenario ?? makeTemplate('day_night'));
  const [running, setRunning] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [firedLog, setFiredLog] = useState<Array<{ atMs: number; label: string }>>([]);
  const [results, setResults] = useState<AssertionResult[] | null>(null);
  const runStateRef = useRef<{
    startSimMs: number;
    fired: Set<number>;
    sawBrownout: boolean;
    minRailV: number;
    maxCurrentA: number;
    serialStartIdx: number;
  } | null>(null);

  useEffect(() => {
    const found = savedScripts.find((s) => s.path === selectedPath);
    if (found && !running) setScenario(found.scenario);
  }, [selectedPath]);

  const stopRun = () => {
    setRunning(false);
    runStateRef.current = null;
  };

  // Real-time simulated-clock playback driven by worker frames.
  useEffect(() => {
    if (!running) return;
    const unsub = engine.subscribeTick(() => {
      const rs = runStateRef.current;
      const frame = engine.latestFrame as SimFrameExt | null;
      if (!rs || !frame) return;
      const elapsedMs = Math.max(0, frame.simTime * 1000 - rs.startSimMs);
      setPlayheadMs(Math.min(scenario.durationMs, elapsedMs));

      const rails = Object.values(frame.electrical.rails ?? {});
      if (rails[0]) rs.minRailV = Math.min(rs.minRailV, rails[0].voltageV);
      rs.maxCurrentA = Math.max(rs.maxCurrentA, Math.abs(frame.electrical.totalCurrentA ?? 0));
      if (frame.faults.brownout) rs.sawBrownout = true;

      const sorted = [...scenario.events].sort((a, b) => a.atMs - b.atMs);
      sorted.forEach((ev, idx) => {
        if (rs.fired.has(idx) || elapsedMs < ev.atMs) return;
        rs.fired.add(idx);
        let label = '';
        if (ev.type === 'env') {
          if (ev.key && ev.value !== undefined) {
            applyEnvKeyCompat(eng, ev.key, ev.value);
            label = `${ev.key} = ${ev.value}`;
          } else if (ev.componentId && ev.value !== undefined) {
            eng.setSensorValue(ev.componentId, ev.value);
            label = `${ev.componentId} = ${ev.value}`;
          }
        } else if (ev.type === 'button' && ev.componentId) {
          eng.setButton(ev.componentId, ev.pressed ?? true);
          label = `btn ${ev.componentId} ${ev.pressed === false ? 'UP' : 'DOWN'}`;
        } else if (ev.type === 'fault' && ev.componentId) {
          const ft = ev.fault && ev.fault !== 'clear' ? { type: ev.fault as SimFault, value: ev.value } : null;
          applyFaultCompat(eng, ev.componentId, ft);
          label = `fault ${ev.componentId}: ${ev.fault ?? 'clear'}`;
        } else if (ev.type === 'stall' && ev.componentId) {
          applyFaultCompat(eng, ev.componentId, ev.stalled ? { type: 'stall' } : null);
          label = `stall ${ev.componentId}: ${ev.stalled ? 'ON' : 'OFF'}`;
        }
        if (label) setFiredLog((prev) => [...prev, { atMs: Math.round(elapsedMs), label }]);
      });

      if (elapsedMs >= scenario.durationMs) {
        const serialAll = engine.serial.slice(rs.serialStartIdx).map((l) => l.text).join('\n');
        const res = evaluateAssertions(scenario, serialAll, rs.minRailV, rs.maxCurrentA, rs.sawBrownout, frame);
        setResults(res);
        setRunning(false);
        runStateRef.current = null;
        const passed = res.filter((r) => r.pass).length;
        onToast?.(`Scenario "${scenario.name}": ${passed}/${res.length} assertions passed.`);
      }
    });
    return unsub;
  }, [running, scenario, engine, eng, onToast]);

  const startRun = () => {
    setResults(null);
    setFiredLog([]);
    setPlayheadMs(0);
    // Apply initial environment map immediately at t=0.
    for (const [cid, val] of Object.entries(scenario.environment ?? {})) {
      eng.setSensorValue(cid, val);
    }
    const startFrame = engine.latestFrame;
    runStateRef.current = {
      startSimMs: (startFrame?.simTime ?? 0) * 1000,
      fired: new Set(),
      sawBrownout: false,
      minRailV: Infinity,
      maxCurrentA: 0,
      serialStartIdx: engine.serial.length,
    };
    if (engine.state.paused) engine.setPaused(false);
    setRunning(true);
  };

  const handleSave = () => {
    if (!onSaveTestScript) return;
    const cleanPath = selectedPath.startsWith('tests/') && selectedPath.endsWith('.json')
      ? selectedPath
      : `tests/${scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'scenario'}.json`;
    setSelectedPath(cleanPath);
    onSaveTestScript(cleanPath, JSON.stringify(scenario, null, 2));
    onToast?.(`Saved scenario to ${cleanPath}`);
  };

  const updateEvent = (idx: number, patch: Partial<SimScenarioEvent>) => {
    setScenario((s) => ({
      ...s,
      events: s.events.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    }));
  };

  const updateAssertion = (idx: number, patch: Partial<SimScenarioAssertion>) => {
    setScenario((s) => ({
      ...s,
      assertions: s.assertions.map((a, i) => (i === idx ? { ...a, ...patch } : a)),
    }));
  };

  const passedCount = results ? results.filter((r) => r.pass).length : 0;

  return (
    <aside className="sim-scenarios-panel" data-testid="sim-scenarios-panel">
      <div className="arena-panel-head">
        <b>Live Scenarios</b>
        <span className="mono">tests/*.json</span>
      </div>

      {/* Script picker + quick templates */}
      <div className="sim-scen-picker">
        <select
          value={savedScripts.some((s) => s.path === selectedPath) ? selectedPath : '__custom__'}
          onChange={(e) => {
            if (e.target.value === '__custom__') return;
            setSelectedPath(e.target.value);
            setResults(null);
          }}
          aria-label="Select saved test script"
        >
          {savedScripts.map((s) => (
            <option key={s.path} value={s.path}>
              {s.scenario.name} ({s.path})
            </option>
          ))}
          {!savedScripts.some((s) => s.path === selectedPath) && (
            <option value="__custom__">{scenario.name} (unsaved)</option>
          )}
        </select>
        <div className="sim-preset-row">
          <button type="button" className="sim-preset-chip" onClick={() => { setScenario(makeTemplate('day_night')); setSelectedPath('tests/day_night.json'); setResults(null); }}>
            Day↔Night
          </button>
          <button type="button" className="sim-preset-chip" onClick={() => { setScenario(makeTemplate('dry_wet')); setSelectedPath('tests/dry_wet.json'); setResults(null); }}>
            Dry→Wet
          </button>
          <button type="button" className="sim-preset-chip" onClick={() => { setScenario(makeTemplate('brownout')); setSelectedPath('tests/brownout.json'); setResults(null); }}>
            Power
          </button>
        </div>
      </div>

      {/* Run controls */}
      <div className="sim-scen-controls">
        <input
          type="text"
          value={scenario.name}
          onChange={(e) => setScenario((s) => ({ ...s, name: e.target.value }))}
          aria-label="Scenario name"
          placeholder="Scenario name"
        />
        <label className="sim-scen-dur mono">
          <span>Dur</span>
          <input
            type="number"
            min={500}
            max={30000}
            step={500}
            value={scenario.durationMs}
            onChange={(e) => setScenario((s) => ({ ...s, durationMs: Math.max(500, Math.min(30000, Number(e.target.value) || 4000)) }))}
          />
          <span>ms</span>
        </label>
      </div>

      <div className="sim-btn-actions">
        {!running ? (
          <button type="button" className="sim-act-btn" onClick={startRun} data-testid="sim-run-scenario-btn">
            ▶ Run Live Scenario
          </button>
        ) : (
          <button type="button" className="sim-act-btn is-stop" onClick={stopRun}>
            ■ Stop ({(playheadMs / 1000).toFixed(1)}s)
          </button>
        )}
        <button type="button" className="mini-btn" onClick={handleSave} disabled={!onSaveTestScript} title="Save to VFS tests/*.json (shared with AI agent)">
          Save
        </button>
      </div>

      {/* Keyframe Timeline strip */}
      <div className="sim-timeline-wrap">
        <div className="sim-timeline-bar">
          <div className="sim-timeline-playhead" style={{ left: `${Math.min(100, (playheadMs / Math.max(1, scenario.durationMs)) * 100)}%` }} />
          {scenario.events.map((ev, i) => (
            <span
              key={ev.id ?? i}
              className="sim-timeline-dot"
              style={{
                left: `${Math.min(100, (ev.atMs / Math.max(1, scenario.durationMs)) * 100)}%`,
                background: eventColor(ev.type),
              }}
              title={`${ev.atMs}ms · ${ev.type} ${ev.key ?? ev.componentId ?? ''} = ${ev.value ?? ev.fault ?? ev.pressed}`}
            />
          ))}
        </div>
        <div className="sim-timeline-axis mono">
          <span>0s</span>
          <span>{(scenario.durationMs / 2000).toFixed(1)}s</span>
          <span>{(scenario.durationMs / 1000).toFixed(1)}s</span>
        </div>
      </div>

      {/* Events editor */}
      <div className="sim-probe-section">
        <div className="sim-probe-sub-row">
          <span className="sim-probe-sub">Timed Events ({scenario.events.length})</span>
          <button
            type="button"
            className="mini-btn"
            onClick={() =>
              setScenario((s) => ({
                ...s,
                events: [...s.events, { id: `e${Date.now()}`, atMs: Math.round(s.durationMs / 2), type: 'env', key: 'light', value: 0.1 }],
              }))
            }
          >
            + Event
          </button>
        </div>
        <div className="sim-scen-list">
          {scenario.events.map((ev, idx) => (
            <div key={ev.id ?? idx} className="sim-scen-row">
              <input
                type="number"
                className="mono sim-scen-ms"
                min={0}
                max={scenario.durationMs}
                step={100}
                value={ev.atMs}
                onChange={(e) => updateEvent(idx, { atMs: Math.max(0, Number(e.target.value) || 0) })}
                aria-label="Event time ms"
              />
              <select
                value={ev.type}
                onChange={(e) => updateEvent(idx, { type: e.target.value as ScenarioEventType })}
                aria-label="Event type"
              >
                <option value="env">env</option>
                <option value="button">btn</option>
                <option value="fault">fault</option>
                <option value="stall">stall</option>
              </select>
              {ev.type === 'env' ? (
                <>
                  <select
                    value={ev.key ?? 'light'}
                    onChange={(e) => updateEvent(idx, { key: e.target.value as SimEnvKey, componentId: undefined })}
                  >
                    {ENV_KEYS.map((k) => (
                      <option key={k.id} value={k.id}>{k.label}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    className="mono sim-scen-val"
                    step={0.05}
                    value={ev.value ?? 0.5}
                    onChange={(e) => updateEvent(idx, { value: Number(e.target.value) })}
                  />
                </>
              ) : (
                <>
                  <select
                    value={ev.componentId ?? componentIds[0] ?? ''}
                    onChange={(e) => updateEvent(idx, { componentId: e.target.value })}
                  >
                    {componentIds.map((cid) => (
                      <option key={cid} value={cid}>{cid}</option>
                    ))}
                  </select>
                  {ev.type === 'fault' && (
                    <select
                      value={ev.fault ?? 'open'}
                      onChange={(e) => updateEvent(idx, { fault: e.target.value as SimFault | 'clear' })}
                    >
                      <option value="clear">clear</option>
                      {FAULT_OPTIONS.map((f) => (
                        <option key={f.id} value={f.id}>{f.id}</option>
                      ))}
                    </select>
                  )}
                  {ev.type === 'button' && (
                    <button type="button" className="mini-btn" onClick={() => updateEvent(idx, { pressed: !(ev.pressed ?? true) })}>
                      {ev.pressed === false ? 'UP' : 'DN'}
                    </button>
                  )}
                  {ev.type === 'stall' && (
                    <button type="button" className="mini-btn" onClick={() => updateEvent(idx, { stalled: !ev.stalled })}>
                      {ev.stalled ? 'ON' : 'OFF'}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="sim-scen-del"
                onClick={() => setScenario((s) => ({ ...s, events: s.events.filter((_, i) => i !== idx) }))}
                title="Remove event"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Assertions editor */}
      <div className="sim-probe-section">
        <div className="sim-probe-sub-row">
          <span className="sim-probe-sub">Assertions ({scenario.assertions.length})</span>
          <button
            type="button"
            className="mini-btn"
            onClick={() =>
              setScenario((s) => ({
                ...s,
                assertions: [...s.assertions, { id: `a${Date.now()}`, check: 'no_brownout' }],
              }))
            }
          >
            + Assert
          </button>
        </div>
        <div className="sim-scen-list">
          {scenario.assertions.map((a, idx) => (
            <div key={a.id ?? idx} className="sim-scen-row">
              <select
                value={a.check}
                onChange={(e) => updateAssertion(idx, { check: e.target.value as ScenarioAssertionCheck })}
              >
                {ASSERTION_CHECKS.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
              {(a.check === 'serial_contains' || a.check === 'serial_not_contains') && (
                <input
                  type="text"
                  placeholder="text…"
                  value={a.expected ?? ''}
                  onChange={(e) => updateAssertion(idx, { expected: e.target.value })}
                />
              )}
              {(a.check === 'pin_high' || a.check === 'pin_low' || a.check === 'pwm_range') && (
                <input
                  type="text"
                  className="mono"
                  placeholder="D9"
                  value={a.target ?? ''}
                  onChange={(e) => updateAssertion(idx, { target: e.target.value })}
                />
              )}
              {(a.check === 'min_rail_v' || a.check === 'pwm_range') && (
                <input
                  type="number"
                  className="mono sim-scen-val"
                  step={0.1}
                  placeholder="min"
                  value={a.min ?? ''}
                  onChange={(e) => updateAssertion(idx, { min: Number(e.target.value) })}
                />
              )}
              {a.check === 'max_current_a' && (
                <input
                  type="number"
                  className="mono sim-scen-val"
                  step={0.1}
                  placeholder="max"
                  value={a.max ?? ''}
                  onChange={(e) => updateAssertion(idx, { max: Number(e.target.value) })}
                />
              )}
              <button
                type="button"
                className="sim-scen-del"
                onClick={() => setScenario((s) => ({ ...s, assertions: s.assertions.filter((_, i) => i !== idx) }))}
                title="Remove assertion"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Live fired log */}
      {firedLog.length > 0 && (
        <div className="sim-probe-section">
          <div className="sim-probe-sub">Events Fired</div>
          <div className="sim-fired-log mono">
            {firedLog.map((f, i) => (
              <div key={i}><span>[{(f.atMs / 1000).toFixed(2)}s]</span> {f.label}</div>
            ))}
          </div>
        </div>
      )}

      {/* Results */}
      {results && (
        <div className="sim-probe-section" data-testid="sim-scenario-results">
          <div className="sim-probe-sub-row">
            <span className="sim-probe-sub">Results</span>
            <span className={`sim-chip ${passedCount === results.length ? 'is-ok' : 'is-bad'}`}>
              {passedCount}/{results.length} PASS
            </span>
          </div>
          <div className="sim-result-list">
            {results.map((r) => (
              <div key={r.id} className={`sim-result-row ${r.pass ? 'is-pass' : 'is-fail'}`}>
                <span className={`sim-chip ${r.pass ? 'is-ok' : 'is-bad'}`}>{r.pass ? 'PASS' : 'FAIL'}</span>
                <span className="sim-result-label">{r.label}</span>
                <em className="mono">{r.actual}</em>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
