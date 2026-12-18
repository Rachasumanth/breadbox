"""TS ↔ Python parity tests locked against packages/digital-twin/fixtures/parity."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from rl_engine.electrical import ElectricalSolver
from rl_engine.raycast import arena_to_colliders, cast_ir_line, cast_ultrasonic, raycast_arena, surface_at

FIX = Path(__file__).resolve().parents[3] / "packages" / "digital-twin" / "fixtures" / "parity"


def _load(name: str):
    return json.loads((FIX / name).read_text())


def _close(a: float, b: float, tol: float = 2e-3) -> bool:
    return abs(a - b) <= tol * max(1.0, abs(a), abs(b))


def test_electrical_solver_parity():
    cases = _load("electrical-cases.json")["cases"]
    manifests = {name: _load(name) for name in {c["manifest"] for c in cases}}
    for case in cases:
        twin = manifests[case["manifest"]]
        solver = ElectricalSolver(twin, initial_soc=case["initialSoc"])
        out = solver.step(0.0, case["inputs"])
        for _ in range(case["steps"]):
            out = solver.step(case["dt"], case["inputs"])
        exp = case["expect"]
        name = case["name"]
        assert _close(out["batteryV"], exp["batteryV"]), f"{name} batteryV {out['batteryV']} vs {exp['batteryV']}"
        assert _close(out["batteryCurrentA"], exp["batteryCurrentA"]), f"{name} batteryA {out['batteryCurrentA']} vs {exp['batteryCurrentA']}"
        assert _close(out["soc"], exp["soc"], 1e-4), f"{name} soc {out['soc']} vs {exp['soc']}"
        assert _close(out["totalCurrentA"], exp["totalCurrentA"]), f"{name} totalA"
        assert out["brownout"] == exp["brownout"], f"{name} brownout {out['brownout']} vs {exp['brownout']}"
        for net, er in exp["rails"].items():
            r = out["rails"][net]
            assert _close(r["voltageV"], er["voltageV"]), f"{name} rail {net} V {r['voltageV']} vs {er['voltageV']}"
            assert _close(r["currentA"], er["currentA"]), f"{name} rail {net} A {r['currentA']} vs {er['currentA']}"
            assert r["brownout"] == er["brownout"], f"{name} rail {net} brownout"
        for mid, em in exp["motors"].items():
            m = out["motors"][mid]
            assert _close(m["currentA"], em["currentA"]), f"{name} motor {mid} A {m['currentA']} vs {em['currentA']}"
            assert _close(m["torqueNm"], em["torqueNm"]), f"{name} motor {mid} torque {m['torqueNm']} vs {em['torqueNm']}"
            assert _close(m["emfV"], em["emfV"]), f"{name} motor {mid} emf"
            assert _close(m["appliedV"], em["appliedV"]), f"{name} motor {mid} applied"
            assert m["stalled"] == em["stalled"], f"{name} motor {mid} stalled"
        for sid, es in exp["servos"].items():
            assert _close(out["servos"][sid]["currentA"], es["currentA"]), f"{name} servo {sid} A"
        for pid, ep in exp["pumps"].items():
            assert _close(out["pumps"][pid]["currentA"], ep["currentA"]), f"{name} pump {pid} A"
            assert out["pumps"][pid]["on"] == ep["on"]


def test_raycast_parity():
    data = _load("raycast-cases.json")
    arena = data["arena"]
    empty = data["emptyArena"]
    line = data["lineArena"]
    cols = arena_to_colliders(arena)
    for c in data["rays"]:
        h = raycast_arena(arena, c["origin"], c["dir"], c["maxDist"], colliders=cols)
        exp = c["expect"]
        assert h["hit"] == exp["hit"], f"{c['name']} hit"
        assert _close(h["distance"], exp["distance"]), f"{c['name']} dist {h['distance']} vs {exp['distance']}"
        assert h["colliderId"] == exp["colliderId"], f"{c['name']} collider {h['colliderId']} vs {exp['colliderId']}"
        assert h["surface"] == exp["surface"], f"{c['name']} surface"
        for i in range(3):
            assert _close(h["point"][i], exp["point"][i]), f"{c['name']} point[{i}]"
    for c in data["ultrasonic"]:
        a = empty if c["arena"] == "empty" else arena
        r = cast_ultrasonic(a, c["origin"], c["quat"], c["params"], rng=None, colliders=None if c["arena"] == "empty" else cols)
        exp = c["expect"]
        assert _close(r["distanceM"], exp["distanceM"]), f"{c['name']} dist {r['distanceM']} vs {exp['distanceM']}"
        assert _close(r["rawM"], exp["rawM"]), f"{c['name']} raw"
        assert r["hit"] == exp["hit"], f"{c['name']} hit"
        assert r["colliderId"] == exp["colliderId"], f"{c['name']} collider"
    for c in data["ir"]:
        r = cast_ir_line(line, c["origin"])
        exp = c["expect"]
        assert r["digital"] == exp["digital"], f"{c['name']} digital"
        assert _close(r["reflectance"], exp["reflectance"]), f"{c['name']} reflectance"
    for c in data["surfaces"]:
        s = surface_at(arena, c["x"], c["y"])
        exp = c["expect"]
        assert s["patch_id"] == exp["patchId"], f"{c['name']} patch"
        assert _close(s["friction"], exp["friction"]), f"{c['name']} friction"
        assert _close(s["reflectance"], exp["reflectance"]), f"{c['name']} reflectance"
