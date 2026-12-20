import { useEffect, useMemo, useRef, useState } from 'react';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { useSimTick } from '../../sim/useSimEngine';
import {
  buildCsv,
  OscilloscopeEngine,
  samplesToSvgPolyline,
  type OscSample,
  type ScopeCapture,
  type TriggerEdge,
  type TriggerMode,
} from './oscilloscope';
import {
  decodeI2c,
  decodePwm,
  decodeSpi,
  decodeUart,
  type I2cTransaction,
  type LogicEdge,
  type PwmConfig,
  type PwmSummary,
  type SpiConfig,
  type SpiFrame,
  type UartConfig,
  type UartFrame,
} from './protocolDecoders';

export type InstrumentView = 'scope' | 'logic';
export type ProtocolKind = 'uart' | 'i2c' | 'spi' | 'pwm';

export interface InstrumentChannelInput {
  id: string;
  label: string;
  color: string;
  unit?: string;
  enabled?: boolean;
  samples: OscSample[];
}

export interface InstrumentLogicInput {
  uart?: { edges: LogicEdge[]; config: UartConfig; label?: string };
  i2c?: { sda: LogicEdge[]; scl: LogicEdge[]; label?: string };
  spi?: {
    sck: LogicEdge[];
    mosi?: LogicEdge[];
    miso?: LogicEdge[];
    cs?: LogicEdge[];
    config?: SpiConfig;
    label?: string;
  };
  pwm?: { edges: LogicEdge[]; config?: PwmConfig; label?: string };
}

export interface InstrumentsPanelProps {
  /** Live simulation client (optional when supplying direct `channels`). */
  engine?: SimEngineClient | null;
  /** Optional externally-provided oscilloscope channels. */
  channels?: InstrumentChannelInput[];
  /** Optional externally-provided digital logic edges for protocol decoding. */
  logic?: InstrumentLogicInput;
  /** Initial active view ('scope' | 'logic'). */
  defaultView?: InstrumentView;
  /** Initial selected protocol decoder. */
  defaultProtocol?: ProtocolKind;
  /** Optional initial scope timebase window in seconds. */
  defaultTimebaseSec?: number;
  /** Optional callback fired on CSV export before download fallback. */
  onExportCsv?: (filename: string, csv: string) => void;
  className?: string;
}

const TIMEBASE_OPTIONS: { label: string; sec: number }[] = [
  { label: '1 ms', sec: 0.001 },
  { label: '5 ms', sec: 0.005 },
  { label: '10 ms', sec: 0.01 },
  { label: '50 ms', sec: 0.05 },
  { label: '100 ms', sec: 0.1 },
  { label: '500 ms', sec: 0.5 },
  { label: '1 s', sec: 1 },
  { label: '2 s', sec: 2 },
  { label: '5 s', sec: 5 },
];

const DEFAULT_LIVE_CHANNELS = [
  { id: 'railV', label: 'Rail V', color: '#F5C542', unit: 'V', enabled: true },
  { id: 'railA', label: 'Rail A', color: '#38BDF8', unit: 'A', enabled: true },
  { id: 'batteryV', label: 'Batt V', color: '#34D399', unit: 'V', enabled: false },
  { id: 'motorA', label: 'Motor A', color: '#FB7185', unit: 'A', enabled: false },
];

const SCOPE_W = 520;
const SCOPE_H = 160;
const SCOPE_PAD = 8;

function formatFreq(hz: number | null): string {
  if (hz === null || !Number.isFinite(hz)) return '—';
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

function formatNum(v: number | null, digits = 2, suffix = ''): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}${suffix}`;
}

function formatRiseTime(us: number | null): string {
  if (us === null || !Number.isFinite(us)) return '—';
  if (us >= 1000) return `${(us / 1000).toFixed(1)} ms`;
  return `${us.toFixed(1)} µs`;
}

function formatTimeMs(tSec: number): string {
  return `${(tSec * 1000).toFixed(3)} ms`;
}

function triggerDownload(filename: string, csv: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/** Subscribes unconditionally to `SimEngineClient` ticks only while mounted. */
function SimTickBridge({
  engine,
  onTick,
}: {
  engine: SimEngineClient;
  onTick: (tick: number) => void;
}) {
  useSimTick(engine);
  const tick = engine.tick;
  useEffect(() => {
    onTick(tick);
  }, [tick, onTick]);
  return null;
}

export function InstrumentsPanel({
  engine = null,
  channels: externalChannels,
  logic,
  defaultView = 'scope',
  defaultProtocol = 'uart',
  defaultTimebaseSec,
  onExportCsv,
  className = '',
}: InstrumentsPanelProps) {
  const [view, setView] = useState<InstrumentView>(defaultView);
  const [protocol, setProtocol] = useState<ProtocolKind>(defaultProtocol);
  const [simTick, setSimTick] = useState(0);

  // Scope controls state
  const [timebaseSec, setTimebaseSec] = useState<number>(
    defaultTimebaseSec ?? (externalChannels ? 0.05 : 2),
  );
  const [triggerMode, setTriggerMode] = useState<TriggerMode>('auto');
  const [triggerEdge, setTriggerEdge] = useState<TriggerEdge>('rising');
  const [triggerLevelV, setTriggerLevelV] = useState<number>(2.5);
  const [triggerHystV, setTriggerHystV] = useState<number>(0.2);
  const [triggerChannelId, setTriggerChannelId] = useState<string>('');
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({});
  const [singleArmSeq, setSingleArmSeq] = useState(0);
  const [uartBaudOverride, setUartBaudOverride] = useState<number | null>(null);
  const [spiModeOverride, setSpiModeOverride] = useState<0 | 1 | 2 | 3 | null>(null);

  const scopeRef = useRef<OscilloscopeEngine | null>(null);
  if (!scopeRef.current) {
    scopeRef.current = new OscilloscopeEngine({ capacity: 4096, timebaseSec });
  }
  const lastIngestedRef = useRef<number>(-Infinity);
  const clearedAfterTimeRef = useRef<number>(-Infinity);
  const lastExternalMaxTimeRef = useRef<number>(-Infinity);

  // Resolve available channel metadata
  const channelSpecs = useMemo(() => {
    if (externalChannels) {
      return externalChannels.map((c) => ({
        id: c.id,
        label: c.label,
        color: c.color,
        unit: c.unit ?? 'V',
        defaultEnabled: c.enabled ?? true,
      }));
    }
    return DEFAULT_LIVE_CHANNELS.map((c) => ({
      id: c.id,
      label: c.label,
      color: c.color,
      unit: c.unit,
      defaultEnabled: c.enabled,
    }));
  }, [externalChannels]);

  const effectiveTriggerChannel = useMemo(() => {
    if (triggerChannelId && channelSpecs.some((c) => c.id === triggerChannelId)) {
      return triggerChannelId;
    }
    return channelSpecs[0]?.id ?? '';
  }, [triggerChannelId, channelSpecs]);

  // Synchronize engine config and ingest samples
  const capture: ScopeCapture = useMemo(() => {
    const scope = scopeRef.current!;

    const desiredIds = new Set(channelSpecs.map((c) => c.id));
    for (const existing of scope.getChannels()) {
      if (!desiredIds.has(existing.id)) {
        scope.removeChannel(existing.id);
      }
    }

    for (const spec of channelSpecs) {
      const enabled = enabledMap[spec.id] ?? spec.defaultEnabled;
      scope.addChannel({
        id: spec.id,
        label: spec.label,
        color: spec.color,
        unit: spec.unit,
        enabled,
      });
    }

    scope.setTimebase(timebaseSec);
    scope.setTrigger({
      channelId: effectiveTriggerChannel,
      mode: triggerMode,
      edge: triggerEdge,
      levelV: triggerLevelV,
      hysteresisV: triggerHystV,
    });

    const isSingleLatched = triggerMode === 'single' && scope.isSingleLatched;

    if (!isSingleLatched) {
      if (externalChannels) {
        let extMaxT = -Infinity;
        for (const ch of externalChannels) {
          if (ch.samples.length > 0) {
            const lastT = ch.samples[ch.samples.length - 1].t;
            if (lastT > extMaxT) extMaxT = lastT;
          }
        }
        // Reset clear floor if simulation time jumped backwards (reset/load).
        if (extMaxT < lastExternalMaxTimeRef.current) {
          clearedAfterTimeRef.current = -Infinity;
        }
        lastExternalMaxTimeRef.current = extMaxT;

        const floorT = clearedAfterTimeRef.current;
        for (const ch of externalChannels) {
          scope.clear(ch.id);
          const filtered = Number.isFinite(floorT) ? ch.samples.filter((s) => s.t > floorT) : ch.samples;
          scope.pushBatch(ch.id, filtered);
        }
      } else if (engine) {
        const tel = engine.telemetry;
        if (tel.length > 0 && tel[tel.length - 1].t < lastIngestedRef.current) {
          scope.clear();
          lastIngestedRef.current = -Infinity;
          clearedAfterTimeRef.current = -Infinity;
        }
        for (let i = 0; i < tel.length; i += 1) {
          const s = tel[i];
          if (s.t <= lastIngestedRef.current || s.t <= clearedAfterTimeRef.current) continue;
          scope.push('railV', s.t, s.railV);
          scope.push('railA', s.t, s.railA);
          scope.push('batteryV', s.t, s.batteryV);
          scope.push('motorA', s.t, s.motorA);
          lastIngestedRef.current = s.t;
        }
      }
    }

    // `singleArmSeq` and `simTick` are intentional cache dependencies
    void singleArmSeq;
    void simTick;
    return scope.capture();
  }, [
    channelSpecs,
    enabledMap,
    externalChannels,
    engine,
    simTick,
    timebaseSec,
    effectiveTriggerChannel,
    triggerMode,
    triggerEdge,
    triggerLevelV,
    triggerHystV,
    singleArmSeq,
  ]);

  const enabledEntries = useMemo(
    () => Object.values(capture.channels).filter((c) => c.config.enabled),
    [capture],
  );

  const hasScopeSamples = useMemo(
    () => enabledEntries.some((c) => c.samples.length > 0),
    [enabledEntries],
  );

  const { plotVMin, plotVMax } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const entry of enabledEntries) {
      if (entry.measurements.count === 0) continue;
      if (entry.measurements.Vmin < lo) lo = entry.measurements.Vmin;
      if (entry.measurements.Vmax > hi) hi = entry.measurements.Vmax;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      return { plotVMin: 0, plotVMax: 5 };
    }
    if (Math.abs(hi - lo) < 0.1) {
      return { plotVMin: lo - 0.5, plotVMax: hi + 0.5 };
    }
    const margin = (hi - lo) * 0.12;
    return { plotVMin: lo - margin, plotVMax: hi + margin };
  }, [enabledEntries]);

  const triggerLineY = useMemo(() => {
    const span = Math.max(1e-6, plotVMax - plotVMin);
    const norm = (triggerLevelV - plotVMin) / span;
    if (norm < -0.1 || norm > 1.1) return null;
    return SCOPE_H - SCOPE_PAD - Math.max(0, Math.min(1, norm)) * (SCOPE_H - SCOPE_PAD * 2);
  }, [triggerLevelV, plotVMin, plotVMax]);

  const triggerLineX = useMemo(() => {
    if (capture.triggerTime === null) return null;
    const span = Math.max(1e-9, capture.windowEnd - capture.windowStart);
    const norm = (capture.triggerTime - capture.windowStart) / span;
    if (norm < 0 || norm > 1) return null;
    return norm * SCOPE_W;
  }, [capture.triggerTime, capture.windowStart, capture.windowEnd]);

  // Decoded protocol results
  const uartFrames: UartFrame[] = useMemo(() => {
    if (!logic?.uart) return [];
    const cfg: UartConfig = {
      ...logic.uart.config,
      baudRate: uartBaudOverride ?? logic.uart.config.baudRate,
    };
    return decodeUart(logic.uart.edges, cfg);
  }, [logic?.uart, uartBaudOverride]);

  const i2cTxns: I2cTransaction[] = useMemo(() => {
    if (!logic?.i2c) return [];
    return decodeI2c(logic.i2c.sda, logic.i2c.scl);
  }, [logic?.i2c]);

  const spiFrames: SpiFrame[] = useMemo(() => {
    if (!logic?.spi) return [];
    const cfg: SpiConfig = {
      ...logic.spi.config,
      ...(spiModeOverride !== null ? { mode: spiModeOverride, cpol: undefined, cpha: undefined } : {}),
    };
    return decodeSpi(
      {
        sck: logic.spi.sck,
        mosi: logic.spi.mosi,
        miso: logic.spi.miso,
        cs: logic.spi.cs,
      },
      cfg,
    );
  }, [logic?.spi, spiModeOverride]);

  const pwmSummary: PwmSummary | null = useMemo(() => {
    if (!logic?.pwm) return null;
    return decodePwm(logic.pwm.edges, logic.pwm.config);
  }, [logic?.pwm]);

  const handleToggleChannel = (id: string, currentDefault: boolean) => {
    setEnabledMap((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? currentDefault),
    }));
  };

  const handleArmSingle = () => {
    scopeRef.current?.armSingle();
    setTriggerMode('single');
    setSingleArmSeq((n) => n + 1);
  };

  const handleClear = () => {
    let newestT = -Infinity;
    if (externalChannels) {
      for (const ch of externalChannels) {
        if (ch.samples.length > 0) {
          const lastT = ch.samples[ch.samples.length - 1].t;
          if (lastT > newestT) newestT = lastT;
        }
      }
    } else if (engine && engine.telemetry.length > 0) {
      newestT = engine.telemetry[engine.telemetry.length - 1].t;
    }
    scopeRef.current?.clear();
    clearedAfterTimeRef.current = newestT;
    lastIngestedRef.current = newestT;
    setSingleArmSeq((n) => n + 1);
  };

  const handleExport = () => {
    let filename = 'breadbox-scope.csv';
    let csv = '';

    if (view === 'scope') {
      csv = scopeRef.current!.exportCsv(capture);
    } else if (protocol === 'uart') {
      filename = 'breadbox-uart.csv';
      csv = buildCsv(
        ['index', 'start_s', 'end_s', 'hex', 'value', 'ascii', 'parity_bit', 'errors'],
        uartFrames.map((f) => [
          f.index,
          Number(f.startTime.toFixed(9)),
          Number(f.endTime.toFixed(9)),
          f.hex,
          f.value,
          f.ascii ?? '',
          f.parityBit ?? '',
          f.errors.join(';'),
        ]),
      );
    } else if (protocol === 'i2c') {
      filename = 'breadbox-i2c.csv';
      csv = buildCsv(
        ['index', 'start_s', 'end_s', 'address_hex', 'rw', 'addr_ack', 'repeated_start', 'bytes_hex', 'errors'],
        i2cTxns.map((tx) => [
          tx.index,
          Number(tx.startTime.toFixed(9)),
          Number(tx.endTime.toFixed(9)),
          tx.address !== null ? `0x${tx.address.toString(16).toUpperCase().padStart(2, '0')}` : '',
          tx.rw ?? '',
          tx.addressAck === null ? '' : tx.addressAck ? 'ACK' : 'NACK',
          tx.repeatedStart,
          tx.bytes.map((b) => b.hex).join(' '),
          tx.errors.join(';'),
        ]),
      );
    } else if (protocol === 'spi') {
      filename = 'breadbox-spi.csv';
      csv = buildCsv(
        ['index', 'mode', 'start_s', 'end_s', 'mosi_hex', 'miso_hex', 'incomplete_bits', 'errors'],
        spiFrames.map((f) => [
          f.index,
          f.mode,
          Number(f.startTime.toFixed(9)),
          Number(f.endTime.toFixed(9)),
          f.mosiHex.join(' '),
          f.misoHex.join(' '),
          f.incompleteBits,
          f.errors.join(';'),
        ]),
      );
    } else {
      filename = 'breadbox-pwm.csv';
      const rows = (pwmSummary?.cycles ?? []).map((c) => [
        c.index,
        Number(c.startTime.toFixed(9)),
        Number(c.periodSec.toFixed(9)),
        Number(c.freqHz.toFixed(3)),
        Number((c.pulseWidthSec * 1e6).toFixed(3)),
        Number(c.dutyPct.toFixed(3)),
      ]);
      csv = buildCsv(['cycle', 'start_s', 'period_s', 'freq_hz', 'pulse_width_us', 'duty_pct'], rows);
    }

    onExportCsv?.(filename, csv);
    if (!onExportCsv) {
      triggerDownload(filename, csv);
    }
  };

  const triggerStatus = capture.waitingForTrigger
    ? { label: 'WAIT', cls: 'is-warn' }
    : capture.triggered
      ? { label: triggerMode === 'single' ? 'HOLD' : "TRIG'D", cls: 'is-ok' }
      : { label: 'AUTO', cls: '' };

  return (
    <section
      className={`tele-card instruments-panel ${className}`.trim()}
      aria-label="Oscilloscope and Logic Analyzer"
      data-testid="instruments-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}
    >
      {engine && !externalChannels && <SimTickBridge engine={engine} onTick={setSimTick} />}

      {/* Top tab bar */}
      <div
        className="sim-tele-tabs"
        role="tablist"
        aria-label="Instrument mode"
        style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={view === 'scope'}
          className={view === 'scope' ? 'is-active' : ''}
          onClick={() => setView('scope')}
        >
          Oscilloscope
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'logic'}
          className={view === 'logic' ? 'is-active' : ''}
          onClick={() => setView('logic')}
        >
          Logic Analyzer
        </button>

        <span style={{ flex: 1 }} />

        {view === 'scope' && (
          <span
            className={`sim-chip ${triggerStatus.cls}`}
            aria-live="polite"
            aria-label={`Trigger status: ${triggerStatus.label}`}
          >
            {triggerStatus.label}
          </span>
        )}

        <button
          type="button"
          className="mini-btn"
          onClick={handleExport}
          aria-label={view === 'scope' ? 'Export oscilloscope CSV' : `Export ${protocol.toUpperCase()} CSV`}
        >
          CSV Export
        </button>
      </div>

      {view === 'scope' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {/* Channel toggles */}
          <div
            role="group"
            aria-label="Oscilloscope channels"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}
          >
            {channelSpecs.map((ch) => {
              const on = enabledMap[ch.id] ?? ch.defaultEnabled;
              return (
                <button
                  key={ch.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => handleToggleChannel(ch.id, ch.defaultEnabled)}
                  className={`mini-btn mono ${on ? 'is-on' : ''}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    opacity: on ? 1 : 0.55,
                    borderColor: on ? ch.color : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '999px',
                      background: on ? ch.color : 'transparent',
                      border: `1.5px solid ${ch.color}`,
                    }}
                  />
                  {ch.label}
                </button>
              );
            })}
            <span style={{ flex: 1 }} />
            <button type="button" className="mini-btn" onClick={handleClear} aria-label="Clear scope buffers">
              Clear
            </button>
          </div>

          {/* Timebase & trigger bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
              fontSize: '11px',
            }}
            className="mono"
          >
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Timebase</span>
              <select
                aria-label="Timebase window"
                value={timebaseSec}
                onChange={(e) => setTimebaseSec(Number(e.target.value))}
              >
                {TIMEBASE_OPTIONS.map((opt) => (
                  <option key={opt.sec} value={opt.sec}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Trigger</span>
              <select
                aria-label="Trigger mode"
                value={triggerMode}
                onChange={(e) => {
                  const next = e.target.value as TriggerMode;
                  setTriggerMode(next);
                  if (next === 'single') handleArmSingle();
                }}
              >
                <option value="auto">Auto</option>
                <option value="normal">Normal</option>
                <option value="single">Single</option>
              </select>
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Src</span>
              <select
                aria-label="Trigger source channel"
                value={effectiveTriggerChannel}
                onChange={(e) => setTriggerChannelId(e.target.value)}
                disabled={channelSpecs.length === 0}
              >
                {channelSpecs.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Edge</span>
              <select
                aria-label="Trigger edge"
                value={triggerEdge}
                onChange={(e) => setTriggerEdge(e.target.value as TriggerEdge)}
              >
                <option value="rising">Rising</option>
                <option value="falling">Falling</option>
                <option value="either">Either</option>
              </select>
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Lvl</span>
              <input
                type="number"
                step="0.1"
                value={triggerLevelV}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) setTriggerLevelV(v);
                }}
                aria-label="Trigger level in volts"
                style={{ width: '56px' }}
              />
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>Hyst</span>
              <input
                type="number"
                min="0"
                step="0.05"
                value={Number(triggerHystV.toFixed(4))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) setTriggerHystV(Math.round(v * 10000) / 10000);
                }}
                aria-label="Trigger hysteresis in volts"
                style={{ width: '52px' }}
              />
            </label>

            {triggerMode === 'single' && (
              <button type="button" className="mini-btn" onClick={handleArmSingle} aria-label="Re-arm single trigger">
                Re-arm
              </button>
            )}
          </div>

          {/* Multi-channel SVG waveform display */}
          <div className="scope" style={{ minHeight: `${SCOPE_H}px`, position: 'relative' }}>
            {enabledEntries.length === 0 ? (
              <div
                className="mono"
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: `${SCOPE_H}px`,
                  opacity: 0.7,
                  fontSize: '12px',
                }}
              >
                Enable at least one channel to view waveforms.
              </div>
            ) : !hasScopeSamples ? (
              <div
                className="mono"
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  height: `${SCOPE_H}px`,
                  opacity: 0.7,
                  fontSize: '12px',
                }}
              >
                {capture.waitingForTrigger
                  ? `Waiting for ${triggerEdge} trigger at ${triggerLevelV.toFixed(2)} V…`
                  : 'No samples captured yet. Start the simulation or feed channel data.'}
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${SCOPE_W} ${SCOPE_H}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Oscilloscope trace showing ${enabledEntries.map((c) => c.config.label).join(', ')}`}
                style={{ width: '100%', height: `${SCOPE_H}px`, display: 'block' }}
              >
                <g className="scope-grid">
                  {[0, 1, 2, 3, 4].map((i) => {
                    const y = SCOPE_PAD + (i / 4) * (SCOPE_H - SCOPE_PAD * 2);
                    return <line key={`h${i}`} x1="0" x2={SCOPE_W} y1={y} y2={y} />;
                  })}
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
                    const x = (i / 8) * SCOPE_W;
                    return <line key={`v${i}`} x1={x} x2={x} y1="0" y2={SCOPE_H} />;
                  })}
                </g>

                {triggerLineY !== null && (
                  <line
                    x1="0"
                    x2={SCOPE_W}
                    y1={triggerLineY}
                    y2={triggerLineY}
                    stroke="#F59E0B"
                    strokeWidth="1"
                    strokeDasharray="4 3"
                    opacity="0.7"
                  />
                )}
                {triggerLineX !== null && (
                  <line
                    x1={triggerLineX}
                    x2={triggerLineX}
                    y1="0"
                    y2={SCOPE_H}
                    stroke="#F59E0B"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.7"
                  />
                )}

                {enabledEntries.map((entry) => {
                  const pts = samplesToSvgPolyline(entry.samples, {
                    width: SCOPE_W,
                    height: SCOPE_H,
                    tStart: capture.windowStart,
                    tEnd: capture.windowEnd,
                    vMin: plotVMin,
                    vMax: plotVMax,
                    padPx: SCOPE_PAD,
                  });
                  if (!pts) return null;
                  return (
                    <polyline
                      key={entry.config.id}
                      points={pts}
                      fill="none"
                      stroke={entry.config.color}
                      strokeWidth="1.75"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  );
                })}
              </svg>
            )}
            <span className="scope-tag mono" aria-hidden="true">
              {plotVMax.toFixed(2)} / {plotVMin.toFixed(2)} V
            </span>
          </div>

          {/* Measurements table */}
          {enabledEntries.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="mono" aria-label="Oscilloscope auto-measurements" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'right', opacity: 0.75 }}>
                    <th scope="col" style={{ textAlign: 'left', padding: '2px 4px' }}>CH</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Vmin</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Vmax</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Vpp</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Vavg</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Vrms</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Freq</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Duty</th>
                    <th scope="col" style={{ padding: '2px 4px' }}>Rise</th>
                  </tr>
                </thead>
                <tbody>
                  {enabledEntries.map((entry) => {
                    const m = entry.measurements;
                    const hasData = m.count > 0;
                    return (
                      <tr key={entry.config.id} style={{ textAlign: 'right', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                        <th scope="row" style={{ textAlign: 'left', padding: '3px 4px', color: entry.config.color, fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {entry.config.label}
                        </th>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{hasData ? m.Vmin.toFixed(2) : '—'}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{hasData ? m.Vmax.toFixed(2) : '—'}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{hasData ? m.Vpp.toFixed(2) : '—'}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{hasData ? m.Vavg.toFixed(2) : '—'}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{hasData ? m.Vrms.toFixed(2) : '—'}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{formatFreq(m.freqHz)}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{formatNum(m.dutyPct, 1, '%')}</td>
                        <td style={{ padding: '3px 4px', whiteSpace: 'nowrap' }}>{formatRiseTime(m.riseTimeUs)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view === 'logic' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {/* Protocol selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <div role="tablist" aria-label="Protocol decoder" style={{ display: 'inline-flex', gap: '4px' }}>
              {(['uart', 'i2c', 'spi', 'pwm'] as ProtocolKind[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={protocol === p}
                  className={`mini-btn mono ${protocol === p ? 'is-on' : ''}`}
                  onClick={() => setProtocol(p)}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>

            {protocol === 'uart' && logic?.uart && (
              <label className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
                {logic.uart.label && <span className="sim-chip">{logic.uart.label}</span>}
                <span>Baud</span>
                <select
                  aria-label="UART baud rate"
                  value={uartBaudOverride ?? logic.uart.config.baudRate}
                  onChange={(e) => setUartBaudOverride(Number(e.target.value))}
                >
                  {[9600, 19200, 38400, 57600, 115200, 230400, 921600].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                  {![9600, 19200, 38400, 57600, 115200, 230400, 921600].includes(logic.uart.config.baudRate) && (
                    <option value={logic.uart.config.baudRate}>{logic.uart.config.baudRate}</option>
                  )}
                </select>
              </label>
            )}

            {protocol === 'spi' && logic?.spi && (
              <label className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
                {logic.spi.label && <span className="sim-chip">{logic.spi.label}</span>}
                <span>Mode</span>
                <select
                  aria-label="SPI mode"
                  value={spiModeOverride ?? logic.spi.config?.mode ?? 0}
                  onChange={(e) => setSpiModeOverride(Number(e.target.value) as 0 | 1 | 2 | 3)}
                >
                  <option value={0}>0 (CPOL=0, CPHA=0)</option>
                  <option value={1}>1 (CPOL=0, CPHA=1)</option>
                  <option value={2}>2 (CPOL=1, CPHA=0)</option>
                  <option value={3}>3 (CPOL=1, CPHA=1)</option>
                </select>
              </label>
            )}
          </div>

          {/* Decoded protocol tables */}
          {protocol === 'uart' && (
            uartFrames.length === 0 ? (
              <div className="serial-line dim mono" role="status">
                No UART frames decoded. Provide UART RX/TX logic edges to inspect bytes.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', maxHeight: '220px', overflowY: 'auto' }}>
                <table className="mono" aria-label="Decoded UART frames" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', opacity: 0.75 }}>
                      <th scope="col" style={{ padding: '2px 4px' }}>#</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Time</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Hex</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>ASCII</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uartFrames.map((f) => (
                      <tr key={f.index} style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                        <td style={{ padding: '3px 4px' }}>{f.index}</td>
                        <td style={{ padding: '3px 4px' }}>{formatTimeMs(f.startTime)}</td>
                        <td style={{ padding: '3px 4px' }}>{f.hex}</td>
                        <td style={{ padding: '3px 4px' }}>{f.ascii ?? '·'}</td>
                        <td style={{ padding: '3px 4px' }}>
                          {f.errors.length > 0 ? (
                            <span className="sim-chip is-bad">{f.errors.join(', ')}</span>
                          ) : (
                            <span className="sim-chip is-ok">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {protocol === 'i2c' && (
            i2cTxns.length === 0 ? (
              <div className="serial-line dim mono" role="status">
                No I2C transactions decoded. Provide SDA and SCL edges to inspect transfers.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', maxHeight: '220px', overflowY: 'auto' }}>
                <table className="mono" aria-label="Decoded I2C transactions" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', opacity: 0.75 }}>
                      <th scope="col" style={{ padding: '2px 4px' }}>#</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Start</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Addr</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>R/W</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Data</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {i2cTxns.map((tx) => (
                      <tr key={tx.index} style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                        <td style={{ padding: '3px 4px' }}>{tx.index}</td>
                        <td style={{ padding: '3px 4px' }}>{formatTimeMs(tx.startTime)}</td>
                        <td style={{ padding: '3px 4px' }}>
                          {tx.address !== null ? `0x${tx.address.toString(16).toUpperCase().padStart(2, '0')}` : '—'}
                          {tx.repeatedStart ? ' (Sr)' : ''}
                        </td>
                        <td style={{ padding: '3px 4px' }}>{tx.rw ?? '—'}</td>
                        <td style={{ padding: '3px 4px' }}>
                          {tx.bytes.length > 0
                            ? tx.bytes.map((b) => `${b.hex}${b.ack ? '' : '!'}`).join(' ')
                            : '—'}
                        </td>
                        <td style={{ padding: '3px 4px' }}>
                          {tx.errors.length > 0 ? (
                            <span className="sim-chip is-bad">{tx.errors.join(', ')}</span>
                          ) : (
                            <span className="sim-chip is-ok">ACK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {protocol === 'spi' && (
            spiFrames.length === 0 ? (
              <div className="serial-line dim mono" role="status">
                No SPI frames decoded. Provide SCK (and optional CS, MOSI, MISO) edges.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', maxHeight: '220px', overflowY: 'auto' }}>
                <table className="mono" aria-label="Decoded SPI frames" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', opacity: 0.75 }}>
                      <th scope="col" style={{ padding: '2px 4px' }}>#</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Start</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Mode</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>MOSI</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>MISO</th>
                      <th scope="col" style={{ padding: '2px 4px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spiFrames.map((f) => (
                      <tr key={f.index} style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                        <td style={{ padding: '3px 4px' }}>{f.index}</td>
                        <td style={{ padding: '3px 4px' }}>{formatTimeMs(f.startTime)}</td>
                        <td style={{ padding: '3px 4px' }}>{f.mode}</td>
                        <td style={{ padding: '3px 4px' }}>{f.mosiHex.length > 0 ? f.mosiHex.join(' ') : '—'}</td>
                        <td style={{ padding: '3px 4px' }}>{f.misoHex.length > 0 ? f.misoHex.join(' ') : '—'}</td>
                        <td style={{ padding: '3px 4px' }}>
                          {f.errors.length > 0 ? (
                            <span className="sim-chip is-bad">{f.errors.join(', ')}</span>
                          ) : (
                            <span className="sim-chip is-ok">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {protocol === 'pwm' && (
            !pwmSummary || pwmSummary.cycleCount === 0 ? (
              <div className="serial-line dim mono" role="status">
                No PWM cycles decoded. Provide digital PWM edges covering at least one full period.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div className="mono" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '11px', alignItems: 'center' }}>
                  {logic?.pwm?.label && <span className="sim-chip">{logic.pwm.label}</span>}
                  <span>Cycles: <b>{pwmSummary.cycleCount}</b></span>
                  <span>Freq: <b>{formatFreq(pwmSummary.avgFreqHz)}</b></span>
                  <span>Duty: <b>{formatNum(pwmSummary.avgDutyPct, 2, '%')}</b></span>
                  <span>Width: <b>{formatNum(pwmSummary.avgPulseWidthUs, 2, ' µs')}</b></span>
                  <span>Jitter (RMS/pp): <b>{formatNum(pwmSummary.periodJitterUs, 2, ' µs')} / {formatNum(pwmSummary.periodJitterPpUs, 2, ' µs')}</b></span>
                </div>
                <div style={{ overflowX: 'auto', maxHeight: '180px', overflowY: 'auto' }}>
                  <table className="mono" aria-label="Decoded PWM cycles" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'right', opacity: 0.75 }}>
                        <th scope="col" style={{ textAlign: 'left', padding: '2px 4px' }}>Cycle</th>
                        <th scope="col" style={{ padding: '2px 4px' }}>Start</th>
                        <th scope="col" style={{ padding: '2px 4px' }}>Freq</th>
                        <th scope="col" style={{ padding: '2px 4px' }}>Width µs</th>
                        <th scope="col" style={{ padding: '2px 4px' }}>Duty %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pwmSummary.cycles.slice(0, 50).map((c) => (
                        <tr key={c.index} style={{ textAlign: 'right', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                          <td style={{ textAlign: 'left', padding: '3px 4px' }}>{c.index}</td>
                          <td style={{ padding: '3px 4px' }}>{formatTimeMs(c.startTime)}</td>
                          <td style={{ padding: '3px 4px' }}>{formatFreq(c.freqHz)}</td>
                          <td style={{ padding: '3px 4px' }}>{(c.pulseWidthSec * 1e6).toFixed(2)}</td>
                          <td style={{ padding: '3px 4px' }}>{c.dutyPct.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}
