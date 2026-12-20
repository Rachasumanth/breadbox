// SPDX-License-Identifier: AGPL-3.0-only
import { getDynamicSkill, listDynamicSkills } from './skillRegistry.js';
export type SkillId = 'hardware-architect' | 'cad-engineer' | 'wiring-engineer' | 'firmware-vibecoder' | 'sim-debugger' | 'rl-trainer';
export type VerifierId = 'mechanical' | 'cad' | 'erc' | 'compile' | 'sim';

export interface AgentSkill {
  id: SkillId;
  name: string;
  description: string;
  triggers: RegExp[];
  /** Tools the skill may call (read-only inspect tools are always allowed). */
  tools: string[];
  playbook: string;
  verificationContract: VerifierId[];
  requiresVerifiedEmail?: boolean;
}

export const SKILLS: Record<SkillId, AgentSkill> = {
  'hardware-architect': {
    id: 'hardware-architect',
    name: 'Hardware Architect',
    description: 'Full-project planner & systems integrator: BOM selection, power architecture, multi-stage checklist.',
    triggers: [/build.*(complete|full|entire|from scratch|robot|rover|drone|quadcopter|arm|station|tracker|boat|car|bot)/i, /zero.to.one/i, /obstacle.avoid/i, /full.?project/i, /bom|bill of materials/i, /architect/i, /research|look.?up|datasheet|internet|compare|limitations?|which .*(sensor|board|motor|driver)/i],
    tools: ['research_web', 'place_component', 'move_rotate_component', 'delete_component', 'auto_align_components', 'connect_pins', 'disconnect_net', 'auto_arrange_2d', 'auto_route_2d', 'generate_chassis', 'generate_enclosure', 'generate_standoffs_and_mounts', 'build_cad_model', 'mount_components_on_chassis', 'attach_component_to_cad', 'add_cad_cutout', 'vfs_write', 'vfs_patch', 'vfs_delete', 'library_install', 'sync_pins_header', 'configure_sim_arena', 'set_sim_environment', 'run_sim_rollout', 'run_sim_test_script', 'run_external_tool', 'submit_rl_job', 'run_verifiers', 'update_plan', 'load_skill', 'spawn_subagent', 'ask_user_clarification'],
    playbook: 'Break the goal into ordered stages: research & honest BOM/catalog gap check → engineering calculations (run_external_tool python_calc) → 3D CAD geometry (build_cad_model derived from exact component bounding boxes + real clearances: PCBs +2mm, battery +1mm, wheels/servos/motors OUTSIDE chassis walls with >=2mm side clearance + shaft cutouts; NEVER accept printReady:false, disconnected floating islands, walls <1.6mm, or unsupported >45° overhangs) → 3D component integration (attach_component_to_cad using mountFace/solidName/clearanceMm so zero parts clip into CAD solids or float) → wiring (call auto_arrange_2d so WIRE view is clean) → firmware & compile → automated sim test script (run_sim_test_script with light/water/wind/sensor assertions, fix failures in a closed loop) → verify BOTH cad AND mechanical verifiers PASS → multi-angle visual checks (capture_screenshot design with BOTH iso AND side/top/front, plus wire/simulate). If the catalog lacks exact specialized hardware (e.g. brushless motors/ESCs/props for a drone), state that honestly and design the real custom frame + controller electronics without pretending incompatible parts fly.',
    verificationContract: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
  },
  'cad-engineer': {
    id: 'cad-engineer',
    name: 'CAD Engineer',
    description: '3D-print-ready mechanical & enclosure designer (manifold-3d, FDM tolerances).',
    triggers: [/\bcad\b|housing|lid|case|tower|3d.?model|baseplate|bracket|mount|chassis|enclosure|standoff|frame|wing|arm|skid|3d.?print|stl|3mf|printab/i, /collision|overlap|clip/i],
    tools: ['move_rotate_component', 'auto_align_components', 'generate_chassis', 'generate_enclosure', 'generate_standoffs_and_mounts', 'build_cad_model', 'mount_components_on_chassis', 'attach_component_to_cad', 'add_cad_cutout', 'run_external_tool', 'run_verifiers', 'update_plan'],
    playbook: 'PRINT-READY CAD & ZERO-CLIP PROTOCOL: Derive exact CAD solid dimensions from component bounding boxes + real clearances (PCBs +2mm clearance, battery +1mm, wheels/servos/motors OUTSIDE chassis walls with >=2mm side clearance + shaft cutouts). Build real project-specific 3D CAD geometry with build_cad_model (boxes/cylinders/cones/spheres/torus with add/subtract/intersect booleans). Check the returned dfm report & solidFaces IMMEDIATELY: NEVER accept printReady:false, disconnected floating islands (shells > 1), non-watertight meshes, walls <1.6mm (target >=2.0mm), or unsupported >45° overhangs without fixing or splitting into printable parts. Integrate components using attach_component_to_cad(solidName, mountFace, clearanceMm) — NEVER guess coordinates blindly — and resolve every cadCheck.clipsInto collision immediately (zero clipping, zero floating). Always verify BOTH cad AND mechanical verifiers PASS, then call capture_screenshot(view="design") from AT LEAST 2 angles (iso + side or top/front) to visually catch any clipping.',
    verificationContract: ['mechanical', 'cad'],
  },
  'wiring-engineer': {
    id: 'wiring-engineer',
    name: 'Wiring Engineer',
    description: 'Electrical netlist & power integrity specialist.',
    triggers: [/wire|wiring|connect|pin|floating|brownout|overload|power rail|short|ground|motor driver/i],
    tools: ['place_component', 'connect_pins', 'disconnect_net', 'auto_route_2d', 'auto_arrange_2d', 'sync_pins_header', 'run_verifiers', 'update_plan'],
    playbook: 'Mutate the canonical nets[] so 2D WIRE, 3D DESIGN and breadbox_pins.h stay in sync. Never power motors from MCU 5V pins; use a driver and a 2S 18650 pack with common ground. Use real wire colors. Call auto_arrange_2d after placing multiple parts so 2D WIRE never stacks components on top of each other, then capture_screenshot(view="wire") to visually confirm readability.',
    verificationContract: ['erc', 'mechanical'],
  },
  'firmware-vibecoder': {
    id: 'firmware-vibecoder',
    name: 'Firmware Vibecoder',
    description: 'Multi-MCU embedded software engineer: multi-file VFS, libraries, real compilation.',
    triggers: [/firmware|code|sketch|arduino|c\+\+|python|micropython|compile|error|library|refactor|pid|ramp|serial plotter|telemetry|function|loop/i],
    tools: ['vfs_write', 'vfs_patch', 'vfs_delete', 'library_install', 'sync_pins_header', 'format_code', 'run_external_tool', 'run_sim_test_script', 'run_verifiers', 'update_plan'],
    playbook: 'Use surgical vfs_read/vfs_patch/vfs_write across the VFS. Keep breadbox_pins.h synced with canonical nets and include it as #include "breadbox_pins.h". Use run_external_tool(tool="arduino_cli") to search/list/install real libraries when needed. Compile with the real toolchain, read exact line diagnostics, fix root causes, and validate behavior with run_sim_test_script.',
    verificationContract: ['compile', 'erc'],
  },
  'sim-debugger': {
    id: 'sim-debugger',
    name: 'Sim Debugger',
    description: 'Closed-loop physics & electromechanical debugger.',
    triggers: [/stall|brownout|sag|drift|crash|why.*(robot|motor|wheel)|simulat|physics|rollout|stress|voltage drop|reset|wheel.*spin|bump|restart|wind|rain|water|light|test script/i],
    tools: ['get_sim_telemetry', 'control_simulation', 'research_web', 'configure_sim_arena', 'set_sim_environment', 'run_sim_rollout', 'run_sim_test_script', 'run_external_tool', 'move_rotate_component', 'attach_component_to_cad', 'connect_pins', 'disconnect_net', 'vfs_patch', 'run_verifiers', 'update_plan'],
    playbook: 'Correlate physical load with circuit faults: battery internal resistance, driver drop, regulator overload, stall current. Use control_simulation for live play/pause/reset/step, controller and device overrides, fault injection, and goals. Configure 3D spawn pose (z/pitch/roll) and real environment effects (light, wind speed/direction/gusts, water level/rain/flow, temperature) via set_sim_environment / configure_sim_arena. Write structured simulation test scripts with run_sim_test_script (saved to tests/sim_test.json) asserting sensor responses, actuator outputs, serial logs, rail voltage and no brownout. When assertions fail, edit wiring/firmware/CAD and re-run the test script until every assertion passes. Call capture_screenshot(view="simulate") to visually verify.',
    verificationContract: ['erc', 'sim'],
  },
  'rl-trainer': {
    id: 'rl-trainer',
    name: 'RL Trainer',
    description: 'Reinforcement learning & sim-to-real specialist for backend VM training jobs.',
    triggers: [/\brl\b|reinforcement|train.*(policy|agent|model)|ppo|reward|onnx|policy_weights|autonomous behavior|waypoint/i],
    tools: ['get_rl_job_status', 'submit_rl_job', 'stop_rl_job', 'load_onnx_policy', 'export_rl_mcu_weights', 'configure_sim_arena', 'run_verifiers', 'update_plan'],
    playbook: 'Check the email-verified gate (prompt login for guests). Translate goals into task preset + reward weights + domain randomization. Submit a detached backend VM job once (the client applies the staged submit_rl_job action after this run — never poll get_rl_job_status for a job staged in the same run). In a later turn when the job is completed, stage load_onnx_policy and export int8 policy_weights.h into VFS, then compile and report the job metrics honestly.',
    verificationContract: ['compile'],
    requiresVerifiedEmail: true,
  },
};

/** Lightweight detection of pure question / explanation prompts (no specialist trigger required). */
export function isQuestionPrompt(prompt: string): boolean {
  const trimmed = (prompt ?? '').trim();
  if (!trimmed) return false;
  if (/\?\s*$/.test(trimmed)) return true;
  return /^(what|why|how|explain|tell|show|describe|can you|could you|is|are|does|do)\b/i.test(trimmed);
}

export function routeSkills(prompt: string): AgentSkill[] {
  // Search built-in skills AND dynamic (bundled library + user-installed) skills!
  const builtin = Object.values(SKILLS);
  const builtinIds = new Set<string>(builtin.map((s) => s.id));
  const dynamic = listDynamicSkills().filter((s) => !builtinIds.has(String(s.id)));
  const pool = [...builtin, ...dynamic];
  const matches = pool.filter((s) => s.triggers.some((r) => r.test(prompt)));
  if (matches.length === 0) {
    // Unmatched question/explain prompts get a lightweight, contract-free read-only default
    // instead of forcing the full hardware-architect mechanical+cad+erc+compile+sim contract.
    if (isQuestionPrompt(prompt)) return [];
    return [SKILLS['hardware-architect']];
  }
  const fullProject = /build.*(complete|full|entire|robot|rover|drone|quadcopter|arm|station|tracker|boat|from scratch)|zero.to.one|from scratch|end.to.end|full.?project/i.test(prompt);
  const simDebugIntent = /\bwhy\b|simulat|rollout|telemetry|physics|crash|drift|stall|test script/i.test(prompt);
  const rlIntent = /\brl\b|reinforcement|train.*(policy|agent|model)|ppo|policy_weights|onnx/i.test(prompt);
  const ordered = [...matches].sort((a, b) => {
    const rank = (id: string) => {
      if (fullProject && id === 'hardware-architect') return 0;
      if (!fullProject && simDebugIntent && id === 'sim-debugger') return 0;
      if (rlIntent && id === 'rl-trainer') return 0;
      if (id === 'hardware-architect') return 1;
      if (!builtinIds.has(id)) return 1.5; // prioritize matched dynamic library/user skills
      return 2;
    };
    return rank(String(a.id)) - rank(String(b.id));
  });
  const SPECIALIST_BUILTINS = new Set(['cad-engineer', 'wiring-engineer', 'firmware-vibecoder', 'sim-debugger']);
  const selected = ordered.slice(0, 5);
  const selectedIds = new Set(selected.map((s) => String(s.id)));
  for (const s of ordered.slice(5)) {
    if (SPECIALIST_BUILTINS.has(String(s.id)) && !selectedIds.has(String(s.id))) {
      selected.push(s);
      selectedIds.add(String(s.id));
    }
  }
  return selected;
}

export function loadSkill(id: string): AgentSkill | undefined {
  return (SKILLS as Record<string, AgentSkill>)[id] ?? getDynamicSkill(id);
}

export function listAllAvailableSkills(): AgentSkill[] {
  const builtin = Object.values(SKILLS);
  const builtinIds = new Set<string>(builtin.map((s) => s.id));
  return [...builtin, ...listDynamicSkills().filter((s) => !builtinIds.has(String(s.id)))];
}

export function scopedToolsForSkills(skills: string[]): Set<string> {
  const allowed = new Set<string>();
  for (const id of skills) {
    const skill = loadSkill(id);
    if (!skill) continue;
    for (const t of skill.tools) allowed.add(t);
  }
  // Always-available inspection, research, screenshot, external toolchain & orchestration tools.
  // CAD creation/integration and simulation/physical-environment tools are also always available:
  // a wiring/firmware/CAD specialist must be free to build geometry, stage real-world stimuli
  // (light, wind, water, temperature, spawn pose) and run closed-loop tests without first having
  // to discover and load another skill. Guide mode still removes every mutating tool afterwards.
  for (const t of [
    'get_project_summary',
    'search_part_catalog',
    'inspect_part_specs',
    'research_web',
    'get_netlist',
    'get_diagnostics',
    'vfs_list',
    'vfs_read',
    'vfs_grep',
    'get_sim_telemetry',
    'control_simulation',
    'configure_sim_arena',
    'set_sim_environment',
    'run_sim_rollout',
    'run_sim_test_script',
    'generate_chassis',
    'generate_enclosure',
    'generate_standoffs_and_mounts',
    'build_cad_model',
    'mount_components_on_chassis',
    'attach_component_to_cad',
    'add_cad_cutout',
    'get_rl_job_status',
    'get_usb_status',
    'load_skill',
    'spawn_subagent',
    'update_plan',
    'ask_user_clarification',
    'capture_screenshot',
    'run_external_tool',
  ]) {
    allowed.add(t);
  }
  return allowed;
}

export function requiredVerifiersForSkills(skills: string[]): VerifierId[] {
  const set = new Set<VerifierId>();
  for (const id of skills) {
    const skill = loadSkill(id);
    if (!skill) continue;
    for (const v of skill.verificationContract) set.add(v);
  }
  // Empty skill set (e.g. lightweight Q&A route) imposes no mandatory verifier contract.
  return [...set];
}
