---
name: ESP-IDF Firmware
id: esp-idf
description: ESP32/ESP-IDF project structure, FreeRTOS tasks, GPIO and build troubleshooting.
triggers:
  - esp-idf
  - esp32
  - idf.py
  - freertos
  - menuconfig
  - wifi
keywords:
  - xtensa
  - task
  - watchdog
tools:
  - get_project_summary
  - search_part_catalog
  - inspect_part_specs
  - place_component
  - connect_pins
  - vfs_list
  - vfs_read
  - vfs_write
  - vfs_patch
  - vfs_delete
  - library_install
  - sync_pins_header
  - format_code
  - run_verifiers
  - update_plan
verificationContract:
  - compile
  - erc
---

# ESP-IDF Firmware Playbook

1. **Project layout** — keep `CMakeLists.txt`, `sdkconfig.defaults`, `main/CMakeLists.txt` and `main/main.cpp` in the VFS. Register source files in `main/CMakeLists.txt` (`idf_component_register`).
2. **Hardware map first** — inspect the ESP32 board part, confirm 3.3 V logic, wire peripherals in the canonical netlist and regenerate `breadbox_pins.h` with `sync_pins_header`. Avoid strapping pins (GPIO0/2/5/12/15) for actuators.
3. **FreeRTOS structure** — create one task per responsibility with explicit stack sizes (>= 4096 bytes when using Wi-Fi/TLS), use queues/semaphores for sharing and never call blocking APIs from ISRs.
4. **Peripherals** — use LEDC for PWM, ADC1 channels only when Wi-Fi is active (ADC2 conflicts with radio), and enable internal pull-ups explicitly for I2C/buttons.
5. **Build and verify** — keep code warning-clean, format with `format_code`, then run `run_verifiers` (`compile` + `erc`). Fix every compiler diagnostic at its exact file/line before finishing.
