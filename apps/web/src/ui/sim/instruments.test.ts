import { describe, expect, it } from 'vitest';
import {
  buildCsv,
  decimateMinMax,
  findTriggerTime,
  measureChannel,
  neutralizeCsvCell,
  OscilloscopeChannelBuffer,
  OscilloscopeEngine,
  samplesToSvgPolyline,
  type OscSample,
} from './oscilloscope';
import {
  analogToLogic,
  decodeI2c,
  decodePwm,
  decodeSpi,
  decodeUart,
  type LogicEdge,
} from './protocolDecoders';

/* --------------------------------------------------------------------------
 * Signal generator helpers for deterministic tests
 * -------------------------------------------------------------------------- */

function makeSine(freqHz: number, amp: number, cycles: number, samplesPerCycle: number, offset = 0): OscSample[] {
  const total = cycles * samplesPerCycle;
  const period = 1 / freqHz;
  const dt = period / samplesPerCycle;
  const out: OscSample[] = [];
  for (let i = 0; i < total; i += 1) {
    const t = i * dt;
    out.push({ t, v: offset + amp * Math.sin(2 * Math.PI * freqHz * t) });
  }
  return out;
}

function makeSquare(freqHz: number, lowV: number, highV: number, duty: number, cycles: number, samplesPerCycle: number): OscSample[] {
  const total = cycles * samplesPerCycle;
  const period = 1 / freqHz;
  const dt = period / samplesPerCycle;
  const out: OscSample[] = [];
  for (let i = 0; i < total; i += 1) {
    const phase = (i % samplesPerCycle) / samplesPerCycle;
    out.push({ t: i * dt, v: phase < duty ? highV : lowV });
  }
  return out;
}

function buildUartEdges(
  bytes: number[],
  opts: {
    baudRate: number;
    dataBits?: 7 | 8;
    parity?: 'N' | 'E' | 'O';
    stopBits?: 1 | 1.5 | 2;
    bitOrder?: 'LSB' | 'MSB';
    flipParityIdx?: number;
    forceBadStopIdx?: number;
    startTime?: number;
  },
): LogicEdge[] {
  const bitT = 1 / opts.baudRate;
  const dataBits = opts.dataBits ?? 8;
  const parity = opts.parity ?? 'N';
  const stopBits = opts.stopBits ?? 1;
  const bitOrder = opts.bitOrder ?? 'LSB';
  const edges: LogicEdge[] = [{ t: 0, v: 1 }];
  let t = opts.startTime ?? 2 * bitT;

  const emit = (time: number, v: 0 | 1) => {
    if (edges[edges.length - 1].v !== v) edges.push({ t: time, v });
  };

  bytes.forEach((byte, bIdx) => {
    // Start bit (0)
    emit(t, 0);
    t += bitT;

    let ones = 0;
    for (let i = 0; i < dataBits; i += 1) {
      const bitIdx = bitOrder === 'LSB' ? i : dataBits - 1 - i;
      const bit = ((byte >> bitIdx) & 1) as 0 | 1;
      if (bit) ones += 1;
      emit(t, bit);
      t += bitT;
    }

    if (parity !== 'N') {
      let pBit: 0 | 1 = parity === 'E' ? ((ones % 2) as 0 | 1) : ((1 - (ones % 2)) as 0 | 1);
      if (opts.flipParityIdx === bIdx) pBit = pBit === 1 ? 0 : 1;
      emit(t, pBit);
      t += bitT;
    }

    // Stop bit(s)
    const stopVal: 0 | 1 = opts.forceBadStopIdx === bIdx ? 0 : 1;
    emit(t, stopVal);
    t += stopBits * bitT;
    if (stopVal === 0) {
      // Return idle cleanly after framing error gap
      emit(t, 1);
      t += bitT;
    }
    // Brief inter-byte idle
    t += bitT;
  });

  return edges;
}

function buildI2cEdges(
  segments: {
    addr7: number;
    rw: 'R' | 'W';
    addrAck?: boolean;
    data: { value: number; ack?: boolean }[];
  }[],
  bitPeriod = 1e-5,
): { sda: LogicEdge[]; scl: LogicEdge[] } {
  const sda: LogicEdge[] = [{ t: 0, v: 1 }];
  const scl: LogicEdge[] = [{ t: 0, v: 1 }];
  let t = bitPeriod;

  const setSda = (time: number, v: 0 | 1) => {
    if (sda[sda.length - 1].v !== v) sda.push({ t: time, v });
  };
  const setScl = (time: number, v: 0 | 1) => {
    if (scl[scl.length - 1].v !== v) scl.push({ t: time, v });
  };

  const clockBit = (bit: 0 | 1) => {
    setSda(t, bit);
    t += bitPeriod * 0.25;
    setScl(t, 1);
    t += bitPeriod * 0.5;
    setScl(t, 0);
    t += bitPeriod * 0.25;
  };

  const clockByte = (val: number, ack: boolean) => {
    for (let i = 7; i >= 0; i -= 1) {
      clockBit(((val >> i) & 1) as 0 | 1);
    }
    clockBit(ack ? 0 : 1);
  };

  segments.forEach((seg, sIdx) => {
    if (sIdx === 0) {
      // START: SDA falls while SCL high
      setSda(t, 0);
      t += bitPeriod * 0.5;
      setScl(t, 0);
      t += bitPeriod * 0.5;
    } else {
      // Repeated START: ensure SDA=1, raise SCL=1, then drop SDA=0 while SCL high
      setSda(t, 1);
      t += bitPeriod * 0.25;
      setScl(t, 1);
      t += bitPeriod * 0.25;
      setSda(t, 0);
      t += bitPeriod * 0.25;
      setScl(t, 0);
      t += bitPeriod * 0.25;
    }

    const addrByte = ((seg.addr7 & 0x7f) << 1) | (seg.rw === 'R' ? 1 : 0);
    clockByte(addrByte, seg.addrAck ?? true);

    for (const d of seg.data) {
      clockByte(d.value, d.ack ?? true);
    }
  });

  // STOP: SDA low, SCL high, then SDA high
  setSda(t, 0);
  t += bitPeriod * 0.25;
  setScl(t, 1);
  t += bitPeriod * 0.25;
  setSda(t, 1);

  return { sda, scl };
}

function buildSpiEdges(
  mosiBytes: number[],
  misoBytes: number[],
  opts: { mode: 0 | 1 | 2 | 3; bitOrder?: 'MSB' | 'LSB'; extraBits?: number; csActiveLow?: boolean },
): { sck: LogicEdge[]; mosi: LogicEdge[]; miso: LogicEdge[]; cs: LogicEdge[] } {
  const cpol: 0 | 1 = opts.mode >= 2 ? 1 : 0;
  const cpha: 0 | 1 = opts.mode % 2 === 1 ? 1 : 0;
  const bitOrder = opts.bitOrder ?? 'MSB';
  const activeCs: 0 | 1 = opts.csActiveLow === false ? 1 : 0;
  const idleCs: 0 | 1 = activeCs === 0 ? 1 : 0;
  const leading: 0 | 1 = cpol === 0 ? 1 : 0;
  const trailing: 0 | 1 = cpol;

  const sck: LogicEdge[] = [{ t: 0, v: cpol }];
  const mosi: LogicEdge[] = [{ t: 0, v: 0 }];
  const miso: LogicEdge[] = [{ t: 0, v: 0 }];
  const cs: LogicEdge[] = [{ t: 0, v: idleCs }];

  const set = (arr: LogicEdge[], time: number, v: 0 | 1) => {
    if (arr[arr.length - 1].v !== v) arr.push({ t: time, v });
  };

  let t = 1e-6;
  const half = 5e-7;

  // Idle clock pulse OUTSIDE CS (must be ignored by decoder!)
  set(sck, t, leading);
  t += half;
  set(sck, t, trailing);
  t += half;

  // Assert CS
  set(cs, t, activeCs);
  t += half;

  const totalBytes = Math.max(mosiBytes.length, misoBytes.length);
  const allBits: { mo: 0 | 1; mi: 0 | 1 }[] = [];
  for (let i = 0; i < totalBytes; i += 1) {
    const moByte = mosiBytes[i] ?? 0;
    const miByte = misoBytes[i] ?? 0;
    for (let b = 0; b < 8; b += 1) {
      const idx = bitOrder === 'MSB' ? 7 - b : b;
      allBits.push({
        mo: ((moByte >> idx) & 1) as 0 | 1,
        mi: ((miByte >> idx) & 1) as 0 | 1,
      });
    }
  }
  for (let e = 0; e < (opts.extraBits ?? 0); e += 1) {
    allBits.push({ mo: 1, mi: 0 });
  }

  for (const bit of allBits) {
    if (cpha === 0) {
      set(mosi, t, bit.mo);
      set(miso, t, bit.mi);
      t += half * 0.5;
      set(sck, t, leading); // sample
      t += half;
      set(sck, t, trailing);
      t += half * 0.5;
    } else {
      set(sck, t, leading);
      set(mosi, t, bit.mo);
      set(miso, t, bit.mi);
      t += half;
      set(sck, t, trailing); // sample
      t += half;
    }
  }

  // Deassert CS
  set(cs, t + half * 0.5, idleCs);

  return { sck, mosi, miso, cs };
}

/* --------------------------------------------------------------------------
 * Oscilloscope tests
 * -------------------------------------------------------------------------- */

describe('OscilloscopeChannelBuffer', () => {
  it('wraps at fixed capacity while preserving chronological order', () => {
    const buf = new OscilloscopeChannelBuffer(4);
    for (let i = 0; i < 10; i += 1) {
      buf.push(i * 0.001, i);
    }
    expect(buf.size).toBe(4);
    expect(buf.totalPushed).toBe(10);
    expect(buf.wrapped).toBe(true);
    expect(buf.toArray().map((s) => s.v)).toEqual([6, 7, 8, 9]);
    expect(buf.oldestTime).toBeCloseTo(0.006, 9);
    expect(buf.newestTime).toBeCloseTo(0.009, 9);
  });

  it('ignores non-finite samples and slices windows accurately', () => {
    const buf = new OscilloscopeChannelBuffer(8);
    buf.push(0.1, 1);
    buf.push(Number.NaN, 2);
    buf.push(0.2, Number.POSITIVE_INFINITY);
    buf.push(0.3, 3);
    buf.push(0.5, 5);
    buf.push(0.8, 8);
    expect(buf.size).toBe(4);
    expect(buf.sliceWindow(0.25, 0.55).map((s) => s.v)).toEqual([3, 5]);
    buf.clear();
    expect(buf.size).toBe(0);
    expect(buf.wrapped).toBe(false);
  });
});

describe('Oscilloscope triggering', () => {
  it('detects rising, falling, and either edges with hysteresis rejecting noise', () => {
    // Noisy ramp oscillating inside hysteresis band [2.2, 2.8] before rising cleanly to 4.0
    const samples: OscSample[] = [
      { t: 0.0, v: 0.5 },
      { t: 0.1, v: 2.3 },
      { t: 0.2, v: 2.6 }, // noise inside deadband must NOT trigger
      { t: 0.3, v: 2.4 },
      { t: 0.4, v: 2.7 },
      { t: 0.5, v: 3.5 }, // real rising crossing >= 2.8
      { t: 0.6, v: 4.0 },
      { t: 0.7, v: 2.4 }, // noise inside deadband must NOT trigger falling
      { t: 0.8, v: 2.6 },
      { t: 0.9, v: 1.0 }, // real falling crossing <= 2.2
    ];

    const riseT = findTriggerTime(samples, { edge: 'rising', levelV: 2.5, hysteresisV: 0.6, preferLatest: false });
    expect(riseT).not.toBeNull();
    expect(riseT!).toBeGreaterThan(0.4);
    expect(riseT!).toBeLessThan(0.5);

    const fallT = findTriggerTime(samples, { edge: 'falling', levelV: 2.5, hysteresisV: 0.6, preferLatest: false });
    expect(fallT).not.toBeNull();
    expect(fallT!).toBeGreaterThan(0.8);
    expect(fallT!).toBeLessThan(0.9);

    const eitherLatest = findTriggerTime(samples, { edge: 'either', levelV: 2.5, hysteresisV: 0.6, preferLatest: true });
    expect(eitherLatest).toBeCloseTo(fallT!, 6);
  });

  it('supports auto free-run, normal hold, and single-shot latch/re-arm', () => {
    const engine = new OscilloscopeEngine({ capacity: 128, timebaseSec: 0.04 });
    engine.addChannel({ id: 'ch1', label: 'CH1', color: '#F5C542', enabled: true });
    engine.setTrigger({ channelId: 'ch1', edge: 'rising', levelV: 2.5, hysteresisV: 0.2, mode: 'auto' });

    // Flat DC below trigger -> auto free-runs
    engine.pushBatch('ch1', [{ t: 0, v: 1 }, { t: 0.01, v: 1 }, { t: 0.02, v: 1 }]);
    const autoCap = engine.capture();
    expect(autoCap.triggered).toBe(false);
    expect(autoCap.waitingForTrigger).toBe(false);
    expect(autoCap.channels.ch1.samples.length).toBe(3);

    // Normal mode waits when no edge exists
    engine.setTrigger({ mode: 'normal' });
    const normWait = engine.capture();
    expect(normWait.waitingForTrigger).toBe(true);
    expect(normWait.triggered).toBe(false);

    // Single mode latches first trigger and ignores later updates until re-armed
    engine.armSingle();
    engine.pushBatch('ch1', [{ t: 0.03, v: 4.0 }, { t: 0.04, v: 4.0 }]);
    const single1 = engine.capture();
    expect(single1.triggered).toBe(true);
    expect(engine.isSingleLatched).toBe(true);
    const latchedTrig = single1.triggerTime;

    engine.pushBatch('ch1', [{ t: 0.05, v: 0.5 }, { t: 0.06, v: 4.8 }]);
    const single2 = engine.capture();
    expect(single2.triggerTime).toBe(latchedTrig);

    engine.armSingle();
    expect(engine.isSingleLatched).toBe(false);
  });
});

describe('measureChannel', () => {
  it('measures sine wave Vmin/Vmax/Vpp/Vavg/Vrms/freq accurately', () => {
    const sine = makeSine(1000, 2.0, 10, 200);
    const m = measureChannel(sine);
    expect(m.Vmin).toBeCloseTo(-2.0, 2);
    expect(m.Vmax).toBeCloseTo(2.0, 2);
    expect(m.Vpp).toBeCloseTo(4.0, 2);
    expect(m.Vavg).toBeCloseTo(0.0, 3);
    expect(m.Vrms).toBeCloseTo(2.0 / Math.SQRT2, 3);
    expect(m.freqHz).not.toBeNull();
    expect(m.freqHz!).toBeCloseTo(1000, 0);
    expect(m.dutyPct).toBeCloseTo(50, 0);
  });

  it('measures square wave duty cycle and finite rise time accurately', () => {
    const sq25 = makeSquare(500, 0, 5, 0.25, 8, 200);
    const m25 = measureChannel(sq25);
    expect(m25.freqHz!).toBeCloseTo(500, 0);
    expect(m25.dutyPct!).toBeCloseTo(25, 0);
    expect(m25.Vavg).toBeCloseTo(1.25, 2);
    expect(m25.Vrms).toBeCloseTo(5 * Math.sqrt(0.25), 2);

    // Linear ramp 0V -> 10V over 100 us => 10%-90% rise time = 80 us
    const ramp: OscSample[] = [
      { t: 0, v: 0 },
      { t: 100e-6, v: 10 },
      { t: 200e-6, v: 10 },
      { t: 210e-6, v: 0 },
    ];
    const mRamp = measureChannel(ramp);
    expect(mRamp.riseTimeUs).not.toBeNull();
    expect(mRamp.riseTimeUs!).toBeCloseTo(80, 1);
  });

  it('handles empty and flatline inputs gracefully', () => {
    expect(measureChannel([]).freqHz).toBeNull();
    const flat = measureChannel([{ t: 0, v: 3.3 }, { t: 1, v: 3.3 }]);
    expect(flat.Vavg).toBeCloseTo(3.3, 6);
    expect(flat.Vrms).toBeCloseTo(3.3, 6);
    expect(flat.freqHz).toBeNull();
    expect(flat.dutyPct).toBeNull();
    expect(flat.riseTimeUs).toBeNull();
  });
});

describe('SVG decimation and CSV neutralization', () => {
  it('preserves narrow positive and negative spikes in min/max bucket downsampling', () => {
    const samples: OscSample[] = [];
    for (let i = 0; i < 2000; i += 1) {
      samples.push({ t: i * 1e-6, v: 2.5 });
    }
    samples[333].v = 9.8; // narrow positive glitch
    samples[1444].v = -4.2; // narrow negative glitch

    const decimated = decimateMinMax(samples, 50);
    expect(decimated.length).toBeLessThanOrEqual(100);
    expect(Math.max(...decimated.map((s) => s.v))).toBeCloseTo(9.8, 6);
    expect(Math.min(...decimated.map((s) => s.v))).toBeCloseTo(-4.2, 6);

    // Strictly non-decreasing timestamps
    for (let i = 1; i < decimated.length; i += 1) {
      expect(decimated[i].t).toBeGreaterThanOrEqual(decimated[i - 1].t);
    }

    const poly = samplesToSvgPolyline(samples, {
      width: 400,
      height: 120,
      tStart: 0,
      tEnd: 2000e-6,
      vMin: -5,
      vMax: 10,
    });
    expect(poly.split(' ').length).toBeGreaterThan(2);
    expect(poly).toMatch(/^\d+\.\d+,\d+\.\d+/);
  });

  it('neutralizes CSV formula injection while preserving finite numbers', () => {
    expect(neutralizeCsvCell('=cmd|"/c calc"!A0')).toBe(`"'=cmd|""/c calc""!A0"`);
    expect(neutralizeCsvCell('+1+1')).toBe(`"'+1+1"`);
    expect(neutralizeCsvCell('-danger')).toBe(`"'-danger"`);
    expect(neutralizeCsvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(neutralizeCsvCell('\t=1')).toBe(`"'\t=1"`);
    expect(neutralizeCsvCell(-3.3)).toBe('-3.3');
    expect(neutralizeCsvCell(Number.NaN)).toBe('');

    const csv = buildCsv(['label', 'v'], [['=HYPERLINK("x")', 5.0]]);
    expect(csv.split('\r\n')[1]).toBe(`"'=HYPERLINK(""x"")",5`);
  });
});

/* --------------------------------------------------------------------------
 * Protocol decoder tests
 * -------------------------------------------------------------------------- */

describe('decodeUart', () => {
  it('decodes 8N1 ASCII text cleanly', () => {
    const text = 'Hi!';
    const edges = buildUartEdges(
      [...text].map((c) => c.charCodeAt(0)),
      { baudRate: 115200, dataBits: 8, parity: 'N', stopBits: 1 },
    );
    const frames = decodeUart(edges, { baudRate: 115200 });
    expect(frames.map((f) => f.ascii).join('')).toBe('Hi!');
    expect(frames.every((f) => f.errors.length === 0)).toBe(true);
  });

  it('detects parity errors (7E1/8O1) and framing errors (bad stop bit)', () => {
    const pEdges = buildUartEdges([0x41, 0x42], {
      baudRate: 9600,
      dataBits: 7,
      parity: 'E',
      stopBits: 1,
      flipParityIdx: 1,
    });
    const pFrames = decodeUart(pEdges, { baudRate: 9600, dataBits: 7, parity: 'E', stopBits: 1 });
    expect(pFrames).toHaveLength(2);
    expect(pFrames[0].value).toBe(0x41);
    expect(pFrames[0].parityError).toBe(false);
    expect(pFrames[1].value).toBe(0x42);
    expect(pFrames[1].parityError).toBe(true);
    expect(pFrames[1].errors).toContain('PARITY_ERROR');

    const fEdges = buildUartEdges([0x00, 0x55], {
      baudRate: 9600,
      dataBits: 8,
      parity: 'N',
      stopBits: 2,
      forceBadStopIdx: 0,
    });
    const fFrames = decodeUart(fEdges, { baudRate: 9600, dataBits: 8, parity: 'N', stopBits: 2 });
    expect(fFrames).toHaveLength(2);
    expect(fFrames[0].framingError).toBe(true);
    expect(fFrames[0].breakCondition).toBe(true);
    expect(fFrames[0].errors).toContain('FRAMING_ERROR');
    expect(fFrames[1].value).toBe(0x55);
    expect(fFrames[1].framingError).toBe(false);
  });
});

describe('decodeI2c', () => {
  it('decodes START, repeated-START, 7-bit address + R/W, data bytes, ACK/NACK, and STOP', () => {
    const { sda, scl } = buildI2cEdges([
      { addr7: 0x3c, rw: 'W', addrAck: true, data: [{ value: 0xae, ack: true }] },
      { addr7: 0x3c, rw: 'R', addrAck: true, data: [{ value: 0x5a, ack: false }] },
    ]);
    const txns = decodeI2c(sda, scl);
    expect(txns).toHaveLength(2);

    expect(txns[0].address).toBe(0x3c);
    expect(txns[0].rw).toBe('W');
    expect(txns[0].addressAck).toBe(true);
    expect(txns[0].repeatedStart).toBe(false);
    expect(txns[0].bytes.map((b) => b.value)).toEqual([0xae]);
    expect(txns[0].errors).toEqual([]);

    expect(txns[1].address).toBe(0x3c);
    expect(txns[1].rw).toBe('R');
    expect(txns[1].repeatedStart).toBe(true);
    expect(txns[1].stopped).toBe(true);
    expect(txns[1].bytes.map((b) => b.value)).toEqual([0x5a]);
    expect(txns[1].bytes[0].ack).toBe(false);
    expect(txns[1].errors).toContain('DATA_NACK');
  });

  it('flags address NACK', () => {
    const { sda, scl } = buildI2cEdges([{ addr7: 0x68, rw: 'W', addrAck: false, data: [] }]);
    const txns = decodeI2c(sda, scl);
    expect(txns).toHaveLength(1);
    expect(txns[0].address).toBe(0x68);
    expect(txns[0].addressAck).toBe(false);
    expect(txns[0].errors).toContain('ADDR_NACK');
  });
});

describe('decodeSpi', () => {
  it.each<0 | 1 | 2 | 3>([0, 1, 2, 3])('decodes full-duplex SPI mode %i with CS framing', (mode) => {
    const tx = [0x9f, 0x3a];
    const rx = [0xc2, 0x55];
    const sig = buildSpiEdges(tx, rx, { mode, bitOrder: 'MSB' });
    const frames = decodeSpi(sig, { mode, bitOrder: 'MSB' });
    expect(frames).toHaveLength(1);
    expect(frames[0].mode).toBe(mode);
    expect(frames[0].mosi).toEqual(tx);
    expect(frames[0].miso).toEqual(rx);
    expect(frames[0].errors).toEqual([]);
  });

  it('supports LSB-first ordering and flags incomplete words', () => {
    const sig = buildSpiEdges([0b10110010], [0b01001101], { mode: 0, bitOrder: 'LSB', extraBits: 3 });
    const frames = decodeSpi(sig, { mode: 0, bitOrder: 'LSB' });
    expect(frames).toHaveLength(1);
    expect(frames[0].mosi).toEqual([0b10110010]);
    expect(frames[0].miso).toEqual([0b01001101]);
    expect(frames[0].incompleteBits).toBe(3);
    expect(frames[0].errors).toContain('INCOMPLETE_WORD');
  });
});

describe('decodePwm and analogToLogic', () => {
  it('computes PWM frequency, duty cycle, pulse width, and period jitter', () => {
    const periods = [1000e-6, 1020e-6, 980e-6, 1000e-6]; // 1 kHz +/- 20 us jitter
    const edges: LogicEdge[] = [];
    let t = 0;
    for (const p of periods) {
      edges.push({ t, v: 1 });
      edges.push({ t: t + p * 0.3, v: 0 }); // 30% duty
      t += p;
    }
    edges.push({ t, v: 1 });

    const pwm = decodePwm(edges);
    expect(pwm.cycleCount).toBe(4);
    expect(pwm.avgFreqHz!).toBeCloseTo(1000, 0);
    expect(pwm.avgDutyPct!).toBeCloseTo(30, 1);
    expect(pwm.avgPulseWidthUs!).toBeCloseTo(300, 1);
    expect(pwm.periodJitterPpUs!).toBeCloseTo(40, 1);
    expect(pwm.periodJitterUs!).toBeGreaterThan(10);
  });

  it('converts analog traces to logic edges using Schmitt hysteresis', () => {
    const analog: OscSample[] = [
      { t: 0, v: 0.2 },
      { t: 1, v: 1.6 },
      { t: 2, v: 1.7 }, // inside hysteresis [1.4, 1.9]
      { t: 3, v: 2.8 }, // high
      { t: 4, v: 1.6 }, // still high
      { t: 5, v: 0.5 }, // low
    ];
    const edges = analogToLogic(analog, 1.65, 0.5);
    expect(edges).toEqual([
      { t: 0, v: 0 },
      { t: 3, v: 1 },
      { t: 5, v: 0 },
    ]);
  });
});
