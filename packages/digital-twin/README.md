# @breadbox/digital-twin

Canonical **Robot Assembly Compiler** for Breadbox. Converts a `ProjectDoc` + catalog into one
simulator-agnostic **Digital Twin Manifest** (`breadbox.digital-twin/0.1`) consumed by both the
client WebGPU sandbox (MuJoCo WASM in a Web Worker) and the backend RL trainer (headless MuJoCo +
Gymnasium). The manifest embeds the compiled `mjcf` and `urdf` strings so no consumer re-derives
robot geometry.

```ts
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { compileDigitalTwin, ElectricalSolver, castUltrasonic } from '@breadbox/digital-twin';

const manifest = compileDigitalTwin(getTemplate('obstacle-rover')!, catalog);
manifest.mjcf;   // canonical MuJoCo XML (robot + arena)
manifest.urdf;   // URDF interchange export
manifest.robot;  // bodies, joints, actuators, motors, servos, wheels, placements, mass/CoM/inertia
manifest.sensors;// ultrasonic cone on servo child joint, IR line sensors, IMU, wheel encoders
manifest.electrical; // sources (OCV curve), regulators, drivers, loads, relays, pumps, pinMap, wiring faults
```

## Files

| File | Purpose |
|---|---|
| `src/compiler/schema.ts` | zod schemas + types for the manifest, arena, electrical graph, sensors |
| `src/compiler/electrical.ts` | netlist → power graph (battery OCV curves, regulators, L298N/TB6612/DRV8833/L9110S channels, loads, pin map, wiring faults) |
| `src/compiler/mechanical.ts` | assembly layout → bodies, composite mass/CoM/inertia, wheel/servo/caster joints, collision geoms, render placements |
| `src/compiler/sensors.ts` | sensor mounts and ray parameters (HC-SR04 cone on the scan-servo child joint, IR line sensors, IMU, encoders) |
| `src/compiler/arena.ts` | default obstacle course, ramp/friction-patch helpers, friction presets, seeded RNG |
| `src/compiler/mjcf.ts` | `buildMjcf(robot, arena)` — canonical MuJoCo XML (shared by client worker & backend) |
| `src/compiler/urdf.ts` | `manifestToUrdf(robot)` — URDF export |
| `src/compiler/raycast.ts` | analytic raycasting (OBB, cylinder, ramp, ground patches) + ultrasonic cone + IR line sensors |
| `src/compiler/electrical-solver.ts` | real-time coupled solver: battery OCV(SoC)+Rint, regulator foldback, driver drop, back-EMF, stall current, 5V sag/brownout, cap smoothing |
| `fixtures/parity/` | shared TS ↔ Python parity fixtures (`npm run twin:parity` regenerates) |

## Physics conventions

- World: **X forward, Y left, Z up**, meters. Robot root origin is at the wheel axle midpoint.
- Mobile robots: freejoint chassis + 2 hinge wheel joints (axis `+Y`) + caster sphere (low friction, priority 3) + pan servo hinge (`+Z`) with the HC-SR04 welded to its child body.
- Robot geoms collide with the world (`contype=2, conaffinity=1`); robot self-collision is disabled.
- Floor/patch geoms carry `priority` so wheel contact friction is governed by the floor or friction patch (tile 0.70, carpet 0.95, gravel 0.45).
- Brownout: regulator output below `brownoutV` (4.3 V on 5 V rails, 3.0 V on 3.3 V rails) is reported as a real fault; the MCU bridge resets firmware when it occurs.

## Commands

```bash
npx vitest run packages/digital-twin/src/compiler.test.ts
npm run twin:parity    # regenerate shared parity fixtures after compiler changes
npm run typecheck
```
