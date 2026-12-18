// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalog } from '@breadbox/catalog';
import type { ProjectDoc } from '@breadbox/schema';
import { verifyProject } from '@breadbox/verifiers';
import { compileFirmware } from '@breadbox/sim';
import { AvrSimulator } from '@breadbox/sim/runtime';
import { generateCad } from '@breadbox/cad';
import type { AgentProjectSnapshot, VerifierReport, VerifierResult } from './types.js';

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function verifyMechanical(snapshot: AgentProjectSnapshot, catalog: Catalog): VerifierResult {
  const started = now();
  const errors: string[] = [];
  const warnings: string[] = [];
  const doc = snapshot.doc;
  const entries = Object.entries(doc.components).map(([id, c]) => {
    const part = catalog.get(c.partId);
    const bbox = part?.mechanical.bbox ?? [40, 30, 12];
    const pos = c.transform.position;
    return {
      id,
      name: part?.name ?? c.partId,
      min: [pos[0] - bbox[0] / 2, pos[1] - bbox[1] / 2, pos[2]] as [number, number, number],
      max: [pos[0] + bbox[0] / 2, pos[1] + bbox[1] / 2, pos[2] + bbox[2]] as [number, number, number],
    };
  });
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
      const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
      const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
      if (ox > 0.25 && oy > 0.25 && oz > 0.25) {
        const pen = Math.min(ox, oy, oz);
        errors.push(`Overlap: ${a.name} (${a.id}) intersects ${b.name} (${b.id}) by ${pen.toFixed(1)} mm`);
      }
    }
  }
  for (const e of entries) {
    if (!e.min.every(Number.isFinite) || !e.max.every(Number.isFinite)) errors.push(`Component ${e.id} has non-finite coordinates.`);
    if (e.min[2] < -0.5) warnings.push(`Component ${e.id} is below the floor (z=${e.min[2].toFixed(1)} mm).`);
    if (Math.abs(e.min[2]) > 1 && e.min[2] > 0) warnings.push(`Component ${e.id} is floating ${e.min[2].toFixed(1)} mm above Y=0.`);
  }
  const pass = errors.length === 0;
  return {
    id: 'mechanical',
    label: 'Mechanical & Collision',
    pass,
    summary: pass ? `${entries.length} components · no overlaps` : `${errors.length} collision/mechanical error(s)`,
    errors,
    warnings,
    data: { components: entries.length, overlaps: errors.length },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export function verifyCadPrintability(snapshot: AgentProjectSnapshot, catalog: Catalog, opts: { kind?: 'plate' | 'enclosure' | 'standoffs' | 'bracket-motor' | 'bracket-servo' | 'bracket-ultrasonic' } = {}): VerifierResult {
  const started = now();
  const errors: string[] = [];
  const warnings: string[] = [];
  const doc = snapshot.doc;
  const cadPlan = (doc as any).build?.cad as Array<{ kind?: string; options?: Record<string, any> }> | undefined;
  const kinds: string[] = opts.kind
    ? [opts.kind]
    : cadPlan && cadPlan.length > 0
      ? cadPlan.map((c) => c.kind ?? 'plate')
      : ['plate'];
  const details: any[] = [];
  for (const kind of kinds) {
    const plan = cadPlan?.find((c) => c.kind === kind);
    let res: any;
    try {
      res = generateCad(doc, catalog, kind as any, { ...(plan?.options ?? {}) });
    } catch (e) {
      errors.push(`CAD ${kind} failed: ${(e as Error).message}`);
      continue;
    }
    if (!res.ok) {
      errors.push(`CAD ${kind}: ${res.error ?? 'generation failed'}`);
      continue;
    }
    const printability = res.printability ?? {};
    if (!printability.watertight) errors.push(`CAD ${kind} is not watertight.`);
    if ((printability.minWallMm ?? 0) < 2.0) warnings.push(`CAD ${kind} wall thickness ${printability.minWallMm} mm < 2.0 mm.`);
    if ((printability.fitToleranceMm ?? 0) < 0.2) warnings.push(`CAD ${kind} fit tolerance ${printability.fitToleranceMm} mm is tight.`);
    if (printability.flatBase === false) warnings.push(`CAD ${kind} bottom is not flat on Y=0.`);
    for (const d of res.diagnostics ?? []) {
      if (d.severity === 'error') errors.push(`CAD ${kind}: ${d.message}`);
      else if (d.severity === 'warning') warnings.push(`CAD ${kind}: ${d.message}`);
    }
    details.push({ kind, dfm: res.dfm, printability });
  }
  const pass = errors.length === 0;
  return {
    id: 'cad',
    label: 'CAD Printability',
    pass,
    summary: pass ? `${kinds.join(', ')} watertight · manifold verified` : errors[0],
    errors,
    warnings,
    data: { parts: details },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export function verifyElectricalErc(snapshot: AgentProjectSnapshot, catalog: Catalog): VerifierResult {
  const started = now();
  const report = verifyProject(snapshot.doc, catalog);
  const errors = report.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
  const warnings = report.diagnostics.filter((d) => d.severity === 'warning').map((d) => `${d.code}: ${d.message}`);
  return {
    id: 'erc',
    label: 'Electrical ERC',
    pass: report.errors === 0,
    summary: report.errors === 0 ? `0 errors · ${report.warnings} warning(s)` : `${report.errors} ERC error(s)`,
    errors,
    warnings,
    data: { diagnostics: report.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export async function verifyFirmwareCompile(snapshot: AgentProjectSnapshot, catalog: Catalog): Promise<VerifierResult> {
  const started = now();
  const doc = snapshot.doc;
  const fw = doc.firmware as any;
  const activeBoard = fw.activeBoardId ?? Object.keys(doc.components).find((id) => catalog.get(doc.components[id].partId)?.electrical.boardRules);
  const errors: string[] = [];
  const warnings: string[] = [];
  // Pin drift check: header defines vs canonical nets
  try {
    const headerPath = Object.keys(fw.files ?? {}).find((p: string) => p.endsWith('/include/breadbox_pins.h'));
    if (headerPath) {
      const content: string = fw.files[headerPath];
      const headerDefines = new Map<string, string>();
      for (const line of content.split('\n')) {
        const m = line.match(/^\s*#define\s+(PIN_[A-Z0-9_]+)\s+([A-Za-z0-9_]+)/);
        if (m && m[1] !== 'PIN_LED_BUILTIN') headerDefines.set(m[1], m[2]);
      }
      if (headerDefines.size > 0) {
        // Find board pins connected to signals and compare value tokens.
        const boardPart = activeBoard ? catalog.get(doc.components[activeBoard]?.partId) : undefined;
        const boardPinIds = new Set(boardPart?.electrical.pins.map((p) => p.id) ?? []);
        for (const net of Object.values(doc.nets)) {
          const boardConn = net.connections.find((c) => c.componentId === activeBoard && boardPinIds.has(c.pinId));
          if (!boardConn) continue;
          const m = boardConn.pinId.match(/^D(\d+)$/) ?? boardConn.pinId.match(/^GPIO(\d+)$/) ?? boardConn.pinId.match(/^GP(\d+)$/);
          if (!m) continue;
          const expectedVal = m[1];
          const other = net.connections.find((c) => c.componentId !== activeBoard);
          if (!other) continue;
          const part = catalog.get(doc.components[other.componentId]?.partId);
          if (!part) continue;
          const short = part.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
          for (const [name, val] of headerDefines) {
            if (name.includes(other.pinId.replace(/[^A-Z0-9]/gi, '_').toUpperCase()) && name.startsWith('PIN_') && name.includes(short.slice(0, 4))) {
              if (val !== expectedVal && /^\d+$/.test(val) && /^\d+$/.test(expectedVal)) {
                errors.push(`Pin drift: ${name}=${val} in code but wiring connects ${boardConn.pinId} (${expectedVal})`);
              }
            }
          }
        }
      }
    }
  } catch {
    /* non-fatal */
  }
  const compiled = await compileFirmware({
    board: doc.firmware.board,
    files: doc.firmware.files,
    entry: doc.firmware.entry,
    libraries: doc.firmware.libraries,
    boardInstanceId: activeBoard,
    language: (fw.language as any) ?? ((doc.firmware.framework as any) === 'micropython' || (doc.firmware.framework as any) === 'circuitpython' ? 'python' : 'cpp'),
    framework: doc.firmware.framework,
    vfs: !!fw.vfs || Object.keys(doc.firmware.files ?? {}).some((k) => k.includes('/')),
  });
  for (const d of compiled.diagnostics ?? []) {
    if (d.severity === 'error') errors.push(`${d.code}: ${d.message}`);
    else if (d.severity === 'warning') warnings.push(d.message);
    else if ((d as any).severity === 'warning') warnings.push(d.message);
  }
  if (!compiled.success && errors.length === 0) errors.push('Firmware compilation failed.');
  return {
    id: 'compile',
    label: 'Firmware Compile',
    pass: compiled.success && errors.length === 0,
    summary: compiled.success ? `compiled · ${compiled.sizeBytes ?? 0} B${compiled.memory ? ` · ${compiled.memory.flashPct}% flash` : ''}` : errors[0] ?? 'compile failed',
    errors,
    warnings,
    data: { sizeBytes: compiled.sizeBytes, memory: compiled.memory, artifactFormat: compiled.artifactFormat, diagnostics: compiled.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) },
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export async function verifySimSmokeTest(snapshot: AgentProjectSnapshot, catalog: Catalog, opts: { durationMs?: number } = {}): Promise<VerifierResult> {
  const started = now();
  const doc = snapshot.doc;
  const fw = doc.firmware as any;
  const boardId = doc.firmware.board;
  const isAvr = ['arduino-uno-r3', 'arduino-nano-v3', 'arduino-mega-2560'].includes(boardId);
  if (!isAvr) {
    return {
      id: 'sim',
      label: 'Simulation Smoke Test',
      pass: true,
      skipped: true,
      summary: `${boardId} firmware loop is not AVR-emulated in the headless smoke test`,
      errors: [],
      warnings: [],
      durationMs: Math.round((now() - started) * 10) / 10,
    };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  try {
    const activeBoard = fw.activeBoardId;
    const compiled = await compileFirmware({
      board: boardId,
      files: doc.firmware.files,
      entry: doc.firmware.entry,
      libraries: doc.firmware.libraries,
      boardInstanceId: activeBoard,
      language: 'cpp',
      framework: doc.firmware.framework,
      vfs: !!fw.vfs || Object.keys(doc.firmware.files ?? {}).some((k) => k.includes('/')),
    });
    if (!compiled.success || !compiled.hexBase64) {
      errors.push('Firmware failed to compile for simulation.');
    } else {
      const hex = Buffer.from(compiled.hexBase64, 'base64').toString('utf8');
      const sim = new AvrSimulator(doc, catalog as any, hex);
      const durationMs = opts.durationMs ?? 3000;
      // Run in short slices and yield to the event loop so mid-run Stop/Steer HTTP requests stay responsive.
      const sliceMs = 120;
      for (let ran = 0; ran < durationMs; ran += sliceMs) {
        sim.runMs(Math.min(sliceMs, durationMs - ran));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      const st = sim.state();
      const serial = st.serial ?? '';
      const power = (st as any).power;
      if (power?.brownoutCount > 0) errors.push(`Simulation brownout detected (${power.brownoutCount} reset(s), rail ${Number(power.railV ?? 0).toFixed(2)} V).`);
      if (!Number.isFinite(power?.railV ?? 5) || !Number.isFinite(power?.currentA ?? 0)) errors.push('Non-finite power telemetry detected in simulation.');
      const summary = `ran ${durationMs} ms · serial ${serial.length} B${power ? ` · rail ${Number(power.railV).toFixed(2)} V / ${Number(power.currentA).toFixed(2)} A` : ''}`;
      return {
        id: 'sim',
        label: 'Simulation Smoke Test',
        pass: errors.length === 0,
        summary,
        errors,
        warnings,
        data: { timeMs: st.timeMs, serialTail: serial.slice(-300), power, leds: st.leds, motors: st.motors },
        durationMs: Math.round((now() - started) * 10) / 10,
      };
    }
  } catch (e) {
    errors.push(`Simulation failed: ${(e as Error).message}`);
  }
  return {
    id: 'sim',
    label: 'Simulation Smoke Test',
    pass: false,
    summary: errors[0] ?? 'simulation failed',
    errors,
    warnings,
    durationMs: Math.round((now() - started) * 10) / 10,
  };
}

export async function runVerifiers(
  snapshot: AgentProjectSnapshot,
  catalog: Catalog,
  which: Array<'mechanical' | 'cad' | 'erc' | 'compile' | 'sim'> = ['mechanical', 'cad', 'erc', 'compile', 'sim'],
  opts: { skip?: string[]; simDurationMs?: number } = {},
): Promise<VerifierReport> {
  const active = which.filter((w) => !opts.skip?.includes(w));
  const results: VerifierResult[] = [];
  if (active.includes('mechanical')) results.push(verifyMechanical(snapshot, catalog));
  if (active.includes('cad')) results.push(verifyCadPrintability(snapshot, catalog));
  if (active.includes('erc')) results.push(verifyElectricalErc(snapshot, catalog));
  if (active.includes('compile')) results.push(await verifyFirmwareCompile(snapshot, catalog));
  if (active.includes('sim')) results.push(await verifySimSmokeTest(snapshot, catalog, { durationMs: opts.simDurationMs }));
  const errors = results.flatMap((r) => r.errors.map((e) => `[${r.id}] ${e}`));
  const warnings = results.flatMap((r) => r.warnings.map((w) => `[${r.id}] ${w}`));
  return { pass: errors.length === 0, results, errors, warnings };
}
