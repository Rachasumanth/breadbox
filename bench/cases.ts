import type { ProjectDoc, Vec3 } from '@breadbox/schema';
import { TEMPLATES, getTemplate } from '@breadbox/projects';

export interface BenchCase {
  id: string;
  base: string;
  faulty: boolean;
  fault?: string;
  /** Diagnostic codes that MUST appear for a fault case. */
  expect?: string[];
  /** Optional extra predicate on the diagnostics for this case. */
  check?: (doc: ProjectDoc, codes: string[]) => boolean;
  build: () => ProjectDoc;
}

const base = (id: string): ProjectDoc => {
  const tpl = getTemplate(id);
  if (!tpl) {
    throw new Error(`Unknown bench base template: "${id}"`);
  }
  return structuredClone(tpl);
};

function splitPinRef(ref: string): [string, string] {
  const dot = ref.indexOf('.');
  if (dot <= 0 || dot >= ref.length - 1) {
    throw new Error(`Invalid pin reference: "${ref}" (expected "<componentId>.<pinId>")`);
  }
  return [ref.slice(0, dot), ref.slice(dot + 1)];
}

function removePinFromNet(doc: ProjectDoc, netId: string, ref: string): void {
  const net = doc.nets[netId];
  if (!net) return;
  const [componentId, pinId] = splitPinRef(ref);
  net.connections = net.connections.filter((c) => !(c.componentId === componentId && c.pinId === pinId));
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (
      w.netId === netId &&
      ((w.from.componentId === componentId && w.from.pinId === pinId) || (w.to.componentId === componentId && w.to.pinId === pinId))
    ) {
      delete doc.wires[wid];
    }
  }
  if (net.connections.length === 0) delete doc.nets[netId];
}

function setNetPins(doc: ProjectDoc, netId: string, pins: string[]): void {
  const net = doc.nets[netId];
  if (!net) return;
  // Detach any of the target pins from other nets first (a pin may live in only one net).
  for (const otherId of Object.keys(doc.nets)) {
    if (otherId === netId) continue;
    for (const p of pins) {
      const other = doc.nets[otherId];
      if (!other) break;
      const [componentId, pinId] = splitPinRef(p);
      if (other.connections.some((c) => c.componentId === componentId && c.pinId === pinId)) {
        removePinFromNet(doc, otherId, p);
      }
    }
  }
  net.connections = pins.map((p) => {
    const [componentId, pinId] = splitPinRef(p);
    return { componentId, pinId };
  });
  // rebuild wires for this net
  for (const [wid, w] of Object.entries(doc.wires)) if (w.netId === netId) delete doc.wires[wid];
  for (let i = 1; i < net.connections.length; i++) {
    doc.wires[`${netId}-w${i}`] = { id: `${netId}-w${i}`, netId, from: net.connections[0], to: net.connections[i] };
  }
}

function movePinToNet(doc: ProjectDoc, fromNetId: string, toNetId: string, ref: string): void {
  removePinFromNet(doc, fromNetId, ref);
  const net = doc.nets[toNetId];
  const [componentId, pinId] = splitPinRef(ref);
  if (net) net.connections.push({ componentId, pinId });
}

function removeComponent(doc: ProjectDoc, componentId: string): void {
  delete doc.components[componentId];
  for (const [nid, net] of Object.entries(doc.nets)) {
    net.connections = net.connections.filter((c) => c.componentId !== componentId);
    if (net.connections.length === 0) delete doc.nets[nid];
  }
  for (const [wid, w] of Object.entries(doc.wires)) {
    if (w.from.componentId === componentId || w.to.componentId === componentId || !doc.nets[w.netId]) delete doc.wires[wid];
  }
  for (const [mid, m] of Object.entries(doc.mates)) {
    if (m.a.componentId === componentId || m.b.componentId === componentId) delete doc.mates[mid];
  }
}

function addComponent(doc: ProjectDoc, id: string, partId: string, position: Vec3, label?: string): void {
  doc.components[id] = {
    id,
    partId,
    ...(label !== undefined ? { label } : {}),
    transform: { position, rotation: [0, 0, 0, 1] },
  };
}

function replacePart(doc: ProjectDoc, componentId: string, partId: string): void {
  doc.components[componentId].partId = partId;
}

function move(doc: ProjectDoc, componentId: string, position: Vec3): void {
  doc.components[componentId].transform.position = position;
}

function addNet(doc: ProjectDoc, netId: string, kind: 'signal' | 'power' | 'ground', pins: string[]): void {
  doc.nets[netId] = {
    id: netId,
    kind,
    connections: pins.map((p) => {
      const [componentId, pinId] = splitPinRef(p);
      return { componentId, pinId };
    }),
  };
}

export const BENCH_CASES: BenchCase[] = [
  // ── Clean controls (must not be flagged with errors/warnings) ──
  ...TEMPLATES.map((t) => ({
    id: `control-${t.id.replace(/^tpl-/, '')}`,
    base: t.id,
    faulty: false,
    build: () => structuredClone(t),
  })),
  {
    id: 'control-weather-no-buzzer',
    base: 'weather-station',
    faulty: false,
    build: () => {
      const d = base('weather-station');
      removeComponent(d, 'buzzer');
      return d;
    },
  },
  {
    id: 'control-plant-no-button',
    base: 'plant-waterer',
    faulty: false,
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'button');
      return d;
    },
  },
  {
    id: 'control-dustbin-no-oled',
    base: 'smart-dustbin',
    faulty: false,
    build: () => {
      const d = base('smart-dustbin');
      removeComponent(d, 'oled');
      return d;
    },
  },
  {
    id: 'control-linefollower-no-caster',
    base: 'line-follower',
    faulty: false,
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'caster');
      return d;
    },
  },

  // ── ERC faults ──
  {
    id: 'erc-missing-ground-ir',
    base: 'line-follower',
    faulty: true,
    fault: 'IR sensor ground removed',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'gnd', 'ir-left.GND');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-buzzer',
    base: 'weather-station',
    faulty: true,
    fault: 'buzzer ground removed',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'gnd', 'buzzer.MINUS');
      return d;
    },
  },
  {
    id: 'erc-missing-ground-battery',
    base: 'line-follower',
    faulty: true,
    fault: 'battery negative disconnected from ground',
    expect: ['ERC_MISSING_GROUND'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'gnd', 'battery.MINUS');
      return d;
    },
  },
  {
    id: 'erc-gpio-motor-direct',
    base: 'line-follower',
    faulty: true,
    fault: 'motor wired directly to D2',
    expect: ['ERC_GPIO_OVERLOAD'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'm-left-a', ['uno.D2', 'motor-left.M+']);
      return d;
    },
  },
  {
    id: 'erc-gpio-sensor-power',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED VCC wired to a GPIO',
    expect: ['ERC_GPIO_OVERLOAD'],
    build: () => {
      const d = base('weather-station');
      movePinToNet(d, 'rail-5v', 'dht-data', 'oled.VCC');
      return d;
    },
  },
  {
    id: 'erc-pwm-l298n-ena',
    base: 'line-follower',
    faulty: true,
    fault: 'L298N ENA on non-PWM D4',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'ena', ['uno.D4', 'driver.ENA']);
      return d;
    },
  },
  {
    id: 'erc-pwm-servo',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'servo signal on non-PWM D4',
    expect: ['ERC_PWM_CAPABILITY'],
    build: () => {
      const d = base('obstacle-rover');
      setNetPins(d, 'servo-sig', ['uno.D4', 'servo.SIG']);
      return d;
    },
  },
  {
    id: 'erc-i2c-sda-wrong-pin',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SDA wired to D7',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-sda', ['oled.SDA', 'uno.D7']);
      return d;
    },
  },
  {
    id: 'erc-i2c-scl-wrong-pin',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SCL wired to D8',
    expect: ['ERC_I2C_PIN_MISMATCH'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-scl', ['oled.SCL', 'uno.D8']);
      return d;
    },
  },
  {
    id: 'erc-i2c-short',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED SCL and SDA shorted',
    expect: ['ERC_I2C_SHORT'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'i2c-scl', ['oled.SCL', 'oled.SDA', 'uno.A4']);
      return d;
    },
  },
  {
    id: 'erc-i2c-address-collision',
    base: 'weather-station',
    faulty: true,
    fault: 'two OLEDs at 0x3C',
    expect: ['ERC_I2C_ADDRESS_COLLISION'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'oled2', 'ssd1306-oled-i2c', [70, 0, 0], 'OLED 2');
      d.nets['i2c-sda'].connections.push({ componentId: 'oled2', pinId: 'SDA' });
      d.nets['i2c-scl'].connections.push({ componentId: 'oled2', pinId: 'SCL' });
      d.nets['rail-5v'].connections.push({ componentId: 'oled2', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'oled2', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-analog-on-digital',
    base: 'plant-waterer',
    faulty: true,
    fault: 'soil AO wired to D4',
    expect: ['ERC_ANALOG_REQUIRES_ADC'],
    build: () => {
      const d = base('plant-waterer');
      setNetPins(d, 'soil-ao', ['soil.AO', 'uno.D4']);
      return d;
    },
  },
  {
    id: 'erc-unconnected-power',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED VCC left floating',
    expect: ['ERC_UNCONNECTED_POWER'],
    build: () => {
      const d = base('weather-station');
      removePinFromNet(d, 'rail-5v', 'oled.VCC');
      return d;
    },
  },
  {
    id: 'erc-led-no-resistor',
    base: 'weather-station',
    faulty: true,
    fault: 'LED wired directly to D12',
    expect: ['ERC_LED_NO_RESISTOR'],
    build: () => {
      const d = base('weather-station');
      addComponent(d, 'led2', 'led-5mm', [70, 30, 0], 'Extra LED');
      addNet(d, 'led2-sig', 'signal', ['uno.D12', 'led2.A']);
      d.nets['gnd'].connections.push({ componentId: 'led2', pinId: 'K' });
      return d;
    },
  },
  {
    id: 'erc-output-conflict',
    base: 'line-follower',
    faulty: true,
    fault: 'two IR outputs tied to D2',
    expect: ['ERC_OUTPUT_CONFLICT'],
    build: () => {
      const d = base('line-follower');
      setNetPins(d, 'ir-right-out', ['ir-left.OUT', 'ir-right.OUT', 'uno.D2']);
      delete d.nets['ir-left-out'];
      for (const [wid, w] of Object.entries(d.wires)) if (w.netId === 'ir-left-out') delete d.wires[wid];
      return d;
    },
  },
  {
    id: 'erc-board-pin-short',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'D4 tied to D10/TRIG',
    expect: ['ERC_BOARD_PIN_SHORT'],
    build: () => {
      const d = base('obstacle-rover');
      movePinToNet(d, 'in4', 'trig', 'uno.D4');
      return d;
    },
  },
  {
    id: 'erc-uart-conflict',
    base: 'weather-station',
    faulty: true,
    fault: 'buzzer on D1 while Serial is used',
    expect: ['ERC_UART_CONFLICT'],
    build: () => {
      const d = base('weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'uno.D1']);
      return d;
    },
  },
  {
    id: 'erc-multiple-sources',
    base: 'line-follower',
    faulty: true,
    fault: '9V battery added in parallel with 2S pack',
    expect: ['ERC_MULTIPLE_POWER_SOURCES'],
    build: () => {
      const d = base('line-follower');
      addComponent(d, 'battery2', 'battery-9v-pp3', [0, -160, 0], '9V battery');
      d.nets['vin'].connections.push({ componentId: 'battery2', pinId: 'PLUS' });
      d.nets['gnd'].connections.push({ componentId: 'battery2', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'erc-no-motor-driver',
    base: 'line-follower',
    faulty: true,
    fault: 'L298N removed',
    expect: ['ERC_NO_MOTOR_DRIVER'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'driver');
      return d;
    },
  },
  {
    id: 'erc-no-pump-driver',
    base: 'plant-waterer',
    faulty: true,
    fault: 'relay removed',
    expect: ['ERC_NO_PUMP_DRIVER'],
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'relay');
      return d;
    },
  },
  {
    id: 'erc-voltage-mismatch-5v-on-3v3',
    base: 'line-follower',
    faulty: true,
    fault: 'IR sensor powered from 3V3',
    expect: ['ERC_VOLTAGE_MISMATCH'],
    build: () => {
      const d = base('line-follower');
      removePinFromNet(d, 'rail-5v', 'ir-left.VCC');
      addNet(d, 'rail-3v3', 'power', ['uno.3V3', 'ir-left.VCC']);
      return d;
    },
  },
  {
    id: 'erc-vin-range-4aa',
    base: 'line-follower',
    faulty: true,
    fault: '4xAA pack on VIN',
    expect: ['ERC_VIN_RANGE'],
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'battery-4xaa');
      return d;
    },
  },
  {
    id: 'erc-unknown-part',
    base: 'weather-station',
    faulty: true,
    fault: 'unknown part id',
    expect: ['ERC_UNKNOWN_PART'],
    build: () => {
      const d = base('weather-station');
      d.components.dht.partId = 'dht99';
      return d;
    },
  },
  {
    id: 'erc-pin-in-two-nets',
    base: 'weather-station',
    faulty: true,
    fault: 'DHT DATA in two nets',
    expect: ['ERC_PIN_IN_MULTIPLE_NETS'],
    build: () => {
      const d = base('weather-station');
      d.nets['gnd'].connections.push({ componentId: 'dht', pinId: 'DATA' });
      return d;
    },
  },
  {
    id: 'erc-wire-not-in-net',
    base: 'weather-station',
    faulty: true,
    fault: 'wire endpoint not in its net',
    expect: ['ERC_WIRE_NOT_IN_NET'],
    build: () => {
      const d = base('weather-station');
      d.wires['bogus'] = {
        id: 'bogus',
        netId: 'dht-data',
        from: { componentId: 'dht', pinId: 'DATA' },
        to: { componentId: 'uno', pinId: 'D3' },
      };
      return d;
    },
  },

  // ── Power faults (T2) ──
  {
    id: 'pwr-9v-pp3-rover',
    base: 'line-follower',
    faulty: true,
    fault: '9V PP3 instead of 2S 18650',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG'],
    check: (doc, codes) => codes.includes('PWR_BATTERY_DISCHARGE_RATE') && codes.includes('PWR_VIN_SAG'),
    build: () => {
      const d = base('line-follower');
      replacePart(d, 'battery', 'battery-9v-pp3');
      return d;
    },
  },
  {
    id: 'pwr-9v-pp3-obstacle',
    base: 'obstacle-rover',
    faulty: true,
    fault: '9V PP3 on obstacle rover',
    expect: ['PWR_BATTERY_DISCHARGE_RATE', 'PWR_VIN_SAG'],
    build: () => {
      const d = base('obstacle-rover');
      replacePart(d, 'battery', 'battery-9v-pp3');
      return d;
    },
  },
  {
    id: 'pwr-cap-recommended',
    base: 'line-follower',
    faulty: true,
    fault: 'bulk capacitor removed',
    expect: ['PWR_CAP_RECOMMENDED'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'cap');
      return d;
    },
  },
  {
    id: 'pwr-motors-on-usb-rail',
    base: 'line-follower',
    faulty: true,
    fault: 'motor driver VM fed from the board 5V rail',
    expect: ['PWR_REGULATOR_OVERLOAD', 'PWR_MOTOR_STALL_SAG'],
    build: () => {
      const d = base('line-follower');
      removeComponent(d, 'battery');
      setNetPins(d, 'vin', ['driver.12V', 'uno.5V', 'ir-left.VCC', 'ir-right.VCC', 'cap.PLUS']);
      return d;
    },
  },
  {
    id: 'pwr-pump-on-usb-rail',
    base: 'plant-waterer',
    faulty: true,
    fault: 'pump supplied from the board 5V rail',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('plant-waterer');
      removeComponent(d, 'pump-psu');
      setNetPins(d, 'pump-power', ['relay.COM', 'uno.5V', 'soil.VCC', 'relay.VCC', 'lcd.VCC']);
      return d;
    },
  },
  {
    id: 'pwr-9v-pp3-weather',
    base: 'weather-station',
    faulty: false,
    fault: '9V PP3 on a low-current weather station is acceptable (control)',
    build: () => {
      const d = base('weather-station');
      // Weather station is USB powered; adding a 9V battery on VIN would be out of range? 9V is in 7-12V,
      // and current is tiny, so this should stay clean.
      addComponent(d, 'battery', 'battery-9v-pp3', [0, -110, 0], '9V battery');
      addNet(d, 'vin', 'power', ['battery.PLUS', 'uno.VIN']);
      d.nets['gnd'].connections.push({ componentId: 'battery', pinId: 'MINUS' });
      return d;
    },
  },


  // ── ESP32 faults ──
  {
    id: 'erc-esp32-strapping-gpio12',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer wired to strapping pin GPIO12',
    expect: ['ERC_STRAPPING_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO12']);
      return d;
    },
  },
  {
    id: 'erc-esp32-input-only',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'buzzer driven by input-only GPIO34',
    expect: ['ERC_INPUT_ONLY_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      setNetPins(d, 'buzzer-sig', ['buzzer.PLUS', 'esp32.GPIO34']);
      return d;
    },
  },
  {
    id: 'erc-esp32-flash-pin',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'button wired to flash pin GPIO6',
    expect: ['ERC_FLASH_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'btn', 'push-button', [70, 20, 0], 'Button');
      addNet(d, 'btn-sig', 'signal', ['btn.A', 'esp32.GPIO6']);
      d.nets['gnd'].connections.push({ componentId: 'btn', pinId: 'B' });
      return d;
    },
  },
  {
    id: 'erc-esp32-adc2-wifi-conflict',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'soil analog output on ADC2 pin GPIO4 with Wi-Fi firmware',
    expect: ['ERC_ADC2_WIFI_CONFLICT'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'soil', 'soil-moisture-sensor', [-80, -80, 0], 'Soil');
      addNet(d, 'soil-ao', 'signal', ['soil.AO', 'esp32.GPIO4']);
      d.nets['rail-3v3'].connections.push({ componentId: 'soil', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'soil', pinId: 'GND' });
      return d;
    },
  },
  {
    id: 'erc-5v-on-3v3-pin',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'HC-SR04 ECHO (5V) wired to 3.3V-only GPIO17',
    expect: ['ERC_5V_ON_3V3_PIN'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'sonar', 'hc-sr04', [-75, -80, 0], 'HC-SR04');
      addComponent(d, 'psu', 'usb-power-5v', [-75, -120, 0], '5V supply');
      addNet(d, 'sonar-vcc', 'power', ['sonar.VCC', 'psu.PLUS']);
      addNet(d, 'sonar-trig', 'signal', ['sonar.TRIG', 'esp32.GPIO18']);
      addNet(d, 'sonar-echo', 'signal', ['sonar.ECHO', 'esp32.GPIO17']);
      d.nets['gnd'].connections.push({ componentId: 'sonar', pinId: 'GND' }, { componentId: 'psu', pinId: 'MINUS' });
      return d;
    },
  },
  {
    id: 'pwr-esp32-3v3-overload',
    base: 'esp32-weather-station',
    faulty: true,
    fault: 'servo + Wi-Fi burst exceed the 3.3V regulator budget',
    expect: ['PWR_REGULATOR_OVERLOAD'],
    build: () => {
      const d = base('esp32-weather-station');
      addComponent(d, 'servo', 'sg90-servo', [70, 15, 0], 'Servo');
      addNet(d, 'servo-sig', 'signal', ['servo.SIG', 'esp32.GPIO26']);
      d.nets['rail-3v3'].connections.push({ componentId: 'servo', pinId: 'VCC' });
      d.nets['gnd'].connections.push({ componentId: 'servo', pinId: 'GND' });
      return d;
    },
  },

  // ── Mechanical faults ──
  {
    id: 'mech-collision-motor-driver',
    base: 'line-follower',
    faulty: true,
    fault: 'right motor placed over the driver',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('line-follower');
      move(d, 'motor-right', [40, 80, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-oled-uno',
    base: 'weather-station',
    faulty: true,
    fault: 'OLED placed on top of the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('weather-station');
      move(d, 'oled', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-ultrasonic-uno',
    base: 'obstacle-rover',
    faulty: true,
    fault: 'HC-SR04 placed on top of the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('obstacle-rover');
      move(d, 'ultrasonic', [0, 0, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-oled-servo',
    base: 'smart-dustbin',
    faulty: true,
    fault: 'OLED placed over the servo',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('smart-dustbin');
      move(d, 'oled', [55, -40, 0]);
      return d;
    },
  },
  {
    id: 'mech-collision-lcd-uno',
    base: 'plant-waterer',
    faulty: true,
    fault: 'LCD placed over the Uno',
    expect: ['MECH_COLLISION'],
    build: () => {
      const d = base('plant-waterer');
      move(d, 'lcd', [0, 0, 0]);
      return d;
    },
  },
];
