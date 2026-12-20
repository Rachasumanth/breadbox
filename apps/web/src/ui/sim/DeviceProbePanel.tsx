import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimState, useSimTick } from '../../sim/useSimEngine';
import { formatSolarClock } from '@breadbox/physics/sun';
import {
  FAULT_OPTIONS,
  applyEnvKeyCompat,
  applyFaultCompat,
  clearOverrideCompat,
  extractRgbFromPins,
  formatRgbCss,
  getComponentMeta,
  getComponentPins,
  getSimCapabilities,
  type SimEngineExt,
  type SimFault,
  type SimFrameExt,
} from './simHelpers';

type StimulusMode = 'auto' | 'override' | 'sweep';

interface EnvPreset {
  id: string;
  label: string;
  title: string;
  apply: (eng: SimEngineExt) => void;
}

const ENV_PRESETS: EnvPreset[] = [
  {
    id: 'day',
    label: 'Day',
    title: 'Midday sun, 26°C, calm and dry',
    apply: (e) => {
      e.setSolarTime({ timeOfDayH: 12, cloudTransmission: 1 });
      applyEnvKeyCompat(e, 'temperatureC', 26);
      applyEnvKeyCompat(e, 'rain', 0);
      e.setEnvironment({ wind: { speedMps: 0, dirDeg: 0, gustiness: 0.2 } });
    },
  },
  {
    id: 'dusk',
    label: 'Dusk',
    title: 'Twilight / hysteresis zone (light 45%, 20°C)',
    apply: (e) => {
      // Manual 45% light keeps the traffic-light hysteresis demo inside the 35-42% ADC band.
      applyEnvKeyCompat(e, 'light', 0.45);
      applyEnvKeyCompat(e, 'temperatureC', 20);
      applyEnvKeyCompat(e, 'rain', 0);
      e.setEnvironment({ wind: { speedMps: 0.6, dirDeg: 25, gustiness: 0.25 } });
    },
  },
  {
    id: 'night',
    label: 'Night',
    title: 'Sun below the horizon (dark, 16°C)',
    apply: (e) => {
      e.setSolarTime({ timeOfDayH: 22, cloudTransmission: 1 });
      applyEnvKeyCompat(e, 'temperatureC', 16);
      applyEnvKeyCompat(e, 'rain', 0);
      e.setEnvironment({ wind: { speedMps: 0, dirDeg: 0, gustiness: 0.2 } });
    },
  },
  {
    id: 'storm',
    label: 'Storm',
    title: 'Overcast, rain 85%, wind 12 m/s, 18°C',
    apply: (e) => {
      e.setSolarTime({ timeOfDayH: 17.5, cloudTransmission: 0.35 });
      applyEnvKeyCompat(e, 'rain', 0.85);
      applyEnvKeyCompat(e, 'temperatureC', 18);
      applyEnvKeyCompat(e, 'humidity', 92);
      e.setEnvironment({ wind: { speedMps: 12, dirDeg: 45, gustiness: 0.6 } });
    },
  },
  {
    id: 'dry',
    label: 'Dry',
    title: 'Hot & dry soil/air (water 10%, humidity 25%, 32°C)',
    apply: (e) => {
      applyEnvKeyCompat(e, 'waterLevel', 0.1);
      applyEnvKeyCompat(e, 'humidity', 25);
      applyEnvKeyCompat(e, 'temperatureC', 32);
      applyEnvKeyCompat(e, 'rain', 0);
    },
  },
  {
    id: 'wet',
    label: 'Wet',
    title: 'Saturated soil / wet (water 90%, humidity 85%, rain 35%)',
    apply: (e) => {
      applyEnvKeyCompat(e, 'waterLevel', 0.9);
      applyEnvKeyCompat(e, 'humidity', 85);
      applyEnvKeyCompat(e, 'rain', 0.35);
    },
  },
];

function primaryReadout(
  cid: string,
  meta: ReturnType<typeof getComponentMeta>,
  frame: SimFrameExt | null,
  doc: ProjectDoc | null,
): { text: string; swatch?: string; active: boolean } {
  const mcu = frame?.mcu;
  const ma = frame?.electrical?.deviceCurrentsMa?.[cid];
  const maSuffix = ma !== undefined && ma > 0.2 ? ` · ${ma.toFixed(0)}mA` : '';

  if (meta.isRgbLed) {
    const rgb = extractRgbFromPins(frame, doc, cid);
    if (rgb) {
      const active = rgb.r > 0.05 || rgb.g > 0.05 || rgb.b > 0.05;
      const text = `R${Math.round(rgb.r * 100)} G${Math.round(rgb.g * 100)} B${Math.round(rgb.b * 100)}`;
      return { text, swatch: active ? formatRgbCss(rgb) : '#2a2a2a', active };
    }
    return { text: 'off', swatch: '#2a2a2a', active: false };
  }
  if (meta.isSingleLed) {
    const duty = mcu?.leds?.[cid] ?? 0;
    return { text: `${Math.round(duty * 100)}%${maSuffix}`, active: duty > 0.05 };
  }
  if (meta.isRelay) {
    const on = !!mcu?.relays?.[cid]?.on;
    return { text: `${on ? 'ON' : 'OFF'}${maSuffix}`, active: on };
  }
  if (meta.isPump) {
    const p = frame?.electrical?.pumps?.[cid];
    const on = !!p?.on;
    return { text: `${on ? 'ON' : 'OFF'}${maSuffix}`, active: on };
  }
  if (meta.isBuzzer) {
    const b = mcu?.buzzers?.[cid];
    return { text: b?.on ? `${Math.round(b.freqHz || 0)} Hz` : 'silent', active: !!b?.on };
  }
  if (meta.isMotor) {
    const m = frame?.electrical?.motors?.[cid];
    if (m) return { text: `${Math.round(m.duty * 100)}% · ${m.currentA.toFixed(2)}A`, active: Math.abs(m.duty) > 0.03 };
  }
  if (meta.isServo) {
    const s = frame?.electrical?.servos?.[cid];
    if (s) return { text: `${Math.round(s.actualDeg)}°`, active: Math.abs(s.actualDeg - s.targetDeg) > 1 };
  }
  const sensorVal = frame?.sensors?.[cid] ?? mcu?.sensors?.[cid];
  if (sensorVal !== undefined && Number.isFinite(sensorVal.value)) {
    const v = sensorVal.value;
    const unit = sensorVal.unit ?? '';
    return { text: unit ? `${v.toFixed(v < 10 ? 2 : 0)}${unit}` : `${Math.round(v * 100)}%`, active: true };
  }
  if (ma !== undefined && ma > 0.1) return { text: `${ma.toFixed(1)} mA`, active: true };
  return { text: meta.isMcu ? 'MCU' : meta.isPower ? 'PWR' : 'idle', active: false };
}

function DeviceProbeCard({
  cid,
  doc,
  catalog,
  engine,
  frame,
  onClose,
}: {
  cid: string;
  doc: ProjectDoc | null;
  catalog: Part[];
  engine: SimEngineExt;
  frame: SimFrameExt | null;
  onClose: () => void;
}) {
  const state = useSimState(engine);
  const meta = getComponentMeta(doc, catalog, cid);
  const pins = useMemo(() => getComponentPins(doc, cid), [doc, cid]);
  const sensorDef = (state.manifest?.sensors ?? []).find((s) => s.id === cid || s.componentId === cid);
  const isOverridableSensor = !!sensorDef || meta.isSensor;
  const hasOverride = state.sensorValues[cid] !== undefined;
  const [stimMode, setStimMode] = useState<StimulusMode>(hasOverride ? 'override' : 'auto');
  const [sweepMin, setSweepMin] = useState(0);
  const [sweepMax, setSweepMax] = useState(1);
  const [sweepPeriodS, setSweepPeriodS] = useState(4);
  const [sagV, setSagV] = useState(3.6);
  const [btnLatched, setBtnLatched] = useState(false);
  const sweepPhaseRef = useRef(0);

  useEffect(() => {
    setStimMode(state.sensorValues[cid] !== undefined ? 'override' : 'auto');
    setBtnLatched(false);
  }, [cid]);

  // Triangle-wave sweep stimulus (cleaned up on unmount / mode / part change).
  useEffect(() => {
    if (stimMode !== 'sweep' || !isOverridableSensor) return;
    sweepPhaseRef.current = 0;
    const stepMs = 80;
    const timer = window.setInterval(() => {
      const periodMs = Math.max(500, sweepPeriodS * 1000);
      sweepPhaseRef.current = (sweepPhaseRef.current + stepMs / periodMs) % 1;
      const tri = sweepPhaseRef.current < 0.5 ? sweepPhaseRef.current * 2 : 2 - sweepPhaseRef.current * 2;
      const lo = Math.min(sweepMin, sweepMax);
      const hi = Math.max(sweepMin, sweepMax);
      engine.setSensorValue(cid, lo + tri * (hi - lo));
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [stimMode, isOverridableSensor, sweepMin, sweepMax, sweepPeriodS, cid, engine]);

  const activeFault = frame?.injectedFaults?.[cid] ?? state.injectedFaults?.[cid] ?? null;
  const rails = frame?.electrical?.rails ?? {};
  const mainRailV = Object.values(rails)[0]?.voltageV ?? 5;
  const deviceMa = frame?.electrical?.deviceCurrentsMa?.[cid];
  const motorInfo = frame?.electrical?.motors?.[cid];
  const servoInfo = frame?.electrical?.servos?.[cid];
  const pumpInfo = frame?.electrical?.pumps?.[cid];
  const computedMa =
    deviceMa ??
    (motorInfo ? Math.abs(motorInfo.currentA) * 1000 : undefined) ??
    (servoInfo ? Math.abs(servoInfo.currentA) * 1000 : undefined) ??
    (pumpInfo ? Math.abs(pumpInfo.currentA) * 1000 : undefined);
  const powerMw = computedMa !== undefined ? computedMa * mainRailV : undefined;

  const liveSensor = frame?.sensors?.[cid] ?? frame?.mcu?.sensors?.[cid];
  const sensorNorm =
    state.sensorValues[cid] !== undefined
      ? state.sensorValues[cid]
      : liveSensor && Number.isFinite(liveSensor.value) && liveSensor.value >= 0 && liveSensor.value <= 1
        ? liveSensor.value
        : 0.5;

  const rgb = meta.isRgbLed ? extractRgbFromPins(frame, doc, cid) : null;
  const displayState = meta.isDisplay ? frame?.mcu?.displays?.[cid] : null;
  const canInjectFault = typeof engine.setFault === 'function';

  const faultList = meta.isMotor || meta.isServo
    ? FAULT_OPTIONS
    : FAULT_OPTIONS.filter((f) => f.id !== 'stall');

  return (
    <div className="sim-probe-card" data-testid={`sim-probe-${cid}`}>
      <div className="sim-probe-head">
        <div className="sim-probe-title">
          <b>{meta.label}</b>
          <span className="mono">{cid} · {meta.partId}</span>
        </div>
        <button type="button" className="mini-btn" onClick={onClose} aria-label="Close probe">
          ✕
        </button>
      </div>

      {activeFault && (
        <div className="sim-probe-fault-banner">
          <span>Fault: <b>{activeFault.type}</b>{activeFault.value !== undefined ? ` (${activeFault.value})` : ''}</span>
          <button type="button" className="mini-btn" onClick={() => applyFaultCompat(engine, cid, null)}>Clear</button>
        </div>
      )}

      {/* Live electrical summary */}
      <div className="sim-probe-metrics mono">
        <div>
          <span>Current</span>
          <b>{computedMa !== undefined ? `${computedMa.toFixed(1)} mA` : '—'}</b>
        </div>
        <div>
          <span>Power</span>
          <b>{powerMw !== undefined ? `${powerMw.toFixed(0)} mW` : '—'}</b>
        </div>
        <div>
          <span>Rail</span>
          <b>{mainRailV.toFixed(2)} V</b>
        </div>
      </div>

      {/* Live RGB preview */}
      {meta.isRgbLed && rgb && (
        <div className="sim-probe-rgb">
          <span className="sim-rgb-lamp" style={{ background: formatRgbCss(rgb), boxShadow: (rgb.r + rgb.g + rgb.b) > 0.1 ? `0 0 12px ${formatRgbCss(rgb)}` : 'none' }} />
          <div className="sim-rgb-bars mono">
            <div><span>R</span><i><b style={{ width: `${Math.round(rgb.r * 100)}%`, background: '#ef4444' }} /></i><em>{Math.round(rgb.r * 100)}%</em></div>
            <div><span>G</span><i><b style={{ width: `${Math.round(rgb.g * 100)}%`, background: '#22c55e' }} /></i><em>{Math.round(rgb.g * 100)}%</em></div>
            <div><span>B</span><i><b style={{ width: `${Math.round(rgb.b * 100)}%`, background: '#3b82f6' }} /></i><em>{Math.round(rgb.b * 100)}%</em></div>
          </div>
        </div>
      )}

      {/* Live Display text preview */}
      {displayState && (Array.isArray(displayState.lines) || Array.isArray(displayState.text)) && (
        <pre className="sim-display-mini mono">{(displayState.lines ?? displayState.text).join('\n')}</pre>
      )}

      {/* Live pins */}
      {pins.length > 0 && (
        <div className="sim-probe-section">
          <div className="sim-probe-sub">Attached Pins</div>
          <div className="sim-pin-table mono">
            {pins.map((p) => {
              const rawPin = p.mcuPin ? frame?.mcu?.pins?.[p.mcuPin] : frame?.mcu?.pins?.[p.pinId];
              const isHigh = rawPin !== undefined && rawPin > 0.5;
              const isPwm = rawPin !== undefined && rawPin > 0.01 && rawPin < 0.99;
              const volt = rawPin !== undefined ? `${(rawPin * mainRailV).toFixed(2)}V` : '—';
              return (
                <div key={`${p.pinId}-${p.netId}`} className="sim-pin-row">
                  <span className={`sim-pin-dot ${isHigh ? 'is-high' : isPwm ? 'is-pwm' : ''}`} />
                  <b>{p.pinId}</b>
                  <span className="dim">{p.mcuPin ? `→ ${p.mcuPin}` : p.netId}</span>
                  <em>{rawPin !== undefined ? (isPwm ? `${Math.round(rawPin * 100)}% PWM` : volt) : '—'}</em>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Button press / latch */}
      {meta.isButton && (
        <div className="sim-probe-section">
          <div className="sim-probe-sub">Manual Actuation</div>
          <div className="sim-btn-actions">
            <button
              type="button"
              className="sim-act-btn"
              onPointerDown={() => engine.setButton(cid, true)}
              onPointerUp={() => { if (!btnLatched) engine.setButton(cid, false); }}
              onPointerLeave={() => { if (!btnLatched) engine.setButton(cid, false); }}
              data-testid={`sim-button-press-${cid}`}
            >
              Hold to Press
            </button>
            <button
              type="button"
              className={`sim-seg ${btnLatched ? 'is-active' : ''}`}
              onClick={() => {
                const next = !btnLatched;
                setBtnLatched(next);
                engine.setButton(cid, next);
              }}
            >
              {btnLatched ? 'Latched ON' : 'Latch'}
            </button>
          </div>
        </div>
      )}

      {/* Sensor Auto / Override / Sweep */}
      {isOverridableSensor && (
        <div className="sim-probe-section">
          <div className="sim-probe-sub-row">
            <span className="sim-probe-sub">Stimulus Mode</span>
            {liveSensor && Number.isFinite(liveSensor.value) && (
              <span className="mono sim-live-read">
                {liveSensor.value.toFixed(liveSensor.value < 10 ? 2 : 0)}{liveSensor.unit ? ` ${liveSensor.unit}` : ''}
              </span>
            )}
          </div>
          <div className="sim-mode-seg">
            {(['auto', 'override', 'sweep'] as StimulusMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`sim-seg ${stimMode === m ? 'is-active' : ''}`}
                onClick={() => {
                  setStimMode(m);
                  if (m === 'auto') clearOverrideCompat(engine, cid);
                }}
              >
                {m === 'auto' ? 'Auto' : m === 'override' ? 'Hold' : 'Sweep'}
              </button>
            ))}
          </div>
          {stimMode === 'override' && (
            <label className="arena-env-row" style={{ marginTop: 4 }}>
              <span className="arena-env-name">Value</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(sensorNorm * 100)}
                onChange={(e) => engine.setSensorValue(cid, Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(sensorNorm * 100)}%</b>
            </label>
          )}
          {stimMode === 'sweep' && (
            <div className="arena-env-list" style={{ marginTop: 4 }}>
              <label className="arena-env-row">
                <span className="arena-env-name">Min</span>
                <input type="range" min={0} max={100} value={Math.round(sweepMin * 100)} onChange={(e) => setSweepMin(Number(e.target.value) / 100)} />
                <b className="mono">{Math.round(sweepMin * 100)}%</b>
              </label>
              <label className="arena-env-row">
                <span className="arena-env-name">Max</span>
                <input type="range" min={0} max={100} value={Math.round(sweepMax * 100)} onChange={(e) => setSweepMax(Number(e.target.value) / 100)} />
                <b className="mono">{Math.round(sweepMax * 100)}%</b>
              </label>
              <label className="arena-env-row">
                <span className="arena-env-name">Period</span>
                <input type="range" min={1} max={12} step={0.5} value={sweepPeriodS} onChange={(e) => setSweepPeriodS(Number(e.target.value))} />
                <b className="mono">{sweepPeriodS}s</b>
              </label>
            </div>
          )}
        </div>
      )}

      {/* Fault injection */}
      <div className="sim-probe-section">
        <div className="sim-probe-sub">Fault Injection</div>
        <div className="sim-fault-grid">
          <button
            type="button"
            className={`sim-seg ${!activeFault ? 'is-active' : ''}`}
            disabled={!canInjectFault}
            onClick={() => applyFaultCompat(engine, cid, null)}
            title="Clear injected fault"
          >
            None
          </button>
          {faultList.map((f) => {
            const on = activeFault?.type === f.id;
            return (
              <button
                key={f.id}
                type="button"
                className={`sim-seg ${on ? 'is-fault' : ''}`}
                disabled={!canInjectFault}
                title={canInjectFault ? f.hint : 'Fault injection requires updated sim worker'}
                onClick={() =>
                  applyFaultCompat(
                    engine,
                    cid,
                    on ? null : f.id === 'rail_sag' ? { type: f.id, value: sagV } : { type: f.id },
                  )
                }
              >
                {f.label}
              </button>
            );
          })}
        </div>
        {activeFault?.type === 'rail_sag' && (
          <label className="arena-env-row" style={{ marginTop: 4 }}>
            <span className="arena-env-name">Sag V</span>
            <input
              type="range"
              min={25}
              max={48}
              value={Math.round(sagV * 10)}
              onChange={(e) => {
                const v = Number(e.target.value) / 10;
                setSagV(v);
                applyFaultCompat(engine, cid, { type: 'rail_sag', value: v });
              }}
            />
            <b className="mono">{sagV.toFixed(1)}V</b>
          </label>
        )}
      </div>
    </div>
  );
}

export function DeviceProbePanel({
  doc,
  catalog,
  engine,
  selectedComponentId,
  onSelectComponent,
}: {
  doc: ProjectDoc | null;
  catalog: Part[];
  engine: SimEngineClient;
  selectedComponentId: string | null;
  onSelectComponent: (id: string | null) => void;
}) {
  useSimTick(engine);
  const state = useSimState(engine);
  const eng = engine as SimEngineExt;
  const frame = engine.latestFrame as SimFrameExt | null;
  const caps = useMemo(() => getSimCapabilities(state.manifest, doc, catalog), [state.manifest, doc, catalog]);
  const arena = state.arena;
  const [moreEnv, setMoreEnv] = useState(true);
  const [sunCycle, setSunCycle] = useState(false);

  const componentIds = useMemo(() => Object.keys(doc?.components ?? {}), [doc?.components]);
  const envSensors = useMemo(
    () => (state.manifest?.sensors ?? []).filter((s) => s.type === 'analog_env' || s.type === 'digital_env'),
    [state.manifest?.sensors],
  );

  const lightVal = eng.state.envValues?.light ?? arena?.environment?.light ?? 0.85;
  const sun = arena?.environment?.sun;
  const sunTimeH = arena?.environment?.solar?.timeOfDayH ?? sun?.timeOfDayH ?? 12;
  const cloudCoverPct = Math.round((1 - (arena?.environment?.solar?.cloudTransmission ?? 1)) * 100);
  const tempVal = eng.state.envValues?.temperatureC ?? arena?.environment?.temperatureC ?? 24;
  const humidityVal = eng.state.envValues?.humidity ?? arena?.environment?.humidity ?? 55;
  const rainVal = eng.state.envValues?.rain ?? arena?.environment?.water?.rain ?? 0;
  const windVal = arena?.environment?.wind?.speedMps ?? 0;
  const waterOn = !!arena?.environment?.water?.enabled;
  const waterLevel = eng.state.envValues?.waterLevel ?? arena?.environment?.water?.levelM ?? 0.14;
  const gasVal = eng.state.envValues?.gas ?? arena?.environment?.gas ?? 0;
  const smokeVal = eng.state.envValues?.smoke ?? arena?.environment?.smoke ?? 0;
  const motionVal = eng.state.envValues?.motion ?? arena?.environment?.motion ?? 0;
  const flameVal = eng.state.envValues?.flame ?? arena?.environment?.flame ?? 0;
  const soundVal = eng.state.envValues?.sound ?? arena?.environment?.sound ?? 0;
  const tiltVal = eng.state.envValues?.tilt ?? arena?.environment?.tilt ?? 0;
  const vibrationVal = eng.state.envValues?.vibration ?? arena?.environment?.vibration ?? 0;
  const currentVal = eng.state.envValues?.currentA ?? arena?.environment?.currentA ?? 0;
  const voltageVal = eng.state.envValues?.voltageV ?? arena?.environment?.voltageV ?? 5;
  const co2Val = eng.state.envValues?.co2Ppm ?? arena?.environment?.co2Ppm ?? 420;
  const pm25Val = eng.state.envValues?.pm25 ?? arena?.environment?.pm25 ?? 10;

  const activePresets = caps.hasSoilOrWaterSensor
    ? ENV_PRESETS
    : ENV_PRESETS.filter((p) => p.id !== 'dry' && p.id !== 'wet');

  // Optional animated day/night cycle: advances the solar clock 1 hour per second.
  useEffect(() => {
    if (!sunCycle) return;
    const timer = window.setInterval(() => {
      const cur = engine.state.arena?.environment?.solar?.timeOfDayH ?? engine.state.arena?.environment?.sun?.timeOfDayH ?? 12;
      eng.setSolarTime({ timeOfDayH: (cur + 0.25) % 24 });
    }, 250);
    return () => window.clearInterval(timer);
  }, [sunCycle, engine, eng]);

  return (
    <div className="sim-bench-panel" data-testid="sim-devices-panel">
      {/* 1. Environment & Stimulus (always unclipped at top) */}
      <section className="sim-bench-section" data-testid="sim-fx-panel">
        <div className="arena-panel-head">
          <b>Environment &amp; Stimulus</b>
          <span className="mono">live world</span>
        </div>
        <div className="sim-preset-row">
          {activePresets.map((p) => (
            <button key={p.id} type="button" className="sim-preset-chip" title={p.title} onClick={() => p.apply(eng)}>
              {p.label}
            </button>
          ))}
          <button
            type="button"
            className={`sim-preset-chip${sunCycle ? ' is-active' : ''}`}
            title="Animate the solar clock through a full day/night cycle"
            data-testid="sim-fx-sun-cycle"
            onClick={() => setSunCycle((v) => !v)}
          >
            {sunCycle ? 'Pause sun' : 'Cycle sun'}
          </button>
        </div>
        <div className="arena-env-list">
          <label className="arena-env-row">
            <span className="arena-env-name">Light</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(lightVal * 100)}
              data-testid="sim-fx-light"
              aria-label="Ambient light level"
              onChange={(e) => applyEnvKeyCompat(eng, 'light', Number(e.target.value) / 100)}
            />
            <b className="mono">{Math.round(lightVal * 100)}%</b>
          </label>
          <label className="arena-env-row">
            <span className="arena-env-name">Sun time</span>
            <input
              type="range"
              min={0}
              max={24}
              step={0.25}
              value={sunTimeH}
              data-testid="sim-fx-sun-time"
              aria-label="Virtual sun time of day"
              onChange={(e) => eng.setSolarTime({ timeOfDayH: Number(e.target.value) })}
            />
            <b className="mono">{formatSolarClock(sunTimeH)}</b>
          </label>
          {sun && (
            <div
              data-testid="sim-fx-sun-readout"
              className="arena-env-row"
              style={{ gridTemplateColumns: '1fr auto', fontSize: 10, color: 'var(--ink-3)' }}
            >
              <span>
                Sun {sun.altitudeDeg.toFixed(0)}° alt · {sun.azimuthDeg.toFixed(0)}° az
              </span>
              <b className="mono">
                {Math.round(sun.lux).toLocaleString()} lx · {Math.round(sun.irradianceWm2)} W/m²
              </b>
            </div>
          )}
          {moreEnv && (
            <label className="arena-env-row">
              <span className="arena-env-name">Clouds</span>
              <input
                type="range"
                min={0}
                max={100}
                value={cloudCoverPct}
                data-testid="sim-fx-clouds"
                aria-label="Cloud cover percent"
                onChange={(e) =>
                  eng.setSolarTime({
                    timeOfDayH: sunTimeH,
                    cloudTransmission: 1 - Number(e.target.value) / 100,
                  })
                }
              />
              <b className="mono">{cloudCoverPct}%</b>
            </label>
          )}
          <label className="arena-env-row">
            <span className="arena-env-name">Temp</span>
            <input
              type="range"
              min={-10}
              max={60}
              value={Math.round(tempVal)}
              aria-label="Ambient temperature C"
              onChange={(e) => applyEnvKeyCompat(eng, 'temperatureC', Number(e.target.value))}
            />
            <b className="mono">{Math.round(tempVal)}°C</b>
          </label>
          {(caps.hasHumiditySensor || moreEnv) && (
            <label className="arena-env-row">
              <span className="arena-env-name">Humidity</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(humidityVal)}
                aria-label="Ambient humidity percent"
                onChange={(e) => applyEnvKeyCompat(eng, 'humidity', Number(e.target.value))}
              />
              <b className="mono">{Math.round(humidityVal)}%</b>
            </label>
          )}
          {(caps.hasSoilOrWaterSensor || moreEnv) && (
            <label className="arena-env-row">
              <span className="arena-env-name">Water / Soil</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(waterLevel * 100)}
                aria-label="Water and soil moisture level"
                onChange={(e) => applyEnvKeyCompat(eng, 'waterLevel', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(waterLevel * 100)}%</b>
            </label>
          )}
          {(caps.hasRainSensor || moreEnv) && (
            <label className="arena-env-row">
              <span className="arena-env-name">Rain</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(rainVal * 100)}
                data-testid="sim-fx-rain"
                aria-label="Rain intensity"
                onChange={(e) => applyEnvKeyCompat(eng, 'rain', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(rainVal * 100)}%</b>
            </label>
          )}
          {moreEnv && (
            <>
              <label className="arena-env-row">
                <span className="arena-env-name">Wind</span>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={Math.round(windVal * 10)}
                  data-testid="sim-fx-wind"
                  aria-label="Wind speed m/s"
                  onChange={(e) =>
                    eng.setEnvironment({
                      wind: { speedMps: Number(e.target.value) / 10, dirDeg: arena?.environment?.wind?.dirDeg ?? 0, gustiness: arena?.environment?.wind?.gustiness ?? 0.25 },
                    })
                  }
                />
                <b className="mono">{windVal.toFixed(1)}m/s</b>
              </label>
              <label className="arena-env-row" style={{ gridTemplateColumns: '64px auto 1fr' }}>
                <span className="arena-env-name">Water Plane</span>
                <input
                  type="checkbox"
                  checked={waterOn}
                  data-testid="sim-fx-water-toggle"
                  aria-label="Enable water plane and buoyancy"
                  onChange={(e) =>
                    eng.setEnvironment({
                      water: { enabled: e.target.checked, levelM: arena?.environment?.water?.levelM ?? 0.14, rain: rainVal, flowX: arena?.environment?.water?.flowX ?? 0, flowY: arena?.environment?.water?.flowY ?? 0 },
                    })
                  }
                />
                <span className="mono" style={{ fontSize: 10, color: 'var(--ink-3)', textAlign: 'right' }}>
                  {waterOn ? 'ON' : 'OFF'}
                </span>
              </label>
            </>
          )}
        </div>
        <button type="button" className="sim-link-btn" onClick={() => setMoreEnv((v) => !v)}>
          {moreEnv ? 'Fewer controls' : 'More (wind, rain, water, humidity)…'}
        </button>

        {/* Compact environment controls for the remaining sensor families */}
        <div className="sim-sensor-sub" data-testid="sim-fx-more-sensors">
          <div className="arena-panel-head" style={{ marginTop: 4 }}>
            <b style={{ fontSize: 11 }}>More sensors</b>
            <span className="mono">air · motion · power</span>
          </div>
          <div className="arena-env-list">
            <label className="arena-env-row" title="Gas concentration (MQ/MICS sensors)">
              <span className="arena-env-name">Gas</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(gasVal * 100)}
                data-testid="sim-fx-gas"
                aria-label="Gas concentration"
                onChange={(e) => applyEnvKeyCompat(eng, 'gas', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(gasVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Smoke concentration (MQ/smoke sensors)">
              <span className="arena-env-name">Smoke</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(smokeVal * 100)}
                data-testid="sim-fx-smoke"
                aria-label="Smoke concentration"
                onChange={(e) => applyEnvKeyCompat(eng, 'smoke', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(smokeVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Motion / presence stimulus (PIR, mmWave, ultrasonic presence)">
              <span className="arena-env-name">Motion</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(motionVal * 100)}
                data-testid="sim-fx-motion"
                aria-label="Motion stimulus"
                onChange={(e) => applyEnvKeyCompat(eng, 'motion', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(motionVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Flame intensity (IR flame sensors)">
              <span className="arena-env-name">Flame</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(flameVal * 100)}
                data-testid="sim-fx-flame"
                aria-label="Flame intensity"
                onChange={(e) => applyEnvKeyCompat(eng, 'flame', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(flameVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Ambient sound level (microphone / sound sensors)">
              <span className="arena-env-name">Sound</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundVal * 100)}
                data-testid="sim-fx-sound"
                aria-label="Ambient sound level"
                onChange={(e) => applyEnvKeyCompat(eng, 'sound', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(soundVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Tilt stimulus (tilt switch / accelerometer tilt)">
              <span className="arena-env-name">Tilt</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(tiltVal * 100)}
                data-testid="sim-fx-tilt"
                aria-label="Tilt stimulus"
                onChange={(e) => applyEnvKeyCompat(eng, 'tilt', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(tiltVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Vibration stimulus (SW-420 / HB100)">
              <span className="arena-env-name">Vibration</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(vibrationVal * 100)}
                data-testid="sim-fx-vibration"
                aria-label="Vibration stimulus"
                onChange={(e) => applyEnvKeyCompat(eng, 'vibration', Number(e.target.value) / 100)}
              />
              <b className="mono">{Math.round(vibrationVal * 100)}%</b>
            </label>
            <label className="arena-env-row" title="Load current (ACS712 / INA219 / SCT-013)">
              <span className="arena-env-name">Current</span>
              <input
                type="range"
                min={0}
                max={30}
                step={0.1}
                value={currentVal}
                data-testid="sim-fx-current"
                aria-label="Load current amperes"
                onChange={(e) => applyEnvKeyCompat(eng, 'currentA', Number(e.target.value))}
              />
              <b className="mono">{currentVal.toFixed(1)}A</b>
            </label>
            <label className="arena-env-row" title="Line voltage (ZMPT101B / voltage sensors)">
              <span className="arena-env-name">Voltage</span>
              <input
                type="range"
                min={0}
                max={24}
                step={0.1}
                value={voltageVal}
                data-testid="sim-fx-voltage"
                aria-label="Line voltage"
                onChange={(e) => applyEnvKeyCompat(eng, 'voltageV', Number(e.target.value))}
              />
              <b className="mono">{voltageVal.toFixed(1)}V</b>
            </label>
            <label className="arena-env-row" title="CO2 concentration (SCD30 / MH-Z19 / SGP / CCS811)">
              <span className="arena-env-name">CO2</span>
              <input
                type="range"
                min={400}
                max={5000}
                step={10}
                value={Math.round(co2Val)}
                data-testid="sim-fx-co2"
                aria-label="CO2 concentration ppm"
                onChange={(e) => applyEnvKeyCompat(eng, 'co2Ppm', Number(e.target.value))}
              />
              <b className="mono">{Math.round(co2Val)}ppm</b>
            </label>
            <label className="arena-env-row" title="PM2.5 particulate matter (PMS5003 / SDS011 / SPS30)">
              <span className="arena-env-name">PM2.5</span>
              <input
                type="range"
                min={0}
                max={500}
                step={1}
                value={Math.round(pm25Val)}
                data-testid="sim-fx-pm25"
                aria-label="PM2.5 concentration"
                onChange={(e) => applyEnvKeyCompat(eng, 'pm25', Number(e.target.value))}
              />
              <b className="mono">{Math.round(pm25Val)}µg/m³</b>
            </label>
          </div>
        </div>

        {/* Per-sensor synced sliders */}
        {envSensors.length > 0 && (
          <div className="sim-sensor-sub" data-testid="sim-env-panel">
            <div className="arena-panel-head" style={{ marginTop: 4 }}>
              <b style={{ fontSize: 11 }}>Direct Sensor Inputs</b>
              <span className="mono">{envSensors.length}</span>
            </div>
            <div className="arena-env-list">
              {envSensors.map((s) => {
                const rawName = String(s.params?.sensor ?? s.componentId);
                const label = rawName.replace(/_/g, ' ');
                const overridden = state.sensorValues[s.id] !== undefined;
                const live = frame?.sensors?.[s.id]?.value;
                const value = overridden ? state.sensorValues[s.id] : live !== undefined && live >= 0 && live <= 1 ? live : 0.5;
                const pct = Math.round(value * 100);
                return (
                  <div key={s.id} className="sim-sensor-row">
                    <label className="arena-env-row" title={`${s.componentId} · ${s.type}${overridden ? ' (manual override)' : ' (auto from world)'}`}>
                      <span className="arena-env-name">
                        {label}
                        {overridden && <em className="sim-ovr-dot" title="Manual override active" />}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={pct}
                        data-testid={`sim-env-slider-${s.componentId}`}
                        aria-label={`${label} environment level`}
                        onChange={(e) => eng.setSensorValue(s.id, Number(e.target.value) / 100)}
                      />
                      <b className="mono">{pct}%</b>
                    </label>
                    {overridden && (
                      <button type="button" className="sim-auto-chip" onClick={() => clearOverrideCompat(eng, s.id)} title="Return sensor to Auto world coupling">
                        Auto
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Selected Device Probe Card */}
      {selectedComponentId && doc?.components?.[selectedComponentId] && (
        <DeviceProbeCard
          cid={selectedComponentId}
          doc={doc}
          catalog={catalog}
          engine={eng}
          frame={frame}
          onClose={() => onSelectComponent(null)}
        />
      )}

      {/* 3. Device Bench List */}
      <section className="sim-bench-section">
        <div className="arena-panel-head">
          <b>Devices</b>
          <span className="mono">{componentIds.length} placed · click to probe</span>
        </div>
        <div className="sim-device-list">
          {componentIds.map((cid) => {
            const meta = getComponentMeta(doc, catalog, cid);
            const r = primaryReadout(cid, meta, frame, doc);
            const fault = frame?.injectedFaults?.[cid] ?? eng.state.injectedFaults?.[cid];
            const selected = selectedComponentId === cid;
            return (
              <button
                key={cid}
                type="button"
                className={`sim-device-row ${selected ? 'is-active' : ''} ${fault ? 'is-fault' : ''}`}
                onClick={() => onSelectComponent(selected ? null : cid)}
                data-testid={`sim-device-row-${cid}`}
              >
                <span
                  className={`sim-device-dot ${fault ? 'is-bad' : r.active ? 'is-on' : ''}`}
                  style={r.swatch ? { background: r.swatch } : undefined}
                />
                <span className="sim-device-name">{meta.label}</span>
                <em className="mono sim-device-val">{fault ? fault.type.toUpperCase() : r.text}</em>
              </button>
            );
          })}
          {componentIds.length === 0 && <div className="arena-empty">No components in project yet.</div>}
        </div>
      </section>
    </div>
  );
}
