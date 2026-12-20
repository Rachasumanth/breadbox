import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Part, ProjectDoc } from '../../types';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimState, useSimTick } from '../../sim/useSimEngine';
import { Icon } from '../icons';
import { compareTelemetryFrames, replayTelemetryLog, type TelemetryFrame } from '@breadbox/telemetry';
import {
  extractRgbFromPins,
  formatRgbCss,
  getComponentMeta,
  getSimCapabilities,
  type SimFrameExt,
} from './simHelpers';
import { InstrumentsPanel } from './InstrumentsPanel';

type TeleTab = 'power' | 'pins' | 'motion' | 'serial' | 'instruments';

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
  const markerY =
    marker !== undefined
      ? 44 - 4 - Math.max(0, Math.min(1, (marker - lo) / Math.max(1e-6, hi - lo))) * 34
      : null;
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
  hilLines = [],
  hilFrame,
  hilPortInfo = null,
  onHilSend,
  onHilClear,
  serialRef,
  doc = null,
  catalog = [],
  onSelectComponent,
}: {
  engine: SimEngineClient;
  hilStatus: string;
  hilConnected: boolean;
  onHilConnect: () => void;
  hilLines?: Array<{ t: number; dir: 'rx' | 'tx' | 'sys'; text: string; count?: number }>;
  hilFrame?: TelemetryFrame | null;
  hilPortInfo?: { vendorId?: number; productId?: number } | null;
  onHilSend?: (text: string) => void;
  onHilClear?: () => void;
  serialRef?: RefObject<HTMLDivElement | null>;
  doc?: ProjectDoc | null;
  catalog?: Part[];
  onSelectComponent?: (id: string | null) => void;
}) {
  useSimTick(engine);
  const state = useSimState(engine);
  const frame = engine.latestFrame as SimFrameExt | null;
  const caps = useMemo(() => getSimCapabilities(state.manifest, doc, catalog), [state.manifest, doc, catalog]);
  const [tab, setTab] = useState<TeleTab>('power');
  const [serialFilter, setSerialFilter] = useState('');
  const [hilCmd, setHilCmd] = useState('');
  const [simCmd, setSimCmd] = useState('');
  const [replayLog, setReplayLog] = useState('');
  const [replayExpect, setReplayExpect] = useState('');
  const [replayResult, setReplayResult] = useState<ReturnType<typeof replayTelemetryLog> | null>(null);
  const hilLogRef = useRef<HTMLDivElement | null>(null);
  const webSerialAvailable = typeof navigator !== 'undefined' && !!(navigator as any).serial;

  useEffect(() => {
    if (tab !== 'serial' || !hilLogRef.current) return;
    hilLogRef.current.scrollTop = hilLogRef.current.scrollHeight;
  }, [hilLines.length, tab, hilConnected]);

  const tel = engine.telemetry;
  const tail = useMemo(() => tel.slice(-240), [tel.length, engine.tick]);
  const instrumentChannels = useMemo(
    () => (tab === 'instruments' ? engine.getInstrumentChannels() : []),
    [tab, engine, tel.length, engine.tick],
  );
  const instrumentLogic = useMemo(
    () => (tab === 'instruments' ? engine.getInstrumentLogic() : undefined),
    [tab, engine, tel.length, engine.tick],
  );
  const railPts = useMemo(() => tail.map((s) => s.railV), [tail]);
  const curPts = useMemo(() => tail.map((s) => Math.abs(caps.hasBattery ? s.batteryA : s.railA)), [tail, caps.hasBattery]);
  const last = tel.length ? tel[tel.length - 1] : null;

  const rails = frame?.electrical.rails ?? {};
  const mainRail = Object.values(rails)[0];
  const railV = last?.railV ?? mainRail?.voltageV ?? 0;
  const railA = last?.railA ?? mainRail?.currentA ?? 0;
  const railMax = mainRail?.maxCurrentA ?? 0.5;
  const brownoutV = mainRail?.brownoutV ?? 4.3;
  const railOver = railA > railMax;
  const brownout = !!frame?.faults.brownout;
  const brownoutResets = frame?.controller.brownoutResets ?? 0;
  const peakA = Math.max(0.1, ...curPts.map((v) => Math.abs(v)));
  const worstV = railPts.length ? Math.min(...railPts) : railV;
  const maxV = railPts.length ? Math.max(...railPts) : railV;

  const motors = frame?.electrical.motors ?? {};
  const motorEntries = Object.entries(motors);
  const servos = frame?.electrical.servos ?? {};
  const servoEntries = Object.entries(servos);
  const stalled = frame?.faults.stalledMotors ?? [];
  const socPct = Math.round((last?.soc ?? 0) * 100);
  const hasRealBattery = caps.hasBattery && !!frame && frame.electrical.batteryV > 0;
  const batteryLine = hasRealBattery
    ? `Battery ${frame!.electrical.batteryV.toFixed(2)} V @ ${frame!.electrical.batteryA.toFixed(2)} A · SoC ${socPct}%`
    : 'USB 5V regulated supply · No battery wired';

  const deviceCurrentEntries = useMemo(() => {
    const map = frame?.electrical?.deviceCurrentsMa ?? {};
    return Object.entries(map)
      .filter(([, ma]) => Number.isFinite(ma) && ma > 0.05)
      .sort((a, b) => b[1] - a[1]);
  }, [frame?.electrical?.deviceCurrentsMa]);
  const maxDeviceMa = Math.max(10, ...deviceCurrentEntries.map(([, ma]) => ma));

  const serialLines = useMemo(() => {
    const all = [
      ...engine.serial.map((l) => ({ ...l, dir: 'rx' as const })),
      ...engine.serialTx.map((l) => ({ ...l, dir: 'tx' as const })),
    ].sort((a, b) => a.t - b.t);
    const f = serialFilter.trim().toLowerCase();
    const filtered = f ? all.filter((l) => l.text.toLowerCase().includes(f)) : all;
    return filtered.slice(-40);
  }, [engine.serial.length, engine.serialTx.length, engine.tick, serialFilter]);

  const simCalibrationFrame = useMemo(
    () => ({ pins: frame?.mcu?.pins ?? {}, adc: frame?.mcu?.adc ?? {} }),
    [frame?.mcu?.pins, frame?.mcu?.adc],
  );
  const hilCalibration = useMemo(
    () => (hilConnected || hilFrame ? compareTelemetryFrames(simCalibrationFrame, hilFrame) : null),
    [simCalibrationFrame, hilFrame, hilConnected],
  );

  const sendSimSerial = () => {
    const text = simCmd.trim();
    if (!text) return;
    if (engine.sendSerialToMcu(text)) setSimCmd('');
  };

  const pinEntries = useMemo(() => {
    return Object.entries(frame?.mcu?.pins ?? {}).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [frame?.mcu?.pins]);

  const rgbIds = useMemo(() => {
    if (!doc) return Object.keys(frame?.mcu?.rgbLeds ?? {});
    return Object.keys(doc.components).filter((cid) => getComponentMeta(doc, catalog, cid).isRgbLed);
  }, [doc, catalog, frame?.mcu?.rgbLeds]);

  const ledEntries = Object.entries(frame?.mcu?.leds ?? {});
  const relayEntries = Object.entries(frame?.mcu?.relays ?? {});
  const buzzerEntries = Object.entries(frame?.mcu?.buzzers ?? {});
  const displayEntries = Object.entries(frame?.mcu?.displays ?? {});
  const injectedFaultEntries = Object.entries(frame?.injectedFaults ?? state.injectedFaults ?? {});

  const effectiveTab: TeleTab = tab === 'motion' && !caps.hasMotionOrRange ? 'power' : tab;

  const footerBits = [
    `${frame?.engine.stepHz ?? 240} Hz`,
    frame ? `t=${frame.simTime.toFixed(1)}s` : 'idle',
  ];
  if (caps.hasUltrasonic && last) footerBits.push(`${last.ultrasonicM.toFixed(2)}m`);
  if (caps.hasMotors && last) footerBits.push(`${Math.round(last.wheelRpm)} rpm`);

  return (
    <div className="sim-tele-wrap" data-testid="sim-telemetry-panel">
      <div className="sim-tele-tabs" role="tablist" aria-label="Telemetry views">
        <button type="button" role="tab" aria-selected={effectiveTab === 'power'} className={effectiveTab === 'power' ? 'is-active' : ''} onClick={() => setTab('power')}>
          Power &amp; Rails
        </button>
        <button type="button" role="tab" aria-selected={effectiveTab === 'pins'} className={effectiveTab === 'pins' ? 'is-active' : ''} onClick={() => setTab('pins')}>
          Pins &amp; Logic
        </button>
        {caps.hasMotionOrRange && (
          <button type="button" role="tab" aria-selected={effectiveTab === 'motion'} className={effectiveTab === 'motion' ? 'is-active' : ''} onClick={() => setTab('motion')}>
            Motion &amp; Sensors
          </button>
        )}
        <button type="button" role="tab" aria-selected={effectiveTab === 'serial'} className={effectiveTab === 'serial' ? 'is-active' : ''} onClick={() => setTab('serial')}>
          Serial / UART
        </button>
        <button type="button" role="tab" aria-selected={effectiveTab === 'instruments'} className={effectiveTab === 'instruments' ? 'is-active' : ''} onClick={() => setTab('instruments')} data-testid="sim-tab-instruments">
          Scope &amp; Logic
        </button>

        <span className="sim-tele-spacer" />
        <span className="sim-tele-meta mono" title={`HIL: ${hilStatus} · physics ${frame?.engine.stepHz ?? 240} Hz (${(frame?.simFps ?? 0).toFixed(0)} steps/s)${frame ? ` · t=${frame.simTime.toFixed(2)}s` : ''}`}>
          {footerBits.join(' · ')}
        </span>
        <button type="button" className={`mini-btn ${hilConnected ? 'is-on' : ''}`} onClick={onHilConnect} title="Connect a real board over USB WebSerial for HIL telemetry">
          <Icon name="plug" size={12} /> {hilConnected ? 'HIL on' : 'HIL'}
        </button>
      </div>

      {effectiveTab === 'power' && (
        <div className="telemetry-grid sim-telemetry sim-tele-power">
          <section className="tele-card power-card">
            <div className="tele-card-title">Power Budget</div>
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
              {batteryLine} · Brownouts {brownoutResets}
            </div>
            <div className="sim-fault-chips">
              {brownout && <span className="sim-chip is-bad">BROWNOUT {railV.toFixed(2)}V</span>}
              {!brownout && brownoutResets > 0 && (
                <span className="sim-chip is-warn">
                  {brownoutResets} BROWNOUT RESET{brownoutResets === 1 ? '' : 'S'} (RECOVERED)
                </span>
              )}
              {stalled.length > 0 && <span className="sim-chip is-warn">STALL {stalled.join(', ')}</span>}
              {injectedFaultEntries.length > 0 && <span className="sim-chip is-bad">{injectedFaultEntries.length} INJECTED FAULT{injectedFaultEntries.length === 1 ? '' : 'S'}</span>}
              {frame?.faults.collision && <span className="sim-chip is-warn">COLLISION</span>}
              {!brownout && brownoutResets === 0 && !stalled.length && injectedFaultEntries.length === 0 && !frame?.faults.collision && (
                <span className="sim-chip is-ok">ALL RAILS OK</span>
              )}
            </div>
          </section>

          <section className="tele-card scope-card">
            <div className="tele-card-head">
              <span className="tele-card-title" title={`Logic Rail (${brownoutV.toFixed(2)}V brownout threshold)`}>Logic Rail</span>
              <span className={`scope-status ${brownout ? 'is-bad' : railV < 4.7 ? 'is-warn' : 'is-ok'}`}>
                {brownout ? `sag ${railV.toFixed(2)}V` : 'stable'}
              </span>
            </div>
            <Scope points={railPts} color={brownout ? '#FF8A5C' : '#F5C542'} lo={3.4} hi={5.3} marker={brownoutV} tag="V" />
            <div className="scope-foot mono" title={`min ${worstV.toFixed(2)} V · max ${maxV.toFixed(2)} V · threshold ${brownoutV.toFixed(2)} V`}>
              {worstV.toFixed(2)}–{maxV.toFixed(2)}V · BO {brownoutV.toFixed(1)}V
            </div>
          </section>

          <section className="tele-card scope-card">
            <div className="tele-card-head">
              <span className="tele-card-title" title={`${hasRealBattery ? 'Battery' : 'Rail'} Current (${peakA.toFixed(2)}A peak)`}>
                {hasRealBattery ? 'Battery' : 'Rail'} Current
              </span>
              <span className={`scope-status ${railOver || brownout ? 'is-bad' : 'is-ok'}`}>{railOver ? 'over limit' : 'in range'}</span>
            </div>
            <Scope points={curPts} color={railOver ? '#FF8A5C' : '#F5C542'} lo={0} hi={Math.max(0.5, peakA * 1.15)} tag="A" />
            <div
              className="scope-foot mono"
              title={
                caps.hasMotors
                  ? `peak ${peakA.toFixed(2)}A · motor ${(last?.motorA ?? 0).toFixed(2)}A / ${(last?.motorA2 ?? 0).toFixed(2)}A · ${(last?.torqueNm ?? 0).toFixed(3)} N·m`
                  : `peak ${peakA.toFixed(2)}A · active draw ${(railA * 1000).toFixed(0)} mA · ${(railA * railV * 1000).toFixed(0)} mW`
              }
            >
              {caps.hasMotors
                ? `pk ${peakA.toFixed(2)}A · ${(last?.motorA ?? 0).toFixed(1)}/${(last?.motorA2 ?? 0).toFixed(1)}A`
                : `pk ${peakA.toFixed(2)}A · ${(railA * 1000).toFixed(0)}mA`}
            </div>
          </section>

          <section className="tele-card sim-multimeter-card">
            <div className="tele-card-title">Device Current</div>
            <div className="sim-multimeter-list mono">
              {deviceCurrentEntries.length === 0 ? (
                <div className="serial-line dim">Total rail: {(railA * 1000).toFixed(1)} mA (no per-part breakdown reported yet)</div>
              ) : (
                deviceCurrentEntries.slice(0, 6).map(([cid, ma]) => (
                  <button
                    key={cid}
                    type="button"
                    className="sim-mm-row"
                    onClick={() => onSelectComponent?.(cid)}
                    title={`Probe ${cid}`}
                  >
                    <span className="sim-mm-name">{cid}</span>
                    <span className="sim-mm-bar"><b style={{ width: `${Math.max(4, Math.min(100, (ma / maxDeviceMa) * 100))}%` }} /></span>
                    <span className="sim-mm-val">{ma.toFixed(1)} mA</span>
                  </button>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {effectiveTab === 'pins' && (
        <div className="sim-tele-pins-grid">
          <section className="tele-card">
            <div className="tele-card-title">Actuators &amp; Indicators</div>
            <div className="sim-logic-row">
              {rgbIds.map((cid) => {
                const rgb = extractRgbFromPins(frame, doc, cid) ?? { r: 0, g: 0, b: 0 };
                const active = rgb.r + rgb.g + rgb.b > 0.08;
                return (
                  <button key={cid} type="button" className="sim-logic-chip" onClick={() => onSelectComponent?.(cid)}>
                    <span className="sim-logic-swatch" style={{ background: active ? formatRgbCss(rgb) : '#2a2a2a', boxShadow: active ? `0 0 8px ${formatRgbCss(rgb)}` : 'none' }} />
                    <span className="mono">{cid}</span>
                    <em className="mono">R{Math.round(rgb.r * 100)} G{Math.round(rgb.g * 100)} B{Math.round(rgb.b * 100)}</em>
                  </button>
                );
              })}
              {ledEntries.map(([cid, duty]) => (
                <button key={cid} type="button" className="sim-logic-chip" onClick={() => onSelectComponent?.(cid)}>
                  <span className={`sim-logic-dot ${duty > 0.05 ? 'is-on' : ''}`} />
                  <span className="mono">{cid}</span>
                  <em className="mono">{Math.round(duty * 100)}%</em>
                </button>
              ))}
              {relayEntries.map(([cid, r]) => (
                <button key={cid} type="button" className="sim-logic-chip" onClick={() => onSelectComponent?.(cid)}>
                  <span className={`sim-logic-dot ${r.on ? 'is-on' : ''}`} />
                  <span className="mono">{cid}</span>
                  <em className="mono">{r.on ? 'ON' : 'OFF'}</em>
                </button>
              ))}
              {buzzerEntries.map(([cid, b]) => (
                <button key={cid} type="button" className="sim-logic-chip" onClick={() => onSelectComponent?.(cid)}>
                  <span className={`sim-logic-dot ${b.on ? 'is-warn' : ''}`} />
                  <span className="mono">{cid}</span>
                  <em className="mono">{b.on ? `${Math.round(b.freqHz)}Hz` : 'OFF'}</em>
                </button>
              ))}
              {rgbIds.length === 0 && ledEntries.length === 0 && relayEntries.length === 0 && buzzerEntries.length === 0 && (
                <div className="serial-line dim">No LEDs, RGB lamps, relays, or buzzers active yet.</div>
              )}
            </div>
            {displayEntries.length > 0 && (
              <div className="sim-display-row">
                {displayEntries.map(([cid, d]) => (
                  <pre key={cid} className="sim-display-mini mono">
                    <b>{cid}</b>{'\n'}{Array.isArray(d?.lines) ? d.lines.join('\n') : Array.isArray(d?.text) ? d.text.join('\n') : String(d?.text ?? '—')}
                  </pre>
                ))}
              </div>
            )}
          </section>

          <section className="tele-card">
            <div className="tele-card-title">Live MCU Pins ({pinEntries.length})</div>
            <div className="sim-pin-chips mono">
              {pinEntries.length === 0 ? (
                <div className="serial-line dim">Waiting for MCU pin telemetry…</div>
              ) : (
                pinEntries.map(([pin, v]) => {
                  const isHigh = v > 0.5;
                  const isPwm = v > 0.01 && v < 0.99;
                  return (
                    <span key={pin} className={`sim-mcu-pin ${isHigh ? 'is-high' : isPwm ? 'is-pwm' : ''}`}>
                      <b>{pin}</b> {isPwm ? `${Math.round(v * 100)}%` : isHigh ? 'HI' : 'LO'}
                    </span>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {effectiveTab === 'motion' && caps.hasMotionOrRange && (
        <div className="sim-tele-pins-grid">
          {motorEntries.length > 0 && (
            <section className="tele-card">
              <div className="tele-card-title">Motors ({motorEntries.length})</div>
              <div className="sim-multimeter-list mono">
                {motorEntries.map(([cid, m]) => (
                  <div key={cid} className="sim-mm-row">
                    <span className="sim-mm-name">{cid}</span>
                    <span>{Math.round(m.duty * 100)}% · {m.currentA.toFixed(2)}A</span>
                    <span className={m.stalled ? 'bad-text' : ''}>{m.torqueNm.toFixed(3)} N·m{m.stalled ? ' STALL' : ''}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="tele-card">
            <div className="tele-card-title">Servos &amp; Range / Motion Sensors</div>
            <div className="sim-multimeter-list mono">
              {servoEntries.map(([cid, s]) => (
                <div key={cid} className="sim-mm-row">
                  <span className="sim-mm-name">{cid}</span>
                  <span>target {Math.round(s.targetDeg)}°</span>
                  <span>actual {Math.round(s.actualDeg)}°</span>
                </div>
              ))}
              {caps.hasUltrasonic && last && (
                <div className="sim-mm-row">
                  <span className="sim-mm-name">ultrasonic</span>
                  <span>{last.ultrasonicM.toFixed(2)} m</span>
                  <span>{last.speedMps.toFixed(2)} m/s</span>
                </div>
              )}
              {caps.hasMotors && last && (
                <div className="sim-mm-row">
                  <span className="sim-mm-name">chassis</span>
                  <span>{Math.round(last.wheelRpm)} rpm</span>
                  <span>{last.speedMps.toFixed(2)} m/s</span>
                </div>
              )}
              {servoEntries.length === 0 && !caps.hasUltrasonic && !caps.hasMotors && (
                <div className="serial-line dim">Range / IMU readings appear once physics ticks.</div>
              )}
            </div>
          </section>
        </div>
      )}

      {effectiveTab === 'serial' && (
        <div
          className="sim-serial-stack"
          style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 'min(58vh, 520px)', overflowY: 'auto' }}
        >
          <section className="tele-card serial-card sim-serial-full" data-testid="hil-serial-console">
            <div className="tele-card-head">
              <span className="tele-card-title">
                HIL · USB Serial (real board)
                {hilConnected ? (
                  <span className="sim-chip is-ok" style={{ marginLeft: 8 }}>
                    {hilPortInfo?.vendorId !== undefined
                      ? `VID 0x${hilPortInfo.vendorId.toString(16).padStart(4, '0')} PID 0x${(hilPortInfo.productId ?? 0).toString(16).padStart(4, '0')}`
                      : 'connected'}
                  </span>
                ) : (
                  <span className="sim-chip" style={{ marginLeft: 8 }}>
                    {webSerialAvailable ? 'disconnected' : 'WebSerial unavailable'}
                  </span>
                )}
              </span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {hilLines.length > 0 && onHilClear && (
                  <button type="button" className="mini-btn" onClick={onHilClear} title="Clear HIL serial log">
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className={`mini-btn ${hilConnected ? 'is-on' : ''}`}
                  onClick={onHilConnect}
                  title={
                    webSerialAvailable
                      ? 'Connect/disconnect a real board over USB WebSerial (115200 baud)'
                      : 'WebSerial requires Chrome/Edge on desktop'
                  }
                >
                  <Icon name="plug" size={12} /> {hilConnected ? 'Disconnect' : 'Connect board'}
                </button>
              </span>
            </div>
            {!webSerialAvailable && (
              <div className="serial-line dim">
                This browser does not expose WebSerial. Open Breadbox in Chrome or Edge on a desktop to debug a physical board over USB.
              </div>
            )}
            <div className="serial-well sim-serial-tall" ref={hilLogRef} data-testid="hil-serial-log">
              {hilLines.length === 0 && (
                <div className="serial-line dim">
                  {hilConnected
                    ? '[hil] connected — waiting for serial output from the board…'
                    : '[hil] click “Connect board” to pick the USB serial port (115200 baud).'}
                </div>
              )}
              {hilLines.map((l, i) => (
                <div key={`${i}-${l.t}`} className={`serial-line ${l.dir === 'tx' ? 'is-warn' : l.dir === 'sys' ? 'is-info' : ''}`}>
                  <span className="serial-time">{l.dir === 'tx' ? '→' : l.dir === 'sys' ? '·' : '←'}</span> {l.text}
                  {l.count && l.count > 1 ? <span className="serial-time"> ×{l.count}</span> : null}
                </div>
              ))}
            </div>
            <form
              className="hil-send-row"
              onSubmit={(e) => {
                e.preventDefault();
                const text = hilCmd.trim();
                if (!text || !onHilSend) return;
                onHilSend(text);
                setHilCmd('');
              }}
              style={{ display: 'flex', gap: 6, marginTop: 8 }}
            >
              <input
                type="text"
                className="sim-serial-filter mono"
                style={{ flex: 1 }}
                placeholder={hilConnected ? 'Send command to board (e.g. PING)…' : 'Connect a board to send commands…'}
                value={hilCmd}
                disabled={!hilConnected}
                onChange={(e) => setHilCmd(e.target.value)}
                aria-label="HIL serial command"
                data-testid="hil-serial-input"
              />
              <button type="submit" className="mini-btn" disabled={!hilConnected || !hilCmd.trim() || !onHilSend}>
                Send
              </button>
            </form>
          </section>

          {((hilConnected && hilFrame !== undefined) || hilFrame) && (
            <section className="tele-card serial-card sim-serial-full" data-testid="hil-calibration-card">
              <div className="tele-card-head">
                <span className="tele-card-title">HIL Calibration · Sim vs Real</span>
                {hilCalibration && (
                  <span
                    className={`sim-chip ${
                      hilCalibration.passed ? 'is-ok' : hilCalibration.compared === 0 ? '' : 'is-warn'
                    }`}
                  >
                    {hilCalibration.compared === 0
                      ? 'waiting for shared channels'
                      : hilCalibration.passed
                        ? `${hilCalibration.matched}/${hilCalibration.compared} match`
                        : `${hilCalibration.mismatched} mismatch${hilCalibration.mismatched === 1 ? '' : 'es'}`}
                  </span>
                )}
              </div>
              {!hilFrame ? (
                <div className="serial-line dim">
                  Waiting for a @B: telemetry frame from the board (100 ms cadence)…
                </div>
              ) : !hilCalibration || hilCalibration.rows.length === 0 ? (
                <div className="serial-line dim">Latest HIL frame has no pins or ADC channels to compare.</div>
              ) : (
                <>
                  <div style={{ maxHeight: 132, overflowY: 'auto', marginTop: 4 }}>
                    <table
                      className="bom-table compact-table mono"
                      style={{ width: '100%', fontSize: 10 }}
                      data-testid="hil-calibration-table"
                    >
                      <thead>
                        <tr>
                          <th>Channel</th>
                          <th>Sim</th>
                          <th>Real</th>
                          <th>Δ</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hilCalibration.rows.map((r) => (
                          <tr key={`${r.kind}-${r.key}`}>
                            <td>{r.key}</td>
                            <td>{r.sim === null ? '—' : r.sim}</td>
                            <td>{r.real === null ? '—' : r.real}</td>
                            <td>{r.delta === null ? '—' : `${r.delta > 0 ? '+' : ''}${r.delta}`}</td>
                            <td
                              className={
                                r.status === 'match'
                                  ? 'ok-text'
                                  : r.status === 'mismatch'
                                    ? 'bad-text'
                                    : r.status === 'close'
                                      ? 'warn-text'
                                      : ''
                              }
                            >
                              {r.status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="serial-line dim" style={{ marginTop: 4 }}>
                    Recommended thresholds: digital ±{hilCalibration.recommendedThresholds.pinTolerance}, ADC ±
                    {hilCalibration.recommendedThresholds.adcTolerance} counts (
                    {((hilCalibration.recommendedThresholds.adcTolerance / 1023) * 100).toFixed(1)}% FS)
                    {hilCalibration.notes.length > 0 ? ` · ${hilCalibration.notes[hilCalibration.notes.length - 1]}` : ''}
                  </div>
                </>
              )}
            </section>
          )}

          <section className="tele-card serial-card sim-serial-full" data-testid="hil-replay-card">
            <div className="tele-card-head">
              <span className="tele-card-title">HIL Replay &amp; Assertions</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {hilLines.length > 0 && (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      setReplayLog(hilLines.map((l) => l.text).join('\n'));
                      setReplayResult(null);
                    }}
                    title="Copy the current live HIL serial log into the replay box"
                  >
                    Use live log
                  </button>
                )}
                <label className="mini-btn" style={{ cursor: 'pointer', margin: 0 }} title="Upload a recorded serial log (.log/.txt)">
                  Upload
                  <input
                    type="file"
                    accept=".log,.txt,text/plain"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void file.text().then((text) => {
                        setReplayLog(text);
                        setReplayResult(null);
                      });
                      e.target.value = '';
                    }}
                  />
                </label>
              </span>
            </div>
            <textarea
              className="mono"
              value={replayLog}
              onChange={(e) => setReplayLog(e.target.value)}
              placeholder={'Paste a serial log with @B: telemetry frames…\n@B:{"t":100,"pins":{"D2":1,"D13":0}}'}
              rows={3}
              style={{
                width: '100%',
                marginTop: 6,
                fontSize: 10,
                borderRadius: 6,
                border: '1px solid var(--border)',
                padding: 6,
                resize: 'vertical',
              }}
              aria-label="HIL replay serial log"
              data-testid="hil-replay-log"
            />
            <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
              <input
                type="text"
                className="sim-serial-filter mono"
                style={{ flex: 1, width: 'auto' }}
                value={replayExpect}
                onChange={(e) => setReplayExpect(e.target.value)}
                placeholder='Optional expected pins JSON, e.g. {"D2":1,"D13":1}'
                aria-label="Expected pins JSON"
                data-testid="hil-replay-expect"
              />
              <button
                type="button"
                className="mini-btn"
                onClick={() => setReplayResult(replayTelemetryLog(replayLog, replayExpect))}
                disabled={!replayLog.trim()}
                data-testid="hil-replay-run"
              >
                Run replay
              </button>
              {(replayLog || replayResult) && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => {
                    setReplayLog('');
                    setReplayExpect('');
                    setReplayResult(null);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            {replayResult && (
              <div className="mono" style={{ marginTop: 6, fontSize: 10 }} data-testid="hil-replay-result">
                <span className={`sim-chip ${replayResult.passed ? 'is-ok' : 'is-bad'}`}>
                  {replayResult.passed ? 'PASS' : 'FAIL'}
                </span>{' '}
                <span>frames {replayResult.summary.frames}</span>
                <span> · text {replayResult.summary.textLines}</span>
                {replayResult.summary.durationMs !== null && <span> · {replayResult.summary.durationMs} ms</span>}
                {replayResult.summary.adcChannels.length > 0 && (
                  <span> · ADC {replayResult.summary.adcChannels.join(', ')}</span>
                )}
                {replayResult.error && (
                  <div className="serial-line is-err" style={{ whiteSpace: 'normal' }}>
                    {replayResult.error}
                  </div>
                )}
                {replayResult.comparison && !replayResult.comparison.matches && (
                  <div className="serial-line is-err" style={{ whiteSpace: 'normal' }}>
                    {replayResult.comparison.diffs.map((d) => `${d.key}: expected ${d.sim}, observed ${d.real}`).join(' · ')}
                  </div>
                )}
                {replayResult.summary.latest && (
                  <div className="serial-line dim" style={{ whiteSpace: 'normal' }}>
                    latest: {JSON.stringify(replayResult.summary.latest)}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="tele-card serial-card sim-serial-full">
            <div className="tele-card-head">
              <span className="tele-card-title">Serial Monitor · MCU UART (simulated)</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  className="sim-serial-filter mono"
                  placeholder={frame?.controller.firmwareLoaded ? 'Send to MCU (e.g. PING)…' : 'Run firmware to send serial…'}
                  value={simCmd}
                  onChange={(e) => setSimCmd(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      sendSimSerial();
                    }
                  }}
                  aria-label="Simulated MCU serial input"
                  data-testid="sim-serial-input"
                />
                <button
                  type="button"
                  className="mini-btn"
                  onClick={sendSimSerial}
                  disabled={!simCmd.trim()}
                  data-testid="sim-serial-send"
                >
                  Send
                </button>
                <input
                  type="text"
                  className="sim-serial-filter mono"
                  placeholder="Filter output…"
                  value={serialFilter}
                  onChange={(e) => setSerialFilter(e.target.value)}
                  aria-label="Filter serial output"
                />
              </span>
            </div>
            <div className="serial-well sim-serial-tall" ref={serialRef} data-testid="sim-serial-log">
              {serialLines.length === 0 && (
                <div className="serial-line dim">
                  [sandbox] waiting for serial output from {frame?.controller.firmwareLoaded ? 'firmware' : 'the controller'}…
                </div>
              )}
              {serialLines.map((l, i) => (
                <div key={`${l.dir}-${i}-${l.t}`} className={`serial-line ${l.dir === 'tx' ? 'is-warn' : l.tone ? `is-${l.tone}` : ''}`}>
                  <span className="serial-time">[{l.t.toFixed(2)}s]</span> {l.dir === 'tx' ? '→ ' : ''}{l.text}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {effectiveTab === 'instruments' && (
        <InstrumentsPanel
          engine={engine}
          channels={instrumentChannels}
          logic={instrumentLogic}
          defaultTimebaseSec={2}
        />
      )}
    </div>
  );
}
