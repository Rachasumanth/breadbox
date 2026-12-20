#!/usr/bin/env python3
"""
Breadbox T3 coupled co-simulation worker.

1) Electrical transient: builds a SPICE netlist (battery + internal resistance + driver drop +
   motor R/L/back-EMF branches + optional bulk capacitor + base load), runs ngspice in batch mode,
   and parses the transient waveform (pre-stall vs post-stall current / battery sag).
2) Mechanical: builds an articulated 2-wheel rover MJCF model and simulates it in MuJoCo with
   wheel torque driven by the ngspice motor-current waveform (torque = kt * I(t)).

Reads a JSON request on stdin, prints JSON on stdout.
"""
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile

NGSPICE_CANDIDATES = [
    os.environ.get("BREADBOX_NGSPICE_BIN"),
    os.path.expanduser("~/.local/opt/ngspice/bin/ngspice"),
    shutil.which("ngspice"),
]
MIN_DURATION_S = 0.001
MAX_DURATION_S = 30.0
MAX_MOTORS = 8


def bounded_duration(value):
    """Keep transient and mechanical workloads finite and within their CPU budget."""
    try:
        duration = float(value)
    except (TypeError, ValueError):
        return 1.0
    if not math.isfinite(duration):
        return 1.0
    return min(MAX_DURATION_S, max(MIN_DURATION_S, duration))


def bounded_motors(req):
    motors = req.get("motors", [])
    if not isinstance(motors, list):
        motors = []
    motors = motors[:MAX_MOTORS]
    if not motors:
        motors = [{"id": "motor", "resistanceOhm": 7.5, "inductanceH": 0.001, "nominalV": 6.0}]
    return motors


def find_ngspice():
    for c in NGSPICE_CANDIDATES:
        if c and os.path.exists(c) and os.access(c, os.X_OK):
            return c
    return None


def diag(code, severity, title, message, why=None, data=None):
    d = {"code": code, "severity": severity, "title": title, "message": message}
    if why:
        d["why"] = why
    if data:
        d["data"] = data
    return d


def run_ngspice(req):
    ngspice = find_ngspice()
    if not ngspice:
        return None, [diag("NGSPICE_UNAVAILABLE", "error", "ngspice not installed", "Could not find an ngspice binary (set BREADBOX_NGSPICE_BIN).")]

    battery = req.get("battery", {})
    voc = float(battery.get("vocV", 8.4))
    rint = float(battery.get("rintOhm", 0.15))
    motors = bounded_motors(req)
    driver_drop = float(req.get("driverDropV", 0.0))
    base_a = max(0.0, float(req.get("baseLoadA", 0.05)))
    cap_uf = float(req.get("capacitorUf", 0.0))
    duration = bounded_duration(req.get("durationS", 1.0))
    stall_at = float(req.get("stallAtS", duration * 0.5))
    if not math.isfinite(stall_at):
        stall_at = duration * 0.5
    stall_at = min(duration, max(0.0, stall_at))
    drive_v = float(req.get("driveVoltageV", 4.0))
    r_base = voc / base_a if base_a > 1e-6 else 1e9

    lines = ["* Breadbox T3 electrical transient (ngspice)", "Vbat 1 0 %g" % voc, "Vmeas 1 10 0", "Rint 10 2 %g" % rint]
    if driver_drop > 0:
        lines.append("Vdrv 2 3 %g" % driver_drop)
        motor_node = 3
    else:
        motor_node = 2
    lines.append("Rbase 2 0 %g" % r_base)
    if cap_uf > 0:
        lines.append("Cbulk 2 0 %gu" % cap_uf)

    for i, m in enumerate(motors):
        r = float(m.get("resistanceOhm", 7.5))
        l = float(m.get("inductanceH", 0.001))
        a, b, c = f"m{i}a", f"m{i}b", f"m{i}c"
        lines.append(f"Rm{i} {motor_node} {a} {r}")
        lines.append(f"Lm{i} {a} {b} {l}")
        # Back-EMF collapses from drive_v to 0 at the stall instant (wheel blocked -> omega -> 0)
        lines.append(f"Vbm{i} {b} 0 PWL(0 {drive_v} {max(0.0, stall_at - 0.01)} {drive_v} {stall_at} 0 {duration} 0)")

    out_file = None
    with tempfile.TemporaryDirectory() as tmp:
        out_file = os.path.join(tmp, "wave.txt")
        lines.append(".control")
        lines.append("set wr_singlescale")
        lines.append("set wr_vecnames")
        lines.append(f"tran 1m {duration}")
        lines.append(f"wrdata {out_file} v(2) v({motor_node}) i(Vmeas)")
        lines.append(".endc")
        lines.append(".end")
        cir_path = os.path.join(tmp, "circuit.cir")
        with open(cir_path, "w", encoding="utf-8") as circuit:
            circuit.write("\n".join(lines) + "\n")
        res = subprocess.run([ngspice, "-b", cir_path], capture_output=True, text=True, timeout=60)
        if res.returncode != 0 or not os.path.exists(out_file):
            return None, [diag("NGSPICE_FAILED", "error", "ngspice transient failed", (res.stderr or res.stdout)[-400:])]
        rows = []
        with open(out_file, encoding="utf-8") as waveform:
            for line in waveform:
                parts = line.split()
                if len(parts) >= 4:
                    try:
                        rows.append([float(x) for x in parts[:4]])
                    except ValueError:
                        pass
    if not rows:
        return None, [diag("NGSPICE_FAILED", "error", "ngspice produced no waveform", "Empty wrdata output")]

    def window_avg(t0, t1):
        sel = [r for r in rows if t0 <= r[0] <= t1]
        if not sel:
            sel = [min(rows, key=lambda r: abs(r[0] - (t0 + t1) / 2))]
        n = len(sel)
        return {
            "batteryV": sum(r[1] for r in sel) / n,
            "motorV": sum(r[2] for r in sel) / n,
            "currentA": sum(abs(r[3]) for r in sel) / n,
        }

    pre = window_avg(0.15 * duration, max(0.16 * duration, stall_at - 0.05))
    post = window_avg(min(duration - 0.05, stall_at + 0.1), duration)
    times = [r[0] for r in rows]
    battery_v = [r[1] for r in rows]
    current_a = [abs(r[3]) for r in rows]
    diagnostics = []
    sag = voc - post["batteryV"]
    if sag > 0.5:
        diagnostics.append(
            diag(
                "NGSPICE_BATTERY_SAG",
                "warning",
                f"Battery sags {sag:.2f} V under motor stall (ngspice transient)",
                f"ngspice: battery terminal falls from {pre['batteryV']:.2f} V to {post['batteryV']:.2f} V while stall current rises from {pre['currentA']:.2f} A to {post['currentA']:.2f} A.",
                "Motor stall current flowing through the battery internal resistance causes the terminal voltage to collapse.",
                {"sagV": round(sag, 3), "preCurrentA": round(pre["currentA"], 3), "postCurrentA": round(post["currentA"], 3)},
            )
        )
    return {
        "engine": "ngspice",
        "vocV": voc,
        "rintOhm": rint,
        "durationS": duration,
        "stallAtS": stall_at,
        "preStall": {k: round(v, 4) for k, v in pre.items()},
        "postStall": {k: round(v, 4) for k, v in post.items()},
        "batterySagV": round(sag, 4),
        "minBatteryV": round(min(battery_v), 4),
        "maxCurrentA": round(max(current_a), 4),
        "waveform": {
            "t": [round(x, 4) for x in times[:: max(1, len(times) // 20)]],
            "batteryV": [round(x, 4) for x in battery_v[:: max(1, len(battery_v) // 20)]],
            "currentA": [round(x, 4) for x in current_a[:: max(1, len(current_a) // 20)]],
        },
        "_rows": rows,
    }, diagnostics


def run_mujoco(req, ng_rows):
    try:
        import mujoco
        import numpy as np
    except Exception as e:  # noqa: BLE001
        return None, [diag("MUJOCO_UNAVAILABLE", "error", "MuJoCo not installed", f"pip install mujoco failed or missing: {e}")]

    mech = req.get("mechanical", {})
    duration = bounded_duration(mech.get("durationS", req.get("durationS", 1.0)))
    kt = float(mech.get("wheelTorquePerAmp", 0.095))
    wheel_r = float(mech.get("wheelRadiusM", 0.0325))
    mass = float(mech.get("massKg", 0.35))
    n_motors = len(bounded_motors(req))
    base_a = max(0.0, float(req.get("baseLoadA", 0.05)))
    stalled_after = mech.get("blockAfterS", None)

    # Build an articulated two-wheel rover MJCF model
    xml = f"""
<mujoco model="breadbox_rover">
  <option timestep="0.002" gravity="0 0 -9.81" integrator="RK4"/>
  <worldbody>
    <geom name="floor" type="plane" size="20 20 0.1" friction="1.0 0.005 0.0001" rgba="0.2 0.25 0.3 1"/>
    <body name="chassis" pos="0 0 {wheel_r + 0.03}">
      <freejoint/>
      <geom name="body" type="box" size="0.09 0.06 0.02" mass="{mass}" friction="0.6 0.005 0.0001" rgba="0.1 0.5 0.6 1"/>
      <body name="wheel_left" pos="0 0.075 0">
        <joint name="left_axle" type="hinge" axis="0 1 0" damping="0.001" frictionloss="0.002"/>
        <geom name="wheel_left_geom" type="cylinder" size="{wheel_r} 0.01" quat="0.7071068 0.7071068 0 0" friction="1.2 0.005 0.0001" rgba="0.85 0.7 0.1 1"/>
      </body>
      <body name="wheel_right" pos="0 -0.075 0">
        <joint name="right_axle" type="hinge" axis="0 1 0" damping="0.001" frictionloss="0.002"/>
        <geom name="wheel_right_geom" type="cylinder" size="{wheel_r} 0.01" quat="0.7071068 0.7071068 0 0" friction="1.2 0.005 0.0001" rgba="0.85 0.7 0.1 1"/>
      </body>
      <body name="caster" pos="-0.07 0 -0.02">
        <geom name="caster_geom" type="sphere" size="0.012" mass="0.02" friction="0.05 0.005 0.0001" rgba="0.5 0.5 0.5 1"/>
      </body>
    </body>
  </worldbody>
  <actuator>
    <motor name="left_motor" joint="left_axle" gear="1" ctrllimited="true" ctrlrange="-2 2"/>
    <motor name="right_motor" joint="right_axle" gear="1" ctrllimited="true" ctrlrange="-2 2"/>
  </actuator>
</mujoco>
"""
    model = mujoco.MjModel.from_xml_string(xml)
    data = mujoco.MjData(model)
    # settle on the floor briefly with zero torque
    for _ in range(100):
        mujoco.mj_step(model, data)

    # Motor current waveform from ngspice (minus base load, split across motors)
    times = [r[0] for r in ng_rows] if ng_rows else [0.0, duration]
    currents = [max(0.0, abs(r[3]) - base_a) / n_motors for r in ng_rows] if ng_rows else [0.6] * 2

    def current_at(t):
        if not times:
            return 0.6
        if t <= times[0]:
            return currents[0]
        for i in range(1, len(times)):
            if t <= times[i]:
                f = (t - times[i - 1]) / max(1e-9, times[i] - times[i - 1])
                return currents[i - 1] + f * (currents[i] - currents[i - 1])
        return currents[-1]

    start_x = float(data.qpos[0])
    samples = []
    steps = int(duration / model.opt.timestep)
    for k in range(steps):
        t = k * model.opt.timestep
        blocked = stalled_after is not None and t >= float(stalled_after)
        torque = 0.0 if blocked else kt * current_at(t)
        data.ctrl[0] = torque
        data.ctrl[1] = torque
        mujoco.mj_step(model, data)
        if k % max(1, steps // 10) == 0:
            samples.append({"t": round(t, 3), "x": round(float(data.qpos[0]) - start_x, 4), "wheelSpeed": round(float(data.qvel[6]), 3)})
    # qvel layout for freejoint: 0..2 linear, 3..5 angular, 6..7 hinge joints
    left_speed = float(data.qvel[6])
    right_speed = float(data.qvel[7])
    distance = float(data.qpos[0]) - start_x
    return {
        "engine": "mujoco",
        "model": "two-wheel articulated rover (free chassis + 2 hinge wheel joints + caster)",
        "durationS": duration,
        "wheelTorquePerAmp": kt,
        "distanceM": round(distance, 4),
        "finalWheelSpeedRadS": round((left_speed + right_speed) / 2, 3),
        "samples": samples,
    }, []


def main():
    try:
        req = json.loads(sys.stdin.read())
        electrical, diags = run_ngspice(req)
        diagnostics = list(diags)
        rows = electrical.pop("_rows", []) if electrical else []
        mechanical = None
        if electrical and req.get("mechanical", {}).get("enabled", True):
            mechanical, mdiags = run_mujoco(req, rows)
            diagnostics.extend(mdiags)
        ok = electrical is not None
        print(json.dumps({"ok": ok, "electrical": electrical, "mechanical": mechanical, "diagnostics": diagnostics}))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}", "diagnostics": []}))


if __name__ == "__main__":
    main()
