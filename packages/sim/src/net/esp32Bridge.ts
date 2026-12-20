// SPDX-License-Identifier: AGPL-3.0-only
/**
 * ESP32 virtual peripheral bridge descriptor and event coordinator.
 *
 * Maps virtual Wi-Fi, MQTT, BLE, I2C, SPI, and ADC2-conflict events cleanly for
 * simulation harnesses without opening sockets, calling host BLE APIs, or
 * claiming real hardware peripheral emulation.
 */
import { MockMqttBroker, type MqttBrokerOptions, type MqttBrokerStats } from './mqtt.js';
import { MockWifiStateMachine, type MockWifiOptions, type WifiSnapshot } from './wifi.js';

export const ESP32_PIN_GROUPS = {
  adc1: [32, 33, 34, 35, 36, 39] as readonly number[],
  adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27] as readonly number[],
  inputOnly: [34, 35, 36, 39] as readonly number[],
  strapping: [0, 2, 5, 12, 15] as readonly number[],
  flashSpi: [6, 7, 8, 9, 10, 11] as readonly number[],
  defaultI2c: { sda: 21, scl: 22 },
  defaultSpiVspi: { mosi: 23, miso: 19, sclk: 18, cs: 5 },
  defaultSpiHspi: { mosi: 13, miso: 12, sclk: 14, cs: 15 },
} as const;

export type Esp32BleState = 'idle' | 'advertising' | 'scanning' | 'connected';

export interface Esp32BleDescriptor {
  state: Esp32BleState;
  deviceName: string | null;
  serviceUuids: string[];
  characteristics: Record<string, string>;
}

export type Esp32BridgeDomain = 'wifi' | 'mqtt' | 'ble' | 'i2c' | 'spi' | 'adc2';

export interface Esp32BridgeEvent {
  seq: number;
  atMs: number;
  domain: Esp32BridgeDomain;
  kind: string;
  summary: string;
  data?: Record<string, unknown>;
}

export interface Esp32I2cTransfer {
  bus?: 0 | 1;
  address: number;
  direction: 'write' | 'read';
  bytes: number[];
  ack?: boolean;
}

export interface Esp32SpiTransfer {
  bus?: 'VSPI' | 'HSPI';
  csPin?: number;
  clockHz?: number;
  mode?: 0 | 1 | 2 | 3;
  tx: number[];
  rx?: number[];
}

export interface Esp32AdcReadCheck {
  ok: boolean;
  gpio: number;
  adcUnit: 1 | 2 | null;
  conflict: boolean;
  reason?: string;
}

export interface Esp32PeripheralBridgeDescriptor {
  mode: 'virtual-mock-bridge';
  realNetworkAccess: false;
  realHardwareAccess: false;
  honestNotice: string;
  wifi: WifiSnapshot;
  mqtt: MqttBrokerStats;
  ble: Esp32BleDescriptor;
  buses: {
    i2c: { sda: number; scl: number; transferCount: number };
    spi: { vspi: typeof ESP32_PIN_GROUPS.defaultSpiVspi; hspi: typeof ESP32_PIN_GROUPS.defaultSpiHspi; transferCount: number };
  };
  adc2ConflictActive: boolean;
  adc2ConflictCount: number;
  eventCount: number;
}

export type Esp32BridgeEventListener = (event: Esp32BridgeEvent) => void;

export interface Esp32PeripheralBridgeOptions {
  wifi?: MockWifiStateMachine | MockWifiOptions;
  mqtt?: MockMqttBroker | MqttBrokerOptions;
  maxEvents?: number;
}

export class Esp32PeripheralBridge {
  readonly wifi: MockWifiStateMachine;
  readonly mqtt: MockMqttBroker;

  private readonly maxEvents: number;
  private readonly events: Esp32BridgeEvent[] = [];
  private readonly listeners = new Set<Esp32BridgeEventListener>();
  private readonly attachedMqttClients = new Set<string>();
  private readonly bleCharacteristics = new Map<string, string>();

  private seq = 0;
  private bleState: Esp32BleState = 'idle';
  private bleDeviceName: string | null = null;
  private bleServiceUuids: string[] = [];
  private i2cTransferCount = 0;
  private spiTransferCount = 0;
  private adc2ConflictCount = 0;

  constructor(options: Esp32PeripheralBridgeOptions = {}) {
    this.wifi =
      options.wifi instanceof MockWifiStateMachine ? options.wifi : new MockWifiStateMachine(options.wifi);
    this.mqtt = options.mqtt instanceof MockMqttBroker ? options.mqtt : new MockMqttBroker(options.mqtt);
    this.maxEvents = Math.max(10, Math.floor(options.maxEvents ?? 1000));

    this.wifi.onEvent((ev) => {
      this.pushEvent('wifi', ev.type, this.summarizeWifiEvent(ev), ev as unknown as Record<string, unknown>);
      if (ev.type === 'disconnected' && ev.unexpected) {
        // Propagate unexpected Wi-Fi drop to all attached MQTT clients so LWT fires deterministically.
        for (const clientId of [...this.attachedMqttClients]) {
          this.mqtt.unexpectedDisconnect(clientId, this.wifi.getNowMs());
          this.pushEvent('mqtt', 'transport_lost', `MQTT client "${clientId}" lost Wi-Fi link`, {
            clientId,
            reasonCode: ev.reasonCode,
          });
        }
      }
    });
  }

  onEvent(listener: Esp32BridgeEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Register an MQTT client whose transport depends on the virtual Wi-Fi link. */
  attachMqttClient(clientId: string): void {
    this.attachedMqttClients.add(clientId);
  }

  detachMqttClient(clientId: string): boolean {
    return this.attachedMqttClients.delete(clientId);
  }

  /** Advance virtual clock for both Wi-Fi state machine and MQTT keep-alive checks. */
  advanceMs(deltaMs: number): Esp32PeripheralBridgeDescriptor {
    this.wifi.advanceMs(deltaMs);
    const expired = this.mqtt.checkKeepAlive(this.wifi.getNowMs());
    for (const clientId of expired) {
      this.pushEvent('mqtt', 'keepalive_expired', `MQTT client "${clientId}" expired keep-alive`, { clientId });
    }
    return this.getDescriptor();
  }

  /** Check whether an ADC read on the given ESP32 GPIO conflicts with active Wi-Fi. */
  recordAdcRead(gpio: number): Esp32AdcReadCheck {
    const isAdc1 = ESP32_PIN_GROUPS.adc1.includes(gpio);
    const isAdc2 = ESP32_PIN_GROUPS.adc2.includes(gpio);
    if (!isAdc1 && !isAdc2) {
      return {
        ok: false,
        gpio,
        adcUnit: null,
        conflict: false,
        reason: `GPIO${gpio} is not an ADC-capable pin on classic ESP32`,
      };
    }
    if (isAdc2 && this.wifi.isRadioActive()) {
      this.adc2ConflictCount += 1;
      const reason = `GPIO${gpio} belongs to ADC2, which cannot be read while Wi-Fi radio is active (${this.wifi.getState()})`;
      this.pushEvent('adc2', 'conflict', reason, { gpio, wifiState: this.wifi.getState() });
      return {
        ok: false,
        gpio,
        adcUnit: 2,
        conflict: true,
        reason,
      };
    }
    return {
      ok: true,
      gpio,
      adcUnit: isAdc1 ? 1 : 2,
      conflict: false,
    };
  }

  recordI2cTransfer(transfer: Esp32I2cTransfer): Esp32BridgeEvent {
    if (!Number.isInteger(transfer.address) || transfer.address < 0 || transfer.address > 0x7f) {
      throw new Error(`Invalid 7-bit I2C address: ${transfer.address}`);
    }
    this.i2cTransferCount += 1;
    const bus = transfer.bus ?? 0;
    const addrHex = `0x${transfer.address.toString(16).padStart(2, '0')}`;
    const bytes = transfer.bytes.map((b) => b & 0xff);
    const ack = transfer.ack ?? true;
    return this.pushEvent(
      'i2c',
      transfer.direction,
      `I2C${bus} ${transfer.direction.toUpperCase()} ${addrHex} (${bytes.length} byte${bytes.length === 1 ? '' : 's'}) ${ack ? 'ACK' : 'NACK'}`,
      { bus, address: transfer.address, direction: transfer.direction, bytes, ack },
    );
  }

  recordSpiTransfer(transfer: Esp32SpiTransfer): Esp32BridgeEvent {
    this.spiTransferCount += 1;
    const bus = transfer.bus ?? 'VSPI';
    const csPin = transfer.csPin ?? (bus === 'VSPI' ? ESP32_PIN_GROUPS.defaultSpiVspi.cs : ESP32_PIN_GROUPS.defaultSpiHspi.cs);
    const mode = transfer.mode ?? 0;
    const clockHz = Math.max(1, Math.floor(transfer.clockHz ?? 1_000_000));
    const tx = transfer.tx.map((b) => b & 0xff);
    const rx = (transfer.rx ?? tx.map(() => 0)).map((b) => b & 0xff);
    return this.pushEvent(
      'spi',
      'transfer',
      `${bus} CS=GPIO${csPin} mode=${mode} (${tx.length} byte${tx.length === 1 ? '' : 's'})`,
      { bus, csPin, mode, clockHz, tx, rx },
    );
  }

  bleStartAdvertising(deviceName: string, serviceUuids: string[] = []): Esp32BridgeEvent {
    this.bleState = 'advertising';
    this.bleDeviceName = deviceName;
    this.bleServiceUuids = [...serviceUuids];
    return this.pushEvent('ble', 'advertising', `BLE advertising as "${deviceName}"`, {
      deviceName,
      serviceUuids: [...serviceUuids],
    });
  }

  bleStopAdvertising(): Esp32BridgeEvent {
    this.bleState = 'idle';
    return this.pushEvent('ble', 'stopped', 'BLE advertising stopped', {});
  }

  bleWriteCharacteristic(uuid: string, value: string): Esp32BridgeEvent {
    this.bleCharacteristics.set(uuid, value);
    return this.pushEvent('ble', 'char_write', `BLE write ${uuid}`, { uuid, value });
  }

  bleReadCharacteristic(uuid: string): string | null {
    const val = this.bleCharacteristics.get(uuid) ?? null;
    this.pushEvent('ble', 'char_read', `BLE read ${uuid}`, { uuid, found: val !== null });
    return val;
  }

  getEvents(filter?: { domain?: Esp32BridgeDomain; sinceSeq?: number }): Esp32BridgeEvent[] {
    return this.events.filter((ev) => {
      if (filter?.domain && ev.domain !== filter.domain) return false;
      if (filter?.sinceSeq !== undefined && ev.seq <= filter.sinceSeq) return false;
      return true;
    });
  }

  getDescriptor(): Esp32PeripheralBridgeDescriptor {
    const characteristics: Record<string, string> = {};
    for (const [k, v] of this.bleCharacteristics.entries()) {
      characteristics[k] = v;
    }
    return {
      mode: 'virtual-mock-bridge',
      realNetworkAccess: false,
      realHardwareAccess: false,
      honestNotice:
        'Virtual ESP32 peripheral bridge (in-memory Wi-Fi/MQTT/BLE/I2C/SPI/ADC2 conflict tracking). No real network egress or physical radio hardware is used.',
      wifi: this.wifi.getSnapshot(),
      mqtt: this.mqtt.getStats(),
      ble: {
        state: this.bleState,
        deviceName: this.bleDeviceName,
        serviceUuids: [...this.bleServiceUuids],
        characteristics,
      },
      buses: {
        i2c: { ...ESP32_PIN_GROUPS.defaultI2c, transferCount: this.i2cTransferCount },
        spi: {
          vspi: ESP32_PIN_GROUPS.defaultSpiVspi,
          hspi: ESP32_PIN_GROUPS.defaultSpiHspi,
          transferCount: this.spiTransferCount,
        },
      },
      adc2ConflictActive: this.wifi.isRadioActive(),
      adc2ConflictCount: this.adc2ConflictCount,
      eventCount: this.events.length,
    };
  }

  reset(): void {
    this.wifi.reset();
    this.mqtt.reset();
    this.events.length = 0;
    this.attachedMqttClients.clear();
    this.bleCharacteristics.clear();
    this.seq = 0;
    this.bleState = 'idle';
    this.bleDeviceName = null;
    this.bleServiceUuids = [];
    this.i2cTransferCount = 0;
    this.spiTransferCount = 0;
    this.adc2ConflictCount = 0;
  }

  private pushEvent(
    domain: Esp32BridgeDomain,
    kind: string,
    summary: string,
    data?: Record<string, unknown>,
  ): Esp32BridgeEvent {
    this.seq += 1;
    const event: Esp32BridgeEvent = {
      seq: this.seq,
      atMs: this.wifi.getNowMs(),
      domain,
      kind,
      summary,
      ...(data ? { data } : {}),
    };
    if (this.events.length >= this.maxEvents) {
      this.events.shift();
    }
    this.events.push(event);
    for (const listener of this.listeners) {
      listener(event);
    }
    return event;
  }

  private summarizeWifiEvent(ev: { type: string; [key: string]: unknown }): string {
    switch (ev.type) {
      case 'state_change':
        return `Wi-Fi ${String(ev.from)} -> ${String(ev.to)}`;
      case 'connected':
        return `Wi-Fi connected to "${String(ev.ssid)}" (${String(ev.ip)}, ${String(ev.rssiDbm)} dBm)`;
      case 'disconnected':
        return `Wi-Fi disconnected (${ev.unexpected ? 'unexpected' : 'graceful'}): ${String(ev.reason)}`;
      case 'connect_failed':
        return `Wi-Fi connect failed for "${String(ev.ssid)}": ${String(ev.reason)}`;
      case 'rssi_change':
        return `Wi-Fi RSSI ${String(ev.rssiDbm)} dBm`;
      case 'fault_injected':
        return `Wi-Fi fault set to ${String(ev.fault)}`;
      case 'scan_complete':
        return `Wi-Fi scan returned ${Array.isArray(ev.accessPoints) ? ev.accessPoints.length : 0} APs`;
      default:
        return `Wi-Fi event: ${ev.type}`;
    }
  }
}
