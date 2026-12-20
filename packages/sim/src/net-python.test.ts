// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  Esp32PeripheralBridge,
  MockMqttBroker,
  MockWifiStateMachine,
  WIFI_REASON_CODES,
  topicMatchesFilter,
  validateTopicFilter,
  validateTopicName,
} from './net/index.js';
import {
  detectPythonFramework,
  runSandboxedPython,
  validateContainedPath,
} from './pythonRuntime.js';

describe('MockWifiStateMachine', () => {
  it('transitions disconnected -> connecting -> connected with deterministic IP/RSSI', () => {
    const events: string[] = [];
    const wifi = new MockWifiStateMachine({
      connectDelayMs: 100,
      defaultRssiDbm: -61,
      defaultIpConfig: { ip: '10.0.0.15' },
    });
    wifi.onEvent((ev) => events.push(ev.type));

    expect(wifi.getState()).toBe('disconnected');
    expect(wifi.isRadioActive()).toBe(false);

    const s1 = wifi.connect({ ssid: 'LabNet' });
    expect(s1.state).toBe('connecting');
    expect(s1.radioActive).toBe(true);
    expect(s1.ipConfig).toBeNull();

    wifi.advanceMs(99);
    expect(wifi.getState()).toBe('connecting');

    const s2 = wifi.advanceMs(1);
    expect(s2.state).toBe('connected');
    expect(s2.ipConfig?.ip).toBe('10.0.0.15');
    expect(s2.rssiDbm).toBe(-61);
    expect(s2.channel).toBe(6);
    expect(s2.uptimeMs).toBe(0);

    const s3 = wifi.advanceMs(500);
    expect(s3.uptimeMs).toBe(500);
    expect(events).toContain('connected');
  });

  it('scans access points sorted by RSSI and validates credentials', () => {
    const wifi = new MockWifiStateMachine({
      connectDelayMs: 50,
      accessPoints: [
        { ssid: 'WeakAP', channel: 1, rssiDbm: -84, authRequired: false },
        { ssid: 'StrongAP', channel: 11, rssiDbm: -45, authRequired: true, password: 'secret' },
      ],
    });

    const scan = wifi.scan();
    expect(scan.map((ap) => ap.ssid)).toEqual(['StrongAP', 'WeakAP']);

    wifi.connect({ ssid: 'StrongAP', password: 'wrong' });
    wifi.advanceMs(50);
    expect(wifi.getState()).toBe('failed');
    expect(wifi.getSnapshot().lastReasonCode).toBe(WIFI_REASON_CODES.AUTH_FAIL);

    wifi.connect({ ssid: 'StrongAP', password: 'secret' });
    wifi.advanceMs(50);
    expect(wifi.getState()).toBe('connected');
    expect(wifi.getSnapshot().rssiDbm).toBe(-45);
    expect(wifi.getSnapshot().reconnectCount).toBe(0);

    wifi.disconnect();
    wifi.connect({ ssid: 'WeakAP' });
    wifi.advanceMs(50);
    expect(wifi.getState()).toBe('connected');
    expect(wifi.getSnapshot().reconnectCount).toBe(1);
  });

  it('injects auth_fail, ap_not_found, dhcp_timeout, beacon_lost, brownout_drop, and high_latency faults', () => {
    const wifi = new MockWifiStateMachine({ connectDelayMs: 50, defaultTimeoutMs: 500 });
    const disconnects: Array<{ unexpected: boolean; reasonCode: number }> = [];
    wifi.onEvent((ev) => {
      if (ev.type === 'disconnected') disconnects.push({ unexpected: ev.unexpected, reasonCode: ev.reasonCode });
    });

    wifi.injectFault('ap_not_found');
    wifi.connect({ ssid: 'Missing' });
    wifi.advanceMs(50);
    expect(wifi.getSnapshot().lastReasonCode).toBe(WIFI_REASON_CODES.NO_AP_FOUND);

    wifi.injectFault('auth_fail');
    wifi.connect({ ssid: 'Lab' });
    wifi.advanceMs(50);
    expect(wifi.getSnapshot().lastReasonCode).toBe(WIFI_REASON_CODES.AUTH_FAIL);

    wifi.injectFault('dhcp_timeout');
    wifi.connect({ ssid: 'Lab', timeoutMs: 300 });
    wifi.advanceMs(200);
    expect(wifi.getState()).toBe('connecting');
    wifi.advanceMs(100);
    expect(wifi.getState()).toBe('failed');
    expect(wifi.getSnapshot().lastReasonCode).toBe(WIFI_REASON_CODES.DHCP_TIMEOUT);

    wifi.injectFault('high_latency');
    expect(wifi.getSnapshot().latencyMs).toBe(450);
    expect(wifi.getSnapshot().packetLossRate).toBe(0.15);

    wifi.clearFault();
    expect(wifi.getSnapshot().latencyMs).toBe(12);
    wifi.connect({ ssid: 'Lab' });
    wifi.advanceMs(50);
    expect(wifi.getState()).toBe('connected');

    wifi.injectFault('beacon_lost');
    expect(wifi.getState()).toBe('disconnected');
    expect(disconnects).toEqual([{ unexpected: true, reasonCode: WIFI_REASON_CODES.BEACON_TIMEOUT }]);

    wifi.clearFault();
    wifi.connect({ ssid: 'Lab' });
    wifi.advanceMs(50);
    wifi.injectFault('brownout_drop');
    expect(wifi.getState()).toBe('disconnected');
    expect(disconnects[1]).toEqual({ unexpected: true, reasonCode: WIFI_REASON_CODES.BROWNOUT_RESET });
  });

  it('rejects invalid SSID lengths and produces reproducible seeded RSSI jitter', () => {
    const wifiA = new MockWifiStateMachine({ seed: 1234, connectDelayMs: 0, rssiJitterDbm: 4 });
    const wifiB = new MockWifiStateMachine({ seed: 1234, connectDelayMs: 0, rssiJitterDbm: 4 });

    expect(wifiA.connect({ ssid: '' }).state).toBe('failed');
    expect(wifiA.connect({ ssid: 'x'.repeat(33) }).state).toBe('failed');

    wifiA.connect({ ssid: 'Bench' });
    wifiB.connect({ ssid: 'Bench' });
    const traceA = Array.from({ length: 5 }, () => wifiA.advanceMs(100).rssiDbm);
    const traceB = Array.from({ length: 5 }, () => wifiB.advanceMs(100).rssiDbm);
    expect(traceA).toEqual(traceB);
  });
});

describe('MockMqttBroker', () => {
  it('validates topic names, filters, and MQTT 3.1.1 wildcard rules', () => {
    expect(validateTopicName('home/lab/temp').valid).toBe(true);
    expect(validateTopicName('').valid).toBe(false);
    expect(validateTopicName('home/+/temp').valid).toBe(false);
    expect(validateTopicName('home/#').valid).toBe(false);
    expect(validateTopicName('bad\0topic').valid).toBe(false);
    expect(validateTopicName('$SYS/broker/clients').valid).toBe(false);
    expect(validateTopicName('$SYS/broker/clients', { allowSysPublish: true }).valid).toBe(true);

    expect(validateTopicFilter('#').valid).toBe(true);
    expect(validateTopicFilter('home/+/temp').valid).toBe(true);
    expect(validateTopicFilter('home/#').valid).toBe(true);
    expect(validateTopicFilter('home/lab+/temp').valid).toBe(false);
    expect(validateTopicFilter('home/#/temp').valid).toBe(false);
    expect(validateTopicFilter('home/lab#').valid).toBe(false);

    expect(topicMatchesFilter('home/lab/temp', 'home/+/temp')).toBe(true);
    expect(topicMatchesFilter('home/lab/temp/c', 'home/+/temp')).toBe(false);
    expect(topicMatchesFilter('home/lab/temp/c', 'home/#')).toBe(true);
    expect(topicMatchesFilter('home', 'home/#')).toBe(true);
    expect(topicMatchesFilter('$SYS/stats/clients', '#')).toBe(false);
    expect(topicMatchesFilter('$SYS/stats/clients', '+/stats/clients')).toBe(false);
    expect(topicMatchesFilter('$SYS/stats/clients', '$SYS/#')).toBe(true);
  });

  it('deduplicates overlapping subscriptions and enforces QoS 0/1 flags + PUBACK', () => {
    const broker = new MockMqttBroker();
    broker.connect('sub1');
    const received: Array<{ topic: string; qos: number; packetId?: number }> = [];
    broker.onMessage('sub1', (msg) => {
      received.push({ topic: msg.topic, qos: msg.qos, packetId: msg.packetId });
    });

    broker.subscribe('sub1', 'sensors/+', 0);
    broker.subscribe('sub1', 'sensors/#', 1);

    broker.publish('sensors/temp', '23.5', { qos: 1 });
    expect(received).toHaveLength(1);
    expect(received[0].qos).toBe(1);
    expect(received[0].packetId).toBeDefined();

    const beforeAck = broker.getClients().find((c) => c.clientId === 'sub1');
    expect(beforeAck?.inFlightQos1).toBe(1);
    expect(broker.puback('sub1', received[0].packetId!)).toBe(true);
    const afterAck = broker.getClients().find((c) => c.clientId === 'sub1');
    expect(afterAck?.inFlightQos1).toBe(0);

    expect(() => broker.publish('sensors/temp', 'bad', { qos: 2 as 0 })).toThrow(/QoS/i);
  });

  it('handles retained messages and clearing with empty payload', () => {
    const broker = new MockMqttBroker();
    broker.publish('lab/status', 'online', { qos: 1, retain: true });
    expect(broker.getRetainedMessages()).toHaveLength(1);

    broker.connect('late-sub');
    const got: Array<{ payloadText: string; retain: boolean; qos: number }> = [];
    broker.onMessage('late-sub', (m) => got.push({ payloadText: m.payloadText, retain: m.retain, qos: m.qos }));
    broker.subscribe('late-sub', 'lab/#', 0);

    expect(got).toEqual([{ payloadText: 'online', retain: true, qos: 0 }]);

    broker.publish('lab/status', '', { retain: true });
    expect(broker.getRetainedMessages()).toHaveLength(0);
  });

  it('publishes LWT on unexpected disconnect and keep-alive timeout, not on graceful disconnect', () => {
    const broker = new MockMqttBroker();
    broker.connect('monitor');
    const lwtMessages: Array<{ topic: string; payloadText: string; isWill?: boolean }> = [];
    broker.onMessage('monitor', (m) => lwtMessages.push({ topic: m.topic, payloadText: m.payloadText, isWill: m.isWill }));
    broker.subscribe('monitor', 'devices/+/status', 1);

    // Graceful disconnect must suppress LWT
    broker.connect('dev-graceful', {
      will: { topic: 'devices/graceful/status', payload: 'offline', qos: 1, retain: true },
    });
    broker.disconnect('dev-graceful');
    expect(lwtMessages).toHaveLength(0);

    // Unexpected disconnect triggers LWT immediately
    broker.connect('dev-drop', {
      will: { topic: 'devices/drop/status', payload: 'lost', qos: 1, retain: true },
    });
    broker.unexpectedDisconnect('dev-drop', 1000);
    expect(lwtMessages).toHaveLength(1);
    expect(lwtMessages[0]).toEqual({ topic: 'devices/drop/status', payloadText: 'lost', isWill: true });

    // Keep-alive expiry (1.5 * 10s = 15s) triggers LWT
    broker.connect('dev-stale', {
      keepAliveSec: 10,
      nowMs: 1000,
      will: { topic: 'devices/stale/status', payload: 'timeout', qos: 0 },
    });
    expect(broker.checkKeepAlive(15_999)).toEqual([]);
    expect(broker.checkKeepAlive(16_001)).toEqual(['dev-stale']);
    expect(lwtMessages).toHaveLength(2);
    expect(lwtMessages[1].payloadText).toBe('timeout');
  });

  it('enforces payload, retained, subscription, and total message caps plus persistent QoS 1 queue', () => {
    const broker = new MockMqttBroker({
      maxPayloadBytes: 8,
      maxRetainedMessages: 1,
      maxSubscriptionsPerClient: 1,
      maxTotalMessages: 2,
    });

    broker.connect('c1', { cleanSession: false });
    broker.subscribe('c1', 'a/b', 1);
    expect(() => broker.subscribe('c1', 'c/d', 0)).toThrow(/max subscriptions/i);
    expect(() => broker.publish('a/b', '0123456789')).toThrow(/max size/i);

    broker.disconnect('c1');
    broker.publish('a/b', 'ok', { qos: 1, retain: true });
    expect(() => broker.publish('x/y', 'ok2', { retain: true })).toThrow(/retained message cap/i);

    const reconnected = broker.connect('c1', { cleanSession: false });
    expect(reconnected.sessionPresent).toBe(true);
    expect(broker.drainInbox('c1').map((m) => m.payloadText)).toEqual(['ok']);

    broker.publish('a/b', 'm2');
    expect(() => broker.publish('a/b', 'm3')).toThrow(/total message cap/i);
  });
});

describe('Esp32PeripheralBridge', () => {
  it('couples unexpected Wi-Fi drops to MQTT LWT and tracks ADC2 conflicts honestly', () => {
    const bridge = new Esp32PeripheralBridge({ wifi: { connectDelayMs: 50 } });
    const desc0 = bridge.getDescriptor();
    expect(desc0.mode).toBe('virtual-mock-bridge');
    expect(desc0.realNetworkAccess).toBe(false);
    expect(desc0.realHardwareAccess).toBe(false);
    expect(bridge.recordAdcRead(12).ok).toBe(true); // ADC2 ok while Wi-Fi is off

    bridge.mqtt.connect('dashboard');
    const seen: string[] = [];
    bridge.mqtt.onMessage('dashboard', (m) => seen.push(`${m.topic}=${m.payloadText}`));
    bridge.mqtt.subscribe('dashboard', 'node/status', 1);

    bridge.mqtt.connect('esp32-node', {
      will: { topic: 'node/status', payload: 'offline', qos: 1, retain: true },
    });
    bridge.attachMqttClient('esp32-node');

    bridge.wifi.connect({ ssid: 'Lab' });
    // ADC2 conflicts while connecting too
    const c1 = bridge.recordAdcRead(4);
    expect(c1.ok).toBe(false);
    expect(c1.conflict).toBe(true);
    expect(c1.adcUnit).toBe(2);

    // ADC1 remains valid with Wi-Fi active
    bridge.advanceMs(50);
    expect(bridge.recordAdcRead(34)).toMatchObject({ ok: true, adcUnit: 1, conflict: false });
    expect(bridge.recordAdcRead(99)).toMatchObject({ ok: false, adcUnit: null, conflict: false });

    // Record virtual I2C, SPI, BLE events
    bridge.recordI2cTransfer({ address: 0x3c, direction: 'write', bytes: [0x00, 0xaf] });
    bridge.recordSpiTransfer({ bus: 'VSPI', tx: [0x9f, 0x00, 0x00] });
    bridge.bleStartAdvertising('Breadbox-ESP32', ['180d']);
    bridge.bleWriteCharacteristic('2a37', '72');
    expect(bridge.bleReadCharacteristic('2a37')).toBe('72');

    // Unexpected Wi-Fi loss fires MQTT LWT automatically
    bridge.wifi.injectFault('beacon_lost');
    expect(seen).toEqual(['node/status=offline']);

    const desc = bridge.getDescriptor();
    expect(desc.adc2ConflictCount).toBe(1);
    expect(desc.buses.i2c.transferCount).toBe(1);
    expect(desc.buses.spi.transferCount).toBe(1);
    expect(desc.ble.state).toBe('advertising');
    expect(bridge.getEvents({ domain: 'adc2' })).toHaveLength(1);
    expect(bridge.getEvents({ domain: 'mqtt' }).some((e) => e.kind === 'transport_lost')).toBe(true);
  });
});

describe('runSandboxedPython', () => {
  it('detects MicroPython scripts, allows safe modules, and traces mock GPIO/PWM/sleep/print', () => {
    const src = `
import machine
import utime
import time
import math
import json
import random
import gc
import neopixel
from machine import Pin, PWM, ADC

led = Pin(2, Pin.OUT)
motor = PWM(Pin(18), freq=5000)
sensor = ADC(Pin(34))
strip = neopixel.NeoPixel(Pin(5), 8)

led.on()
motor.duty(512)
time.sleep_ms(250)
print("ready")
led.off()
`;
    const detected = detectPythonFramework(src);
    expect(detected.framework).toBe('micropython');

    const res = runSandboxedPython(src, { filePath: 'main.py' });
    expect(res.ok).toBe(true);
    expect(res.executionMode).toBe('static-mock-analysis');
    expect(res.hardwareExecuted).toBe(false);
    expect(res.realSubprocessUsed).toBe(false);
    expect(res.blockedImports).toHaveLength(0);
    expect(res.peripherals.map((p) => p.kind)).toEqual(['pin', 'pwm', 'adc', 'neopixel']);
    expect(res.mockState.pins.led.value).toBe(0);
    expect(res.mockState.pins.motor.dutyCycle).toBeCloseTo(512 / 1023, 3);
    expect(res.mockState.simulatedTimeMs).toBe(250);
    expect(res.mockState.printOutput).toEqual(['ready']);
  });

  it('detects CircuitPython scripts and allows safe CircuitPython modules', () => {
    const src = `
import board
import digitalio
import analogio
import pwmio
import busio
import time

led = digitalio.DigitalInOut(board.D13)
led.direction = digitalio.Direction.OUTPUT
pot = analogio.AnalogIn(board.A0)
buzzer = pwmio.PWMOut(board.GP15, frequency=440)
i2c = busio.I2C(board.SCL, board.SDA)

led.value = True
buzzer.duty_u16(32768)
time.sleep(0.5)
print('cp-ok')
`;
    const res = runSandboxedPython(src, { filePath: 'code.py' });
    expect(res.ok).toBe(true);
    expect(res.framework).toBe('circuitpython');
    expect(res.peripherals.map((p) => p.kind)).toEqual(['pin', 'adc', 'pwm', 'i2c']);
    expect(res.mockState.pins.led.mode).toBe('output');
    expect(res.mockState.pins.led.value).toBe(true);
    expect(res.mockState.pins.buzzer.dutyCycle).toBeCloseTo(32768 / 65535, 3);
    expect(res.mockState.simulatedTimeMs).toBe(500);
    expect(res.mockState.printOutput).toEqual(['cp-ok']);
  });

  it('blocks dangerous imports, raw network egress, native FFI, eval/exec, and dunder escapes', () => {
    const hostile = `
import os
import subprocess
import socket
import network
import ctypes
from urllib import request
os.system("id")
subprocess.Popen(["ls"])
eval("1+1")
exec("pass")
__import__("os")
x = ().__class__.__mro__
`;
    const res = runSandboxedPython(hostile);
    expect(res.ok).toBe(false);
    const codes = new Set(res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code));
    expect(codes.has('BLOCKED_IMPORT')).toBe(true);
    expect(codes.has('BLOCKED_NETWORK_EGRESS')).toBe(true);
    expect(codes.has('BLOCKED_OS_CALL')).toBe(true);
    expect(codes.has('BLOCKED_SUBPROCESS')).toBe(true);
    expect(codes.has('BLOCKED_BUILTIN')).toBe(true);
    expect(codes.has('BLOCKED_DUNDER_ESCAPE')).toBe(true);
    expect(res.blockedImports.map((i) => i.rootModule)).toEqual([
      'os',
      'subprocess',
      'socket',
      'network',
      'ctypes',
      'urllib',
    ]);

    // When explicitly opted into mock network, `network` is allowed with an honest info diagnostic
    const mockNet = runSandboxedPython('import network\nimport machine\n');
    expect(mockNet.ok).toBe(false);
    const mockNetAllowed = runSandboxedPython('import network\nimport machine\n', { allowMockNetwork: true });
    expect(mockNetAllowed.ok).toBe(true);
    expect(mockNetAllowed.diagnostics.some((d) => d.code === 'MOCK_NETWORK_BINDING')).toBe(true);
  });

  it('blocks file escapes via open() and allows contained virtual relative paths', () => {
    expect(validateContainedPath('src/main.py', '/workspace').ok).toBe(true);
    expect(validateContainedPath('../etc/passwd', '/workspace').ok).toBe(false);
    expect(validateContainedPath('/etc/passwd', '/workspace').ok).toBe(false);
    expect(validateContainedPath('~/.ssh/id_rsa', '/workspace').ok).toBe(false);
    expect(validateContainedPath('C:\\Windows\\win.ini', '/workspace').ok).toBe(false);

    const escaped = runSandboxedPython(`
f1 = open('/etc/passwd', 'r')
f2 = open(r'/etc/shadow', 'r')
f3 = open('../secrets.json', 'r')
f4 = open(dynamic_path, 'r')
`);
    expect(escaped.ok).toBe(false);
    expect(escaped.diagnostics.filter((d) => d.code === 'BLOCKED_FILE_ACCESS')).toHaveLength(3);
    expect(escaped.diagnostics.filter((d) => d.code === 'BLOCKED_DYNAMIC_OPEN')).toHaveLength(1);

    const contained = runSandboxedPython(`f = open('config.json', 'r')`);
    expect(contained.ok).toBe(true);
    expect(contained.diagnostics.some((d) => d.code === 'VIRTUAL_FS_PATH')).toBe(true);

    const disabledFs = runSandboxedPython(`f = open('config.json', 'r')`, { allowVirtualFs: false });
    expect(disabledFs.ok).toBe(false);
  });

  it('avoids false positives in comments/strings and enforces size, line, null-byte, and path limits', () => {
    const benign = `
# os.system("rm -rf /") and import subprocess
import time
msg = "import socket; eval('1')"
if True: time.sleep_ms(10)
print("safe")
`;
    expect(runSandboxedPython(benign).ok).toBe(true);

    const oversized = runSandboxedPython('x = 1\n'.repeat(100), { maxSourceBytes: 128 });
    expect(oversized.ok).toBe(false);
    expect(oversized.diagnostics[0].code).toBe('SOURCE_TOO_LARGE');

    const tooManyLines = runSandboxedPython('a\nb\nc\nd\n', { maxLines: 3 });
    expect(tooManyLines.ok).toBe(false);
    expect(tooManyLines.diagnostics[0].code).toBe('SOURCE_TOO_MANY_LINES');

    const nullByte = runSandboxedPython('x = 1\0');
    expect(nullByte.ok).toBe(false);
    expect(nullByte.diagnostics[0].code).toBe('NULL_BYTE_DETECTED');

    const badFilePath = runSandboxedPython('x = 1', { filePath: '../escape.py' });
    expect(badFilePath.ok).toBe(false);
    expect(badFilePath.diagnostics[0].code).toBe('PATH_CONTAINMENT_VIOLATION');
  });

  it('reports basic syntax errors deterministically', () => {
    const broken = `
def blink(pin)
    print("unterminated
    x = (1 + 2
`;
    const res = runSandboxedPython(broken);
    expect(res.ok).toBe(false);
    const codes = new Set(res.diagnostics.map((d) => d.code));
    expect(codes.has('SYNTAX_MISSING_COLON')).toBe(true);
    expect(codes.has('SYNTAX_UNCLOSED_STRING')).toBe(true);
    expect(codes.has('SYNTAX_UNMATCHED_BRACKET')).toBe(true);
  });
});
