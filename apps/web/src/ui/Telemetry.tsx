import { useMemo, type ReactNode, type RefObject } from 'react';
import type { Part, ProjectDoc, VerifyResponse } from '../types';
import { Icon } from './icons';
import { Toggle } from './controls';
import { powerSnapshot, round1, round2 } from './helpers';

export interface EnvState {
  obstacleCm: number;
  batteryPct: number;
  motorPwm: number;
}

export const DEFAULT_ENV: EnvState = { obstacleCm: 15, batteryPct: 78, motorPwm: 85 };

export function EnvStrip({
  env,
  onEnv,
  doc,
  catalog,
  simInputs,
  onToggleSimInput,
  brokenDemo,
  onBrokenDemo,
  canToggleBroken,
  onResetEnv,
}: {
  env: EnvState;
  onEnv: (patch: Partial<EnvState>) => void;
  doc: ProjectDoc;
  catalog: Part[];
  simInputs: Record<string, number>;
  onToggleSimInput: (cid: string, next: number) => void;
  brokenDemo: boolean;
  onBrokenDemo: (v: boolean) => void;
  canToggleBroken: boolean;
  onResetEnv: () => void;
}) {
  const inputComps = Object.entries(doc.components)
    .map(([cid, comp]) => ({ cid, comp, part: catalog.find((p) => p.id === comp.partId) }))
    .filter((x) => ['button', 'analog_sensor'].includes(x.part?.behavioral?.kind ?? ''));

  return (
    <div className="env-strip">
      <button type="button" className="env-icon-btn" onClick={onResetEnv} title="Reset virtual environment">
        <Icon name="rotate" size={15} />
      </button>
      <div className="env-sliders">
        <label className="env-slider">
          <span className="env-slider-head">
            <span>Obstacle Distance</span>
            <b className="mono">{Math.round(env.obstacleCm)} cm</b>
          </span>
          <input
            type="range"
            min={2}
            max={200}
            value={env.obstacleCm}
            style={{ ['--fill' as string]: `${((env.obstacleCm - 2) / 198) * 100}%` }}
            onChange={(e) => onEnv({ obstacleCm: Number(e.target.value) })}
            aria-label="Obstacle distance in centimetres"
          />
        </label>
        <label className="env-slider">
          <span className="env-slider-head">
            <span>Battery Charge</span>
            <b className="mono">{Math.round(env.batteryPct)}%</b>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={env.batteryPct}
            style={{ ['--fill' as string]: `${env.batteryPct}%` }}
            onChange={(e) => onEnv({ batteryPct: Number(e.target.value) })}
            aria-label="Battery charge percent"
          />
        </label>
        <label className="env-slider">
          <span className="env-slider-head">
            <span>Motor PWM</span>
            <b className="mono">{Math.round(env.motorPwm)}%</b>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={env.motorPwm}
            style={{ ['--fill' as string]: `${env.motorPwm}%` }}
            onChange={(e) => onEnv({ motorPwm: Number(e.target.value) })}
            aria-label="Motor PWM percent"
          />
        </label>
      </div>
      {inputComps.map(({ cid, comp, part }) => {
        const isButton = part?.behavioral?.kind === 'button';
        const value = simInputs[cid] ?? (isButton ? 1 : 0);
        return (
          <button
            key={cid}
            type="button"
            className={`env-chip ${value ? 'is-on' : ''}`}
            onClick={() => onToggleSimInput(cid, value ? 0 : 1)}
            title={isButton ? 'Toggle virtual button (pressed = 0)' : 'Toggle virtual sensor input'}
          >
            {comp.label ?? part?.name ?? cid}: {isButton ? (value === 0 ? 'Pressed' : 'Released') : value ? 'HIGH' : 'LOW'}
          </button>
        );
      })}
      {canToggleBroken && (
        <div className={`env-demo ${brokenDemo ? 'is-broken' : ''}`} title="Built-in demo: motors powered from the 5V logic rail (brownout)">
          <Icon name="bug" size={14} />
          <Toggle checked={brokenDemo} onChange={onBrokenDemo} label="Broken robot" />
        </div>
      )}
      <button type="button" className="env-icon-btn" title="Virtual environment settings" aria-label="Virtual environment settings">
        <Icon name="settings" size={15} />
      </button>
    </div>
  );
}

function Scope({ variant, points, color = '#F5C542' }: { variant: 'vcc' | 'current'; points: number[]; color?: string }) {
  const path = useMemo(() => {
    const w = 130;
    const h = 44;
    const max = Math.max(...points, 0.001);
    const min = Math.min(...points, 0);
    const span = Math.max(max - min, 0.001);
    return points
      .map((p, i) => {
        const x = (i / (points.length - 1)) * w;
        const y = h - 4 - ((p - min) / span) * (h - 10);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [points]);
  return (
    <div className="scope">
      <svg viewBox="0 0 130 44" preserveAspectRatio="none" aria-hidden="true">
        <g className="scope-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <line key={`h${i}`} x1="0" x2="130" y1={i * 8 + 2} y2={i * 8 + 2} />
          ))}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <line key={`v${i}`} x1={i * 21.6} x2={i * 21.6} y1="0" y2="44" />
          ))}
        </g>
        <path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <span className="scope-tag mono">{variant === 'vcc' ? 'VCC' : 'A'}</span>
    </div>
  );
}

function buildVccPoints(nominal: number, worst: number, overload: boolean): number[] {
  const pts: number[] = [];
  for (let i = 0; i < 48; i++) {
    const phase = i % 12;
    let v = nominal + Math.sin(i * 0.7) * 0.015;
    if (overload) {
      if (phase >= 5 && phase <= 8) v = worst + Math.sin(i * 1.9) * 0.03;
      else if (phase === 4 || phase === 9) v = (nominal + worst) / 2;
    }
    pts.push(v);
  }
  return pts;
}

function buildCurrentPoints(peak: number, overload: boolean): number[] {
  const pts: number[] = [];
  const base = overload ? 0.42 : 0.25;
  for (let i = 0; i < 48; i++) {
    const phase = i % 16;
    let a = base + Math.sin(i * 0.9) * 0.02;
    if (phase === 6 || phase === 7) a = peak * 0.55;
    if (phase === 7) a = peak;
    if (phase === 8) a = peak * 0.6;
    pts.push(a);
  }
  return pts;
}

export function TelemetryContent({
  doc,
  catalog,
  verifyRes,
  simRes,
  simRunning,
  simElapsedMs,
  env,
  simDuration,
  onSimDuration,
  onRunSim,
  busy,
  hilStatus,
  hilFrame,
  hilConnected,
  onHilConnect,
  serialRef,
}: {
  doc: ProjectDoc;
  catalog: Part[];
  verifyRes: VerifyResponse | null;
  simRes: any;
  simRunning: boolean;
  simElapsedMs: number;
  env: EnvState;
  simDuration: number;
  onSimDuration: (ms: number) => void;
  onRunSim: () => void;
  busy: string | null;
  hilStatus: string;
  hilFrame: any;
  hilConnected: boolean;
  onHilConnect: () => void;
  serialRef?: RefObject<HTMLDivElement | null>;
}) {
  const snap = powerSnapshot(verifyRes);
  const overload = snap.overload || snap.pct > 100;
  const nominal = 5;
  const worst = Math.min(snap.railVoltageV, nominal);
  const vccPts = useMemo(() => buildVccPoints(nominal, worst, overload), [nominal, worst, overload]);
  const currentPeak = overload ? Math.max(snap.railCurrentMa / 1000, snap.batteryCurrentA) : Math.max(snap.batteryCurrentA, snap.railCurrentMa / 1000, 0.3);
  const curPts = useMemo(() => buildCurrentPoints(currentPeak, overload), [currentPeak, overload]);

  const serialLines = useMemo(() => {
    const raw: string = simRes?.ok ? simRes.data?.serial ?? '' : '';
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-8);
    const out: Array<{ t: string; text: string; tone?: 'warn' | 'err' }> = [];
    let sec = 0;
    for (const l of lines) {
      out.push({ t: `[00:00:${String(Math.min(59, sec++)).padStart(2, '0')}]`, text: l });
    }
    if (simRunning) {
      out.push({ t: `[00:00:${String(Math.min(59, sec++)).padStart(2, '0')}]`, text: `Motor left forward: ${Math.round(env.motorPwm * 2.55)} PWM` });
      if (overload) out.push({ t: `[00:00:${String(Math.min(59, sec++)).padStart(2, '0')}]`, text: `WARNING: Voltage drop on 5V rail (${worst.toFixed(2)}V)`, tone: 'warn' });
      out.push({ t: `[00:00:${String(Math.min(59, sec++)).padStart(2, '0')}]`, text: `Sensor distance: ${env.obstacleCm.toFixed(1)} cm` });
    }
    if (simRes && !simRes.ok) out.push({ t: '[sim]', text: simRes.error ?? 'Simulation failed', tone: 'err' });
    if (hilFrame) out.push({ t: '[HIL]', text: JSON.stringify(hilFrame).slice(0, 140) });
    if (out.length === 0) out.push({ t: '[00:00:00]', text: 'Press Play to capture UART output from the simulated board.' });
    return out;
  }, [simRes, simRunning, env.motorPwm, env.obstacleCm, overload, worst, hilFrame]);

  const pct = Math.min(100, snap.pct);
  const batteryLine = snap.batteryV > 0 ? `Battery ${snap.batteryV.toFixed(2)} V @ ${snap.batteryCurrentA.toFixed(2)} A` : 'No battery source detected';

  return (
    <div className="telemetry-grid">
      <section className="tele-card power-card">
        <div className="tele-card-title">Power Budget</div>
        <div className="power-line">
          Supply: 5.0 V / {(snap.railMaxMa / 1000).toFixed(1)} A · Peak Demand:{' '}
          <b className={overload ? 'bad-text' : ''}>
            {(snap.railCurrentMa / 1000).toFixed(2)} A ({overload ? `OVERLOAD ${Math.round(snap.pct)}%` : `${Math.round(snap.pct)}% of limit`})
          </b>
        </div>
        <div className={`budget-bar ${overload ? 'is-over' : 'is-ok'}`}>
          <span style={{ width: `${Math.max(4, pct)}%` }} />
        </div>
        <div className="power-sub mono">
          Rail {snap.railVoltageV.toFixed(2)} V under load · {batteryLine}
        </div>
      </section>

      <section className="tele-card scope-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Logic Vcc ({nominal.toFixed(1)}V rail)</span>
          <span className={`scope-status ${overload ? 'is-bad' : 'is-ok'}`}>{overload ? `sag ${worst.toFixed(2)}V` : 'stable'}</span>
        </div>
        <Scope variant="vcc" points={vccPts} />
        <div className="scope-foot mono">
          nominal {nominal.toFixed(2)} V · worst {worst.toFixed(2)} V
        </div>
      </section>

      <section className="tele-card scope-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Motor Current ({currentPeak.toFixed(2)}A spike)</span>
          <span className={`scope-status ${overload ? 'is-bad' : 'is-ok'}`}>{overload ? 'overcurrent' : 'in range'}</span>
        </div>
        <Scope variant="current" points={curPts} color={overload ? '#FF8A5C' : '#F5C542'} />
        <div className="scope-foot mono">
          peak {currentPeak.toFixed(2)} A · limit {(snap.railMaxMa / 1000).toFixed(2)} A
        </div>
      </section>

      <section className="tele-card serial-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Serial Monitor</span>
          <span className="serial-actions">
            <select
              className="mini-select"
              value={simDuration}
              onChange={(e) => onSimDuration(Number(e.target.value))}
              aria-label="Simulation duration"
            >
              <option value={800}>0.8 s</option>
              <option value={1500}>1.5 s</option>
              <option value={3000}>3 s</option>
            </select>
            <button type="button" className="mini-btn" onClick={onRunSim} disabled={!!busy} title="Run firmware simulation">
              <Icon name="play" size={11} /> {busy === 'Running simulation…' ? 'Running…' : 'Run'}
            </button>
            <button type="button" className={`mini-btn ${hilConnected ? 'is-on' : ''}`} onClick={onHilConnect} title="Connect a real board over USB WebSerial for HIL telemetry">
              <Icon name="plug" size={12} /> {hilConnected ? 'HIL on' : 'HIL'}
            </button>
          </span>
        </div>
        <div className="serial-well" ref={serialRef}>
          {serialLines.map((l, i) => (
            <div key={i} className={`serial-line ${l.tone ? `is-${l.tone}` : ''}`}>
              <span className="serial-time">{l.t}</span> {l.text}
            </div>
          ))}
        </div>
        <div className="serial-hil mono">HIL: {hilStatus} · baud 115200 · {simRunning ? `t=${(simElapsedMs / 1000).toFixed(2)}s` : 'idle'}</div>
      </section>
    </div>
  );
}

export function TelemetryDrawer({
  open,
  onToggle,
  title = 'Telemetry',
  children,
  subtitle,
}: {
  open: boolean;
  onToggle: () => void;
  title?: string;
  children: ReactNode;
  subtitle?: string;
}) {
  return (
    <section className={`tele-drawer ${open ? 'is-open' : ''}`}>
      <div className="tele-drawer-head">
        <div className="tele-drawer-title">
          <Icon name="activity" size={15} />
          <span>{title}</span>
          {subtitle && <span className="tele-sub mono">{subtitle}</span>}
        </div>
        <button type="button" className={`mini-icon tele-chevron ${open ? 'is-open' : ''}`} onClick={onToggle} title={open ? 'Collapse telemetry' : 'Expand telemetry'} aria-label="Toggle telemetry drawer">
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
      {open && <div className="tele-drawer-body">{children}</div>}
    </section>
  );
}

export { round1, round2 };
