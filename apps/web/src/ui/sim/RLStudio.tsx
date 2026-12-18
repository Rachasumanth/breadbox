import { useState } from 'react';
import type { SimEngineClient } from '../../sim/SimEngineClient';
import { Icon } from '../icons';

export const RL_TASK_PRESETS = [
  { id: 'obstacle_avoidance', name: 'Obstacle Avoidance Rover', desc: 'Drive forward, avoid walls and obstacles using the ultrasonic cone.' },
  { id: 'waypoint_navigation', name: 'Waypoint Navigation', desc: 'Reach a goal marker in the arena without colliding.' },
  { id: 'wall_following_maze', name: 'Wall Following / Maze Solver', desc: 'Follow walls and solve simple mazes.' },
  { id: 'power_safe_driving', name: 'Power-Safe Smooth Driving', desc: 'Drive smoothly while penalising current spikes and brownouts.' },
] as const;

export interface RlBackendBadge {
  connected: boolean;
  label: string;
  training?: string | null;
}

/**
 * RL Studio (Milestone 4 fills in job submission, live reward curves and
 * checkpoint loading).  For now it exposes the task presets and backend status
 * without any synthetic curves or fake progress.
 */
export function RLStudio({ engine, backend }: { engine: SimEngineClient; backend: RlBackendBadge }) {
  const [task, setTask] = useState<string>('obstacle_avoidance');
  return (
    <div className="rl-studio">
      <div className="rl-head">
        <div>
          <h3>RL Studio</h3>
          <p>Train a policy on the detached backend VM, then load the checkpoint into this 3D arena.</p>
        </div>
        <span className={`pill ${backend.connected ? 'is-ok' : 'is-bad'}`}>{backend.label}</span>
      </div>
      <div className="rl-presets">
        {RL_TASK_PRESETS.map((p) => (
          <button key={p.id} type="button" className={`rl-preset ${task === p.id ? 'is-active' : ''}`} onClick={() => setTask(p.id)}>
            <b>{p.name}</b>
            <span>{p.desc}</span>
          </button>
        ))}
      </div>
      <div className="rl-note">
        <Icon name="info" size={14} />
        <span>
          {backend.connected
            ? 'Backend connected. Job submission and live training charts are wired in the RL Studio milestone.'
            : 'RL backend is not running yet. Start the FastAPI engine on the VM (backend/rl_engine) to launch uninterrupted training jobs.'}
        </span>
      </div>
      {engine.state.policy.loaded && (
        <div className="rl-policy-line">
          <span className="pill is-ok">Policy loaded: {engine.state.policy.name}</span>
          <button type="button" className="mini-btn" onClick={() => engine.clearPolicy()}>
            Clear policy
          </button>
        </div>
      )}
    </div>
  );
}
