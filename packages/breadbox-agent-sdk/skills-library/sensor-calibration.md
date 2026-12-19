---
name: Sensor Calibration
id: sensor-calibration
description: Calibrate analog/digital sensors (ultrasonic, IMU, IR, light) and validate in simulation.
triggers:
  - calibrat
  - sensor
  - ultrasonic
  - imu
  - gyro
  - adc
  - noise
keywords:
  - offset
  - filter
  - smoothing
tools:
  - get_project_summary
  - inspect_part_specs
  - get_netlist
  - get_sim_telemetry
  - configure_sim_arena
  - run_sim_rollout
  - vfs_list
  - vfs_read
  - vfs_patch
  - vfs_write
  - run_verifiers
  - update_plan
verificationContract:
  - sim
  - compile
  - erc
---

# Sensor Calibration Playbook

1. **Verify wiring and supply** — confirm the sensor's rated voltage/current from `inspect_part_specs`, check it is on the correct rail in `get_netlist`, and ensure logic-level compatibility (use a divider for 5 V outputs into 3.3 V inputs).
2. **Capture raw samples** — read the sensor in firmware and emit raw counts over serial before applying any conversion. Record min/max/mean and noise spread at rest.
3. **Fit the transfer function** — compute offset and scale (`value = (raw - offset) * scale`) from at least two known reference points; apply median-of-3 plus an exponential moving average (`alpha` 0.2–0.3) for noisy sensors.
4. **Handle faults** — time out ultrasonic echoes, clamp ADC values, and reject out-of-range readings instead of propagating NaN or zero-distance jumps.
5. **Validate in sim** — configure the arena with `configure_sim_arena`, run `run_sim_rollout` (or telemetry checks with `get_sim_telemetry`) and confirm the calibrated output tracks expected values. Finish only when `run_verifiers` passes `sim`, `compile` and `erc`.
