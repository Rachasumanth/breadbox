// SPDX-License-Identifier: AGPL-3.0-only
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
    triggers: [/build.*(complete|full|entire|from scratch|robot|rover)/i, /zero.to.one/i, /obstacle.avoid/i, /full.?project/i, /bom|bill of materials/i, /architect/i],
    tools: ['place_component', 'move_rotate_component', 'delete_component', 'auto_align_components', 'connect_pins', 'disconnect_net', 'generate_chassis', 'generate_enclosure', 'generate_standoffs_and_mounts', 'vfs_write', 'vfs_patch', 'vfs_delete', 'library_install', 'sync_pins_header', 'configure_sim_arena', 'run_sim_rollout', 'submit_rl_job', 'run_verifiers', 'update_plan', 'load_skill', 'spawn_subagent', 'ask_user_clarification'],
    playbook: 'Break the goal into ordered stages: BOM & power budget → 3D layout → wiring → printable CAD → firmware → compile/sim verification → optional RL. Verify voltage/current margins before placing parts. Coordinate specialist skills sequentially and only finish when all mandatory verifiers pass.',
    verificationContract: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
  },
  'cad-engineer': {
    id: 'cad-engineer',
    name: 'CAD Engineer',
    description: '3D-print-ready mechanical & enclosure designer (manifold-3d, FDM tolerances).',
    triggers: [/chassis|enclosure|mount|bracket|standoff|3d.?print|stl|3mf|printab/i, /collision|overlap|clip/i],
    tools: ['move_rotate_component', 'auto_align_components', 'generate_chassis', 'generate_enclosure', 'generate_standoffs_and_mounts', 'add_cad_cutout', 'run_verifiers', 'update_plan'],
    playbook: 'Inspect exact mm bounding boxes, mounting hole coordinates and keep-out zones. Generate parametric/CSG solids with +0.3 mm clearance, >=2.0 mm walls and flat Y=0 print base. Resolve collisions and verify watertight manifoldness before finishing.',
    verificationContract: ['mechanical', 'cad'],
  },
  'wiring-engineer': {
    id: 'wiring-engineer',
    name: 'Wiring Engineer',
    description: 'Electrical netlist & power integrity specialist.',
    triggers: [/wire|wiring|connect|pin|floating|brownout|overload|power rail|short|ground|motor driver/i],
    tools: ['place_component', 'connect_pins', 'disconnect_net', 'auto_route_2d', 'auto_arrange_2d', 'sync_pins_header', 'run_verifiers', 'update_plan'],
    playbook: 'Mutate the canonical nets[] so 2D WIRE, 3D DESIGN and breadbox_pins.h stay in sync. Never power motors from MCU 5V pins; use a driver and a 2S 18650 pack with common ground. Use real wire colors. Run electrical ERC and power checks.',
    verificationContract: ['erc', 'mechanical'],
  },
  'firmware-vibecoder': {
    id: 'firmware-vibecoder',
    name: 'Firmware Vibecoder',
    description: 'Multi-MCU embedded software engineer: multi-file VFS, libraries, real compilation.',
    triggers: [/firmware|code|sketch|arduino|c\+\+|python|micropython|compile|error|library|refactor|pid|ramp|serial plotter|telemetry|function|loop/i],
    tools: ['vfs_write', 'vfs_patch', 'vfs_delete', 'library_install', 'sync_pins_header', 'format_code', 'run_verifiers', 'update_plan'],
    playbook: 'Use surgical vfs_read/vfs_patch/vfs_write across the VFS. Keep breadbox_pins.h synced with canonical nets. Compile with the real toolchain, read exact line diagnostics, and iterate until 0 errors with Flash/SRAM fit.',
    verificationContract: ['compile', 'erc'],
  },
  'sim-debugger': {
    id: 'sim-debugger',
    name: 'Sim Debugger',
    description: 'Closed-loop physics & electromechanical debugger.',
    triggers: [/stall|brownout|sag|drift|crash|why.*(robot|motor|wheel)|simulat|physics|rollout|stress|voltage drop|reset|wheel.*spin|bump|restart/i],
    tools: ['get_sim_telemetry', 'configure_sim_arena', 'run_sim_rollout', 'move_rotate_component', 'connect_pins', 'disconnect_net', 'vfs_patch', 'run_verifiers', 'update_plan'],
    playbook: 'Correlate physical load with circuit faults: battery internal resistance, driver drop, regulator overload, stall current. Apply cross-domain fixes (hardware swap + wiring fix + PWM ramping) and re-run a headless rollout to verify the fault clears.',
    verificationContract: ['erc', 'sim'],
  },
  'rl-trainer': {
    id: 'rl-trainer',
    name: 'RL Trainer',
    description: 'Reinforcement learning & sim-to-real specialist for backend VM training jobs.',
    triggers: [/\brl\b|reinforcement|train.*(policy|agent|model)|ppo|reward|onnx|policy_weights|autonomous behavior|waypoint/i],
    tools: ['get_rl_job_status', 'submit_rl_job', 'stop_rl_job', 'load_onnx_policy', 'export_rl_mcu_weights', 'configure_sim_arena', 'run_verifiers', 'update_plan'],
    playbook: 'Check the email-verified gate (prompt login for guests). Translate goals into task preset + reward weights + domain randomization. Submit/monitor detached backend VM jobs, evaluate policy.onnx in the client sandbox and export int8 policy_weights.h into VFS.',
    verificationContract: ['compile'],
    requiresVerifiedEmail: true,
  },
};

export function routeSkills(prompt: string): AgentSkill[] {
  const matches = Object.values(SKILLS).filter((s) => s.triggers.some((r) => r.test(prompt)));
  if (matches.length === 0) return [SKILLS['hardware-architect']];
  const fullProject = /build.*(complete|full|entire|robot|rover|from scratch)|zero.to.one|from scratch|end.to.end|full.?project/i.test(prompt);
  const simDebugIntent = /\bwhy\b|simulat|rollout|telemetry|physics|crash|drift|stall/i.test(prompt);
  const rlIntent = /\brl\b|reinforcement|train.*(policy|agent|model)|ppo|policy_weights|onnx/i.test(prompt);
  const ordered = [...matches].sort((a, b) => {
    const rank = (id: string) => {
      if (fullProject && id === 'hardware-architect') return 0;
      if (!fullProject && simDebugIntent && id === 'sim-debugger') return 0;
      if (rlIntent && id === 'rl-trainer') return 0;
      if (id === 'hardware-architect') return 1;
      return 2;
    };
    return rank(a.id) - rank(b.id);
  });
  return ordered.slice(0, 4);
}

export function loadSkill(id: string): AgentSkill | undefined {
  return (SKILLS as Record<string, AgentSkill>)[id];
}

export function scopedToolsForSkills(skills: string[]): Set<string> {
  const allowed = new Set<string>();
  for (const id of skills) {
    const skill = loadSkill(id);
    if (!skill) continue;
    for (const t of skill.tools) allowed.add(t);
  }
  // Read-only inspection tools are always available.
  for (const t of ['get_project_summary', 'search_part_catalog', 'inspect_part_specs', 'get_netlist', 'get_diagnostics', 'vfs_list', 'vfs_read', 'vfs_grep', 'get_sim_telemetry', 'get_rl_job_status', 'get_usb_status', 'load_skill', 'update_plan', 'ask_user_clarification']) {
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
  if (set.size === 0) {
    set.add('mechanical');
    set.add('erc');
    set.add('compile');
    set.add('sim');
  }
  return [...set];
}
