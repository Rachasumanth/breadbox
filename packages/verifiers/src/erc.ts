import {
  validateProjectDoc,
  type Diagnostic,
  type ProjectDoc,
  type PartLookup,
  type Firmware,
  type ComponentPackage,
} from '@breadbox/schema';
import {
  buildNetlist,
  pinKey,
  isGroundedThroughBoard,
  connectedPinsOfComponent,
  type Netlist,
  type ResolvedNet,
  type ResolvedPin,
} from './netlist.js';

export interface ErcOptions {
  firmware?: Firmware;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

export function sortDiagnostics(list: Diagnostic[]): Diagnostic[] {
  return [...list].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.code.localeCompare(b.code),
  );
}

function d(
  code: string,
  severity: Diagnostic['severity'],
  title: string,
  message: string,
  anchors: Diagnostic['anchors'],
  extra: Partial<Diagnostic> = {},
): Diagnostic {
  return { code, severity, title, message, anchors, ...extra };
}

function pinAnchor(p: ResolvedPin) {
  return { componentId: p.componentId, pinId: p.pin.id, netId: p.netId, position: p.pin.position };
}

function compAnchor(netlist: Netlist, componentId: string) {
  const comp = netlist.doc.components[componentId];
  return {
    componentId,
    position: comp?.transform.position,
  };
}

function netVoltage(net: ResolvedNet): number | undefined {
  // Prefer an explicit power source's actual voltage over a board input pin's nominal max domain (e.g. VIN=12).
  for (const p of net.pins) {
    if (p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power') {
      const voc = p.part.behavioral.params.vocV;
      if (typeof voc === 'number' && Number.isFinite(voc)) return voc;
      return p.pin.voltageDomain;
    }
  }
  if (net.railVoltage !== undefined) return net.railVoltage;
  return undefined;
}

function boardPinsOnNet(net: ResolvedNet): ResolvedPin[] {
  return net.pins.filter((p) => p.boardRules !== undefined);
}

function isBoardDataPin(p: ResolvedPin): boolean {
  return p.boardRules !== undefined && ['gpio', 'adc', 'pwm'].includes(p.pin.role);
}

export function runErc(doc: ProjectDoc, catalog: PartLookup, opts: ErcOptions = {}): Diagnostic[] {
  const out: Diagnostic[] = [];
  const netlist = buildNetlist(doc, catalog);
  const board = netlist.board;
  const rules = board?.rules;

  // ── 0. Structural validation ──────────────────────────────────────────────
  const validation = validateProjectDoc(doc, catalog.get);
  for (const issue of validation.issues) {
    out.push(
      d(
        `ERC_${issue.code}`,
        'error',
        'Project structure problem',
        `${issue.message} (${issue.path})`,
        [],
        { data: { path: issue.path } },
      ),
    );
  }
  if (!validation.ok) return sortDiagnostics(out);

  // ── 1. Board-level checks ─────────────────────────────────────────────────
  if (board && rules) {
    // 1a. Multiple MCU pins shorted on one net
    for (const net of netlist.nets) {
      const bp = boardPinsOnNet(net).filter(isBoardDataPin);
      if (bp.length > 1) {
        out.push(
          d(
            'ERC_BOARD_PIN_SHORT',
            'warning',
            'Two MCU pins are connected together',
            `Pins ${bp.map((p) => p.pin.id).join(', ')} share net ${net.id}. If both are outputs they will fight each other.`,
            bp.map(pinAnchor),
            { why: 'Two push-pull outputs tied together can short when one drives high and the other low.' },
          ),
        );
      }
      // 1a-bis. Board power rail shorted to ground or two distinct power rails shorted together
      const boardPowerPins = boardPinsOnNet(net).filter((p) => p.pin.role === 'power' && p.pin.rail);
      const boardGndPins = boardPinsOnNet(net).filter((p) => p.pin.role === 'ground');
      if (boardPowerPins.length > 0 && boardGndPins.length > 0) {
        out.push(
          d(
            'ERC_POWER_GROUND_SHORT',
            'error',
            `Power rail ${boardPowerPins[0].pin.rail} is shorted to ground`,
            `${boardPowerPins.map((p) => p.pin.id).join(', ')} and ${boardGndPins.map((p) => p.pin.id).join(', ')} share net ${net.id}. This is a direct short circuit.`,
            [...boardPowerPins.map(pinAnchor), ...boardGndPins.map(pinAnchor)],
            { why: 'Connecting a supply rail directly to GND creates a short circuit that can trip USB protection or damage the board.' },
          ),
        );
      }
      const distinctRails = [...new Set(boardPowerPins.map((p) => p.pin.rail!))];
      if (distinctRails.length > 1) {
        out.push(
          d(
            'ERC_RAIL_SHORT',
            'error',
            `Power rails ${distinctRails.join(' and ')} are shorted together`,
            `Pins ${boardPowerPins.map((p) => p.pin.id).join(', ')} share net ${net.id}. Separate rails must not be tied together.`,
            boardPowerPins.map(pinAnchor),
            { why: 'Shorting two supply rails at different voltages (e.g. 5V and 3V3 or VIN) can damage the regulator and connected components.' },
          ),
        );
      }
    }

    // 1b. UART conflict (D0/D1 used while Serial is active)
    const fw = opts.firmware ?? doc.firmware;
    const fwSource = Object.values(fw.files).join('\n');
    const usesSerial = /\bSerial\s*\.\s*(begin|print|println|write|read|available|readString)\b/.test(fwSource);
    if (usesSerial) {
      for (const pinId of [rules.uart.rx, rules.uart.tx]) {
        const rp = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.id === pinId);
        if (!rp?.netId) continue;
        const net = netlist.nets.find((n) => n.id === rp.netId);
        if (net && net.pins.some((p) => p.componentId !== board.componentId)) {
          out.push(
            d(
              'ERC_UART_CONFLICT',
              'warning',
              `Pin ${pinId} conflicts with USB serial`,
              `Your firmware uses Serial, but ${pinId} (${pinId === rules.uart.tx ? 'TX' : 'RX'}) is wired to another component. Uploads and the serial monitor may fail.`,
              [pinAnchor(rp)],
              {
                why: `On ${board.part.name}, ${rules.uart.rx} and ${rules.uart.tx} are shared with the USB-UART bridge used for uploading and the serial monitor.`,
                data: { pinId },
              },
            ),
          );
        }
      }
    }

    // 1c. VIN input range
    const vinPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.rail === 'VIN');
    if (vinPin?.netId) {
      const net = netlist.nets.find((n) => n.id === vinPin.netId);
      const vinRail = rules.rails.find((r) => r.id === 'VIN');
      const source = net?.pins.find((p) => p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power');
      if (source && vinRail && typeof source.part.behavioral?.params.vocV === 'number' && Number.isFinite(source.part.behavioral.params.vocV)) {
        const voc = source.part.behavioral.params.vocV as number;
        if (voc < (vinRail.minV ?? 0) || voc > (vinRail.maxV ?? Infinity)) {
          out.push(
            d(
              'ERC_VIN_RANGE',
              voc < 5.5 ? 'error' : 'warning',
              'VIN supply voltage is out of range',
              `${source.part.name} supplies ${voc} V to VIN, but the board expects ${vinRail.minV}–${vinRail.maxV} V.`,
              [pinAnchor(vinPin), pinAnchor(source)],
              {
                why: 'The onboard linear regulator needs ~1 V of headroom to make a stable 5 V rail; too much input voltage overheats it.',
                data: { vocV: voc, minV: vinRail.minV, maxV: vinRail.maxV },
              },
            ),
          );
        }
      }
    }
  }


    // 1d. Board-specific pin constraints (ESP32 strapping / input-only / flash / ADC2+Wi-Fi)
    // Blank canvases (or transient docs while a project loads) may not have a controller board yet.
    const boardC = board;
    const rulesC = rules;
    const fwSourceAll = Object.values((opts.firmware ?? doc.firmware).files).join('\n');
    const pinNumber = (id: string): number | undefined => {
      const m = /^GPIO(\d+)$/.exec(id);
      return m ? Number(m[1]) : undefined;
    };
    const usesWifi = /#include\s*[<"]WiFi\.h[>"]|\bWiFi\s*\.\s*begin\b|\bWiFiServer\b/.test(fwSourceAll);
    if (boardC && rulesC) {
      const boardPinById = (id: string) => [...netlist.pins.values()].find((p) => p.boardRules && p.pin.id === id);

      for (const pinId of rulesC.strappingPins ?? []) {
        const rp = boardPinById(pinId);
        if (!rp?.netId) continue;
        const net = netlist.nets.find((n) => n.id === rp.netId);
        const others = net?.pins.filter((p) => p.componentId !== boardC.componentId) ?? [];
        if (others.length === 0) continue;
        const specific =
          pinId === 'GPIO12'
            ? 'GPIO12 (MTDI) selects the flash voltage at boot; a pull-up latches 1.8 V and the 3.3 V flash fails to boot.'
            : pinId === 'GPIO0'
              ? 'GPIO0 low at boot puts the chip into UART download mode.'
              : pinId === 'GPIO2'
                ? 'GPIO2 must be floating or low during boot; a pull-up can block flashing.'
                : pinId === 'GPIO15'
                  ? 'GPIO15 must be low at boot (it controls the boot log output).'
                  : `${pinId} is sampled during the power-on reset window.`;
        out.push(
          d(
            'ERC_STRAPPING_PIN',
            'warning',
            `${pinId} is a boot strapping pin`,
            `${pinId} is connected to ${others.map((o) => `${o.part.name}.${o.pin.id}`).join(', ')}. ${specific}`,
            [pinAnchor(rp), ...others.map(pinAnchor)],
            { why: 'Strapping pins are sampled in the first milliseconds after reset; external circuitry can force the wrong boot mode.', data: { pinId } },
          ),
        );
      }

      for (const pinId of rulesC.flashPins ?? []) {
        const rp = boardPinById(pinId);
        if (!rp?.netId) continue;
        const net = netlist.nets.find((n) => n.id === rp.netId);
        const others = net?.pins.filter((p) => p.componentId !== boardC.componentId) ?? [];
        if (others.length === 0) continue;
        out.push(
          d(
            'ERC_FLASH_PIN',
            'error',
            `${pinId} is reserved for the SPI flash`,
            `${pinId} is wired to ${others.map((o) => `${o.part.name}.${o.pin.id}`).join(', ')}. GPIO6–11 are connected to the internal SPI flash and must never be used.`,
            [pinAnchor(rp), ...others.map(pinAnchor)],
            { why: 'Using the flash bus pins corrupts program memory and crashes the chip.', data: { pinId } },
          ),
        );
      }

      for (const pinId of rulesC.inputOnlyPins ?? []) {
        const rp = boardPinById(pinId);
        if (!rp?.netId) continue;
        const net = netlist.nets.find((n) => n.id === rp.netId);
        const others = net?.pins.filter((p) => p.componentId !== boardC.componentId) ?? [];
        const drivesInput = others.some((o) => o.pin.direction === 'in' && o.pin.role !== 'ground');
        const num = pinNumber(pinId);
        const firmwareDrives =
          num !== undefined &&
          (new RegExp(`pinMode\\s*\\(\\s*${num}\\s*,\\s*(OUTPUT|INPUT_PULLUP|INPUT_PULLDOWN)\\s*\\)`).test(fwSourceAll) ||
            new RegExp(`digitalWrite\\s*\\(\\s*${num}\\s*,`).test(fwSourceAll) ||
            new RegExp(`analogWrite\\s*\\(\\s*${num}\\s*,`).test(fwSourceAll));
        if (drivesInput || firmwareDrives) {
          out.push(
            d(
              'ERC_INPUT_ONLY_PIN',
              'error',
              `${pinId} is input-only`,
              `${pinId} cannot drive ${others.map((o) => `${o.part.name}.${o.pin.id}`).join(', ') || 'outputs'} or use an internal pull-up. Use an output-capable GPIO instead.`,
              [pinAnchor(rp), ...others.map(pinAnchor)],
              { why: 'ESP32 GPIO34–39 have no output driver and no pull-up/pull-down resistors.', data: { pinId } },
            ),
          );
        }
      }

      if (usesWifi && (rulesC.adc2Pins?.length ?? 0) > 0) {
        for (const net of netlist.nets) {
          const adc2Pin = net.pins.find((p) => p.boardRules && rulesC.adc2Pins!.includes(p.pin.id));
          const analogSource = net.pins.find((p) => !p.boardRules && p.pin.role === 'analog_out');
          if (adc2Pin && analogSource) {
            out.push(
              d(
                'ERC_ADC2_WIFI_CONFLICT',
                'error',
                `${adc2Pin.pin.id} (ADC2) cannot be read while Wi-Fi is active`,
                `${analogSource.part.name}.${analogSource.pin.id} is wired to ${adc2Pin.pin.id}, an ADC2 pin, but the firmware uses Wi-Fi. Move it to an ADC1 pin (GPIO32–39).`,
                [pinAnchor(adc2Pin), pinAnchor(analogSource)],
                { why: 'On ESP32 the Wi-Fi driver owns ADC2; analogRead() fails while Wi-Fi is enabled.', data: { pinId: adc2Pin.pin.id } },
              ),
            );
          }
        }
      }
    }

  // ── 2. Net-level checks ───────────────────────────────────────────────────
  for (const net of netlist.nets) {
    const boardPins = boardPinsOnNet(net);
    const boardDataPins = boardPins.filter(isBoardDataPin);
    const otherPins = net.pins.filter((p) => !p.boardRules);

    // 2a. Output-output conflicts
    const outputs = net.pins.filter((p) => p.pin.direction === 'out' && !p.boardRules);
    if (outputs.length > 1) {
      out.push(
        d(
          'ERC_OUTPUT_CONFLICT',
          'error',
          'Two outputs drive the same net',
          `${outputs.map((p) => `${p.part.name}.${p.pin.id}`).join(' and ')} both drive net ${net.id}. Only one output may drive a net.`,
          outputs.map(pinAnchor),
          { why: 'When one output drives high while the other drives low, current flows between them and can damage the pins.' },
        ),
      );
    }

    // 2b. GPIO directly driving a motor / pump / power pin
    if (boardDataPins.length > 0) {
      for (const p of otherPins) {
        const kind = p.part.behavioral?.kind;
        const isMotorLoad = (kind === 'dc_motor' || kind === 'pump') && p.pin.role === 'power';
        const isPowerPin = p.pin.role === 'power' && p.pin.direction === 'power';
        if (isMotorLoad || isPowerPin) {
          out.push(
            d(
              'ERC_GPIO_OVERLOAD',
              'error',
              `GPIO cannot power ${p.part.name}`,
              `Board pin ${boardDataPins[0].pin.id} is wired directly to ${p.part.name}.${p.pin.id}. Use a motor driver / relay and a separate power supply.`,
              [pinAnchor(boardDataPins[0]), pinAnchor(p)],
              {
                why: `A ${board?.part.name ?? 'microcontroller'} GPIO pin can source at most ~${rules?.pinCurrentRecommendedMa ?? 20} mA — a motor can draw hundreds of mA and will damage the pin.`,
                data: { componentId: p.componentId, pinId: p.pin.id, maxPinMa: rules?.pinCurrentRecommendedMa },
              },
            ),
          );
        }
      }

      // 2c. LED without a series resistor (check either anode or cathode side)
      for (const p of otherPins) {
        if (p.part.behavioral?.kind === 'led' && p.pin.id === 'A') {
          const anodeHasResistor = net.pins.some((q) => q.part.behavioral?.kind === 'resistor');
          const cathodePin = netlist.pins.get(pinKey({ componentId: p.componentId, pinId: 'K' }));
          const cathodeNet = cathodePin?.netId ? netlist.nets.find((n) => n.id === cathodePin.netId) : undefined;
          const cathodeHasResistor = cathodeNet?.pins.some((q) => q.part.behavioral?.kind === 'resistor') ?? false;
          if (!anodeHasResistor && !cathodeHasResistor) {
            out.push(
              d(
                'ERC_LED_NO_RESISTOR',
                'warning',
                'LED connected without a resistor',
                `${p.part.name} is wired directly to ${boardDataPins[0].pin.id} with no series resistor. Add a 220–1kΩ resistor.`,
                [pinAnchor(p), pinAnchor(boardDataPins[0])],
                { why: 'An LED has almost no resistance; without a resistor the current is limited only by the pin and can exceed its rating.' },
              ),
            );
          }
        }
      }
    }


    // 2c-bis. 5V outputs must not drive 3.3V-only board pins
    if (boardDataPins.length > 0) {
      const lowVoltBoardPin = boardDataPins.find((bp) => bp.pin.voltageDomain <= 3.3 && bp.pin.fiveVoltTolerant !== true);
      if (lowVoltBoardPin) {
        for (const p of otherPins) {
          if (p.pin.direction === 'out' && p.pin.voltageDomain >= 5) {
            out.push(
              d(
                'ERC_5V_ON_3V3_PIN',
                'warning',
                `${p.part.name} drives 5 V into ${lowVoltBoardPin.pin.id}`,
                `${p.part.name}.${p.pin.id} outputs ${p.pin.voltageDomain} V into ${lowVoltBoardPin.pin.id}, which is a ${lowVoltBoardPin.pin.voltageDomain} V-only pin. Add a level shifter or voltage divider.`,
                [pinAnchor(p), pinAnchor(lowVoltBoardPin)],
                { why: 'ESP32 GPIOs are not 5 V tolerant; a 5 V signal can damage the pin.', data: { componentId: p.componentId, pinId: p.pin.id } },
              ),
            );
          }
        }
      }
    }

    // 2d. Analog output must land on an ADC pin
    for (const p of otherPins) {
      if (p.pin.role === 'analog_out' && p.netId) {
        const hasAdc = boardDataPins.some((bp) => bp.pin.capabilities?.includes('adc'));
        if (!hasAdc && board) {
          const adcHint = rules?.analogPins?.length ? rules.analogPins.join(', ') : 'an ADC-capable pin';
          out.push(
            d(
              'ERC_ANALOG_REQUIRES_ADC',
              'error',
              `${p.part.name} analog output needs an ADC pin`,
              `${p.part.name}.${p.pin.id} is an analog output but is wired to ${boardDataPins.map((bp) => bp.pin.id).join(', ') || 'no MCU pin'}. Connect it to an ADC pin (${adcHint}).`,
              [pinAnchor(p), ...boardDataPins.map(pinAnchor)],
              { why: `Only the ADC-capable pins on ${board.part.name} are connected to the analog-to-digital converter.` },
            ),
          );
        }
      }
    }

    // 2e. PWM capability (servo signal / motor driver enable)
    // On AVR boards (Arduino Uno/Nano/Mega), Servo.h drives up to 12 servos on
    // any digital pin via Timer1 interrupts without requiring hardware PWM.
    const isAvrBoard = board?.part.id.startsWith('arduino-') ?? false;
    for (const p of otherPins) {
      const kind = p.part.behavioral?.kind;
      const isServoSignal = kind === 'servo' && p.pin.id === 'SIG';
      const isDriverEnable = kind === 'motor_driver' && ['ENA', 'ENB', 'PWMA', 'PWMB'].includes(p.pin.id);
      if (isServoSignal && isAvrBoard && boardDataPins.length > 0) continue;
      if ((isServoSignal || isDriverEnable) && boardDataPins.length > 0) {
        const pwmPin = boardDataPins.find((bp) => bp.pin.capabilities?.includes('pwm'));
        if (!pwmPin) {
          out.push(
            d(
              'ERC_PWM_CAPABILITY',
              'warning',
              `${p.part.name}.${p.pin.id} is on a non-PWM pin`,
              `${p.part.name}.${p.pin.id} is wired to ${boardDataPins[0].pin.id}, which cannot do hardware PWM. Use one of: ${rules?.pwmPins.join(', ') ?? 'PWM pins'}.`,
              [pinAnchor(p), pinAnchor(boardDataPins[0])],
              { why: 'Motor speed and servo angle are controlled by PWM duty cycle; software PWM jitters under load.' },
            ),
          );
        }
      }
    }

    // 2f. Power-source voltage mismatch for loads on this net
    const vNet = netVoltage(net);
    if (vNet !== undefined) {
      for (const p of otherPins) {
        if (p.pin.role !== 'power' || p.pin.direction !== 'power') continue;
        if (p.part.behavioral?.kind === 'power_source' || p.part.behavioral?.kind === 'capacitor') continue;
        if (p.pin.rail === 'OUT') continue;
        const need = p.pin.voltageDomain;
        if (need >= 5 && vNet < 4.5) {
          out.push(
            d(
              'ERC_VOLTAGE_MISMATCH',
              'error',
              `${p.part.name} needs ${need} V but the rail is ${vNet} V`,
              `${p.part.name}.${p.pin.id} is powered from a ${vNet} V rail. Use a 5 V supply.`,
              [pinAnchor(p)],
              { why: 'Modules marked 5 V may not power up reliably from a 3.3 V rail.', data: { need, railV: vNet } },
            ),
          );
        } else if (need <= 3.3 && vNet > 4 && p.pin.fiveVoltTolerant === false) {
          out.push(
            d(
              'ERC_VOLTAGE_MISMATCH',
              'warning',
              `${p.part.name} is a 3.3 V part on a ${vNet} V rail`,
              `${p.part.name}.${p.pin.id} is not 5 V tolerant. Add a regulator or level shifter.`,
              [pinAnchor(p)],
              { data: { need, railV: vNet } },
            ),
          );
        } else if (need === 5 && p.pin.rail === '5V' && vNet > 6) {
          out.push(
            d(
              'ERC_VOLTAGE_MISMATCH',
              'error',
              `${p.part.name} is a 5 V part on a ${vNet} V rail`,
              `${p.part.name}.${p.pin.id} expects 5 V but is powered from a ${vNet} V supply. Use a regulated 5 V rail.`,
              [pinAnchor(p)],
              { why: 'Connecting a 5 V sensor or actuator directly to a higher-voltage battery can permanently damage it.', data: { need, railV: vNet } },
            ),
          );
        }
      }
    }

    // 2g. Multiple power sources on the same net
    const sources = net.pins.filter((p) => p.part.behavioral?.kind === 'power_source' && p.pin.role === 'power');
    if (sources.length > 1) {
      out.push(
        d(
          'ERC_MULTIPLE_POWER_SOURCES',
          'warning',
          'Multiple power sources on one net',
          `${sources.map((s) => s.part.name).join(' and ')} are connected to the same net ${net.id}. Remove one or use a proper power-path circuit.`,
          sources.map(pinAnchor),
          { why: 'Two ideal voltage sources tied together will push current into each other if their voltages differ.' },
        ),
      );
    }
  }

  // ── 3. Component-level checks ─────────────────────────────────────────────
  const hasBoard = !!board;

  for (const [componentId, comp] of Object.entries(doc.components)) {
    const part = catalog.get(comp.partId);
    if (!part) continue;
    const connected = connectedPinsOfComponent(netlist, componentId);
    if (connected.length === 0) continue;
    const isBoard = !!part.electrical.boardRules;
    const kind = part.behavioral?.kind;

    // 3a. Missing common ground
    if (hasBoard && !isBoard) {
      const gndPins = part.electrical.pins.filter((p) => p.role === 'ground');
      if (gndPins.length > 0) {
        const grounded = gndPins.some((gp) => {
          const rp = netlist.pins.get(pinKey({ componentId, pinId: gp.id }));
          return rp?.netId ? isGroundedThroughBoard(netlist, rp.netId) : false;
        });
        if (!grounded) {
          const first = netlist.pins.get(pinKey({ componentId, pinId: gndPins[0].id }))!;
          out.push(
            d(
              'ERC_MISSING_GROUND',
              'error',
              `${part.name} is missing a common ground`,
              `No ground pin of ${part.name} is connected to the board GND. Connect ${gndPins[0].id} to GND.`,
              [pinAnchor(first)],
              {
                why: 'Signals are voltages measured relative to ground. Without a shared ground the board cannot read the signal.',
                data: { componentId, pinId: gndPins[0].id },
              },
            ),
          );
        }
      }
    }

    // 3b. Required power pins left unconnected
    if (!isBoard) {
      for (const p of part.electrical.pins) {
        if (p.role !== 'power' || p.direction !== 'power') continue;
        if (p.required === false) continue;
        if (kind === 'motor_driver' && p.rail === 'OUT') continue;
        const rp = netlist.pins.get(pinKey({ componentId, pinId: p.id }));
        if (rp && !rp.netId) {
          out.push(
            d(
              'ERC_UNCONNECTED_POWER',
              'warning',
              `${part.name} power pin ${p.id} is not connected`,
              `${part.name}.${p.id} (${p.rail ?? p.voltageDomain + 'V'}) is floating. Connect it to a power rail.`,
              [pinAnchor(rp)],
              { data: { componentId, pinId: p.id } },
            ),
          );
        }
      }
    }
  }

  // ── 4. I2C checks ─────────────────────────────────────────────────────────
  if (board && rules) {
    const seenAddresses = new Map<number, Array<{ componentId: string; name: string }>>();
    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      if (!part) continue;
      const sdaPin = part.electrical.pins.find((p) => p.role === 'i2c_sda');
      const sclPin = part.electrical.pins.find((p) => p.role === 'i2c_scl');
      if (sdaPin || sclPin) {
        const sdaRp = sdaPin ? netlist.pins.get(pinKey({ componentId, pinId: sdaPin.id })) : undefined;
        const sclRp = sclPin ? netlist.pins.get(pinKey({ componentId, pinId: sclPin.id })) : undefined;
        if (sdaRp && sclRp && sdaRp.netId && sdaRp.netId === sclRp.netId) {
          out.push(
            d(
              'ERC_I2C_SHORT',
              'error',
              `${part.name} SDA and SCL are shorted`,
              `SDA and SCL of ${part.name} are on the same net ${sdaRp.netId}.`,
              [pinAnchor(sdaRp), pinAnchor(sclRp)],
            ),
          );
        }
        if (sdaRp?.netId) {
          const net = netlist.nets.find((n) => n.id === sdaRp.netId)!;
          const ok = net.pins.some((p) => p.boardRules && p.pin.id === rules.i2c.sda);
          if (!ok) {
            out.push(
              d(
                'ERC_I2C_PIN_MISMATCH',
                'error',
                `${part.name} SDA is not on ${rules.i2c.sda}`,
                `${part.name} SDA must connect to ${rules.i2c.sda} (SDA) and SCL to ${rules.i2c.scl} on ${board.part.name}.`,
                [pinAnchor(sdaRp)],
                { why: `On ${board.part.name}, the configured hardware I2C bus uses ${rules.i2c.sda} (SDA) and ${rules.i2c.scl} (SCL).` },
              ),
            );
          }
        }
        if (sclRp?.netId) {
          const net = netlist.nets.find((n) => n.id === sclRp.netId)!;
          const ok = net.pins.some((p) => p.boardRules && p.pin.id === rules.i2c.scl);
          if (!ok) {
            out.push(
              d(
                'ERC_I2C_PIN_MISMATCH',
                'error',
                `${part.name} SCL is not on ${rules.i2c.scl}`,
                `${part.name} SCL must connect to ${rules.i2c.scl} (SCL) on ${board.part.name}.`,
                [pinAnchor(sclRp)],
                { why: `On ${board.part.name}, the configured hardware I2C bus uses ${rules.i2c.sda} (SDA) and ${rules.i2c.scl} (SCL).` },
              ),
            );
          }
        }
        if (sdaRp && sclRp && (!sdaRp.netId || !sclRp.netId)) {
          out.push(
            d(
              'ERC_I2C_INCOMPLETE',
              'warning',
              `${part.name} I2C wiring is incomplete`,
              `${part.name} needs both SDA (${rules.i2c.sda}) and SCL (${rules.i2c.scl}) connected.`,
              [pinAnchor(sdaRp), pinAnchor(sclRp)],
            ),
          );
        }
        const addr = part.behavioral?.params.address;
        if (typeof addr === 'number') {
          const list = seenAddresses.get(addr) ?? [];
          list.push({ componentId, name: part.name });
          seenAddresses.set(addr, list);
        }
      }
    }
    for (const [addr, devices] of seenAddresses) {
      if (devices.length > 1) {
        out.push(
          d(
            'ERC_I2C_ADDRESS_COLLISION',
            'error',
            `I2C address 0x${addr.toString(16).toUpperCase()} is used twice`,
            `${devices.map((x) => x.name).join(' and ')} share I2C address 0x${addr.toString(16).toUpperCase()}. Change one address or use another bus.`,
            devices.map((x) => compAnchor(netlist, x.componentId)),
            { data: { address: addr } },
          ),
        );
      }
    }
  }

  // ── 4b. I2C pull-up advisory & floating analog inputs ─────────────────────
  if (board && rules) {
    const sdaBoardPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.id === rules.i2c.sda);
    const sclBoardPin = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.id === rules.i2c.scl);
    const sdaNet = sdaBoardPin?.netId ? netlist.nets.find((n) => n.id === sdaBoardPin.netId) : undefined;
    const sclNet = sclBoardPin?.netId ? netlist.nets.find((n) => n.id === sclBoardPin.netId) : undefined;
    const i2cUsed =
      (sdaNet?.pins.some((p) => !p.boardRules) ?? false) || (sclNet?.pins.some((p) => !p.boardRules) ?? false);
    if (i2cUsed) {
      const hasPullup = (net?: ResolvedNet): boolean => {
        if (!net) return false;
        return net.pins.some((p) => {
          if (p.part.behavioral?.kind !== 'resistor') return false;
          const otherPin = p.part.electrical.pins.find((pp) => pp.id !== p.pin.id);
          if (!otherPin) return false;
          const otherRp = netlist.pins.get(pinKey({ componentId: p.componentId, pinId: otherPin.id }));
          if (!otherRp?.netId || otherRp.netId === net.id) return false;
          const otherNet = netlist.nets.find((n) => n.id === otherRp.netId);
          if (!otherNet) return false;
          return otherNet.pins.some(
            (q) => (q.boardRules && q.pin.role === 'power') || q.part.behavioral?.kind === 'power_source',
          );
        });
      };
      const missing: string[] = [];
      if (!hasPullup(sdaNet)) missing.push('SDA');
      if (!hasPullup(sclNet)) missing.push('SCL');
      if (missing.length > 0) {
        const anchors = [...(sdaNet?.pins ?? []), ...(sclNet?.pins ?? [])]
          .filter((p) => !p.boardRules)
          .slice(0, 2)
          .map(pinAnchor);
        out.push(
          d(
            'ERC_I2C_MISSING_PULLUP',
            'info',
            'I2C bus has no external pull-up resistors',
            `Add 4.7 kΩ–10 kΩ pull-ups from ${missing.join(' and ')} to the logic rail (many breakout modules include them onboard).`,
            anchors,
            { why: 'I2C uses open-drain lines that need pull-ups to reach a logic high; without them the bus can stay low or float.' },
          ),
        );
      }
    }
  }

  // 4c. Floating analog inputs: analogRead() on an unconnected ADC pin, or an analog sensor with no output wire
  if (board) {
    const fw = opts.firmware ?? doc.firmware;
    const fwSource = Object.values(fw.files).join('\n');
    const adcPins = new Set<string>();
    for (const m of fwSource.matchAll(/\banalogRead\s*\(\s*([A-Za-z_]*\d+)\s*\)/g)) {
      const raw = m[1];
      const num = /^(?:A|a)?(\d+)$/.exec(raw);
      if (num) adcPins.add(`A${num[1]}`);
    }
    for (const pinId of adcPins) {
      const rp = [...netlist.pins.values()].find((p) => p.boardRules && p.pin.id === pinId);
      if (rp && !rp.netId) {
        out.push(
          d(
            'ERC_FLOATING_ANALOG_INPUT',
            'warning',
            `Analog pin ${pinId} is read but not connected`,
            `Firmware calls analogRead(${pinId}) but ${pinId} has no wire, so the reading will float randomly.`,
            [pinAnchor(rp)],
            { why: 'Unconnected ADC inputs pick up noise and return random values. Wire the sensor or tie the pin to GND through a resistor.' },
          ),
        );
      }
    }
    for (const [componentId, comp] of Object.entries(doc.components)) {
      const part = catalog.get(comp.partId);
      if (!part || part.behavioral?.kind !== 'analog_sensor') continue;
      const outPin = part.electrical.pins.find((p) => p.role === 'analog_out' || p.id === 'AO' || p.id === 'OUT');
      if (!outPin) continue;
      const rp = netlist.pins.get(pinKey({ componentId, pinId: outPin.id }));
      if (rp && !rp.netId) {
        out.push(
          d(
            'ERC_FLOATING_ANALOG_INPUT',
            'warning',
            `${part.name} output is not connected`,
            `${part.name}.${outPin.id} is floating — wire it to an ADC pin or remove the component.`,
            [pinAnchor(rp)],
            { why: 'An analog sensor whose output pin is unconnected cannot be read and may pick up noise.' },
          ),
        );
      }
    }
  }

  // ── 5. Driver presence & power source presence ────────────────────────────
  const kinds = Object.values(doc.components)
    .map((c) => catalog.get(c.partId)?.behavioral?.kind)
    .filter(Boolean) as string[];
  const motorCount = kinds.filter((k) => k === 'dc_motor').length;
  const pumpCount = kinds.filter((k) => k === 'pump').length;
  const hasMotorDriver = kinds.includes('motor_driver');
  const hasRelay = kinds.includes('relay');

  if (motorCount > 0 && !hasMotorDriver) {
    const motorComp = Object.entries(doc.components).find(([, c]) => catalog.get(c.partId)?.behavioral?.kind === 'dc_motor')!;
    out.push(
      d(
        'ERC_NO_MOTOR_DRIVER',
        'error',
        'DC motor has no motor driver',
        'Add an L298N or TB6612FNG motor driver between the MCU and the motor.',
        [compAnchor(netlist, motorComp[0])],
        { why: 'Motor stall currents (~0.8 A) far exceed GPIO ratings; a driver also provides direction and PWM control.' },
      ),
    );
  }
  if (pumpCount > 0 && !hasRelay && !hasMotorDriver) {
    const pumpComp = Object.entries(doc.components).find(([, c]) => catalog.get(c.partId)?.behavioral?.kind === 'pump')!;
    out.push(
      d(
        'ERC_NO_PUMP_DRIVER',
        'error',
        'Pump has no relay/driver',
        'Switch the pump through a relay module (or a motor driver), not directly from an MCU pin.',
        [compAnchor(netlist, pumpComp[0])],
        { why: 'Pumps are inductive loads with high startup current and voltage spikes.' },
      ),
    );
  }
  if (Object.keys(doc.components).length > 0 && !hasBoard && !kinds.includes('power_source')) {
    out.push(
      d(
        'ERC_POWER_SOURCE_MISSING',
        'warning',
        'No board or power source in the project',
        'Add a board or a power source so the circuit can be powered.',
        [],
      ),
    );
  }

  // ── 6. Mechanical collisions (AABB approximation) ─────────────────────────
  const comps = Object.entries(doc.components);
  const matePairs = new Set(
    Object.values(doc.mates).map((m) => [m.a.componentId, m.b.componentId].sort().join('|')),
  );
  for (let i = 0; i < comps.length; i++) {
    for (let j = i + 1; j < comps.length; j++) {
      const [ida, a] = comps[i];
      const [idb, b] = comps[j];
      if (matePairs.has([ida, idb].sort().join('|'))) continue;
      const pa = catalog.get(a.partId);
      const pb = catalog.get(b.partId);
      if (!pa || !pb) continue;
      const [ax, ay, az] = a.transform.position;
      const [bx, by, bz] = b.transform.position;
      const overlap = (p: number, halfA: number, q: number, halfB: number) =>
        Math.min(p + halfA, q + halfB) - Math.max(p - halfA, q - halfB);
      const ox = overlap(ax, pa.mechanical.bbox[0] / 2, bx, pb.mechanical.bbox[0] / 2);
      const oy = overlap(ay, pa.mechanical.bbox[1] / 2, by, pb.mechanical.bbox[1] / 2);
      const oz = overlap(az, pa.mechanical.bbox[2] / 2, bz, pb.mechanical.bbox[2] / 2);
      if (ox > 2 && oy > 2 && oz > 2) {
        out.push(
          d(
            'MECH_COLLISION',
            'warning',
            `${pa.name} and ${pb.name} overlap in 3D`,
            `${pa.name} and ${pb.name} intersect by ${Math.min(ox, oy, oz).toFixed(1)} mm. Move one or create a mate.`,
            [compAnchor(netlist, ida), compAnchor(netlist, idb)],
            { data: { a: ida, b: idb, overlap: [ox, oy, oz] } },
          ),
        );
      }
    }
  }

  return sortDiagnostics(out);
}

export function summarizeDiagnostics(list: Diagnostic[]): { errors: number; warnings: number; info: number } {
  return {
    errors: list.filter((x) => x.severity === 'error').length,
    warnings: list.filter((x) => x.severity === 'warning').length,
    info: list.filter((x) => x.severity === 'info').length,
  };
}

export type { ComponentPackage };
