#!/usr/bin/env python3
"""
Breadbox parametric CAD + DFM worker.

Reads a JSON request on stdin, generates a watertight 3D-printable part with build123d
(exact B-rep, STEP + STL), validates it with trimesh, and prints a JSON result on stdout.

Request:
{
  "kind": "plate" | "enclosure",
  "components": [{"id","name","bbox":[x,y,z],"position":[x,y,z],"category","frames":[{"id","position":[x,y,z]}]}],
  "options": {"thicknessMm":3,"marginMm":8,"wallMm":2.4,"clearanceMm":0.3,"holeDiameterMm":3.2}
}
"""
import base64
import json
import math
import os
import sys
import tempfile

from build123d import Box, Cylinder, Pos, Compound, export_stl, export_step  # type: ignore
import trimesh  # type: ignore

DEFAULTS = {
    "thicknessMm": 3.0,
    "marginMm": 8.0,
    "wallMm": 2.4,
    "clearanceMm": 0.3,
    "holeDiameterMm": 3.2,
}


def diag(code, severity, title, message, why=None, data=None):
    d = {"code": code, "severity": severity, "title": title, "message": message}
    if why:
        d["why"] = why
    if data:
        d["data"] = data
    return d


def footprint(components, margin):
    min_x = min(c["position"][0] - c["bbox"][0] / 2 for c in components)
    max_x = max(c["position"][0] + c["bbox"][0] / 2 for c in components)
    min_y = min(c["position"][1] - c["bbox"][1] / 2 for c in components)
    max_y = max(c["position"][1] + c["bbox"][1] / 2 for c in components)
    cx = (min_x + max_x) / 2
    cy = (min_y + max_y) / 2
    L = (max_x - min_x) + 2 * margin
    W = (max_y - min_y) + 2 * margin
    return cx, cy, L, W, min_x, max_x, min_y, max_y


def generate_plate(components, opts):
    t = float(opts["thicknessMm"])
    margin = float(opts["marginMm"])
    hole_d = float(opts["holeDiameterMm"])
    cx, cy, L, W, min_x, max_x, min_y, max_y = footprint(components, margin)
    plate = Pos(cx, cy, t / 2) * Box(L, W, t)
    holes = []
    skipped = []
    for c in components:
        for f in c.get("frames", []) or []:
            if f.get("type", "mount") != "mount":
                continue
            hx = c["position"][0] + f["position"][0]
            hy = c["position"][1] + f["position"][1]
            if not (min_x <= hx <= max_x and min_y <= hy <= max_y):
                skipped.append(f"{c['id']}.{f['id']}")
                continue
            hole = Pos(hx, hy, t / 2) * Cylinder(hole_d / 2, t + 2)
            plate = plate - hole
            holes.append({"componentId": c["id"], "frameId": f["id"], "x": round(hx, 2), "y": round(hy, 2)})
    # 4 corner M3 mounting holes
    inset = max(6.0, hole_d + 2.0)
    corners = [
        (cx - L / 2 + inset, cy - W / 2 + inset),
        (cx + L / 2 - inset, cy - W / 2 + inset),
        (cx + L / 2 - inset, cy + W / 2 - inset),
        (cx - L / 2 + inset, cy + W / 2 - inset),
    ]
    for (hx, hy) in corners:
        plate = plate - Pos(hx, hy, t / 2) * Cylinder(hole_d / 2, t + 2)
        holes.append({"componentId": "corner", "frameId": "corner", "x": round(hx, 2), "y": round(hy, 2)})
    shape = plate
    extra = {"holes": holes, "skippedHoles": skipped, "sizeMm": [round(L, 2), round(W, 2), round(t, 2)]}
    return shape, extra


def generate_enclosure(components, opts):
    wall = float(opts["wallMm"])
    margin = float(opts["marginMm"])
    clearance = float(opts["clearanceMm"])
    cx, cy, L, W, min_x, max_x, min_y, max_y = footprint(components, max(margin, 6.0))
    max_top = max(c["position"][2] + c["bbox"][2] for c in components)
    H = max_top + 6.0 + wall
    outer = Pos(cx, cy, H / 2) * Box(L, W, H)
    # Open-top cavity (extends 1 mm above the top for a clean cut)
    cav_h = H - wall + 1.0
    cavity = Pos(cx, cy, wall + cav_h / 2) * Box(L - 2 * wall, W - 2 * wall, cav_h)
    body = outer - cavity

    # USB / cable cutout on the wall closest to the board
    board = next((c for c in components if c.get("category") == "board"), None)
    cutouts = []
    if board is not None:
        bx = board["position"][0]
        bz = board["position"][2] + 3.5
        cutter = Pos(bx, min_y, bz) * Box(14.0, wall + 2.0, 6.0)
        body = body - cutter
        cutouts.append({"name": "usb", "x": round(bx, 2), "y": round(min_y, 2), "z": round(bz, 2)})

    # Screw bosses in the four corners + matching lid holes
    inset = max(wall + 4.0, 7.0)
    boss_h = max(2.0, H - wall - 1.0)
    boss_outer_r = 3.5
    boss_hole_r = 1.4
    lid_hole_r = 1.6
    boss_centers = [
        (cx - L / 2 + inset, cy - W / 2 + inset),
        (cx + L / 2 - inset, cy - W / 2 + inset),
        (cx + L / 2 - inset, cy + W / 2 - inset),
        (cx - L / 2 + inset, cy + W / 2 - inset),
    ]
    for (bx, by) in boss_centers:
        body = body + Pos(bx, by, wall + boss_h / 2) * Cylinder(boss_outer_r, boss_h)
        body = body - Pos(bx, by, wall + boss_h / 2 + 0.5) * Cylinder(boss_hole_r, boss_h + 2)
        body = body - Pos(bx, by, H / 2) * Cylinder(lid_hole_r, H + 2)

    # Lid printed separately (offset above the body so it stays a distinct solid)
    lid_z = H + 4.0 + wall / 2
    lid = Pos(cx, cy, lid_z) * Box(L, W, wall)
    for (bx, by) in boss_centers:
        lid = lid - Pos(bx, by, lid_z) * Cylinder(lid_hole_r, wall + 2)

    shape = Compound(children=[body, lid])
    inner = [round(L - 2 * wall, 2), round(W - 2 * wall, 2), round(H - wall, 2)]
    extra = {
        "sizeMm": [round(L, 2), round(W, 2), round(H, 2)],
        "innerMm": inner,
        "wallMm": wall,
        "clearanceMm": clearance,
        "bossCenters": [{"x": round(x, 2), "y": round(y, 2)} for x, y in boss_centers],
        "cutouts": cutouts,
        "requiredFootprintMm": [round(max_x - min_x, 2), round(max_y - min_y, 2), round(max_top, 2)],
    }
    return shape, extra


def dfm_check(stl_path, kind, opts, extra, components):
    diagnostics = []
    mesh = trimesh.load(stl_path, force="mesh")
    watertight = bool(mesh.is_watertight and mesh.is_winding_consistent)
    is_volume = bool(mesh.is_volume)
    bodies = mesh.split(only_watertight=False)
    # Overhang analysis per body (exclude faces resting on the build plate)
    total_area = 0.0
    overhang_area = 0.0
    cos45 = math.cos(math.radians(45))
    for body in bodies:
        min_z = float(body.vertices[:, 2].min())
        normals = body.face_normals
        areas = body.area_faces
        zs = body.vertices[body.faces][:, :, 2]
        on_bed = zs.max(axis=1) <= min_z + 0.25
        down = normals[:, 2] < -cos45
        mask = down & (~on_bed)
        total_area += float(areas.sum())
        overhang_area += float(areas[mask].sum())
    overhang_pct = (overhang_area / total_area * 100.0) if total_area > 0 else 0.0

    if not watertight:
        diagnostics.append(diag("DFM_NOT_WATERTIGHT", "error", "Mesh is not watertight",
                                "The generated mesh has open edges or inconsistent winding and cannot be sliced reliably.",
                                "A 3D printer needs a closed 2-manifold solid; gaps or flipped faces confuse the slicer."))
    if not is_volume:
        diagnostics.append(diag("DFM_NOT_VOLUME", "error", "Mesh is not a positive volume", "The mesh does not enclose a positive volume.", None))
    if overhang_pct > 5.0:
        diagnostics.append(diag("DFM_OVERHANG", "warning", f"{overhang_pct:.1f}% of the surface is unsupported overhang",
                                "Downward-facing surfaces steeper than 45° may need supports or a redesign.",
                                "FDM printers bridge short gaps but droop on long unsupported overhangs.", {"overhangPct": round(overhang_pct, 2)}))

    min_wall = float(opts["wallMm"]) if kind == "enclosure" else float(opts["thicknessMm"])
    if min_wall < 0.8:
        diagnostics.append(diag("DFM_WALL_THIN", "warning", f"Wall thickness {min_wall} mm is below 0.8 mm",
                                "Walls thinner than 0.8 mm are fragile and may not print reliably with a 0.4 mm nozzle.",
                                "Use multiples of ~0.45 mm extrusion width (0.9, 1.35, 1.8, 2.4 mm).", {"minWallMm": min_wall}))
    else:
        m45 = abs(min_wall / 0.45 - round(min_wall / 0.45))
        m40 = abs(min_wall / 0.4 - round(min_wall / 0.4))
        if min(m45, m40) > 0.12:
            diagnostics.append(diag("DFM_WALL_NOT_MULTIPLE", "info", f"Wall thickness {min_wall} mm is not a whole number of extrusion lines",
                                    "For best strength, pick 0.8, 1.2, 1.6, 2.0 or 2.4 mm walls (multiples of 0.4 mm nozzle width).", None))

    clearance = float(opts["clearanceMm"])
    if kind == "enclosure" and clearance < 0.2:
        diagnostics.append(diag("DFM_CLEARANCE_TIGHT", "warning", f"Clearance {clearance} mm is too tight",
                                "Sliding/assembly fits need at least 0.2–0.3 mm clearance.", None))

    if kind == "enclosure":
        inner = extra["innerMm"]
        req = extra["requiredFootprintMm"]
        if req[0] + 2 * clearance > inner[0] or req[1] + 2 * clearance > inner[1]:
            diagnostics.append(diag("DFM_INTERFERENCE", "error", "Components do not fit inside the enclosure",
                                    f"Components need {req[0]}×{req[1]} mm but the cavity is {inner[0]}×{inner[1]} mm.",
                                    "Increase the enclosure size or reduce margins."))
        if req[2] + 2.0 > inner[2]:
            diagnostics.append(diag("DFM_INTERFERENCE", "error", "Enclosure is too shallow",
                                    f"Tallest component reaches {req[2]} mm but the cavity is {inner[2]} mm high.", None))
    if kind == "plate":
        for s in extra.get("skippedHoles", []):
            diagnostics.append(diag("DFM_HOLE_SKIPPED", "info", f"Mounting hole {s} skipped",
                                    f"The mount frame of {s} lies outside the plate footprint.", None))

    return {
        "watertight": watertight,
        "isVolume": is_volume,
        "bodies": len(bodies),
        "triangles": int(len(mesh.faces)),
        "volumeMm3": round(float(mesh.volume), 1),
        "surfaceAreaMm2": round(float(mesh.area), 1),
        "overhangAreaPct": round(overhang_pct, 2),
        "minWallMm": min_wall,
        "bboxMm": [round(float(v), 2) for v in mesh.bounds[1] - mesh.bounds[0]],
    }, diagnostics


def main():
    try:
        req = json.loads(sys.stdin.read())
        kind = req.get("kind", "plate")
        components = req.get("components", [])
        if not components:
            print(json.dumps({"ok": False, "error": "No components in request"}))
            return
        opts = dict(DEFAULTS)
        opts.update(req.get("options") or {})
        if kind == "plate":
            shape, extra = generate_plate(components, opts)
        elif kind == "enclosure":
            shape, extra = generate_enclosure(components, opts)
        else:
            print(json.dumps({"ok": False, "error": f"Unknown kind {kind}"}))
            return

        with tempfile.TemporaryDirectory() as tmp:
            stl_path = os.path.join(tmp, "part.stl")
            step_path = os.path.join(tmp, "part.step")
            export_stl(shape, stl_path, tolerance=0.1, angular_tolerance=0.2)
            export_step(shape, step_path)
            dfm, diagnostics = dfm_check(stl_path, kind, opts, extra, components)
            stl_bytes = open(stl_path, "rb").read()
            step_bytes = open(step_path, "rb").read()
            print(json.dumps({
                "ok": True,
                "kind": kind,
                "stlBase64": base64.b64encode(stl_bytes).decode(),
                "stepBase64": base64.b64encode(step_bytes).decode(),
                "dfm": dfm,
                "extra": extra,
                "diagnostics": diagnostics,
                "options": opts,
            }))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}))


if __name__ == "__main__":
    main()
