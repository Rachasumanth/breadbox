import { useMemo, type RefObject } from 'react';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimTick } from '../../sim/useSimEngine';
import { Icon } from '../icons';

function linePath(points: number[], w: number, h: number, lo: number, hi: number): string {
  if (points.length === 0) return '';
  const span = Math.max(1e-6, hi - lo);
  return points
    .map((p, i) => {
      const x = points.length === 1 ? w : (i / (points.length - 1)) * w;
      const y = h - 4 - Math.max(0, Math.min(1, (p - lo) / span)) * (h - 10);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

function Scope({
  points,
  color = '#F5C542',
  lo,
  hi,
  marker,
  tag,
}: {
  points: number[];
  color?: string;
  lo: number;
  hi: number;
  marker?: number;
  tag: string;
}) {
  const path = useMemo(() => linePath(points, 130, 44, lo, hi), [points, lo, hi]);
  const markerY = marker !== undefined ? 44 - 4 - Math.max(0, Math.min(1, (marker - lo) / Math.max(1e-6, hi - lo))) * 34 : null;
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
        {markerY !== null && <line x1="0" x2="130" y1={markerY} y2={markerY} stroke="#E02424" strokeWidth="1" strokeDasharray="3 2" />}
        {path && <path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />}
      </svg>
      <span className="scope-tag mono">{tag}</span>
    </div>
  );
}

export function TelemetryPanel({
  engine,
  hilStatus,
  hilConnected,
  onHilConnect,
  serialRef,
}: {
  engine: SimEngineClient;
  hilStatus: string;
  hilConnected: boolean;
  onHilConnect: () => void;
  serialRef?: RefObject<HTMLDivElement | null>;
}) {
  useSimTick(engine);
  const frame = engine.latestFrame;
  const tel = engine.telemetry;
  const tail = useMemo(() => tel.slice(-240), [tel.length, engine.tick]);
  const railPts = useMemo(() => tail.map((s) => s.railV), [tail]);
  const curPts = useMemo(() => tail.map((s) => Math.abs(s.batteryA)), [tail]);
  const last = tel.length ? tel[tel.length - 1] : null;

  const rails = frame?.electrical.rails ?? {};
  const mainRail = Object.values(rails)[0];
  const railV = last?.railV ?? 0;
  const railA = last?.railA ?? 0;
  const railMax = mainRail?.maxCurrentA ?? 0.5;
  const brownoutV = mainRail?.brownoutV ?? 4.3;
  const railOver = railA > railMax;
  const brownout = !!frame?.faults.brownout;
  const peakA = Math.max(0.1, ...curPts.map((v) => Math.abs(v)));
  const worstV = railPts.length ? Math.min(...railPts) : railV;
  const maxV = railPts.length ? Math.max(...railPts) : railV;
  const serialLines = engine.serial.slice(-9);

  const motors = frame?.electrical.motors ?? {};
  const motorEntries = Object.entries(motors);
  const stalled = frame?.faults.stalledMotors ?? [];
  const socPct = Math.round((last?.soc ?? 0) * 100);

  const batteryLine =
    frame && frame.electrical.batteryV > 0
      ? `Battery ${frame.electrical.batteryV.toFixed(2)} V @ ${frame.electrical.batteryA.toFixed(2)} A`
      : 'No battery source';

  return (
    <div className="telemetry-grid sim-telemetry">
      <section className="tele-card power-card">
        <div className="tele-card-title">Power Budget · live solver</div>
        <div className="power-line">
          Rail {(mainRail ? (frame ? railV : 0) : 0).toFixed(2)} V / {railMax.toFixed(2)} A · Draw:{' '}
          <b className={railOver || brownout ? 'bad-text' : ''}>
            {railA.toFixed(2)} A ({Math.round((railA / Math.max(0.01, railMax)) * 100)}% of limit)
          </b>
        </div>
        <div className={`budget-bar ${railOver || brownout ? 'is-over' : 'is-ok'}`}>
          <span style={{ width: `${Math.max(4, Math.min(100, (railA / Math.max(0.01, railMax)) * 100))}%` }} />
        </div>
        <div className="power-sub mono">
          {batteryLine} · SoC {socPct}% · Brownouts {frame?.controller.brownoutResets ?? 0}
        </div>
        <div className="sim-fault-chips">
          {brownout && <span className="sim-chip is-bad">BROWNOUT {railV.toFixed(2)}V</span>}
          {stalled.length > 0 && <span className="sim-chip is-warn">STALL {stalled.join(', ')}</span>}
          {frame?.faults.collision && <span className="sim-chip is-warn">COLLISION</span>}
          {motorEntries.some(([, m]) => Math.abs(m.currentA) > 0.85 * 0.8) && !stalled.length && <span className="sim-chip is-warn">HIGH CURRENT</span>}
          {!brownout && !stalled.length && !frame?.faults.collision && <span className="sim-chip is-ok">ALL RAILS OK</span>}
        </div>
      </section>

      <section className="tele-card scope-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Logic Rail ({brownoutV.toFixed(1)}V brownout)</span>
          <span className={`scope-status ${brownout ? 'is-bad' : railV < 4.7 ? 'is-warn' : 'is-ok'}`}>
            {brownout ? `sag ${railV.toFixed(2)}V` : 'stable'}
          </span>
        </div>
        <Scope points={railPts} color={brownout ? '#FF8A5C' : '#F5C542'} lo={3.4} hi={5.3} marker={brownoutV} tag="V" />
        <div className="scope-foot mono">
          min {worstV.toFixed(2)} V · max {maxV.toFixed(2)} V · threshold {brownoutV.toFixed(2)} V
        </div>
      </section>

      <section className="tele-card scope-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Battery Current ({peakA.toFixed(2)}A peak)</span>
          <span className={`scope-status ${railOver || brownout ? 'is-bad' : 'is-ok'}`}>{railOver ? 'over limit' : 'in range'}</span>
        </div>
        <Scope points={curPts} color={railOver ? '#FF8A5C' : '#F5C542'} lo={0} hi={Math.max(1.2, peakA * 1.15)} tag="A" />
        <div className="scope-foot mono">
          motor {(last?.motorA ?? 0).toFixed(2)}A / {(last?.motorA2 ?? 0).toFixed(2)}A · torque {(last?.torqueNm ?? 0).toFixed(3)} N·m · {last?.speedMps.toFixed(2) ?? '0.00'} m/s
        </div>
      </section>

      <section className="tele-card serial-card">
        <div className="tele-card-head">
          <span className="tele-card-title">Serial Monitor · MCU UART</span>
          <span className="serial-actions">
            <button type="button" className="mini-btn" onClick={() => engine.stepOnce(4)} disabled={!frame || !engine.state.paused} title="Advance one 60 Hz frame while paused">
              <Icon name="play" size={11} /> Step
            </button>
            <button type="button" className={`mini-btn ${hilConnected ? 'is-on' : ''}`} onClick={onHilConnect} title="Connect a real board over USB WebSerial for HIL telemetry">
              <Icon name="plug" size={12} /> {hilConnected ? 'HIL on' : 'HIL'}
            </button>
          </span>
        </div>
        <div className="serial-well" ref={serialRef}>
          {serialLines.length === 0 && <div className="serial-line dim">[sandbox] waiting for serial output from {frame?.controller.firmwareLoaded ? 'firmware' : 'the controller'}…</div>}
          {serialLines.map((l, i) => (
            <div key={`${i}-${l.t}`} className={`serial-line ${l.tone ? `is-${l.tone}` : ''}`}>
              <span className="serial-time">[{l.t.toFixed(2)}s]</span> {l.text}
            </div>
          ))}
        </div>
        <div className="serial-hil mono">
          HIL: {hilStatus} · physics {frame?.engine.stepHz ?? 240} Hz ({(frame?.simFps ?? 0).toFixed(0)} steps/s) · {frame ? `t=${frame.simTime.toFixed(2)}s` : 'idle'}
          {last ? ` · ultrasonic ${last.ultrasonicM.toFixed(2)} m · ${Math.round(last.wheelRpm)} rpm` : ''}
        </div>
      </section>
    </div>
  );
}
