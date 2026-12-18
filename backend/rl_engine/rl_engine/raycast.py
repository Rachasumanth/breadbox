"""Analytic raycasting mirror of packages/digital-twin/src/compiler/raycast.ts.

Locked against the shared TS parity fixtures (packages/digital-twin/fixtures/parity).
World frame: X forward, Y left, Z up; meters.
"""
from __future__ import annotations

import math
import random
from typing import Any, Sequence

Vec3 = Sequence[float]
Quat = Sequence[float]  # w, x, y, z


def quat_conj(q: Quat) -> tuple[float, float, float, float]:
    return (q[0], -q[1], -q[2], -q[3])


def quat_mul(a: Quat, b: Quat) -> tuple[float, float, float, float]:
    aw, ax, ay, az = a
    bw, bx, by, bz = b
    return (
        aw * bw - ax * bx - ay * by - az * bz,
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
    )


def quat_rotate(q: Quat, v: Vec3) -> tuple[float, float, float]:
    w, x, y, z = q
    vx, vy, vz = v
    tx = 2.0 * (y * vz - z * vy)
    ty = 2.0 * (z * vx - x * vz)
    tz = 2.0 * (x * vy - y * vx)
    return (
        vx + w * tx + (y * tz - z * ty),
        vy + w * ty + (z * tx - x * tz),
        vz + w * tz + (x * ty - y * tx),
    )


def quat_from_yaw(yaw: float) -> tuple[float, float, float, float]:
    return (math.cos(yaw / 2.0), 0.0, 0.0, math.sin(yaw / 2.0))


def normalize3(v: Vec3) -> tuple[float, float, float]:
    n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) or 1.0
    return (v[0] / n, v[1] / n, v[2] / n)


def obstacle_quat(yaw: float, tilt: float) -> tuple[float, float, float, float]:
    cz = math.cos(yaw / 2.0)
    sz = math.sin(yaw / 2.0)
    cy = math.cos(-tilt / 2.0)
    sy = math.sin(-tilt / 2.0)
    return (cz * cy, -sz * sy, cz * sy, sz * cy)


class Collider:
    __slots__ = ("id", "kind", "center", "half", "radius", "half_height", "quat", "friction", "reflectance", "yaw")

    def __init__(self, cid: str, kind: str, center: Vec3, quat: Quat, friction: float, reflectance: float, yaw: float,
                 half: Vec3 | None = None, radius: float = 0.0, half_height: float = 0.0):
        self.id = cid
        self.kind = kind
        self.center = (float(center[0]), float(center[1]), float(center[2]))
        self.quat = quat
        self.friction = float(friction)
        self.reflectance = float(reflectance)
        self.yaw = float(yaw)
        self.half = half
        self.radius = float(radius)
        self.half_height = float(half_height)


def arena_to_colliders(arena: dict[str, Any]) -> list[Collider]:
    out: list[Collider] = []
    ground_friction = float(arena["ground"]["friction"])
    for o in arena.get("obstacles", []):
        friction = float(o["friction"]) if o.get("friction") is not None else ground_friction
        reflectance = float(o.get("reflectance", 0.5))
        size = o["size"]
        yaw = float(o.get("yaw", 0.0))
        if o["kind"] == "cylinder":
            out.append(Collider(o["id"], "cylinder", o["position"], quat_from_yaw(yaw), friction, reflectance, yaw,
                                radius=max(size[0], size[1]) / 2.0, half_height=size[2] / 2.0))
        else:
            out.append(Collider(o["id"], "box", o["position"], obstacle_quat(yaw, float(o.get("tilt", 0.0))), friction, reflectance, yaw,
                                half=(size[0] / 2.0, size[1] / 2.0, size[2] / 2.0)))
    return out


def _ray_box(origin: Vec3, d: Vec3, c: Collider, max_dist: float):
    inv = quat_conj(c.quat)
    rel = (origin[0] - c.center[0], origin[1] - c.center[1], origin[2] - c.center[2])
    o = quat_rotate(inv, rel)
    dl = quat_rotate(inv, d)
    tmin = -1e30
    tmax = 1e30
    axis = -1
    sign = 0
    half = c.half
    for i in range(3):
        oi = o[i]
        di = dl[i]
        hi = half[i]
        if abs(di) < 1e-9:
            if oi < -hi or oi > hi:
                return None
            continue
        t1 = (-hi - oi) / di
        t2 = (hi - oi) / di
        s = -1
        if t1 > t2:
            t1, t2 = t2, t1
            s = 1
        if t1 > tmin:
            tmin = t1
            axis = i
            sign = s
        if t2 < tmax:
            tmax = t2
        if tmin > tmax:
            return None
    if axis < 0 or tmax < 0:
        return None
    t = tmin if tmin >= 0 else 0.0
    if t > max_dist:
        return None
    ln = [0.0, 0.0, 0.0]
    ln[axis] = float(sign)
    return t, quat_rotate(c.quat, ln)


def _ray_cylinder(origin: Vec3, d: Vec3, c: Collider, max_dist: float):
    inv = quat_conj(c.quat)
    rel = (origin[0] - c.center[0], origin[1] - c.center[1], origin[2] - c.center[2])
    o = quat_rotate(inv, rel)
    dl = quat_rotate(inv, d)
    best_t = 1e30
    best_n = None
    r = c.radius
    hh = c.half_height
    a = dl[0] * dl[0] + dl[1] * dl[1]
    b = 2.0 * (o[0] * dl[0] + o[1] * dl[1])
    cc = o[0] * o[0] + o[1] * o[1] - r * r
    if a > 1e-12:
        disc = b * b - 4.0 * a * cc
        if disc >= 0:
            sq = math.sqrt(disc)
            for t in ((-b - sq) / (2.0 * a), (-b + sq) / (2.0 * a)):
                if t < 0 or t > max_dist:
                    continue
                z = o[2] + t * dl[2]
                if -hh <= z <= hh:
                    nx = (o[0] + t * dl[0]) / r
                    ny = (o[1] + t * dl[1]) / r
                    n = normalize3((nx, ny, 0.0))
                    if t < best_t:
                        best_t = t
                        best_n = quat_rotate(c.quat, n)
                    break
    if abs(dl[2]) > 1e-9:
        for zc in (hh, -hh):
            t = (zc - o[2]) / dl[2]
            if t < 0 or t > max_dist:
                continue
            x = o[0] + t * dl[0]
            y = o[1] + t * dl[1]
            if x * x + y * y <= r * r and t < best_t:
                best_t = t
                best_n = quat_rotate(c.quat, (0.0, 0.0, 1.0 if zc > 0 else -1.0))
    if best_n is None:
        return None
    return best_t, best_n


def surface_at(arena: dict[str, Any], x: float, y: float) -> dict[str, Any]:
    patches = arena.get("patches", [])
    for p in reversed(patches):
        dx = x - p["position"][0]
        dy = y - p["position"][1]
        yaw = float(p.get("yaw", 0.0))
        c = math.cos(-yaw)
        s = math.sin(-yaw)
        lx = dx * c - dy * s
        ly = dx * s + dy * c
        if abs(lx) <= p["size"][0] / 2.0 and abs(ly) <= p["size"][1] / 2.0:
            res = {"friction": float(p["friction"]), "reflectance": float(p["reflectance"]), "patch_id": p["id"]}
            if p.get("label"):
                res["label"] = p["label"]
            return res
    g = arena["ground"]
    return {"friction": float(g["friction"]), "reflectance": float(g["reflectance"]), "patch_id": None}


def raycast_arena(arena: dict[str, Any], origin: Vec3, direction: Vec3, max_dist: float = 10.0,
                  include_ground: bool = True, colliders: list[Collider] | None = None) -> dict[str, Any]:
    d = normalize3(direction)
    hit = False
    best_dist = float(max_dist)
    best_normal = (-d[0], -d[1], -d[2])
    best_id = None
    best_surface = "none"
    best_friction = None
    best_reflectance = None
    if include_ground and d[2] < -1e-9:
        t = -origin[2] / d[2]
        if 0.0 <= t <= max_dist:
            px = origin[0] + d[0] * t
            py = origin[1] + d[1] * t
            surf = surface_at(arena, px, py)
            hit = True
            best_dist = t
            best_normal = (0.0, 0.0, 1.0)
            best_id = surf["patch_id"]
            best_surface = "ground"
            best_friction = surf["friction"]
            best_reflectance = surf["reflectance"]
    lst = colliders if colliders is not None else arena_to_colliders(arena)
    for c in lst:
        lim = best_dist if hit else max_dist
        res = _ray_box(origin, d, c, lim) if c.kind == "box" else _ray_cylinder(origin, d, c, lim)
        if res is not None:
            t, normal = res
            if (not hit) or t < best_dist:
                hit = True
                best_dist = t
                best_normal = normal
                best_id = c.id
                best_surface = "obstacle"
                best_friction = c.friction
                best_reflectance = c.reflectance
    return {
        "hit": hit,
        "distance": best_dist,
        "point": (origin[0] + d[0] * best_dist, origin[1] + d[1] * best_dist, origin[2] + d[2] * best_dist),
        "normal": best_normal,
        "colliderId": best_id,
        "surface": best_surface,
        "friction": best_friction,
        "reflectance": best_reflectance,
    }


def gaussian(rng: random.Random) -> float:
    u1 = max(1e-12, rng.random())
    u2 = rng.random()
    return math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)


def ultrasonic_ray_dirs(fov_deg: float, ray_count: int) -> list[tuple[float, float, float]]:
    n = max(1, int(ray_count))
    if n == 1:
        return [(1.0, 0.0, 0.0)]
    half_h = math.radians(fov_deg / 2.0)
    half_v = half_h * 0.5
    cols = int(math.ceil(math.sqrt(n)))
    rows = int(math.ceil(n / cols))
    dirs: list[tuple[float, float, float]] = []
    for r in range(rows):
        for c in range(cols):
            if len(dirs) >= n:
                break
            fy = 0.0 if cols == 1 else (c / (cols - 1)) * 2.0 - 1.0
            fp = 0.0 if rows == 1 else (r / (rows - 1)) * 2.0 - 1.0
            yaw = fy * half_h
            pitch = fp * half_v
            dirs.append(normalize3((math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), math.sin(pitch))))
    return dirs


def cast_ultrasonic(arena: dict[str, Any], origin: Vec3, quat: Quat, params: dict[str, Any],
                    rng: random.Random | None = None, colliders: list[Collider] | None = None) -> dict[str, Any]:
    fov_deg = float(params.get("fovDeg", 15.0))
    ray_count = int(params.get("rayCount", 9))
    min_m = float(params.get("minM", 0.02))
    max_m = float(params.get("maxM", 4.0))
    noise = float(params.get("noiseSigmaM", 0.004))
    dirs = ultrasonic_ray_dirs(fov_deg, ray_count)
    lst = colliders if colliders is not None else arena_to_colliders(arena)
    min_d = max_m
    closest = None
    hit = False
    rays: list[float] = []
    for local in dirs:
        wd = quat_rotate(quat, local)
        h = raycast_arena(arena, origin, wd, max_m, include_ground=False, colliders=lst)
        d = max(min_m, min(max_m, h["distance"])) if h["hit"] else max_m
        rays.append(d)
        if h["hit"] and h["distance"] < min_d:
            min_d = h["distance"]
            closest = h["colliderId"]
            hit = True
    raw_m = max(min_m, min(max_m, min_d if hit else max_m))
    dist = raw_m
    if rng is not None and noise > 0:
        dist = raw_m + gaussian(rng) * noise
        dist = max(min_m, min(max_m, dist))
    return {"distanceM": dist, "rawM": raw_m, "hit": hit, "colliderId": closest, "rays": rays}


def cast_ir_line(arena: dict[str, Any], origin: Vec3, threshold: float = 0.5, digital_high_on_dark: bool = True) -> dict[str, Any]:
    surf = surface_at(arena, origin[0], origin[1])
    dark = surf["reflectance"] < threshold
    digital = (1 if dark else 0) if digital_high_on_dark else (0 if dark else 1)
    return {"reflectance": surf["reflectance"], "digital": digital, "patchId": surf["patch_id"], "label": surf.get("label")}
