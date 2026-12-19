---
name: Power Electronics
id: power-electronics
description: Battery, regulator and motor-driver power budgeting with brownout and thermal margins.
triggers:
  - power budget
  - brownout
  - regulator
  - buck
  - boost
  - battery
  - voltage sag
keywords:
  - ldo
  - current
  - stall
  - thermal
tools:
  - get_project_summary
  - get_netlist
  - get_diagnostics
  - search_part_catalog
  - inspect_part_specs
  - place_component
  - delete_component
  - connect_pins
  - disconnect_net
  - run_verifiers
  - update_plan
verificationContract:
  - erc
  - mechanical
---

# Power Electronics Playbook

1. **Inventory the loads** — list idle, typical and stall current for every component on each rail (logic 3.3 V / 5 V, motor VBAT). Sum worst-case concurrent loads.
2. **Separate power domains** — motors and servos run from the battery pack through a dedicated driver (L298N, TB6612FNG or MOSFET); the MCU 5 V/3.3 V rail feeds logic and sensors only. Join all grounds at one star point.
3. **Size the supply** — battery continuous discharge must exceed peak stall current by at least 30%; regulator thermal dissipation `(Vin - Vout) * Iout` must stay within package limits; add bulk capacitance near motor drivers.
4. **Check every scenario** — use `get_diagnostics` and `run_verifiers` (`erc`, `mechanical`) to inspect idle, motor-start, stall and radio-burst cases. Eliminate rail overload and sag warnings before finishing.
5. **Document margins** — report voltage/current headroom per rail in the final summary so the design can be reviewed at a glance.
