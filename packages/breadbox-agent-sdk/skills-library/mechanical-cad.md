---
name: Mechanical CAD
id: mechanical-cad
description: 3D-printable enclosure, chassis and bracket design with FDM tolerances and manifold verification.
triggers:
  - cad
  - enclosure
  - chassis
  - bracket
  - 3d print
  - standoff
keywords:
  - stl
  - 3mf
  - manifold
  - tolerance
tools:
  - get_project_summary
  - inspect_part_specs
  - move_rotate_component
  - auto_align_components
  - generate_chassis
  - generate_enclosure
  - generate_standoffs_and_mounts
  - build_cad_model
  - mount_components_on_chassis
  - attach_component_to_cad
  - add_cad_cutout
  - run_verifiers
  - update_plan
verificationContract:
  - mechanical
  - cad
---

# Mechanical CAD Playbook

1. **Measure the electronics** — read exact mm bounding boxes, mounting-hole coordinates and keep-out zones with `get_project_summary` and `inspect_part_specs` before generating geometry.
2. **Reserve clearances** — design for FDM printing: minimum 2.0 mm walls, 0.3 mm clearance on mating parts, 0.25 mm radial clearance on screw holes and a flat base on Z = 0.
3. **Generate parametric or custom solids** — use `build_cad_model` for target-specific geometry (boxes, cylinders, cones, spheres and torus primitives with add/subtract/intersect booleans, setting `multiPart: true` when exporting intentionally separate printable parts); use `generate_chassis`, `generate_enclosure`, `generate_standoffs_and_mounts` and `add_cad_cutout` for standard plates, housings, standoffs and cutouts. Inspect the returned `dfm` report and `solidFaces` immediately.
4. **Mount hardware cleanly** — seat components against real CAD faces with `attach_component_to_cad` (`solidName`, `mountFace`, `clearanceMm`) or `mount_components_on_chassis`, align boards with `auto_align_components`, keep wheels/moving parts outside chassis walls with >=2 mm clearance, and avoid unsupported overhangs above 45 degrees.
5. **Verify printability** — run `run_verifiers` for `mechanical` and `cad`. Resolve collisions and confirm watertight manifold output with flat base and adequate wall thickness before finishing.
