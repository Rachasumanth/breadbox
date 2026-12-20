import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { obstacleQuat, type ArenaSpec } from '@breadbox/digital-twin';
import type { RlRollout } from './rlApi';
import { Icon } from '../icons';

function yawFromQuat(w: number, x: number, y: number, z: number): number {
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

/**
 * Compact 3D playback of a streamed RL evaluation rollout (qpos keyframes):
 * arena obstacles, goal marker, travelled path and the animated robot body.
 */
export function RolloutViewer({ rollout, arena }: { rollout: RlRollout; arena: ArenaSpec | null }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(true);
  const [frameIdx, setFrameIdx] = useState(0);
  const [webglError, setWebglError] = useState<string | null>(null);
  const frameRef = useRef(0);
  const playRef = useRef(true);
  const robotRef = useRef<THREE.Group | null>(null);
  const framesRef = useRef(rollout.frames);
  framesRef.current = rollout.frames;
  playRef.current = playing;

  // Clamp frame index if the incoming rollout has fewer frames.
  useEffect(() => {
    const maxIdx = Math.max(0, rollout.frames.length - 1);
    if (frameRef.current > maxIdx) {
      frameRef.current = maxIdx;
      setFrameIdx(maxIdx);
    }
  }, [rollout.job_id, rollout.frames.length]);

  // Build the mini scene once per rollout/arena change
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    setWebglError(null);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setWebglError('3D rollout preview unavailable (WebGL failed to initialize).');
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f4f1);
    const w = Math.max(1, mount.clientWidth);
    const h = Math.max(1, mount.clientHeight);
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 40);
    camera.position.set(1.0, 1.55, 1.15);
    camera.lookAt(0.55, 0, 0.0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    mount.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xc9c9c0, 1.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(2, 4, 2);
    scene.add(sun);

    let contextLost = false;
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
      setWebglError('3D rollout preview paused (WebGL context lost).');
    };
    const onContextRestored = () => {
      contextLost = false;
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    // ground
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshStandardMaterial({ color: 0xecece7, roughness: 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const grid = new THREE.GridHelper(7, 28, 0xd2d2ca, 0xe4e4de);
    (grid.material as any).transparent = true;
    (grid.material as any).opacity = 0.5;
    grid.position.y = 0.002;
    scene.add(grid);

    const ar = arena ?? ({ obstacles: [], patches: [] } as any);
    for (const p of ar.patches ?? []) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], 0.002, p.size[1]), new THREE.MeshStandardMaterial({ color: new THREE.Color(p.color ?? '#ccc'), roughness: 0.95 }));
      m.position.set(p.position[0], 0.002, -p.position[1]);
      m.rotation.y = p.yaw ?? 0;
      scene.add(m);
    }
    for (const o of ar.obstacles ?? []) {
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(o.color ?? '#ccc'), roughness: 0.85 });
      const geo = o.kind === 'cylinder' ? new THREE.CylinderGeometry(o.size[0] / 2, o.size[0] / 2, o.size[2], 20) : new THREE.BoxGeometry(o.size[0], o.size[2], o.size[1]);
      const mesh = new THREE.Mesh(geo, mat);
      const q = obstacleQuat(o);
      mesh.position.set(o.position[0], o.position[2], -o.position[1]);
      mesh.quaternion.set(q[1], q[2], q[3], q[0]);
      scene.add(mesh);
    }
    // goal ring
    const goal = rollout.goal ?? [2, 0];
    const goalRing = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.095, 28), new THREE.MeshBasicMaterial({ color: 0x00b86b, side: THREE.DoubleSide }));
    goalRing.rotation.x = -Math.PI / 2;
    goalRing.position.set(goal[0], 0.006, -goal[1]);
    scene.add(goalRing);

    // robot marker
    const robot = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.035, 0.11), new THREE.MeshStandardMaterial({ color: 0xf4f4f1, roughness: 0.4 }));
    body.position.y = 0.04;
    robot.add(body);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.06), new THREE.MeshStandardMaterial({ color: 0xff5500 }));
    nose.position.set(0.075, 0.05, 0);
    robot.add(nose);
    for (const z of [-0.06, 0.06]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.02, 16), new THREE.MeshStandardMaterial({ color: 0x1e1e1e }));
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(0, 0.032, z);
      robot.add(wheel);
    }
    scene.add(robot);
    robotRef.current = robot;

    // path line (all frames)
    const frames = rollout.frames ?? [];
    const pts = frames
      .filter((f) => Array.isArray(f?.q) && f.q.length >= 2 && Number.isFinite(f.q[0]) && Number.isFinite(f.q[1]))
      .map((f) => new THREE.Vector3(f.q[0], 0.012, -f.q[1]));
    if (pts.length > 1) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0.85 }));
      scene.add(line);
    }

    const applyFrame = (i: number) => {
      const f = frames[Math.min(frames.length - 1, Math.max(0, i))];
      if (!f || !Array.isArray(f.q) || f.q.length < 7) return;
      const [x, y, , qw, qx, qy, qz] = f.q;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      robot.position.set(x, 0, -y);
      robot.rotation.y = yawFromQuat(qw, qx, qy, qz);
    };
    applyFrame(frameRef.current);

    const ro = new ResizeObserver(() => {
      const nw = Math.max(1, mount.clientWidth);
      const nh = Math.max(1, mount.clientHeight);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(mount);

    let active = true;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = () => {
      if (!active) return;
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const frames2 = framesRef.current;
      if (playRef.current && frames2.length > 1) {
        acc += dt;
        const stepDur = 0.09;
        let nextIdx = frameRef.current;
        while (acc >= stepDur) {
          acc -= stepDur;
          nextIdx = (nextIdx + 1) % frames2.length;
        }
        if (nextIdx !== frameRef.current) {
          frameRef.current = nextIdx;
          setFrameIdx(nextIdx);
          applyFrame(nextIdx);
        }
      }
      if (!contextLost) renderer.render(scene, camera);
    };
    loop();

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) {
          for (const m of mat) m?.dispose?.();
        } else {
          mat?.dispose?.();
        }
      });
      scene.clear();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      robotRef.current = null;
    };
  }, [rollout, arena]);

  // Apply scrubbed frame when paused
  useEffect(() => {
    if (playing || !robotRef.current) return;
    const f = rollout.frames[frameIdx];
    if (!f || !Array.isArray(f.q) || f.q.length < 7) return;
    const [x, y, , qw, qx, qy, qz] = f.q;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    robotRef.current.position.set(x, 0, -y);
    robotRef.current.rotation.y = yawFromQuat(qw, qx, qy, qz);
  }, [frameIdx, playing, rollout]);

  const meta = rollout.meta;
  return (
    <div className="rollout-viewer">
      <div className="rollout-head">
        <b>Eval rollout @ step {rollout.step}</b>
        <span className="mono">
          reward {meta?.reward ?? '—'} · goal {meta?.goal_dist ?? '—'} m · {meta?.success ? 'SUCCESS' : 'not reached'}
        </span>
      </div>
      {webglError ? (
        <div className="rl-note is-warn" role="status">{webglError}</div>
      ) : null}
      <div className="rollout-canvas" ref={mountRef} />
      <div className="rollout-controls">
        <button type="button" className="mini-btn" onClick={() => setPlaying((p) => !p)} title={playing ? 'Pause rollout' : 'Play rollout'}>
          <Icon name={playing ? 'pause' : 'play'} size={11} /> {playing ? 'Pause' : 'Play'}
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(0, rollout.frames.length - 1)}
          value={frameIdx}
          onChange={(e) => {
            setPlaying(false);
            frameRef.current = Number(e.target.value);
            setFrameIdx(Number(e.target.value));
          }}
          aria-label="Rollout frame"
        />
        <span className="mono rollout-frame">
          {frameIdx + 1}/{rollout.frames.length}
        </span>
      </div>
      <div className="rollout-meta mono">
        brownouts {meta?.brownout_count ?? 0} · collisions {meta?.collision_count ?? 0} · x {meta?.x ?? 0} m · y {meta?.y ?? 0} m
      </div>
    </div>
  );
}
