import type { TemplateSpec } from '../build.js';

export const LIGHT_TRAFFIC_SYSTEM_SKETCH = `// Breadbox premade: Light-Detected Traffic System (Arduino Uno)
// Reads the LDR module on A0 (bright light -> higher ADC reading in Breadbox sim).
// - Daylight: cycles Green (3s) -> Yellow (1s) -> Red (3s) with pedestrian chirp.
// - Night / Dusk: automatic amber caution blink + gentle pedestrian buzz pulse.

const uint8_t LDR_PIN = A0;
const uint8_t RED_LED = 11;
const uint8_t YELLOW_LED = 10;
const uint8_t GREEN_LED = 9;
const uint8_t BUZZER_PIN = 6;

// Hysteresis prevents rapid mode chatter around twilight (~35% - 42% light).
const int NIGHT_ENTER_ADC = 360;
const int NIGHT_EXIT_ADC = 430;

const unsigned long GREEN_MS = 3000UL;
const unsigned long YELLOW_MS = 1000UL;
const unsigned long RED_MS = 3000UL;
const unsigned long CAUTION_BLINK_MS = 500UL;
const unsigned long CAUTION_BUZZ_PERIOD_MS = 2000UL;
const unsigned long TELEMETRY_MS = 500UL;

enum DayPhase { PHASE_GREEN, PHASE_YELLOW, PHASE_RED };

bool nightMode = false;
DayPhase phase = PHASE_GREEN;
bool cautionAmberOn = false;
unsigned long phaseStartMs = 0;
unsigned long lastBlinkMs = 0;
unsigned long lastBuzzMs = 0;
unsigned long lastLogMs = 0;

void setLights(bool red, bool yellow, bool green) {
  digitalWrite(RED_LED, red ? HIGH : LOW);
  digitalWrite(YELLOW_LED, yellow ? HIGH : LOW);
  digitalWrite(GREEN_LED, green ? HIGH : LOW);
}

void logTelemetry(int adc, const char* phaseName) {
  int lightPct = (int)((adc * 100L) / 1023L);
  Serial.print("LIGHT=");
  Serial.print(lightPct);
  Serial.print("% ADC=");
  Serial.print(adc);
  Serial.print(" MODE=");
  Serial.print(nightMode ? "NIGHT" : "DAY");
  Serial.print(" PHASE=");
  Serial.println(phaseName);
}

void setup() {
  pinMode(RED_LED, OUTPUT);
  pinMode(YELLOW_LED, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  setLights(false, false, true);
  Serial.begin(9600);
  unsigned long now = millis();
  phaseStartMs = now;
  lastBlinkMs = now;
  lastBuzzMs = now;
  Serial.println("Light-detected traffic system ready");
}

void loop() {
  unsigned long now = millis();
  int adc = analogRead(LDR_PIN);

  bool prevNight = nightMode;
  if (!nightMode && adc < NIGHT_ENTER_ADC) {
    nightMode = true;
    cautionAmberOn = true;
    lastBlinkMs = now;
    lastBuzzMs = now;
    setLights(false, true, false);
    logTelemetry(adc, "CAUTION_ON");
  } else if (nightMode && adc > NIGHT_EXIT_ADC) {
    nightMode = false;
    phase = PHASE_GREEN;
    phaseStartMs = now;
    setLights(false, false, true);
    tone(BUZZER_PIN, 1800, 80);
    logTelemetry(adc, "GREEN");
  }

  const char* phaseName = "GREEN";
  if (nightMode) {
    if (now - lastBlinkMs >= CAUTION_BLINK_MS) {
      lastBlinkMs = now;
      cautionAmberOn = !cautionAmberOn;
      setLights(false, cautionAmberOn, false);
    }
    if (now - lastBuzzMs >= CAUTION_BUZZ_PERIOD_MS) {
      lastBuzzMs = now;
      tone(BUZZER_PIN, 1200, 60);
    }
    phaseName = cautionAmberOn ? "CAUTION_ON" : "CAUTION_OFF";
  } else {
    unsigned long elapsed = now - phaseStartMs;
    if (phase == PHASE_GREEN && elapsed >= GREEN_MS) {
      phase = PHASE_YELLOW;
      phaseStartMs = now;
      setLights(false, true, false);
      logTelemetry(adc, "YELLOW");
    } else if (phase == PHASE_YELLOW && elapsed >= YELLOW_MS) {
      phase = PHASE_RED;
      phaseStartMs = now;
      setLights(true, false, false);
      logTelemetry(adc, "RED");
    } else if (phase == PHASE_RED && elapsed >= RED_MS) {
      phase = PHASE_GREEN;
      phaseStartMs = now;
      setLights(false, false, true);
      tone(BUZZER_PIN, 1800, 80);
      logTelemetry(adc, "GREEN");
    }
    phaseName = phase == PHASE_GREEN ? "GREEN" : (phase == PHASE_YELLOW ? "YELLOW" : "RED");
  }

  if (prevNight == nightMode && now - lastLogMs >= TELEMETRY_MS) {
    lastLogMs = now;
    logTelemetry(adc, phaseName);
  }
  delay(25);
}
`;

export const LIGHT_TRAFFIC_SYSTEM_SPEC: TemplateSpec = {
  id: 'light-traffic-system',
  name: 'Light-Detected Traffic System',
  description: 'LDR ambient light sensor drives a 3-LED traffic signal: normal cycle by day, amber caution blink with pedestrian buzz at night.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'ldr', partId: 'ldr-module', label: 'LDR Light Sensor', position: [-62, -38, 0] },
    { id: 'led-red', partId: 'led-5mm', label: 'Red Signal LED', position: [60, -34, 0] },
    { id: 'res-red', partId: 'resistor-220', label: 'Red 220Ω', position: [40, -34, 0] },
    { id: 'led-yellow', partId: 'led-5mm-yellow', label: 'Yellow Signal LED', position: [60, -14, 0] },
    { id: 'res-yellow', partId: 'resistor-220', label: 'Yellow 220Ω', position: [40, -14, 0] },
    { id: 'led-green', partId: 'led-5mm-green', label: 'Green Signal LED', position: [60, 6, 0] },
    { id: 'res-green', partId: 'resistor-220', label: 'Green 220Ω', position: [40, 6, 0] },
    { id: 'buzzer', partId: 'piezo-buzzer', label: 'Pedestrian Buzzer', position: [-56, 22, 0] },
  ],
  nets: [
    { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'ldr.VCC'] },
    {
      id: 'gnd',
      kind: 'ground',
      pins: ['uno.GND1', 'uno.GND2', 'ldr.GND', 'led-red.K', 'led-yellow.K', 'led-green.K', 'buzzer.MINUS'],
    },
    { id: 'ldr-ao', kind: 'signal', pins: ['ldr.AO', 'uno.A0'] },
    { id: 'red-ctrl', kind: 'signal', pins: ['uno.D11', 'res-red.1'] },
    { id: 'red-anode', kind: 'signal', pins: ['res-red.2', 'led-red.A'] },
    { id: 'yellow-ctrl', kind: 'signal', pins: ['uno.D10', 'res-yellow.1'] },
    { id: 'yellow-anode', kind: 'signal', pins: ['res-yellow.2', 'led-yellow.A'] },
    { id: 'green-ctrl', kind: 'signal', pins: ['uno.D9', 'res-green.1'] },
    { id: 'green-anode', kind: 'signal', pins: ['res-green.2', 'led-green.A'] },
    { id: 'buzzer-sig', kind: 'signal', pins: ['uno.D6', 'buzzer.PLUS'] },
  ],
  firmware: {
    entry: 'light_traffic_system.ino',
    files: { 'light_traffic_system.ino': LIGHT_TRAFFIC_SYSTEM_SKETCH },
    libraries: [],
  },
  simulation: { environment: 'workbench' },
  build: {
    rigType: 'traffic-light',
    environment: { ldr: 0.85 },
    cad: [
      {
        kind: 'enclosure',
        options: {
          name: 'Traffic Light Head Housing',
          wallMm: 2.4,
          marginMm: 6,
          clearanceMm: 0.3,
          ventCount: 2,
          filletMm: 4,
        },
      },
      {
        kind: 'custom',
        options: {
          name: 'Mast Base and Pole',
          custom: {
            name: 'Mast Base and Pole',
            primitives: [
              { name: 'mast-base', type: 'box', size: [120, 120, 12], position: [0, 0, 6] },
              { name: 'mast-collar', type: 'cylinder', size: [18, 16], position: [0, 0, 19], segments: 24 },
              { name: 'mast-pole', type: 'cylinder', size: [9, 142], position: [0, 0, 96], segments: 24 },
            ],
          },
        },
      },
      {
        kind: 'plate',
        options: {
          name: 'LED and LDR Driver Board',
          thicknessMm: 3,
          marginMm: 6,
          filletMm: 4,
          slotCount: 2,
          holeDiameterMm: 3.2,
        },
      },
      {
        kind: 'standoffs',
        options: {
          name: 'Uno Mounting Standoffs',
          targetComponentId: 'uno',
          pillarHeightMm: 8,
          holeDiameterMm: 3.2,
        },
      },
    ],
    quickTestHint: 'Toggle Day/Dusk/Night or drag the Light slider to switch between normal traffic cycle and night caution blink.',
  },
};
