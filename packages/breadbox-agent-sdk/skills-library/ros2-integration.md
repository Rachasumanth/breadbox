---
name: ROS2 Integration
id: ros2-integration
description: Bridge Breadbox firmware to a ROS 2 robot stack with micro-ROS or a serial protocol node.
triggers:
  - ros2
  - ros 2
  - roscore
  - micro ros
  - nav2
  - rviz
keywords:
  - topic
  - publisher
  - subscriber
  - bridge
tools:
  - get_project_summary
  - vfs_list
  - vfs_read
  - vfs_write
  - vfs_patch
  - library_install
  - sync_pins_header
  - run_verifiers
  - update_plan
verificationContract:
  - compile
  - erc
---

# ROS 2 Integration Playbook

1. **Pick the transport** — for ESP32-class boards prefer micro-ROS over USB serial; for AVR boards use a compact newline-delimited serial protocol (`key=value` or JSON lines) bridged by a host-side ROS 2 node.
2. **Define the message contract** — specify topics (`/cmd_vel`, `/odom`, `/battery_state`, `/range`), units (m/s, rad/s, volts) and update rates in a comment block at the top of the firmware entry file.
3. **Keep pins canonical** — wire and sync `include/breadbox_pins.h` first (`sync_pins_header`), then reference only the generated `PIN_*` defines in firmware so ROS bridge code stays portable.
4. **Non-blocking loop** — never block the main loop with long delays; use `millis()`/`micros()` timers, bounded serial parsing and watchdog-friendly control loops. Add `library_install` entries only for libraries available in the local toolchain.
5. **Verify** — compile the firmware with `run_verifiers` (`compile` + `erc`) and confirm the serial bridge emits a valid first message within 1 second of boot.
