import { useSyncExternalStore } from 'react';
import {
  DEFAULT_ARENA_COLORS,
  FRICTION_PRESETS,
  boxObstacle,
  cylinderObstacle,
  frictionPatch,
  rampObstacle,
  wallObstacle,
  type ArenaObstacle,
  type ArenaPatch,
  type ArenaSpec,
} from '@breadbox/digital-twin';
import { ARENA_LIMITS } from './scenarios';

export type ArenaTool =
  | 'select'
  | 'poke'
  | 'wall'
  | 'box'
  | 'cylinder'
  | 'ramp'
  | 'carpet'
  | 'gravel'
  | 'line'
  | 'delete';

export interface ArenaToolDef {
  id: ArenaTool;
  label: string;
  hint: string;
  icon: 'cursor' | 'move' | 'plus' | 'square' | 'circle' | 'triangle' | 'trash' | 'magnet' | 'ruler';
}

export const ARENA_TOOLS: ArenaToolDef[] = [
  { id: 'select', label: 'Select', hint: 'Click an obstacle to select · drag to move it', icon: 'cursor' },
  { id: 'poke', label: 'Poke', hint: 'Drag the robot in 3D to apply a physical push impulse', icon: 'move' },
  { id: 'wall', label: 'Wall', hint: 'Click the floor to place a wall', icon: 'square' },
  { id: 'box', label: 'Box', hint: 'Click the floor to place a box obstacle', icon: 'square' },
  { id: 'cylinder', label: 'Cylinder', hint: 'Click the floor to place a cylinder obstacle', icon: 'circle' },
  { id: 'ramp', label: 'Ramp', hint: 'Click the floor to place a 12° ramp (rises toward +X)', icon: 'triangle' },
  { id: 'carpet', label: 'Carpet', hint: 'Click the floor to paint a high-friction carpet patch (μ 0.95)', icon: 'square' },
  { id: 'gravel', label: 'Gravel', hint: 'Click the floor to paint a low-friction gravel patch (μ 0.45)', icon: 'square' },
  { id: 'line', label: 'Line', hint: 'Click the floor to paint a dark IR line patch', icon: 'square' },
  { id: 'delete', label: 'Delete', hint: 'Click an obstacle or patch to remove it', icon: 'trash' },
];

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 7)}`;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function placeObstacle(arena: ArenaSpec, tool: ArenaTool, x: number, y: number): { arena: ArenaSpec; selectedId: string | null } {
  const isPatchTool = tool === 'carpet' || tool === 'gravel' || tool === 'line';
  if (isPatchTool && arena.patches.length >= ARENA_LIMITS.maxPatches) {
    return { arena, selectedId: null };
  }
  if (!isPatchTool && (tool === 'wall' || tool === 'box' || tool === 'cylinder' || tool === 'ramp') && arena.obstacles.length >= ARENA_LIMITS.maxObstacles) {
    return { arena, selectedId: null };
  }
  const next = structuredClone(arena);
  let id: string | null = null;
  switch (tool) {
    case 'wall': {
      id = uid('wall');
      next.obstacles.push(wallObstacle(id, round3(x), round3(y), 0.7, 0.3, 0.06, 0, { label: 'Wall' }));
      break;
    }
    case 'box': {
      id = uid('box');
      next.obstacles.push(boxObstacle(id, round3(x), round3(y), 0.18, 0.18, 0.18, { label: 'Box' }));
      break;
    }
    case 'cylinder': {
      id = uid('cylinder');
      next.obstacles.push(cylinderObstacle(id, round3(x), round3(y), 0.14, 0.22, { label: 'Cylinder' }));
      break;
    }
    case 'ramp': {
      id = uid('ramp');
      next.obstacles.push(rampObstacle(id, round3(x), round3(y), 0.5, 0.36, (12 * Math.PI) / 180, { label: 'Ramp 12°' }));
      break;
    }
    case 'carpet':
    case 'gravel':
    case 'line': {
      id = uid('patch');
      const p = frictionPatch(id, tool, round3(x), round3(y), 0.34, 0.34);
      next.patches.push(p);
      break;
    }
    default:
      return { arena, selectedId: null };
  }
  return { arena: next, selectedId: id };
}

export function removeEntity(arena: ArenaSpec, id: string): ArenaSpec {
  const next = structuredClone(arena);
  next.obstacles = next.obstacles.filter((o) => o.id !== id);
  next.patches = next.patches.filter((p) => p.id !== id);
  return next;
}

export function moveEntity(arena: ArenaSpec, id: string, x: number, y: number, opts: { liftZ?: number } = {}): ArenaSpec {
  const next = structuredClone(arena);
  const o = next.obstacles.find((it) => it.id === id);
  if (o) {
    o.position[0] = round3(x);
    o.position[1] = round3(y);
    if (opts.liftZ) o.position[2] = round3(opts.liftZ);
    return next;
  }
  const p = next.patches.find((it) => it.id === id);
  if (p) {
    p.position[0] = round3(x);
    p.position[1] = round3(y);
  }
  return next;
}

export function updateObstacle(arena: ArenaSpec, id: string, patch: Partial<Pick<ArenaObstacle, 'yaw' | 'tilt' | 'roll' | 'size' | 'position' | 'friction' | 'color' | 'label'>>): ArenaSpec {
  const next = structuredClone(arena);
  const o = next.obstacles.find((it) => it.id === id);
  if (o) Object.assign(o, patch);
  return next;
}

export function updatePatch(arena: ArenaSpec, id: string, patch: Partial<Pick<ArenaPatch, 'yaw' | 'size' | 'position' | 'friction' | 'reflectance' | 'color' | 'label'>>): ArenaSpec {
  const next = structuredClone(arena);
  const p = next.patches.find((it) => it.id === id);
  if (p) Object.assign(p, patch);
  return next;
}

export function scaleEntity(arena: ArenaSpec, id: string, factor: number): ArenaSpec {
  const next = structuredClone(arena);
  const o = next.obstacles.find((it) => it.id === id);
  if (o) {
    if (o.kind === 'cylinder') {
      const d = Math.max(0.04, Math.min(0.8, o.size[0] * factor));
      o.size = [d, d, Math.max(0.04, Math.min(1.2, o.size[2] * (factor > 1 ? 1 : 1)))];
    } else {
      o.size = [Math.max(0.03, Math.min(2.5, o.size[0] * factor)), Math.max(0.03, Math.min(2.5, o.size[1] * factor)), Math.max(0.02, Math.min(1.2, o.size[2]))];
      if (o.kind !== 'ramp') o.position[2] = round3(o.size[2] / 2);
    }
    return next;
  }
  const p = next.patches.find((it) => it.id === id);
  if (p) p.size = [Math.max(0.05, Math.min(2.5, p.size[0] * factor)), Math.max(0.05, Math.min(2.5, p.size[1] * factor))];
  return next;
}

export function rotateEntity(arena: ArenaSpec, id: string, deltaRad: number): ArenaSpec {
  const next = structuredClone(arena);
  const o = next.obstacles.find((it) => it.id === id);
  if (o) {
    o.yaw = round3((o.yaw ?? 0) + deltaRad);
    return next;
  }
  const p = next.patches.find((it) => it.id === id);
  if (p) p.yaw = round3((p.yaw ?? 0) + deltaRad);
  return next;
}

export function clearDynamicArena(arena: ArenaSpec): ArenaSpec {
  const next = structuredClone(arena);
  next.obstacles = [];
  next.patches = [];
  return next;
}

export function frictionLabel(p: ArenaPatch): string {
  return p.label && p.label in FRICTION_PRESETS ? p.label : 'patch';
}

export { DEFAULT_ARENA_COLORS, FRICTION_PRESETS };
export * from './scenarios';

// ── Tiny UI store for tool + selection (shared by SimRenderer and ArenaPanel) ─

export interface ArenaUiState {
  tool: ArenaTool;
  selectedId: string | null;
}

class ArenaUiStore {
  state: ArenaUiState = { tool: 'select', selectedId: null };
  private listeners = new Set<() => void>();
  version = 0;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;
  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }
  setTool(tool: ArenaTool): void {
    this.state = { ...this.state, tool };
    this.emit();
  }
  select(id: string | null): void {
    if (this.state.selectedId === id) return;
    this.state = { ...this.state, selectedId: id };
    this.emit();
  }
}

export const arenaUi = new ArenaUiStore();

export function useArenaUi(): ArenaUiState {
  useSyncExternalStore(arenaUi.subscribe, arenaUi.getVersion, arenaUi.getVersion);
  return arenaUi.state;
}
