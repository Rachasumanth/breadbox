---
name: PCB Design
id: pcb-design
description: Schematic capture, footprint selection and netlist-first PCB layout for student robotics carrier boards.
triggers:
  - pcb
  - schematic
  - footprint
  - carrier board
  - breakout
keywords:
  - copper
  - trace
  - layout
tools:
  - search_part_catalog
  - inspect_part_specs
  - place_component
  - move_rotate_component
  - connect_pins
  - disconnect_net
  - auto_route_2d
  - auto_arrange_2d
  - run_verifiers
  - update_plan
verificationContract:
  - erc
  - mechanical
---

# PCB Design Playbook

1. **Requirements first** — list every connector, voltage rail and signal the carrier board must expose. Confirm logic levels (3.3 V vs 5 V) and whether level shifting is needed.
2. **Part selection** — use `search_part_catalog` + `inspect_part_specs` to pick real catalog footprints with exact mm bounding boxes, pin ids and mounting holes. Never invent a part id.
3. **Schematic in the canonical netlist** — place components with `place_component`, then wire every pin with `connect_pins` using named nets for power (`3V3`, `5V`, `VBAT`, `GND`). Keep a single common ground.
4. **Layout discipline** — arrange logical signal flow left-to-right with `auto_arrange_2d`; group decoupling capacitors next to IC supply pins; keep motor/power traces short and away from analog sense lines.
5. **Review before finishing** — run `run_verifiers` for `erc` and `mechanical`; fix every ERC error (floating pins, missing ground, driver overload) and resolve any component overlap. Only finish when both gates pass.
