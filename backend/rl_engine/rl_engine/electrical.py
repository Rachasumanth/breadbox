"""Real-time electromechanical solver — Python mirror of
packages/digital-twin/src/compiler/electrical-solver.ts.

Locked against shared parity fixtures (packages/digital-twin/fixtures/parity/electrical-cases.json).
"""
from __future__ import annotations

from typing import Any

ITERATIONS = 24
RELAX = 0.25
MOTOR_SOURCE_FOLDBACK_OHM = 0.5


def clamp(n: float, lo: float, hi: float) -> float:
    return lo if n < lo else hi if n > hi else n


def ocv_at(curve: list[list[float]], soc: float) -> float:
    if not curve:
        return 0.0
    s = clamp(soc, 0.0, 1.0)
    if s <= curve[0][0]:
        return float(curve[0][1])
    for i in range(1, len(curve)):
        s1, v1 = curve[i]
        s0, v0 = curve[i - 1]
        if s <= s1:
            f = 0.0 if s1 == s0 else (s - s0) / (s1 - s0)
            return v0 + f * (v1 - v0)
    return float(curve[-1][1])


class ElectricalSolver:
    def __init__(self, twin: dict[str, Any], initial_soc: float | None = None, substep_s: float = 0.001):
        self.twin = twin
        self.iterations = ITERATIONS
        self.relax = RELAX
        self.el = twin["electrical"]
        self.robot = twin["robot"]
        self.substep_s = max(0.0002, substep_s)
        self.time_s = 0.0
        init_soc = self.el.get("initialBatterySoc", 0.85) if initial_soc is None else initial_soc
        self.soc: dict[str, float] = {}
        self.source_v: dict[str, float] = {}
        self.rail_v: dict[str, float] = {}
        self.source_by_plus_net: dict[str, dict[str, Any]] = {}
        self.reg_by_output_net: dict[str, str] = {}
        self.regulators = self.el.get("regulators", [])
        self.sources = self.el.get("sources", [])
        self.sources_by_id = {s["id"]: s for s in self.sources}
        self.regs_by_id = {r["id"]: r for r in self.regulators}
        for s in self.sources:
            self.soc[s["id"]] = clamp(init_soc, 0.0, 1.0)
            self.source_v[s["id"]] = ocv_at(s["ocvCurve"], self.soc[s["id"]])
            if s.get("plusNetId"):
                self.source_by_plus_net[s["plusNetId"]] = s
        for r in self.regulators:
            self.reg_by_output_net[r["outputNetId"]] = r["id"]
            self.rail_v[r["id"]] = float(r["outputV"])

        driver_drop = {d["id"]: float(d.get("dropV", 0.0)) for d in self.el.get("drivers", [])}
        self.motor_list = []
        for m in self.robot.get("motors", []):
            e = m["electrical"]
            drop = driver_drop.get(m.get("driverId") or "", 0.0) if m.get("driverId") else 0.0
            self.motor_list.append({
                "id": m["id"],
                "supplyNetId": m.get("supplyNetId"),
                "r": float(e["resistanceOhm"]),
                "kt": float(e["ktNmPerA"]),
                "stallA": float(e["stallCurrentA"]),
                "stallTorque": float(e["stallTorqueNm"]),
                "dropV": drop,
            })
        self.servo_list = []
        for s in self.robot.get("servos", []):
            e = s["electrical"]
            no_load = float(e["noLoadCurrentA"])
            stall = float(e["stallCurrentA"])
            self.servo_list.append({
                "id": s["id"],
                "supplyNetId": s.get("supplyNetId"),
                "noLoadA": no_load,
                "stallA": stall,
                "movingMaxA": max(no_load, min(stall, 0.3)),
            })
        self.static_loads = [
            (l.get("netId") or "", float(l["currentA"]))
            for l in self.el.get("loads", [])
            if float(l.get("currentA", 0.0)) > 0
        ]
        self.relay_list = [
            {"id": r["id"], "coilNetId": r.get("coilNetId"), "coilCurrentA": float(r.get("coilCurrentA", 0.0))}
            for r in self.el.get("relays", [])
        ]
        self.pump_list = [
            {"id": p["id"], "supplyNetId": p.get("supplyNetId"), "runningA": float(p.get("runningA", 0.0))}
            for p in self.el.get("pumps", [])
        ]
        self.last: dict[str, Any] | None = None

    def reset(self, initial_soc: float | None = None) -> None:
        s0 = clamp(self.el.get("initialBatterySoc", 0.85) if initial_soc is None else initial_soc, 0.0, 1.0)
        self.time_s = 0.0
        for s in self.sources:
            self.soc[s["id"]] = s0
            self.source_v[s["id"]] = ocv_at(s["ocvCurve"], s0)
        for r in self.regulators:
            self.rail_v[r["id"]] = float(r["outputV"])
        self.last = None

    def set_soc(self, soc: float) -> None:
        s0 = clamp(soc, 0.0, 1.0)
        for s in self.sources:
            self.soc[s["id"]] = s0
            self.source_v[s["id"]] = ocv_at(s["ocvCurve"], s0)

    def _net_voltage(self, net_id: str | None, source_v: dict[str, float], reg_v: dict[str, float]) -> float:
        if not net_id:
            return 0.0
        src = self.source_by_plus_net.get(net_id)
        if src is not None:
            return source_v.get(src["id"], 0.0)
        reg_id = self.reg_by_output_net.get(net_id)
        if reg_id is not None:
            return reg_v.get(reg_id, 0.0)
        return 0.0

    def _compute_motors(self, inputs: dict[str, Any], source_v: dict[str, float], reg_v: dict[str, float]) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        motors_in = inputs.get("motors") or {}
        wheels_in = inputs.get("wheels") or {}
        for m in self.motor_list:
            cmd = motors_in.get(m["id"])
            duty = clamp(float(cmd.get("duty", 0.0)) if cmd else 0.0, -1.0, 1.0)
            brake = bool(cmd.get("brake", cmd.get("brake", False))) if cmd else False
            omega = float(wheels_in.get(m["id"], 0.0))
            v_sup = self._net_voltage(m["supplyNetId"], source_v, reg_v)
            emf = m["kt"] * omega
            applied = 0.0
            current = 0.0
            if abs(duty) > 1e-9:
                applied = duty * max(0.0, v_sup - m["dropV"])
                current = (applied - emf) / m["r"]
            elif brake:
                applied = 0.0
                current = -emf / m["r"]
            torque = clamp(m["kt"] * current, -m["stallTorque"], m["stallTorque"])
            stalled = abs(duty) > 0.15 and abs(omega) < 2.0 and abs(current) > 0.6 * m["stallA"]
            out[m["id"]] = {
                "currentA": current,
                "torqueNm": torque,
                "emfV": emf,
                "appliedV": applied,
                "duty": duty,
                "stalled": stalled,
                "supplyNetId": m["supplyNetId"],
            }
        return out

    def _substep(self, h: float, inputs: dict[str, Any]) -> dict[str, Any]:
        el = self.el
        source_v = dict(self.source_v)
        reg_v = {r["id"]: self.rail_v[r["id"]] for r in self.regulators}
        net_current: dict[str, float] = {}
        motors: dict[str, dict[str, Any]] = {}
        servo_currents: dict[str, dict[str, float]] = {}
        pump_currents: dict[str, dict[str, Any]] = {}
        source_currents: dict[str, float] = {}
        reg_loads: dict[str, float] = {}
        reg_inputs: dict[str, float] = {}
        relays_in = inputs.get("relays") or {}
        pumps_in = inputs.get("pumps") or {}
        servos_in = inputs.get("servos") or {}

        for _iter in range(self.iterations):
            net_current = {}
            for net_id, current in self.static_loads:
                if net_id:
                    net_current[net_id] = net_current.get(net_id, 0.0) + current
            for r in self.relay_list:
                if r["coilNetId"] and relays_in.get(r["id"]):
                    net_current[r["coilNetId"]] = net_current.get(r["coilNetId"], 0.0) + r["coilCurrentA"]
            pump_currents = {}
            for p in self.pump_list:
                on = bool(pumps_in.get(p["id"]))
                a = p["runningA"] if on else 0.0
                pump_currents[p["id"]] = {"currentA": a, "on": on}
                if p["supplyNetId"] and a > 0:
                    net_current[p["supplyNetId"]] = net_current.get(p["supplyNetId"], 0.0) + a
            servo_currents = {}
            for s in self.servo_list:
                cmd = servos_in.get(s["id"])
                target = float(cmd.get("targetDeg", 90.0)) if cmd else 90.0
                actual = float(cmd.get("actualDeg", 90.0)) if cmd else 90.0
                err = abs(target - actual)
                a = s["noLoadA"]
                if cmd is not None:
                    if cmd.get("stalled"):
                        a = s["stallA"]
                    else:
                        a = s["noLoadA"] + (s["movingMaxA"] - s["noLoadA"]) * min(1.0, err / 30.0)
                servo_currents[s["id"]] = {"currentA": a, "targetDeg": target, "actualDeg": actual}
                if s["supplyNetId"] and a > 0:
                    net_current[s["supplyNetId"]] = net_current.get(s["supplyNetId"], 0.0) + a
            motors = self._compute_motors(inputs, source_v, reg_v)
            for mid, m in motors.items():
                if m["supplyNetId"] and m["currentA"] != 0.0:
                    net_current[m["supplyNetId"]] = net_current.get(m["supplyNetId"], 0.0) + m["currentA"]

            reg_loads = {}
            reg_inputs = {}
            for r in self.regulators:
                load_a = net_current.get(r["outputNetId"], 0.0)
                reg_loads[r["id"]] = load_a
                if r.get("inputSourceId"):
                    in_v = source_v.get(r["inputSourceId"], 0.0)
                elif r.get("inputNetId"):
                    in_v = self._net_voltage(r["inputNetId"], source_v, reg_v)
                else:
                    in_v = 0.0
                input_a = load_a
                if r["kind"] == "buck" and r.get("inputSourceId"):
                    input_a = (load_a * float(r["outputV"])) / (max(in_v, 0.5) * float(r.get("efficiency", 1.0))) if load_a > 0 else 0.0
                reg_inputs[r["id"]] = input_a

            source_currents = {}
            for s in self.sources:
                i = net_current.get(s["plusNetId"], 0.0) if s.get("plusNetId") else 0.0
                for r in self.regulators:
                    fed = r.get("inputSourceId") == s["id"] or (
                        r.get("inputNetId") is not None and r.get("inputNetId") == s.get("plusNetId") and not r.get("inputSourceId")
                    )
                    if fed:
                        i += reg_inputs.get(r["id"], 0.0)
                source_currents[s["id"]] = i
                ocv = ocv_at(s["ocvCurve"], self.soc.get(s["id"], 0.0))
                over = max(0.0, i - float(s["maxDischargeA"]))
                v_target = max(0.0, ocv - i * float(s["rintOhm"]) - over * MOTOR_SOURCE_FOLDBACK_OHM)
                source_v[s["id"]] = source_v[s["id"]] + self.relax * (v_target - source_v[s["id"]])

            max_delta = 0.0
            for r in self.regulators:
                load_a = reg_loads.get(r["id"], 0.0)
                if r.get("inputSourceId"):
                    in_v = source_v.get(r["inputSourceId"], 0.0)
                elif r.get("inputNetId"):
                    in_v = self._net_voltage(r["inputNetId"], source_v, reg_v)
                else:
                    in_v = 0.0
                v_no_load = float(r["outputV"]) if r["kind"] == "usb" else max(0.0, min(float(r["outputV"]), in_v - float(r.get("dropoutV", 0.0))))
                excess = max(0.0, load_a - float(r["maxCurrentA"]))
                v_target = max(0.0, v_no_load - load_a * float(r.get("rintOhm", 0.0)) - excess * float(r.get("foldbackOhm", 0.0)))
                delta = v_target - reg_v[r["id"]]
                max_delta = max(max_delta, abs(delta))
                reg_v[r["id"]] = reg_v[r["id"]] + self.relax * delta
            if _iter > 2 and max_delta < 1e-5:
                break

        for r in self.regulators:
            cap = float(r.get("capacitanceF", 0.0))
            if cap > 0:
                r_eff = float(r.get("rintOhm", 0.0)) + 0.5 * float(r.get("foldbackOhm", 0.0))
                tau = max(1e-5, r_eff * cap)
                alpha = 1.0 - __import__("math").exp(-h / tau)
                self.rail_v[r["id"]] = self.rail_v[r["id"]] + alpha * (reg_v[r["id"]] - self.rail_v[r["id"]])
            else:
                self.rail_v[r["id"]] = reg_v[r["id"]]
        self.source_v = source_v
        for s in self.sources:
            cap_mah = float(s.get("capacityMah", 0.0))
            if cap_mah > 0:
                capacity_as = (cap_mah / 1000.0) * 3600.0
                nxt = self.soc.get(s["id"], 0.0) - (source_currents.get(s["id"], 0.0) * h) / capacity_as
                self.soc[s["id"]] = clamp(nxt, 0.0, 1.0)
        self.time_s += h
        return {
            "netCurrent": net_current,
            "motors": motors,
            "servoCurrents": servo_currents,
            "pumpCurrents": pump_currents,
            "sourceCurrents": source_currents,
            "regLoads": reg_loads,
            "regInputs": reg_inputs,
        }

    def _output(self, inputs: dict[str, Any], res: dict[str, Any] | None) -> dict[str, Any]:
        el = self.el
        motors = res["motors"] if res else self._compute_motors(inputs, self.source_v, self.rail_v)
        source_currents = res["sourceCurrents"] if res else {}
        reg_loads = res["regLoads"] if res else {}
        servo_currents = res["servoCurrents"] if res else {}
        pump_currents = res["pumpCurrents"] if res else {}
        sources = {}
        for s in self.sources:
            sources[s["id"]] = {
                "voltageV": self.source_v.get(s["id"], 0.0),
                "currentA": source_currents.get(s["id"], 0.0),
                "soc": self.soc.get(s["id"], 0.0),
                "ocvV": ocv_at(s["ocvCurve"], self.soc.get(s["id"], 0.0)),
            }
        primary = next((s for s in self.sources if float(s.get("capacityMah", 0.0)) > 0), self.sources[0] if self.sources else None)
        rails: dict[str, Any] = {}
        nets: dict[str, Any] = {}
        for s in self.sources:
            if s.get("plusNetId"):
                nets[s["plusNetId"]] = {"voltageV": self.source_v.get(s["id"], 0.0), "currentA": source_currents.get(s["id"], 0.0)}
        brownout_nets: list[str] = []
        for r in self.regulators:
            v = self.rail_v.get(r["id"], 0.0)
            brownout = v < float(r["brownoutV"])
            if brownout:
                brownout_nets.append(r["outputNetId"])
            rails[r["outputNetId"]] = {
                "regulatorId": r["id"],
                "voltageV": v,
                "currentA": reg_loads.get(r["id"], 0.0),
                "maxCurrentA": float(r["maxCurrentA"]),
                "brownoutV": float(r["brownoutV"]),
                "brownout": brownout,
            }
            nets[r["outputNetId"]] = {"voltageV": v, "currentA": reg_loads.get(r["id"], 0.0)}
        out = {
            "timeS": self.time_s,
            "batteryV": self.source_v.get(primary["id"], 0.0) if primary else 0.0,
            "batteryCurrentA": source_currents.get(primary["id"], 0.0) if primary else 0.0,
            "batterySourceId": primary["id"] if primary else None,
            "soc": self.soc.get(primary["id"], 0.0) if primary else 0.0,
            "sources": sources,
            "rails": rails,
            "nets": nets,
            "motors": motors,
            "servos": servo_currents,
            "pumps": pump_currents,
            "totalCurrentA": sum(max(0.0, v) for v in source_currents.values()),
            "brownout": len(brownout_nets) > 0,
            "brownoutNets": brownout_nets,
        }
        self.last = out
        return out

    def step(self, dt: float, inputs: dict[str, Any] | None = None) -> dict[str, Any]:
        inputs = inputs or {}
        remaining = max(0.0, dt)
        if remaining == 0.0:
            return self._output(inputs, None)
        last_res = None
        while remaining > 1e-12:
            h = min(remaining, self.substep_s)
            last_res = self._substep(h, inputs)
            remaining -= h
        return self._output(inputs, last_res)


def steady_state(twin: dict[str, Any], inputs: dict[str, Any] | None = None, seconds: float = 0.25, dt: float = 1 / 240,
                 initial_soc: float | None = None) -> dict[str, Any]:
    solver = ElectricalSolver(twin, initial_soc=initial_soc)
    steps = max(1, int(round(seconds / dt)))
    out = solver.step(0.0, inputs)
    for _ in range(steps):
        out = solver.step(dt, inputs)
    return out
