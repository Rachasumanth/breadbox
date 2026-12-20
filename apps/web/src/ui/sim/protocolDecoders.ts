/**
 * Protocol-aware edge-level logic analyzer decoders.
 *
 * Pure, DOM-free decoders for:
 * - UART (configurable baud, 7/8 data bits, parity N/E/O, stop bits 1/1.5/2, framing/parity errors)
 * - I2C  (START, STOP, repeated-START, 7-bit address + R/W, data bytes, ACK/NACK)
 * - SPI  (modes 0-3 CPOL/CPHA, CS framing, MOSI/MISO words, MSB/LSB first)
 * - PWM  (frequency, duty cycle, pulse width, period & duty jitter)
 */

import type { OscSample } from './oscilloscope';

export interface LogicEdge {
  /** Edge timestamp in seconds. */
  t: number;
  /** Digital level AFTER this transition (0 or 1). */
  v: 0 | 1;
}

const EPS = 1e-12;

function toHexByte(val: number, widthHex = 2): string {
  return `0x${(val >>> 0).toString(16).toUpperCase().padStart(widthHex, '0')}`;
}

function sortEdges(edges: readonly LogicEdge[]): LogicEdge[] {
  if (edges.length <= 1) return edges.slice();
  let sorted = true;
  for (let i = 1; i < edges.length; i += 1) {
    if (edges[i].t < edges[i - 1].t) {
      sorted = false;
      break;
    }
  }
  if (sorted) return edges.slice();
  return edges.slice().sort((a, b) => a.t - b.t);
}

/**
 * Samples the digital logic level at timestamp `t` using binary search.
 * When `strictlyBefore` is true, ignores transitions occurring at `t` itself.
 */
export function sampleLevelAt(
  edges: readonly LogicEdge[],
  t: number,
  initial: 0 | 1 = 0,
  strictlyBefore = false,
): 0 | 1 {
  if (edges.length === 0) return initial;
  const cutoff = strictlyBefore ? t - EPS : t + EPS;
  let lo = 0;
  let hi = edges.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (edges[mid].t <= cutoff) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? edges[ans].v : initial;
}

/**
 * Converts analog oscilloscope samples into digital logic edges using Schmitt hysteresis.
 */
export function analogToLogic(
  samples: readonly OscSample[],
  thresholdV: number = 1.65,
  hysteresisV: number = 0.3,
): LogicEdge[] {
  if (samples.length === 0) return [];
  const half = Math.max(0, hysteresisV) * 0.5;
  const lo = thresholdV - half;
  const hi = thresholdV + half;
  const out: LogicEdge[] = [];

  let level: 0 | 1 = samples[0].v >= thresholdV ? 1 : 0;
  out.push({ t: samples[0].t, v: level });

  for (let i = 1; i < samples.length; i += 1) {
    const s = samples[i];
    if (level === 0 && s.v >= hi) {
      level = 1;
      out.push({ t: s.t, v: 1 });
    } else if (level === 1 && s.v <= lo) {
      level = 0;
      out.push({ t: s.t, v: 0 });
    }
  }
  return out;
}

/* ============================================================================
 * UART Decoder
 * ============================================================================ */

export type UartParity = 'N' | 'E' | 'O';

export interface UartConfig {
  baudRate: number;
  dataBits?: 7 | 8;
  parity?: UartParity;
  stopBits?: 1 | 1.5 | 2;
  /** Idle line level (defaults to 1 for standard TTL/RS-232 logic). */
  idleLevel?: 0 | 1;
  /** Bit order (defaults to 'LSB'). */
  bitOrder?: 'LSB' | 'MSB';
}

export interface UartFrame {
  protocol: 'UART';
  index: number;
  startTime: number;
  endTime: number;
  value: number;
  hex: string;
  ascii: string | null;
  parityBit: 0 | 1 | null;
  stopBitValue: 0 | 1;
  parityError: boolean;
  framingError: boolean;
  breakCondition: boolean;
  errors: string[];
}

export function decodeUart(rawEdges: readonly LogicEdge[], config: UartConfig): UartFrame[] {
  if (!Number.isFinite(config.baudRate) || config.baudRate <= 0) {
    throw new RangeError(`UART baudRate must be > 0, got ${config.baudRate}`);
  }
  const edges = sortEdges(rawEdges);
  if (edges.length === 0) return [];

  const bitT = 1 / config.baudRate;
  const dataBits = config.dataBits ?? 8;
  const parity: UartParity = config.parity ?? 'N';
  const stopBits = config.stopBits ?? 1;
  const idle: 0 | 1 = config.idleLevel ?? 1;
  const active: 0 | 1 = idle === 1 ? 0 : 1;
  const bitOrder = config.bitOrder ?? 'LSB';

  const frames: UartFrame[] = [];
  let cursorTime = edges[0].t - bitT;
  let prevLevel: 0 | 1 = idle;
  let idx = 0;

  while (idx < edges.length) {
    const e = edges[idx];
    idx += 1;

    if (e.t < cursorTime) {
      prevLevel = e.v;
      continue;
    }

    const isStartEdge = prevLevel === idle && e.v === active;
    prevLevel = e.v;
    if (!isStartEdge) continue;

    const startTime = e.t;
    // Validate start bit center to reject narrow glitches
    const startCenter = startTime + 0.5 * bitT;
    if (sampleLevelAt(edges, startCenter, idle) !== active) {
      continue;
    }

    let value = 0;
    let ones = 0;
    for (let b = 0; b < dataBits; b += 1) {
      const sampleT = startTime + (1.5 + b) * bitT;
      const bit = sampleLevelAt(edges, sampleT, idle);
      if (bit === 1) ones += 1;
      if (bitOrder === 'LSB') {
        value |= bit << b;
      } else {
        value = (value << 1) | bit;
      }
    }

    let parityBit: 0 | 1 | null = null;
    let parityError = false;
    let nextBitOffset = 1 + dataBits;

    if (parity !== 'N') {
      const pTime = startTime + (nextBitOffset + 0.5) * bitT;
      parityBit = sampleLevelAt(edges, pTime, idle);
      const totalOnes = ones + parityBit;
      parityError = parity === 'E' ? totalOnes % 2 !== 0 : totalOnes % 2 === 0;
      nextBitOffset += 1;
    }

    const stopSample1 = sampleLevelAt(edges, startTime + (nextBitOffset + 0.5) * bitT, idle);
    let framingError = stopSample1 !== idle;
    if (stopBits >= 1.5) {
      const stop2Offset = stopBits === 2 ? nextBitOffset + 1.5 : nextBitOffset + 1.0;
      const stopSample2 = sampleLevelAt(edges, startTime + stop2Offset * bitT, idle);
      if (stopSample2 !== idle) framingError = true;
    }

    const endTime = startTime + (nextBitOffset + stopBits) * bitT;
    const breakCondition = framingError && value === 0;
    const errors: string[] = [];
    if (parityError) errors.push('PARITY_ERROR');
    if (framingError) errors.push('FRAMING_ERROR');
    if (breakCondition) errors.push('BREAK');

    const ascii = value >= 0x20 && value <= 0x7e ? String.fromCharCode(value) : null;

    frames.push({
      protocol: 'UART',
      index: frames.length,
      startTime,
      endTime,
      value,
      hex: toHexByte(value, 2),
      ascii,
      parityBit,
      stopBitValue: stopSample1,
      parityError,
      framingError,
      breakCondition,
      errors,
    });

    // Next start edge can occur right after stop bit center (if idle) or after line returns idle
    cursorTime = startTime + (nextBitOffset + Math.min(stopBits, 0.9)) * bitT;
    prevLevel = sampleLevelAt(edges, cursorTime, idle);

    if (prevLevel !== idle) {
      // Wait for line to return to idle before accepting another start edge
      while (idx < edges.length && edges[idx].t < cursorTime) idx += 1;
      while (idx < edges.length && edges[idx].v !== idle) idx += 1;
      if (idx < edges.length) {
        prevLevel = idle;
        cursorTime = edges[idx].t;
        idx += 1;
      }
    }
  }

  return frames;
}

/* ============================================================================
 * I2C Decoder
 * ============================================================================ */

export interface I2cEvent {
  type: 'START' | 'REPEATED_START' | 'ADDRESS' | 'DATA' | 'STOP';
  t: number;
  endTime?: number;
  address?: number;
  rw?: 'R' | 'W';
  value?: number;
  hex?: string;
  ack?: boolean;
}

export interface I2cDataByte {
  value: number;
  hex: string;
  ack: boolean;
  t: number;
  endTime: number;
}

export interface I2cTransaction {
  protocol: 'I2C';
  index: number;
  startTime: number;
  endTime: number;
  address: number | null;
  rw: 'R' | 'W' | null;
  addressAck: boolean | null;
  bytes: I2cDataByte[];
  repeatedStart: boolean;
  stopped: boolean;
  events: I2cEvent[];
  errors: string[];
}

interface MergedTransition {
  t: number;
  line: 'sda' | 'scl';
  v: 0 | 1;
}

export function decodeI2c(
  rawSda: readonly LogicEdge[],
  rawScl: readonly LogicEdge[],
): I2cTransaction[] {
  const sdaEdges = sortEdges(rawSda);
  const sclEdges = sortEdges(rawScl);
  if (sdaEdges.length === 0 && sclEdges.length === 0) return [];

  const merged: MergedTransition[] = [];
  for (const e of sdaEdges) merged.push({ t: e.t, line: 'sda', v: e.v });
  for (const e of sclEdges) merged.push({ t: e.t, line: 'scl', v: e.v });
  // Deterministic order: SCL before SDA on exact timestamp ties prevents false START/STOP glitches
  merged.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.line === b.line ? 0 : a.line === 'scl' ? -1 : 1));

  let sda: 0 | 1 = 1;
  let scl: 0 | 1 = 1;
  let inFrame = false;
  let expectAddress = false;
  let bits: (0 | 1)[] = [];
  let byteStartTime = 0;

  const transactions: I2cTransaction[] = [];
  let current: I2cTransaction | null = null;

  const finalizeCurrent = (endTime: number, stopped: boolean) => {
    if (!current) return;
    current.endTime = endTime;
    current.stopped = stopped;
    if (!stopped && !current.errors.includes('NO_STOP')) {
      // Repeated START intentionally omits STOP before the next segment
      if (current.events[current.events.length - 1]?.type !== 'REPEATED_START') {
        current.errors.push('INCOMPLETE');
      }
    }
    transactions.push(current);
    current = null;
  };

  for (let i = 0; i < merged.length; i += 1) {
    const tr = merged[i];
    const prevSda = sda;
    const prevScl = scl;

    if (tr.line === 'sda') {
      sda = tr.v;
      // Ignore transitions that share the exact same timestamp as an SCL transition
      const sameTimeScl =
        (i > 0 && merged[i - 1].line === 'scl' && Math.abs(merged[i - 1].t - tr.t) <= EPS) ||
        (i + 1 < merged.length && merged[i + 1].line === 'scl' && Math.abs(merged[i + 1].t - tr.t) <= EPS);
      if (sameTimeScl) continue;

      // START or REPEATED START: SDA falls while SCL is HIGH
      if (prevSda === 1 && sda === 0 && scl === 1) {
        if (inFrame && current) {
          current.events.push({ type: 'REPEATED_START', t: tr.t });
          finalizeCurrent(tr.t, false);
          current = {
            protocol: 'I2C',
            index: transactions.length,
            startTime: tr.t,
            endTime: tr.t,
            address: null,
            rw: null,
            addressAck: null,
            bytes: [],
            repeatedStart: true,
            stopped: false,
            events: [{ type: 'REPEATED_START', t: tr.t }],
            errors: [],
          };
        } else {
          current = {
            protocol: 'I2C',
            index: transactions.length,
            startTime: tr.t,
            endTime: tr.t,
            address: null,
            rw: null,
            addressAck: null,
            bytes: [],
            repeatedStart: false,
            stopped: false,
            events: [{ type: 'START', t: tr.t }],
            errors: [],
          };
        }
        inFrame = true;
        expectAddress = true;
        bits = [];
      }
      // STOP: SDA rises while SCL is HIGH
      else if (prevSda === 0 && sda === 1 && scl === 1 && inFrame && current) {
        current.events.push({ type: 'STOP', t: tr.t });
        if (bits.length > 0 && bits.length < 8) {
          current.errors.push('INCOMPLETE_BYTE');
        }
        finalizeCurrent(tr.t, true);
        inFrame = false;
        expectAddress = false;
        bits = [];
      }
    } else {
      scl = tr.v;
      // Sample SDA on SCL rising edge while inside a frame
      if (prevScl === 0 && scl === 1 && inFrame && current) {
        const sampledSda = sampleLevelAt(sdaEdges, tr.t, sda, true);
        if (bits.length < 8) {
          if (bits.length === 0) byteStartTime = tr.t;
          bits.push(sampledSda);
        } else {
          // 9th clock pulse = ACK (0) / NACK (1)
          let byteVal = 0;
          for (let b = 0; b < 8; b += 1) {
            byteVal = (byteVal << 1) | bits[b];
          }
          const ack = sampledSda === 0;
          if (expectAddress) {
            const addr = (byteVal >> 1) & 0x7f;
            const rw: 'R' | 'W' = (byteVal & 1) === 1 ? 'R' : 'W';
            current.address = addr;
            current.rw = rw;
            current.addressAck = ack;
            current.events.push({
              type: 'ADDRESS',
              t: byteStartTime,
              endTime: tr.t,
              address: addr,
              rw,
              value: byteVal,
              hex: toHexByte(addr, 2),
              ack,
            });
            if (!ack) current.errors.push('ADDR_NACK');
            expectAddress = false;
          } else {
            const hex = toHexByte(byteVal, 2);
            current.bytes.push({
              value: byteVal,
              hex,
              ack,
              t: byteStartTime,
              endTime: tr.t,
            });
            current.events.push({
              type: 'DATA',
              t: byteStartTime,
              endTime: tr.t,
              value: byteVal,
              hex,
              ack,
            });
            if (!ack) current.errors.push('DATA_NACK');
          }
          bits = [];
        }
      }
    }
  }

  if (current) {
    const lastT = merged[merged.length - 1].t;
    finalizeCurrent(lastT, false);
  }

  return transactions;
}

/* ============================================================================
 * SPI Decoder
 * ============================================================================ */

export type SpiMode = 0 | 1 | 2 | 3;

export interface SpiConfig {
  mode?: SpiMode;
  cpol?: 0 | 1;
  cpha?: 0 | 1;
  bitOrder?: 'MSB' | 'LSB';
  bitsPerWord?: number;
  csActiveLow?: boolean;
}

export interface SpiWord {
  mosiValue: number | null;
  misoValue: number | null;
  mosiHex: string | null;
  misoHex: string | null;
  startTime: number;
  endTime: number;
  bitCount: number;
}

export interface SpiFrame {
  protocol: 'SPI';
  index: number;
  mode: SpiMode;
  cpol: 0 | 1;
  cpha: 0 | 1;
  startTime: number;
  endTime: number;
  mosi: number[];
  miso: number[];
  mosiHex: string[];
  misoHex: string[];
  words: SpiWord[];
  incompleteBits: number;
  errors: string[];
}

export function decodeSpi(
  signals: {
    sck: readonly LogicEdge[];
    mosi?: readonly LogicEdge[];
    miso?: readonly LogicEdge[];
    cs?: readonly LogicEdge[];
  },
  config: SpiConfig = {},
): SpiFrame[] {
  const modeBase = config.mode ?? 0;
  const cpol: 0 | 1 = config.cpol ?? (modeBase >= 2 ? 1 : 0);
  const cpha: 0 | 1 = config.cpha ?? (modeBase % 2 === 1 ? 1 : 0);
  const mode = ((cpol << 1) | cpha) as SpiMode;
  const bitOrder = config.bitOrder ?? 'MSB';
  const bitsPerWord = Math.max(1, Math.floor(config.bitsPerWord ?? 8));
  const csActiveLow = config.csActiveLow ?? true;
  const activeCs: 0 | 1 = csActiveLow ? 0 : 1;
  const hexWidth = Math.max(2, Math.ceil(bitsPerWord / 4));

  const sckEdges = sortEdges(signals.sck);
  const mosiEdges = signals.mosi ? sortEdges(signals.mosi) : [];
  const misoEdges = signals.miso ? sortEdges(signals.miso) : [];
  const csEdges = signals.cs ? sortEdges(signals.cs) : [];

  if (sckEdges.length === 0) return [];

  // Sample on rising edge when (cpol ^ cpha) === 0, falling edge otherwise
  const sampleLevel: 0 | 1 = (cpol ^ cpha) === 0 ? 1 : 0;

  const hasCs = csEdges.length > 0;
  const frames: SpiFrame[] = [];

  let active = !hasCs;
  let frameStart = sckEdges[0].t;
  let mosiBits: (0 | 1)[] = [];
  let misoBits: (0 | 1)[] = [];
  let wordStart = 0;
  let words: SpiWord[] = [];

  const packBits = (bits: (0 | 1)[]): number => {
    let val = 0;
    if (bitOrder === 'MSB') {
      for (let i = 0; i < bits.length; i += 1) {
        val = (val << 1) | bits[i];
      }
    } else {
      for (let i = 0; i < bits.length; i += 1) {
        val |= bits[i] << i;
      }
    }
    return val;
  };

  const commitFrame = (endTime: number) => {
    const incompleteBits = mosiBits.length;
    const errors: string[] = [];
    if (incompleteBits > 0) errors.push('INCOMPLETE_WORD');
    if (words.length === 0 && incompleteBits === 0) return;

    const mosi: number[] = [];
    const miso: number[] = [];
    const mosiHex: string[] = [];
    const misoHex: string[] = [];
    for (const w of words) {
      if (w.mosiValue !== null) {
        mosi.push(w.mosiValue);
        mosiHex.push(w.mosiHex!);
      }
      if (w.misoValue !== null) {
        miso.push(w.misoValue);
        misoHex.push(w.misoHex!);
      }
    }

    frames.push({
      protocol: 'SPI',
      index: frames.length,
      mode,
      cpol,
      cpha,
      startTime: frameStart,
      endTime,
      mosi,
      miso,
      mosiHex,
      misoHex,
      words,
      incompleteBits,
      errors,
    });
    words = [];
    mosiBits = [];
    misoBits = [];
  };

  // Build unified event list of CS and SCK edges
  type SpiEvent = { t: number; kind: 'cs' | 'sck'; v: 0 | 1 };
  const events: SpiEvent[] = [];
  for (const e of csEdges) events.push({ t: e.t, kind: 'cs', v: e.v });
  for (const e of sckEdges) events.push({ t: e.t, kind: 'sck', v: e.v });
  events.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.kind === b.kind ? 0 : a.kind === 'cs' ? -1 : 1));

  let prevSck: 0 | 1 = cpol;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.kind === 'cs') {
      const nextActive = ev.v === activeCs;
      if (!active && nextActive) {
        active = true;
        frameStart = ev.t;
        mosiBits = [];
        misoBits = [];
        words = [];
      } else if (active && !nextActive) {
        commitFrame(ev.t);
        active = false;
      }
      continue;
    }

    const isSampleEdge = prevSck !== ev.v && ev.v === sampleLevel;
    prevSck = ev.v;

    if (!active || !isSampleEdge) continue;

    if (mosiBits.length === 0) {
      wordStart = ev.t;
    }

    const mosiBit = mosiEdges.length > 0 ? sampleLevelAt(mosiEdges, ev.t, 0, true) : 0;
    const misoBit = misoEdges.length > 0 ? sampleLevelAt(misoEdges, ev.t, 0, true) : 0;
    mosiBits.push(mosiBit);
    misoBits.push(misoBit);

    if (mosiBits.length === bitsPerWord) {
      const mosiVal = mosiEdges.length > 0 ? packBits(mosiBits) : null;
      const misoVal = misoEdges.length > 0 ? packBits(misoBits) : null;
      words.push({
        mosiValue: mosiVal,
        misoValue: misoVal,
        mosiHex: mosiVal !== null ? toHexByte(mosiVal, hexWidth) : null,
        misoHex: misoVal !== null ? toHexByte(misoVal, hexWidth) : null,
        startTime: wordStart,
        endTime: ev.t,
        bitCount: bitsPerWord,
      });
      mosiBits = [];
      misoBits = [];
    }
  }

  if (active && (words.length > 0 || mosiBits.length > 0)) {
    commitFrame(events[events.length - 1].t);
  }

  return frames;
}

/* ============================================================================
 * PWM Decoder
 * ============================================================================ */

export interface PwmConfig {
  /** If true (default), measures high pulse width; otherwise low pulse width. */
  activeHigh?: boolean;
  /** Minimum pulse duration (seconds) to ignore narrow glitches. */
  minPulseSec?: number;
}

export interface PwmCycle {
  index: number;
  startTime: number;
  endTime: number;
  periodSec: number;
  freqHz: number;
  pulseWidthSec: number;
  dutyPct: number;
}

export interface PwmSummary {
  protocol: 'PWM';
  cycleCount: number;
  avgFreqHz: number | null;
  minFreqHz: number | null;
  maxFreqHz: number | null;
  avgDutyPct: number | null;
  minDutyPct: number | null;
  maxDutyPct: number | null;
  avgPulseWidthUs: number | null;
  /** RMS standard deviation of cycle period in microseconds. */
  periodJitterUs: number | null;
  /** Peak-to-peak period variation in microseconds. */
  periodJitterPpUs: number | null;
  /** RMS standard deviation of duty cycle in percentage points. */
  dutyJitterPct: number | null;
  cycles: PwmCycle[];
}

function stdDev(vals: readonly number[], mean: number): number {
  if (vals.length < 2) return 0;
  let sumSq = 0;
  for (let i = 0; i < vals.length; i += 1) {
    const d = vals[i] - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / vals.length);
}

export function decodePwm(rawEdges: readonly LogicEdge[], config: PwmConfig = {}): PwmSummary {
  const empty: PwmSummary = {
    protocol: 'PWM',
    cycleCount: 0,
    avgFreqHz: null,
    minFreqHz: null,
    maxFreqHz: null,
    avgDutyPct: null,
    minDutyPct: null,
    maxDutyPct: null,
    avgPulseWidthUs: null,
    periodJitterUs: null,
    periodJitterPpUs: null,
    dutyJitterPct: null,
    cycles: [],
  };

  let edges = sortEdges(rawEdges);
  if (edges.length < 3) return empty;

  const activeHigh = config.activeHigh ?? true;
  const activeLvl: 0 | 1 = activeHigh ? 1 : 0;
  const minPulseSec = Math.max(0, config.minPulseSec ?? 0);

  // Deduplicate redundant consecutive same-level edges and filter glitches shorter than minPulseSec
  const clean: LogicEdge[] = [];
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (clean.length > 0 && clean[clean.length - 1].v === e.v) continue;
    clean.push(e);
  }

  if (minPulseSec > 0 && clean.length >= 3) {
    const filtered: LogicEdge[] = [clean[0]];
    for (let i = 1; i < clean.length - 1; i += 1) {
      const prev = filtered[filtered.length - 1];
      const curr = clean[i];
      const next = clean[i + 1];
      if (curr.t - prev.t < minPulseSec || next.t - curr.t < minPulseSec) {
        // Drop glitch pair if next returns to prev level
        if (next.v === prev.v) {
          i += 1;
          continue;
        }
      }
      filtered.push(curr);
    }
    filtered.push(clean[clean.length - 1]);
    edges = filtered;
  } else {
    edges = clean;
  }

  const cycles: PwmCycle[] = [];
  for (let i = 0; i + 2 < edges.length; i += 1) {
    const e0 = edges[i];
    const e1 = edges[i + 1];
    const e2 = edges[i + 2];
    if (e0.v === activeLvl && e1.v !== activeLvl && e2.v === activeLvl) {
      const periodSec = e2.t - e0.t;
      const pulseWidthSec = e1.t - e0.t;
      if (periodSec > EPS && pulseWidthSec >= 0 && pulseWidthSec <= periodSec) {
        cycles.push({
          index: cycles.length,
          startTime: e0.t,
          endTime: e2.t,
          periodSec,
          freqHz: 1 / periodSec,
          pulseWidthSec,
          dutyPct: (pulseWidthSec / periodSec) * 100,
        });
      }
    }
  }

  if (cycles.length === 0) return empty;

  const periods = cycles.map((c) => c.periodSec);
  const freqs = cycles.map((c) => c.freqHz);
  const duties = cycles.map((c) => c.dutyPct);
  const widths = cycles.map((c) => c.pulseWidthSec);

  const avgPeriod = periods.reduce((a, b) => a + b, 0) / periods.length;
  const minPeriod = Math.min(...periods);
  const maxPeriod = Math.max(...periods);
  const avgFreqHz = freqs.reduce((a, b) => a + b, 0) / freqs.length;
  const avgDutyPct = duties.reduce((a, b) => a + b, 0) / duties.length;
  const avgPulseWidthUs = (widths.reduce((a, b) => a + b, 0) / widths.length) * 1e6;

  return {
    protocol: 'PWM',
    cycleCount: cycles.length,
    avgFreqHz,
    minFreqHz: Math.min(...freqs),
    maxFreqHz: Math.max(...freqs),
    avgDutyPct,
    minDutyPct: Math.min(...duties),
    maxDutyPct: Math.max(...duties),
    avgPulseWidthUs,
    periodJitterUs: stdDev(periods, avgPeriod) * 1e6,
    periodJitterPpUs: (maxPeriod - minPeriod) * 1e6,
    dutyJitterPct: stdDev(duties, avgDutyPct),
    cycles,
  };
}
