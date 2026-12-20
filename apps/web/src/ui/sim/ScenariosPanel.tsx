import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import {
  SCENARIO_PRESETS,
  cloneScenarioPreset,
  exportArenaScenario,
  importArenaScenario,
  sampleAllActorPoses,
  sampleEnvironmentAt,
  type ArenaScenarioDocument,
  type ArenaValidationIssue,
} from '../../sim/arena/scenarios';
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

function presetToSimScenario(preset: ArenaScenarioDocument): SimScenario {
  const events: SimScenarioEvent[] = [];
  preset.keyframes.forEach((kf, idx) => {
    const atMs = Math.round(kf.atS * 1000);
    if (kf.light !== undefined) {
      events.push({ id: `kf-${idx}-light`, atMs, type: 'env', key: 'light', value: kf.light });
    }
    if (kf.temperatureC !== undefined) {
      events.push({ id: `kf-${idx}-temp`, atMs, type: 'env', key: 'temperatureC', value: kf.temperatureC });
    }
    if (kf.rain !== undefined) {
      events.push({ id: `kf-${idx}-rain`, atMs, type: 'env', key: 'rain', value: kf.rain });
    }
    if (kf.waterLevelM !== undefined) {
      events.push({ id: `kf-${idx}-water`, atMs, type: 'env', key: 'waterLevel', value: Math.min(1, kf.waterLevelM) });
    }
  });
  return {
    name: preset.name,
    durationMs: Math.max(500, Math.min(30000, Math.round(preset.durationS * 1000))),
    environment: {},
    events,
    assertions: [{ id: 'a1', check: 'no_brownout', description: 'No brownout during preset scenario' }],
  };
}

function validateSimScenario(scenario: SimScenario): string[] {
  const issues: string[] = [];
  if (!scenario.name.trim()) issues.push('Scenario name is required.');
  if (!Number.isFinite(scenario.durationMs) || scenario.durationMs < 500 || scenario.durationMs > 30000) {
    issues.push('Duration must be between 500 ms and 30000 ms.');
  }
  scenario.events.forEach((ev, idx) => {
    if (!Number.isFinite(ev.atMs) || ev.atMs < 0) {
      issues.push(`Event #${idx + 1} has an invalid timestamp.`);
    } else if (ev.atMs > scenario.durationMs) {
      issues.push(`Event #${idx + 1} (${ev.atMs} ms) is beyond duration (${scenario.durationMs} ms).`);
    }
    if (ev.type === 'env' && ev.value !== undefined && !Number.isFinite(ev.value)) {
      issues.push(`Event #${idx + 1} has a non-finite value.`);
    }
  });
  scenario.assertions.forEach((a, idx) => {
    if ((a.check === 'serial_contains' || a.check === 'serial_not_contains') && !String(a.expected ?? '').trim()) {
      issues.push(`Assertion #${idx + 1} (${a.check}) needs expected text.`);
    }
    if ((a.check === 'pin_high' || a.check === 'pin_low' || a.check === 'pwm_range') && !String(a.target ?? '').trim()) {
      issues.push(`Assertion #${idx + 1} (${a.check}) needs a target pin.`);
    }
  });
  return issues;
}

function eventColor(t: ScenarioEventType): string {
  if (t === 'env') return '#2563eb';
  if (t === 'button') return '#16a34a';
  if (t === 'fault') return '#dc2626';
  return '#d97706';
}

function shortMotionKind(kind: string): string {
  if (kind === 'linear_patrol') return 'patrol';
  if (kind === 'waypoint_loop') return 'loop';
  return 'pendulum';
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
        actual = pass ? 'clean' : `found "${needle}"`;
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

const BADGE_STYLE = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 3,
  padding: '1px 6px',
  borderRadius: 999,
  background: '#f1f1ec',
  border: '1px solid #e0e0d8',
  fontSize: 9.5,
  color: '#3f3f3a',
} as const;

const ERROR_BOX_STYLE = {
  padding: '6px 8px',
  borderRadius: 6,
  background: '#fef2f2',
  border: '1px solid #fecaca',
  color: '#991b1b',
  fontSize: 10,
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
} as const;

const WARN_BOX_STYLE = {
  padding: '5px 8px',
  borderRadius: 6,
  background: '#fffbeb',
  border: '1px solid #fde68a',
  color: '#92400e',
  fontSize: 10,
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
} as const;

const EMPTY_BOX_STYLE = {
  padding: '6px 8px',
  borderRadius: 6,
  background: '#f7f7f4',
  border: '1px dashed #d6d6ce',
  color: '#6b6b64',
  fontSize: 10,
  textAlign: 'center',
} as const;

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
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [arenaScenario, setArenaScenario] = useState<ArenaScenarioDocument | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<ArenaValidationIssue[]>([]);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [firedLog, setFiredLog] = useState<Array<{ atMs: number; label: string }>>([]);
  const [results, setResults] = useState<AssertionResult[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const runStateRef = useRef<{
    startSimMs: number;
    fired: Set<number>;
    sawBrownout: boolean;
    minRailV: number;
    maxCurrentA: number;
    serialStartIdx: number;
    lastEnvSampleMs: number;
  } | null>(null);

  const scenarioIssues = useMemo(() => validateSimScenario(scenario), [scenario]);
  const actorPosePreview = useMemo(() => {
    if (!arenaScenario || arenaScenario.actors.length === 0) return {};
    return sampleAllActorPoses(arenaScenario.actors, playheadMs / 1000);
  }, [arenaScenario, playheadMs]);

  useEffect(() => {
    const found = savedScripts.find((s) => s.path === selectedPath);
    if (found && !running) setScenario(found.scenario);
  }, [selectedPath, savedScripts, running]);

  const stopRun = () => {
    setRunning(false);
    runStateRef.current = null;
  };

  const applyArenaScenario = (next: ArenaScenarioDocument, presetId: string | null) => {
    setArenaScenario(next);
    setActivePresetId(presetId);
    setScenario(presetToSimScenario(next));
    setSelectedPath(`tests/${next.id}.json`);
    setResults(null);
    setPlayheadMs(0);
    if (typeof engine.setArena === 'function') {
      engine.setArena(structuredClone(next.arena), { keepState: false });
    }
    if (next.keyframes.length > 0 && typeof engine.setEnvironment === 'function') {
      const envAt0 = sampleEnvironmentAt(next.keyframes, 0, next.arena.environment, next.loop ? next.durationS : undefined);
      engine.setEnvironment(envAt0);
    } else if (next.arena.environment && typeof engine.setEnvironment === 'function') {
      engine.setEnvironment(next.arena.environment);
    }
    onToast?.(`Loaded arena preset "${next.name}" (${next.actors.length} actors, ${next.keyframes.length} keyframes).`);
  };

  const handleSelectPreset = (presetId: string) => {
    if (!presetId) {
      setActivePresetId(null);
      setArenaScenario(null);
      return;
    }
    const cloned = cloneScenarioPreset(presetId);
    if (!cloned) return;
    applyArenaScenario(cloned, cloned.id);
  };

  const handleImportRaw = (raw: string) => {
    const res = importArenaScenario(raw);
    if (!res.ok) {
      setImportErrors(res.errors);
      setImportWarnings([]);
      return;
    }
    setImportErrors([]);
    setImportWarnings(res.warnings);
    setImportOpen(false);
    setImportText('');
    applyArenaScenario(res.value, null);
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    if (file.size > 256 * 1024) {
      setImportErrors([{ path: '$', message: `File exceeds max 256 KiB (${file.size} bytes)` }]);
      setImportOpen(true);
      return;
    }
    try {
      const text = await file.text();
      setImportText(text);
      handleImportRaw(text);
    } catch {
      setImportErrors([{ path: '$', message: 'Could not read selected file.' }]);
      setImportOpen(true);
    }
  };

  const handleExportArena = () => {
    const fallback = cloneScenarioPreset(SCENARIO_PRESETS[0].id);
    const target: ArenaScenarioDocument | undefined = arenaScenario ?? fallback;
    if (!target) return;
    try {
      const json = exportArenaScenario(target);
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${target.id}.arena.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      onToast?.(`Exported "${target.id}.arena.json"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed';
      setImportErrors([{ path: '$', message: msg }]);
      setImportOpen(true);
    }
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

      if (arenaScenario && arenaScenario.keyframes.length > 0 && typeof engine.setEnvironment === 'function') {
        if (elapsedMs - rs.lastEnvSampleMs >= 100) {
          rs.lastEnvSampleMs = elapsedMs;
          const sampled = sampleEnvironmentAt(
            arenaScenario.keyframes,
            elapsedMs / 1000,
            arenaScenario.arena.environment,
            arenaScenario.loop ? arenaScenario.durationS : undefined,
          );
          engine.setEnvironment(sampled);
        }
      }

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
  }, [running, scenario, arenaScenario, engine, eng, onToast]);

  const startRun = () => {
    setResults(null);
    setFiredLog([]);
    setPlayheadMs(0);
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
      lastEnvSampleMs: -1000,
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
    <aside className="sim-scenarios-panel" data-testid="sim-scenarios-panel" aria-label="Live Scenarios">
      <div className="arena-panel-head">
        <b>Live Scenarios</b>
        <span className="mono">tests/*.json</span>
      </div>

      {/* Arena Presets */}
      <div className="sim-probe-section" aria-label="Arena scenario presets">
        <div className="sim-probe-sub-row">
          <span className="sim-probe-sub">Arena Presets</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setImportOpen((v) => !v);
                setImportErrors([]);
              }}
              aria-expanded={importOpen}
              aria-controls="arena-json-import"
              data-testid="arena-import-toggle-btn"
            >
              Import
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={handleExportArena}
              aria-label="Export arena scenario JSON"
              data-testid="arena-export-btn"
            >
              Export
            </button>
          </div>
        </div>
        <select
          value={activePresetId ?? ''}
          onChange={(e) => handleSelectPreset(e.target.value)}
          aria-label="Select arena scenario preset"
          data-testid="arena-preset-select"
        >
          <option value="">Choose a curated arena preset…</option>
          {SCENARIO_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.actors.length}A · {p.keyframes.length}K)
            </option>
          ))}
        </select>
        <div className="sim-preset-row" role="group" aria-label="Quick arena presets">
          {SCENARIO_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`sim-preset-chip${activePresetId === p.id ? ' is-active' : ''}`}
              aria-pressed={activePresetId === p.id}
              onClick={() => handleSelectPreset(p.id)}
              title={p.description}
            >
              {p.name.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Summary badges */}
        {arenaScenario ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }} aria-label="Active arena summary" data-testid="arena-summary-badges">
            <span style={BADGE_STYLE} title="Dynamic moving actors">
              <b>{arenaScenario.actors.length}</b> actors
            </span>
            <span style={BADGE_STYLE} title="Environment keyframes">
              <b>{arenaScenario.keyframes.length}</b> keyframes
            </span>
            <span style={BADGE_STYLE} title="Static arena obstacles">
              <b>{arenaScenario.arena.obstacles.length}</b> obstacles
            </span>
            <span style={BADGE_STYLE} title="Surface friction and IR patches">
              <b>{arenaScenario.arena.patches.length}</b> patches
            </span>
            <span style={BADGE_STYLE} className="mono">
              {arenaScenario.durationS}s{arenaScenario.loop ? ' · loop' : ''}
            </span>
          </div>
        ) : (
          <div style={EMPTY_BOX_STYLE} data-testid="arena-empty-state">
            No arena preset active — select one above or import a validated <code>.arena.json</code>.
          </div>
        )}

        {/* Actor roster preview */}
        {arenaScenario && arenaScenario.actors.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }} aria-label="Dynamic actors list">
            {arenaScenario.actors.map((actor) => {
              const pose = actorPosePreview[actor.id];
              return (
                <div
                  key={actor.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 9.5,
                    padding: '2px 6px',
                    borderRadius: 5,
                    background: '#f7f7f4',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {actor.label ?? actor.id}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, flex: '0 0 auto' }}>
                    <span style={BADGE_STYLE}>{shortMotionKind(actor.motion.kind)}</span>
                    {pose && (
                      <span className="mono" style={{ color: '#6b6b64', fontSize: 9 }}>
                        ({pose.position[0].toFixed(2)},{pose.position[1].toFixed(2)})
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Validated JSON Import Drawer */}
        {importOpen && (
          <div id="arena-json-import" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="Upload arena scenario JSON file"
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
              style={{ fontSize: 10 }}
            />
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={4}
              placeholder='Paste ArenaScenario JSON (version "1.0")…'
              aria-label="Arena scenario JSON text"
              className="mono"
              style={{
                width: '100%',
                fontSize: 9.5,
                padding: 6,
                border: '1px solid #d6d6ce',
                borderRadius: 6,
                resize: 'vertical',
              }}
            />
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="mini-btn"
                onClick={() => handleImportRaw(importText)}
                data-testid="arena-import-apply-btn"
              >
                Validate &amp; Load
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={() => {
                  setImportOpen(false);
                  setImportErrors([]);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {importErrors.length > 0 && (
          <div role="alert" style={ERROR_BOX_STYLE} data-testid="arena-validation-errors">
            <b>Invalid arena scenario JSON:</b>
            {importErrors.slice(0, 6).map((err, i) => (
              <span key={`${err.path}-${i}`} className="mono">
                {err.path}: {err.message}
              </span>
            ))}
            {importErrors.length > 6 && <span>…and {importErrors.length - 6} more errors.</span>}
          </div>
        )}

        {importWarnings.length > 0 && (
          <div role="status" style={WARN_BOX_STYLE}>
            {importWarnings.map((w, i) => (
              <span key={i}>{w}</span>
            ))}
          </div>
        )}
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
          {savedScripts.length === 0 && (
            <option value="__custom__">{scenario.name} (no saved scripts)</option>
          )}
          {savedScripts.map((s) => (
            <option key={s.path} value={s.path}>
              {s.scenario.name} ({s.path})
            </option>
          ))}
          {savedScripts.length > 0 && !savedScripts.some((s) => s.path === selectedPath) && (
            <option value="__custom__">{scenario.name} (unsaved)</option>
          )}
        </select>
        <div className="sim-preset-row" role="group" aria-label="Quick test templates">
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
            aria-label="Scenario duration in milliseconds"
            onChange={(e) => setScenario((s) => ({ ...s, durationMs: Math.max(500, Math.min(30000, Number(e.target.value) || 4000)) }))}
          />
          <span>ms</span>
        </label>
      </div>

      {scenarioIssues.length > 0 && (
        <div role="alert" style={WARN_BOX_STYLE} data-testid="scenario-validation-warnings">
          {scenarioIssues.map((msg, i) => (
            <span key={i}>⚠ {msg}</span>
          ))}
        </div>
      )}

      <div className="sim-btn-actions">
        {!running ? (
          <button
            type="button"
            className="sim-act-btn"
            onClick={startRun}
            disabled={scenarioIssues.length > 0}
            data-testid="sim-run-scenario-btn"
          >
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
      <div className="sim-timeline-wrap" aria-label="Scenario timeline">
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
            aria-label="Add timed event"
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
        {scenario.events.length === 0 ? (
          <div style={EMPTY_BOX_STYLE}>No timed events yet — click + Event or choose a template.</div>
        ) : (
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
                  aria-label={`Event ${idx + 1} time ms`}
                />
                <select
                  value={ev.type}
                  onChange={(e) => updateEvent(idx, { type: e.target.value as ScenarioEventType })}
                  aria-label={`Event ${idx + 1} type`}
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
                      aria-label={`Event ${idx + 1} environment key`}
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
                      aria-label={`Event ${idx + 1} value`}
                      value={ev.value ?? 0.5}
                      onChange={(e) => updateEvent(idx, { value: Number(e.target.value) })}
                    />
                  </>
                ) : (
                  <>
                    <select
                      value={ev.componentId ?? componentIds[0] ?? ''}
                      aria-label={`Event ${idx + 1} component`}
                      onChange={(e) => updateEvent(idx, { componentId: e.target.value })}
                    >
                      {componentIds.length === 0 && <option value="">No components</option>}
                      {componentIds.map((cid) => (
                        <option key={cid} value={cid}>{cid}</option>
                      ))}
                    </select>
                    {ev.type === 'fault' && (
                      <select
                        value={ev.fault ?? 'open'}
                        aria-label={`Event ${idx + 1} fault type`}
                        onChange={(e) => updateEvent(idx, { fault: e.target.value as SimFault | 'clear' })}
                      >
                        <option value="clear">clear</option>
                        {FAULT_OPTIONS.map((f) => (
                          <option key={f.id} value={f.id}>{f.id}</option>
                        ))}
                      </select>
                    )}
                    {ev.type === 'button' && (
                      <button
                        type="button"
                        className="mini-btn"
                        aria-label={`Toggle event ${idx + 1} button state`}
                        onClick={() => updateEvent(idx, { pressed: !(ev.pressed ?? true) })}
                      >
                        {ev.pressed === false ? 'UP' : 'DN'}
                      </button>
                    )}
                    {ev.type === 'stall' && (
                      <button
                        type="button"
                        className="mini-btn"
                        aria-label={`Toggle event ${idx + 1} stall state`}
                        onClick={() => updateEvent(idx, { stalled: !ev.stalled })}
                      >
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
                  aria-label={`Remove event ${idx + 1}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Assertions editor */}
      <div className="sim-probe-section">
        <div className="sim-probe-sub-row">
          <span className="sim-probe-sub">Assertions ({scenario.assertions.length})</span>
          <button
            type="button"
            className="mini-btn"
            aria-label="Add assertion"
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
        {scenario.assertions.length === 0 ? (
          <div style={EMPTY_BOX_STYLE}>No assertions configured — click + Assert to verify checks automatically.</div>
        ) : (
          <div className="sim-scen-list">
            {scenario.assertions.map((a, idx) => (
              <div key={a.id ?? idx} className="sim-scen-row">
                <select
                  value={a.check}
                  aria-label={`Assertion ${idx + 1} check`}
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
                    aria-label={`Assertion ${idx + 1} expected text`}
                    value={a.expected ?? ''}
                    onChange={(e) => updateAssertion(idx, { expected: e.target.value })}
                  />
                )}
                {(a.check === 'pin_high' || a.check === 'pin_low' || a.check === 'pwm_range') && (
                  <input
                    type="text"
                    className="mono"
                    placeholder="D9"
                    aria-label={`Assertion ${idx + 1} target pin`}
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
                    aria-label={`Assertion ${idx + 1} minimum`}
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
                    aria-label={`Assertion ${idx + 1} maximum`}
                    value={a.max ?? ''}
                    onChange={(e) => updateAssertion(idx, { max: Number(e.target.value) })}
                  />
                )}
                <button
                  type="button"
                  className="sim-scen-del"
                  onClick={() => setScenario((s) => ({ ...s, assertions: s.assertions.filter((_, i) => i !== idx) }))}
                  title="Remove assertion"
                  aria-label={`Remove assertion ${idx + 1}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live fired log */}
      {firedLog.length > 0 && (
        <div className="sim-probe-section" aria-live="polite">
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
        <div className="sim-probe-section" data-testid="sim-scenario-results" aria-live="polite">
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
