# Catalog Contribution Guide ("Digital DNA" parts)

A Breadbox part is a single JSON/TS object validated by `componentPackageSchema`
(`packages/schema/src/component.ts`). It has four layers that power different subsystems:

| Layer | Fields | Consumed by |
|---|---|---|
| Mechanical | `mechanical.bbox` (mm), `massGrams`, `frames` (`mount`, `shaft`, `socket`), optional `shape` for the 3D editor | 3D editor, collision check, CAD hole generation, DFM interference |
| Electrical | `electrical.pins[]` (`id`, `position`, `normal`, `role`, `direction`, `voltageDomain`, `rail`, `maxCurrentMa`, `capabilities`, `reservedReason`), `boardRules` for boards, `typicalCurrentMa` | ERC, power solver, wiring UI, agent tools |
| Behavioral | `behavioral.kind` + `params` (motor R/stall current, sensor I2C address, battery Voc/Rint, servo pulse range…) | AVR/RP2040 simulator, power solver, T3 coupled model |
| Sourcing | `sourcing.offers[]` (vendor, sku, url, priceMinor in paise, currency, inStock, checkedAt), `datasheetUrl`, `kitTags` | BOM, sourcing sync, build guide |

## Step-by-step

1. **Scaffold a draft**

   ```bash
   npm run catalog:new -- vl53l0x "VL53L0X Time-of-Flight Sensor" sensor
   ```

   This writes `packages/catalog/parts/vl53l0x.json` with a minimal skeleton.

2. **Fill the layers** (use an existing part as a reference, e.g. `hc-sr04`, `ssd1306-oled-i2c`, `battery-2s-18650`):
   - `mechanical.bbox`: real dimensions in mm `[x, y, z]`. Add `frames` for mounting holes (used by the CAD plate generator) or shafts.
   - `electrical.pins`: **every** pin with its exact id from the datasheet (`VCC`, `GND`, `SDA`, `SCL`, `TRIG`, `ECHO`, …). Mark `role` (`power`, `ground`, `gpio`, `adc`, `pwm`, `i2c_sda`, `i2c_scl`, `analog_out`, `motor_out`, `other`), `direction`, `voltageDomain`, and `maxCurrentMa` when a pin can be overloaded.
   - `behavioral`: pick an existing `kind` if possible (`led`, `button`, `buzzer`, `oled_ssd1306`, `lcd_16x2_i2c`, `hc_sr04`, `servo`, `dc_motor`, `pump`, `relay`, `dht11`, `dht22`, `analog_sensor`, `ws2812b`, `motor_driver`, `power_source`, `capacitor`, `resistor`, `mcu_board`, `mechanical`). New kinds need a simulator model in `packages/sim` (add a golden test).
   - `sourcing`: datasheet URL, MPN, and at least one INR offer. Use `priceMinor` in paise (₹149 → `14900`). Prefer pre-soldered breakout modules that students can actually buy.
   - `education.summary` + `commonMistakes`: one or two sentences a 16-year-old can understand.

3. **Validate the draft**

   ```bash
   npm run catalog:validate
   ```

   The validator checks the schema, duplicate pin ids, missing `boardRules` on boards, positive bbox and non-negative prices.

4. **Port into the runtime catalog**

   `packages/catalog/src/parts.ts` is the runtime source of truth. Add your part (or a helper function like `makeEsp32DevkitV1()` for boards with many pins), remove the draft JSON (or keep it if you are still iterating), and run `npm run catalog:validate` again.

5. **Add a test / bench case if the part introduces a failure mode**

   - New board? Add board rules (`strappingPins`, `inputOnlyPins`, `flashPins`, `adc2Pins` when applicable), an ERC fault case and a clean control template.
   - New actuator/load? Add a power-budget fault case if it can overload a rail.
   - Run `npm run bench` and `npm test`.

6. **Open a PR** using `.github/PULL_REQUEST_TEMPLATE.md` with the datasheet link and a short note on how you verified pin ids.

## Quality bar (what reviewers check)

- Pin ids, roles and voltage domains match the **datasheet**, not a vendor blog.
- Behavioral params are cited (e.g., "TT motor stall 0.8 A at 6 V — datasheet/vendor page").
- A student can wire the part using only Breadbox's diagnostics: VCC/GND present, I2C on the board's default pins, analog outputs on ADC pins.
- Prices are realistic INR values with working vendor URLs (search URLs are fine).
- No copy-pasted text from vendor pages; write the `education.summary` in your own words.
