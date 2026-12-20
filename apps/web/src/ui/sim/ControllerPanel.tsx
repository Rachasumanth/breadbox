import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DigitalTwinManifest } from '@breadbox/digital-twin';
import type { Part, ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimState, useSimTick } from '../../sim/useSimEngine';

export type ControllableInputKind = 'button' | 'toggle' | 'slider';

export interface ControllableMotor {
  id: string;
  label: string;
  side: 'left' | 'right' | 'aux';
}

export interface ControllableServo {
  id: string;
  label: string;
  minDeg: number;
  maxDeg: number;
}

export interface ControllableActuator {
  id: string;
  label: string;
}

export interface ControllableInput {
  id: string;
  componentId: string;
  label: string;
  kind: ControllableInputKind;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit: string;
  sensorId?: string;
  /** True when the input is an electrical button/switch (uses setManualButton). */
  isDigitalButton?: boolean;
}

export interface ControllableDevices {
  motors: ControllableMotor[];
  hasDrivePad: boolean;
  servos: ControllableServo[];
  pumps: ControllableActuator[];
  relays: ControllableActuator[];
  inputs: ControllableInput[];
  hasAny: boolean;
}

type DriveDir = 'fwd' | 'rev' | 'left' | 'right' | 'stop';

const SERVO_PRESETS = [0, 45, 90, 135, 180];

function labelForComponent(
  doc: ProjectDoc | null,
  byPartId: Map<string, Part>,
  componentId: string,
  fallback?: string,
): string {
  const comp = doc?.components?.[componentId];
  const compLabel = (comp as { label?: string } | undefined)?.label;
  if (compLabel && compLabel.trim()) return compLabel.trim();
  const part = comp ? byPartId.get(comp.partId) : undefined;
  if (part?.name) return part.name;
  return fallback ?? componentId;
}

function normalizeMotorSide(rawSide: string | undefined, id: string, label: string): 'left' | 'right' | 'aux' {
  const s = (rawSide ?? '').toLowerCase();
  if (s === 'left' || s === 'right') return s;
  const hay = `${id} ${label}`.toLowerCase();
  if (/\bleft\b|_l\b|-l\b/.test(hay)) return 'left';
  if (/\bright\b|_r\b|-r\b/.test(hay)) return 'right';
  return 'aux';
}

function classifySensorSlider(
  key: string,
  sensorType: string,
): { min: number; max: number; step: number; defaultValue: number; unit: string } | null {
  if (/ultrasonic|hc-sr04|hcsr04|vl53|lidar|tof|distance/.test(key)) {
    return { min: 0.02, max: 3.0, step: 0.02, defaultValue: 0.8, unit: 'm' };
  }
  if (/potentiometer|pot\b|trimmer|rotary|knob/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' };
  }
  if (/soil|moisture|water[-_ ]?level|water/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' };
  }
  if (/ldr|photoresistor|bh1750|veml|tsl|light|lux/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' };
  }
  if (/rain/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' };
  }
  if (/dht|temp|ds18b20|lm35|tmp|bmp|bme|sht|am23/.test(key)) {
    return { min: 0, max: 60, step: 0.5, defaultValue: 24, unit: '°C' };
  }
  if (/humid/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' };
  }
  if (/gas|mq-/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' };
  }
  if (/sound|mic|ky-037|ky-038/.test(key)) {
    return { min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' };
  }
  if (sensorType === 'analog_env') {
    return { min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' };
  }
  return null;
}

/**
 * Pure detector inspecting the compiled DigitalTwinManifest + ProjectDoc + catalog
 * to determine which adaptive manual controls belong in ControllerPanel.
 */
export function detectControllableDevices(
  manifest: DigitalTwinManifest | null,
  doc: ProjectDoc | null,
  catalog: Part[],
): ControllableDevices {
  const byPartId = new Map(catalog.map((p) => [p.id, p]));

  const motors: ControllableMotor[] = (manifest?.robot?.motors ?? []).map((m) => {
    const label = labelForComponent(doc, byPartId, m.componentId, m.id);
    return {
      id: m.id,
      label,
      side: normalizeMotorSide(m.side, m.id, label),
    };
  });

  const hasDrivePad =
    motors.length >= 2 && (!!manifest?.robot?.mobile || (manifest?.robot?.wheels?.length ?? 0) >= 2);

  const servos: ControllableServo[] = (manifest?.robot?.servos ?? []).map((s) => {
    const label = labelForComponent(doc, byPartId, s.componentId, s.id);
    const range = Number.isFinite(s.electrical?.angleRangeDeg) && s.electrical.angleRangeDeg > 0
      ? Math.min(180, Math.round(s.electrical.angleRangeDeg))
      : 180;
    return {
      id: s.id,
      label,
      minDeg: 0,
      maxDeg: range,
    };
  });

  const pumps: ControllableActuator[] = (manifest?.electrical?.pumps ?? []).map((p) => ({
    id: p.id,
    label: labelForComponent(doc, byPartId, p.componentId, p.id),
  }));

  const relays: ControllableActuator[] = (manifest?.electrical?.relays ?? []).map((r) => ({
    id: r.id,
    label: labelForComponent(doc, byPartId, r.componentId, r.id),
  }));

  const inputs: ControllableInput[] = [];
  const seenComponents = new Set<string>();

  // 1. Inspect manifest.sensors first so sensorId mapping matches the worker exactly.
  for (const s of manifest?.sensors ?? []) {
    if (s.type === 'imu' || s.type === 'encoder') continue;
    const label = labelForComponent(doc, byPartId, s.componentId, s.id);
    const comp = doc?.components?.[s.componentId];
    const key = `${s.componentId} ${s.id} ${comp?.partId ?? ''} ${String(s.params?.sensor ?? '')} ${label}`.toLowerCase();
    seenComponents.add(s.componentId);

    if (s.type === 'ir_line' || /ir[-_ ]?line|line[-_ ]?sensor|obstacle[-_ ]?ir|fc-51/.test(key)) {
      inputs.push({
        id: s.id,
        componentId: s.componentId,
        label,
        kind: 'toggle',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        sensorId: s.id,
      });
      continue;
    }

    if (/\bpir\b|motion|hc-sr501|touch|ttp223|tilt|sw-520|vibration|reed|hall|knock|flame/.test(key)) {
      inputs.push({
        id: s.id,
        componentId: s.componentId,
        label,
        kind: 'button',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        sensorId: s.id,
      });
      continue;
    }

    if (s.type === 'digital_env') {
      inputs.push({
        id: s.id,
        componentId: s.componentId,
        label,
        kind: 'toggle',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        sensorId: s.id,
      });
      continue;
    }

    const sliderSpec = classifySensorSlider(key, s.type);
    if (sliderSpec) {
      inputs.push({
        id: s.id,
        componentId: s.componentId,
        label,
        kind: 'slider',
        ...sliderSpec,
        sensorId: s.id,
      });
    }
  }

  // 2. Inspect doc.components for push-buttons, switches, potentiometers, and triggerable inputs not in manifest.sensors.
  for (const comp of Object.values(doc?.components ?? {})) {
    if (seenComponents.has(comp.id)) continue;
    const part = byPartId.get(comp.partId);
    const behavior = String((part as { behavioral?: { kind?: string } } | undefined)?.behavioral?.kind ?? '').toLowerCase();
    const label = labelForComponent(doc, byPartId, comp.id, comp.partId);
    const key = `${comp.id} ${comp.partId} ${behavior} ${label}`.toLowerCase();

    // Skip power, boards, passives, actuators, displays, buzzers, LEDs, drivers.
    if (/relay|motor|servo|pump|l298|tb6612|drv8833|l9110|led|oled|lcd|tft|display|buzzer|piezo|battery|resistor|capacitor|diode|caster|breadboard/.test(key)) {
      continue;
    }

    if (/slide[-_ ]?switch|toggle[-_ ]?switch|dip[-_ ]?switch|rocker/.test(key)) {
      seenComponents.add(comp.id);
      inputs.push({
        id: comp.id,
        componentId: comp.id,
        label,
        kind: 'toggle',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        isDigitalButton: true,
      });
      continue;
    }

    if (/push[-_ ]?button|tactile|tact[-_ ]?switch|\bbutton\b/.test(key) || behavior === 'button') {
      seenComponents.add(comp.id);
      inputs.push({
        id: comp.id,
        componentId: comp.id,
        label,
        kind: 'button',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        isDigitalButton: true,
      });
      continue;
    }

    if (/potentiometer|\bpot\b|trimmer|rotary[-_ ]?knob/.test(key)) {
      seenComponents.add(comp.id);
      inputs.push({
        id: comp.id,
        componentId: comp.id,
        label,
        kind: 'slider',
        min: 0,
        max: 100,
        step: 1,
        defaultValue: 50,
        unit: '%',
        sensorId: comp.id,
      });
      continue;
    }

    if (/\bpir\b|hc-sr501|touch|ttp223|tilt|sw-520/.test(key)) {
      seenComponents.add(comp.id);
      inputs.push({
        id: comp.id,
        componentId: comp.id,
        label,
        kind: 'button',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        unit: '',
        sensorId: comp.id,
      });
      continue;
    }

    const sliderSpec = classifySensorSlider(key, '');
    if (sliderSpec && part?.category === 'sensor') {
      seenComponents.add(comp.id);
      inputs.push({
        id: comp.id,
        componentId: comp.id,
        label,
        kind: 'slider',
        ...sliderSpec,
        sensorId: comp.id,
      });
    }
  }

  const hasAny =
    hasDrivePad ||
    motors.length > 0 ||
    servos.length > 0 ||
    pumps.length > 0 ||
    relays.length > 0 ||
    inputs.length > 0;

  return { motors, hasDrivePad, servos, pumps, relays, inputs, hasAny };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return true;
  return !!target.closest('.monaco-editor, [contenteditable="true"]');
}

function dirToDrive(dir: DriveDir, speed: number): { left: number; right: number } {
  const s = Math.max(0.2, Math.min(1, speed));
  switch (dir) {
    case 'fwd':
      return { left: s, right: s };
    case 'rev':
      return { left: -s, right: -s };
    case 'left':
      return { left: -s * 0.75, right: s * 0.75 };
    case 'right':
      return { left: s * 0.75, right: -s * 0.75 };
    default:
      return { left: 0, right: 0 };
  }
}

export function ControllerPanel({
  engine,
  manifest,
  doc,
  catalog,
  embedded = false,
  active = true,
  onClose,
  onToast,
}: {
  engine: SimEngineClient;
  manifest: DigitalTwinManifest | null;
  doc: ProjectDoc | null;
  catalog: Part[];
  embedded?: boolean;
  active?: boolean;
  onClose?: () => void;
  onToast?: (msg: string) => void;
}) {
  useSimTick(engine);
  const state = useSimState(engine);
  const frame = engine.latestFrame;
  const devices = useMemo(() => detectControllableDevices(manifest, doc, catalog), [manifest, doc, catalog]);

  const [speedPct, setSpeedPct] = useState(80);
  const [latchMode, setLatchMode] = useState(false);
  const [activeDir, setActiveDir] = useState<DriveDir>('stop');
  const [motorDuties, setMotorDuties] = useState<Record<string, number>>({});
  const [servoAngles, setServoAngles] = useState<Record<string, number>>({});
  const [sweepingServos, setSweepingServos] = useState<Record<string, boolean>>({});
  const [pumpStates, setPumpStates] = useState<Record<string, boolean>>({});
  const [relayStates, setRelayStates] = useState<Record<string, boolean>>({});
  const [inputPressed, setInputPressed] = useState<Record<string, boolean>>({});
  const [inputToggles, setInputToggles] = useState<Record<string, boolean>>({});
  const [inputSliders, setInputSliders] = useState<Record<string, number>>({});

  const sweepTimerRef = useRef<number | null>(null);
  const pulseTimersRef = useRef<Map<string, number>>(new Map());
  const sweepPhaseRef = useRef<number>(0);

  const ensureManualMode = useCallback(() => {
    if (engine.state.controllerMode !== 'manual') {
      engine.setController('manual');
    }
  }, [engine]);

  const stopDrive = useCallback(() => {
    setActiveDir('stop');
    engine.setManualDrive(0, 0);
  }, [engine]);

  const applyDriveDir = useCallback(
    (dir: DriveDir, pct = speedPct) => {
      if (dir === 'stop') {
        stopDrive();
        return;
      }
      ensureManualMode();
      const { left, right } = dirToDrive(dir, pct / 100);
      setActiveDir(dir);
      engine.setManualDrive(left, right);
    },
    [engine, ensureManualMode, speedPct, stopDrive],
  );

  // Stop active drive and sweeps when deactivated or unmounted.
  useEffect(() => {
    if (active) return;
    setActiveDir('stop');
    setSweepingServos({});
    if (engine.state.controllerMode === 'manual') {
      engine.setManualDrive(0, 0);
    }
  }, [active, engine]);

  useEffect(() => {
    const timers = pulseTimersRef.current;
    return () => {
      if (sweepTimerRef.current !== null) {
        window.clearInterval(sweepTimerRef.current);
        sweepTimerRef.current = null;
      }
      for (const id of timers.values()) window.clearTimeout(id);
      timers.clear();
      if (engine.state.controllerMode === 'manual') {
        engine.setManualDrive(0, 0);
      }
    };
  }, [engine]);

  // Stop drive on window blur so motors never stick when switching tabs/windows.
  useEffect(() => {
    if (!active || !devices.hasDrivePad) return;
    const onBlur = () => stopDrive();
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [active, devices.hasDrivePad, stopDrive]);

  // WASD / Arrow keyboard control while drive pad is active.
  useEffect(() => {
    if (!active || !devices.hasDrivePad) return;
    const keyToDir = (key: string): DriveDir | null => {
      switch (key.toLowerCase()) {
        case 'w':
        case 'arrowup':
          return 'fwd';
        case 's':
        case 'arrowdown':
          return 'rev';
        case 'a':
        case 'arrowleft':
          return 'left';
        case 'd':
        case 'arrowright':
          return 'right';
        case ' ':
          return 'stop';
        default:
          return null;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const dir = keyToDir(e.key);
      if (!dir) return;
      e.preventDefault();
      if (e.repeat && dir !== 'stop') return;
      applyDriveDir(dir);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (latchMode || isTypingTarget(e.target)) return;
      const dir = keyToDir(e.key);
      if (dir && dir !== 'stop') stopDrive();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [active, devices.hasDrivePad, latchMode, applyDriveDir, stopDrive]);

  // Manage servo auto-oscillation sweep interval.
  useEffect(() => {
    const activeIds = Object.keys(sweepingServos).filter((id) => sweepingServos[id]);
    if (!active || activeIds.length === 0) {
      if (sweepTimerRef.current !== null) {
        window.clearInterval(sweepTimerRef.current);
        sweepTimerRef.current = null;
      }
      return;
    }
    ensureManualMode();
    sweepTimerRef.current = window.setInterval(() => {
      sweepPhaseRef.current += 0.14;
      const deg = Math.round(90 + Math.sin(sweepPhaseRef.current) * 75);
      setServoAngles((prev) => {
        const next = { ...prev };
        for (const id of activeIds) next[id] = deg;
        return next;
      });
      for (const id of activeIds) {
        engine.setManualServo(id, deg);
      }
    }, 60);
    return () => {
      if (sweepTimerRef.current !== null) {
        window.clearInterval(sweepTimerRef.current);
        sweepTimerRef.current = null;
      }
    };
  }, [active, engine, ensureManualMode, sweepingServos]);

  const handleBackToFirmware = () => {
    setActiveDir('stop');
    setMotorDuties({});
    setSweepingServos({});
    setPumpStates({});
    setRelayStates({});
    engine.clearManualControls();
    engine.setController('firmware');
    onToast?.('Returned simulation control to firmware.');
  };

  const handleMotorDuty = (motorId: string, duty: number | null) => {
    if (duty === null) {
      setMotorDuties((prev) => {
        const next = { ...prev };
        delete next[motorId];
        return next;
      });
      engine.setManualMotorDuty(motorId, null);
      return;
    }
    ensureManualMode();
    setMotorDuties((prev) => ({ ...prev, [motorId]: duty }));
    engine.setManualMotorDuty(motorId, duty);
  };

  const handleServo = (servoId: string, deg: number) => {
    ensureManualMode();
    const clamped = Math.max(0, Math.min(180, Math.round(deg)));
    setServoAngles((prev) => ({ ...prev, [servoId]: clamped }));
    engine.setManualServo(servoId, clamped);
  };

  const handleServoRelease = (servoId: string) => {
    setSweepingServos((prev) => ({ ...prev, [servoId]: false }));
    engine.setManualServo(servoId, null);
  };

  const handleTogglePump = (pumpId: string, nextOn: boolean) => {
    ensureManualMode();
    setPumpStates((prev) => ({ ...prev, [pumpId]: nextOn }));
    engine.setManualPump(pumpId, nextOn);
  };

  const handlePulsePump = (pumpId: string) => {
    handleTogglePump(pumpId, true);
    const key = `pump:${pumpId}`;
    const existing = pulseTimersRef.current.get(key);
    if (existing !== undefined) window.clearTimeout(existing);
    pulseTimersRef.current.set(
      key,
      window.setTimeout(() => {
        setPumpStates((prev) => ({ ...prev, [pumpId]: false }));
        engine.setManualPump(pumpId, false);
        pulseTimersRef.current.delete(key);
      }, 650),
    );
  };

  const handleToggleRelay = (relayId: string, nextOn: boolean) => {
    ensureManualMode();
    setRelayStates((prev) => ({ ...prev, [relayId]: nextOn }));
    engine.setManualRelay(relayId, nextOn);
  };

  const handlePulseRelay = (relayId: string) => {
    handleToggleRelay(relayId, true);
    const key = `relay:${relayId}`;
    const existing = pulseTimersRef.current.get(key);
    if (existing !== undefined) window.clearTimeout(existing);
    pulseTimersRef.current.set(
      key,
      window.setTimeout(() => {
        setRelayStates((prev) => ({ ...prev, [relayId]: false }));
        engine.setManualRelay(relayId, false);
        pulseTimersRef.current.delete(key);
      }, 650),
    );
  };

  const setInputDigital = (inp: ControllableInput, activeVal: boolean) => {
    if (inp.isDigitalButton) {
      engine.setManualButton(inp.componentId, activeVal);
    }
    if (inp.sensorId) {
      engine.setSensorValue(inp.sensorId, activeVal ? 1 : 0);
    }
  };

  const handleInputSlider = (inp: ControllableInput, value: number) => {
    setInputSliders((prev) => ({ ...prev, [inp.id]: value }));
    const span = Math.max(1e-6, inp.max - inp.min);
    const norm = Math.max(0, Math.min(1, (value - inp.min) / span));
    engine.setSensorValue(inp.sensorId ?? inp.componentId, norm);
  };

  const handleInputAuto = (inp: ControllableInput) => {
    setInputSliders((prev) => {
      const next = { ...prev };
      delete next[inp.id];
      return next;
    });
    engine.clearSensorOverride(inp.componentId);
  };

  const mode = state.controllerMode;
  const modeLabel = mode === 'manual' ? 'Manual' : mode === 'firmware' ? 'Firmware' : mode === 'policy' ? 'Policy' : 'Idle';
  const modeClass = mode === 'manual' ? 'is-manual' : mode === 'firmware' ? 'is-firmware' : '';

  const dpadHandlers = (dir: DriveDir) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (latchMode && activeDir === dir && dir !== 'stop') {
        stopDrive();
        return;
      }
      applyDriveDir(dir);
    },
    onPointerUp: () => {
      if (!latchMode && dir !== 'stop') stopDrive();
    },
    onPointerCancel: () => {
      if (!latchMode && dir !== 'stop') stopDrive();
    },
    onPointerLeave: () => {
      if (!latchMode && activeDir === dir && dir !== 'stop') stopDrive();
    },
  });

  const renderMotorList = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {devices.motors.map((m) => {
        const liveDuty = frame?.electrical?.motors?.[m.id]?.duty ?? 0;
        const val = motorDuties[m.id] ?? liveDuty;
        const pct = Math.round(val * 100);
        return (
          <div key={m.id} className="sim-controller-input-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>{m.label}</span>
              <span className="mono" style={{ fontSize: 10, color: 'var(--ink-2)' }}>{pct}%</span>
            </div>
            <input
              type="range"
              min={-100}
              max={100}
              value={pct}
              aria-label={`${m.label} duty`}
              onChange={(e) => handleMotorDuty(m.id, Number(e.target.value) / 100)}
            />
            <div className="sim-controller-preset-row">
              <button type="button" className="mini-btn" onClick={() => handleMotorDuty(m.id, -1)}>−100%</button>
              <button type="button" className="mini-btn" onClick={() => handleMotorDuty(m.id, 0)}>0%</button>
              <button type="button" className="mini-btn" onClick={() => handleMotorDuty(m.id, 1)}>+100%</button>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      className={`sim-controller-panel${embedded ? ' is-embedded' : ''}`}
      data-testid="sim-controller-panel"
    >
      <div className="sim-controller-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <b>Controller</b>
          <span className={`sim-controller-badge ${modeClass}`} data-testid="ctrl-mode-badge">
            {modeLabel}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {mode === 'manual' && (
            <button
              type="button"
              className="mini-btn"
              onClick={handleBackToFirmware}
              data-testid="ctrl-back-firmware-btn"
            >
              Back to Firmware
            </button>
          )}
          {onClose && !embedded && (
            <button
              type="button"
              className="mini-btn"
              onClick={onClose}
              aria-label="Close Controller"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {!devices.hasAny ? (
        <div className="sim-controller-empty">
          No controllable actuators or input devices in this project.
        </div>
      ) : (
        <>
          {devices.hasDrivePad && (
            <div className="sim-controller-section" data-testid="ctrl-drive-section">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span className="tele-card-title">Drive Pad</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: 'var(--ink-2)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={latchMode}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setLatchMode(next);
                      if (!next) stopDrive();
                    }}
                    data-testid="ctrl-latch-toggle"
                  />
                  Latch
                </label>
              </div>
              <div className="sim-controller-dpad" role="group" aria-label="Differential drive pad">
                <div aria-hidden="true" />
                <button
                  type="button"
                  className={`sim-controller-dpad-btn${activeDir === 'fwd' ? ' is-active' : ''}`}
                  data-testid="ctrl-dpad-fwd"
                  aria-label="Drive Forward"
                  {...dpadHandlers('fwd')}
                >
                  ↑ Fwd
                </button>
                <div aria-hidden="true" />
                <button
                  type="button"
                  className={`sim-controller-dpad-btn${activeDir === 'left' ? ' is-active' : ''}`}
                  data-testid="ctrl-dpad-left"
                  aria-label="Turn Left"
                  {...dpadHandlers('left')}
                >
                  ← Left
                </button>
                <button
                  type="button"
                  className={`sim-controller-dpad-btn is-stop${activeDir === 'stop' ? ' is-active' : ''}`}
                  data-testid="ctrl-dpad-stop"
                  aria-label="Stop"
                  onClick={stopDrive}
                >
                  ■ Stop
                </button>
                <button
                  type="button"
                  className={`sim-controller-dpad-btn${activeDir === 'right' ? ' is-active' : ''}`}
                  data-testid="ctrl-dpad-right"
                  aria-label="Turn Right"
                  {...dpadHandlers('right')}
                >
                  → Right
                </button>
                <div aria-hidden="true" />
                <button
                  type="button"
                  className={`sim-controller-dpad-btn${activeDir === 'rev' ? ' is-active' : ''}`}
                  data-testid="ctrl-dpad-rev"
                  aria-label="Drive Reverse"
                  {...dpadHandlers('rev')}
                >
                  ↓ Rev
                </button>
                <div aria-hidden="true" />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5, color: 'var(--ink-2)' }}>
                <span>Speed</span>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={speedPct}
                  aria-label="Drive speed percentage"
                  style={{ flex: 1 }}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setSpeedPct(next);
                    if (activeDir !== 'stop') applyDriveDir(activeDir, next);
                  }}
                />
                <b className="mono">{speedPct}%</b>
              </label>
              <div style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                Hold buttons or use WASD / Arrow keys (Space stops).
              </div>
            </div>
          )}

          {devices.motors.length > 0 && (
            <div className="sim-controller-section" data-testid="ctrl-motors-section">
              {devices.hasDrivePad ? (
                <details>
                  <summary className="tele-card-title" style={{ cursor: 'pointer' }}>
                    Individual Motors ({devices.motors.length})
                  </summary>
                  <div style={{ marginTop: 6 }}>{renderMotorList()}</div>
                </details>
              ) : (
                <>
                  <span className="tele-card-title">Motors ({devices.motors.length})</span>
                  {renderMotorList()}
                </>
              )}
            </div>
          )}

          {devices.servos.length > 0 && (
            <div className="sim-controller-section" data-testid="ctrl-servos-section">
              <span className="tele-card-title">Servos</span>
              {devices.servos.map((s) => {
                const liveDeg = frame?.electrical?.servos?.[s.id]?.actualDeg;
                const deg = servoAngles[s.id] ?? (Number.isFinite(liveDeg) ? Math.round(liveDeg as number) : 90);
                const sweeping = !!sweepingServos[s.id];
                return (
                  <div key={s.id} className="sim-controller-servo">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <b style={{ fontSize: 11 }}>{s.label}</b>
                      <span className="mono" style={{ fontSize: 11, fontWeight: 700 }}>{deg}°</span>
                    </div>
                    <input
                      type="range"
                      min={s.minDeg}
                      max={s.maxDeg}
                      value={deg}
                      aria-label={`${s.label} angle`}
                      onChange={(e) => handleServo(s.id, Number(e.target.value))}
                    />
                    <div className="sim-controller-preset-row">
                      {SERVO_PRESETS.filter((p) => p <= s.maxDeg).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`mini-btn${deg === p ? ' is-on' : ''}`}
                          onClick={() => handleServo(s.id, p)}
                        >
                          {p}°
                        </button>
                      ))}
                    </div>
                    <div className="sim-controller-preset-row">
                      <button
                        type="button"
                        className={`mini-btn${sweeping ? ' is-on' : ''}`}
                        onClick={() => setSweepingServos((prev) => ({ ...prev, [s.id]: !sweeping }))}
                      >
                        {sweeping ? 'Stop Sweep' : 'Sweep'}
                      </button>
                      <button type="button" className="mini-btn" onClick={() => handleServoRelease(s.id)}>
                        Release
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {(devices.pumps.length > 0 || devices.relays.length > 0) && (
            <div className="sim-controller-section" data-testid="ctrl-switches-section">
              <span className="tele-card-title">Pumps &amp; Relays</span>
              {devices.pumps.map((p) => {
                const live = frame?.electrical?.pumps?.[p.id];
                const isOn = mode === 'manual' ? (pumpStates[p.id] ?? !!live?.on) : !!live?.on;
                return (
                  <div key={p.id} className="sim-controller-switch-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <i
                        className="sim-badge-dot"
                        style={{ background: isOn ? 'var(--emerald)' : '#b8b8b0', flexShrink: 0 }}
                      />
                      <span style={{ fontSize: 11, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.label}
                      </span>
                      {live && (
                        <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                          {live.currentA.toFixed(2)}A
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className={`mini-btn${isOn ? ' is-on' : ''}`}
                        onClick={() => handleTogglePump(p.id, !isOn)}
                      >
                        {isOn ? 'ON' : 'OFF'}
                      </button>
                      <button type="button" className="mini-btn" onClick={() => handlePulsePump(p.id)}>
                        Pulse
                      </button>
                    </div>
                  </div>
                );
              })}
              {devices.relays.map((r) => {
                const liveOn = !!frame?.mcu?.relays?.[r.id]?.on;
                const isOn = mode === 'manual' ? (relayStates[r.id] ?? liveOn) : liveOn;
                return (
                  <div key={r.id} className="sim-controller-switch-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <i
                        className="sim-badge-dot"
                        style={{ background: isOn ? 'var(--emerald)' : '#b8b8b0', flexShrink: 0 }}
                      />
                      <span style={{ fontSize: 11, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {r.label}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className={`mini-btn${isOn ? ' is-on' : ''}`}
                        onClick={() => handleToggleRelay(r.id, !isOn)}
                      >
                        {isOn ? 'ON' : 'OFF'}
                      </button>
                      <button type="button" className="mini-btn" onClick={() => handlePulseRelay(r.id)}>
                        Pulse
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {devices.inputs.length > 0 && (
            <div className="sim-controller-section" data-testid="ctrl-inputs-section">
              <span className="tele-card-title">Inputs &amp; Sensors</span>
              {devices.inputs.map((inp) => {
                if (inp.kind === 'button') {
                  const pressed = !!inputPressed[inp.id];
                  return (
                    <div key={inp.id} className="sim-controller-input-row">
                      <span style={{ fontSize: 11, fontWeight: 600 }}>{inp.label}</span>
                      <button
                        type="button"
                        className={`mini-btn${pressed ? ' is-on' : ''}`}
                        style={{ touchAction: 'none', userSelect: 'none' }}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          setInputPressed((prev) => ({ ...prev, [inp.id]: true }));
                          setInputDigital(inp, true);
                        }}
                        onPointerUp={() => {
                          setInputPressed((prev) => ({ ...prev, [inp.id]: false }));
                          setInputDigital(inp, false);
                        }}
                        onPointerCancel={() => {
                          setInputPressed((prev) => ({ ...prev, [inp.id]: false }));
                          setInputDigital(inp, false);
                        }}
                        onPointerLeave={() => {
                          if (!pressed) return;
                          setInputPressed((prev) => ({ ...prev, [inp.id]: false }));
                          setInputDigital(inp, false);
                        }}
                      >
                        {pressed ? 'Pressed' : 'Hold'}
                      </button>
                    </div>
                  );
                }

                if (inp.kind === 'toggle') {
                  const isOn = !!inputToggles[inp.id];
                  return (
                    <div key={inp.id} className="sim-controller-input-row">
                      <span style={{ fontSize: 11, fontWeight: 600 }}>{inp.label}</span>
                      <button
                        type="button"
                        className={`mini-btn${isOn ? ' is-on' : ''}`}
                        onClick={() => {
                          const next = !isOn;
                          setInputToggles((prev) => ({ ...prev, [inp.id]: next }));
                          setInputDigital(inp, next);
                        }}
                      >
                        {isOn ? 'Active' : 'Idle'}
                      </button>
                    </div>
                  );
                }

                const val = inputSliders[inp.id] ?? inp.defaultValue;
                const overridden = inp.id in inputSliders;
                return (
                  <div key={inp.id} className="sim-controller-input-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>{inp.label}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span className="mono" style={{ fontSize: 10, color: 'var(--ink-2)' }}>
                          {inp.step < 1 ? val.toFixed(2) : Math.round(val)}{inp.unit}
                        </span>
                        {overridden && (
                          <button type="button" className="mini-btn" onClick={() => handleInputAuto(inp)}>
                            Auto
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={inp.min}
                      max={inp.max}
                      step={inp.step}
                      value={val}
                      aria-label={inp.label}
                      onChange={(e) => handleInputSlider(inp, Number(e.target.value))}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
