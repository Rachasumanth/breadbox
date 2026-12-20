// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Deterministic in-memory mock Wi-Fi station state machine for ESP32/IoT simulation.
 *
 * Uses a virtual clock (`advanceMs`) and an optional seeded PRNG so reconnect
 * delays, RSSI jitter, and injected faults are 100% reproducible without making
 * any real network or timer calls.
 */

export type WifiConnectionState = 'disconnected' | 'connecting' | 'connected' | 'failed';

export type WifiFaultKind =
  | 'none'
  | 'auth_fail'
  | 'ap_not_found'
  | 'dhcp_timeout'
  | 'beacon_lost'
  | 'brownout_drop'
  | 'high_latency';

export const WIFI_REASON_CODES = {
  NONE: 0,
  AUTH_EXPIRE: 2,
  ASSOC_LEAVE: 8,
  BEACON_TIMEOUT: 200,
  NO_AP_FOUND: 201,
  AUTH_FAIL: 202,
  DHCP_TIMEOUT: 205,
  BROWNOUT_RESET: 206,
  USER_DISCONNECT: 8,
} as const;

export type WifiReasonCode = (typeof WIFI_REASON_CODES)[keyof typeof WIFI_REASON_CODES];

export interface WifiAccessPoint {
  ssid: string;
  bssid?: string;
  channel: number;
  rssiDbm: number;
  authRequired: boolean;
  password?: string;
}

export interface WifiIpConfig {
  ip: string;
  netmask: string;
  gateway: string;
  dns: string;
}

export interface WifiConnectOptions {
  ssid: string;
  password?: string;
  bssid?: string;
  channel?: number;
  timeoutMs?: number;
}

export interface WifiSnapshot {
  state: WifiConnectionState;
  radioActive: boolean;
  ssid: string | null;
  bssid: string | null;
  channel: number | null;
  rssiDbm: number | null;
  ipConfig: WifiIpConfig | null;
  latencyMs: number;
  packetLossRate: number;
  fault: WifiFaultKind;
  lastReasonCode: WifiReasonCode;
  lastError: string | null;
  reconnectCount: number;
  txBytes: number;
  rxBytes: number;
  nowMs: number;
  connectedSinceMs: number | null;
  uptimeMs: number;
}

export type WifiEvent =
  | { type: 'state_change'; atMs: number; from: WifiConnectionState; to: WifiConnectionState }
  | { type: 'connected'; atMs: number; ssid: string; ip: string; rssiDbm: number; channel: number }
  | { type: 'disconnected'; atMs: number; ssid: string | null; reasonCode: WifiReasonCode; unexpected: boolean; reason: string }
  | { type: 'connect_failed'; atMs: number; ssid: string; reasonCode: WifiReasonCode; reason: string }
  | { type: 'rssi_change'; atMs: number; rssiDbm: number }
  | { type: 'fault_injected'; atMs: number; fault: WifiFaultKind }
  | { type: 'scan_complete'; atMs: number; accessPoints: WifiAccessPoint[] };

export type WifiEventListener = (event: WifiEvent) => void;

export interface MockWifiOptions {
  seed?: number;
  connectDelayMs?: number;
  defaultTimeoutMs?: number;
  defaultRssiDbm?: number;
  defaultIpConfig?: Partial<WifiIpConfig>;
  rssiJitterDbm?: number;
  accessPoints?: WifiAccessPoint[];
}

const DEFAULT_IP_CONFIG: WifiIpConfig = {
  ip: '192.168.4.42',
  netmask: '255.255.255.0',
  gateway: '192.168.4.1',
  dns: '192.168.4.1',
};

const utf8Encoder = new TextEncoder();

function byteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function syntheticBssid(ssid: string, channel: number): string {
  let hash = 2166136261;
  for (let i = 0; i < ssid.length; i++) {
    hash ^= ssid.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const bytes = [
    0x02, // locally administered unicast MAC
    (hash >>> 24) & 0xff,
    (hash >>> 16) & 0xff,
    (hash >>> 8) & 0xff,
    hash & 0xff,
    channel & 0xff,
  ];
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
}

export class MockWifiStateMachine {
  private readonly rng: () => number;
  private readonly connectDelayMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly rssiJitterDbm: number;
  private readonly baseIpConfig: WifiIpConfig;
  private readonly accessPoints = new Map<string, WifiAccessPoint>();
  private readonly listeners = new Set<WifiEventListener>();

  private state: WifiConnectionState = 'disconnected';
  private ssid: string | null = null;
  private bssid: string | null = null;
  private channel: number | null = null;
  private rssiDbm: number;
  private ipConfig: WifiIpConfig | null = null;
  private latencyMs = 12;
  private packetLossRate = 0;
  private fault: WifiFaultKind = 'none';
  private lastReasonCode: WifiReasonCode = WIFI_REASON_CODES.NONE;
  private lastError: string | null = null;
  private reconnectCount = 0;
  private txBytes = 0;
  private rxBytes = 0;
  private nowMs = 0;
  private connectStartedMs: number | null = null;
  private connectTargetMs: number | null = null;
  private connectTimeoutMs: number | null = null;
  private pendingPassword: string | undefined;
  private connectedSinceMs: number | null = null;
  private hasConnectedOnce = false;

  constructor(options: MockWifiOptions = {}) {
    this.rng = createMulberry32(options.seed ?? 0x57494649);
    this.connectDelayMs = Math.max(0, Math.floor(options.connectDelayMs ?? 150));
    this.defaultTimeoutMs = Math.max(10, Math.floor(options.defaultTimeoutMs ?? 5000));
    this.rssiJitterDbm = clamp(options.rssiJitterDbm ?? 0, 0, 20);
    this.rssiDbm = clamp(options.defaultRssiDbm ?? -58, -100, -20);
    this.baseIpConfig = { ...DEFAULT_IP_CONFIG, ...options.defaultIpConfig };
    for (const ap of options.accessPoints ?? []) {
      this.addAccessPoint(ap);
    }
  }

  onEvent(listener: WifiEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: WifiEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private setState(next: WifiConnectionState): void {
    if (this.state === next) return;
    const from = this.state;
    this.state = next;
    this.emit({ type: 'state_change', atMs: this.nowMs, from, to: next });
  }

  addAccessPoint(ap: WifiAccessPoint): void {
    const ssidBytes = byteLength(ap.ssid);
    if (ssidBytes < 1 || ssidBytes > 32) {
      throw new Error(`Invalid Wi-Fi SSID length (${ssidBytes} bytes); expected 1..32`);
    }
    const channel = Math.round(clamp(ap.channel, 1, 14));
    this.accessPoints.set(ap.ssid, {
      ...ap,
      channel,
      rssiDbm: clamp(ap.rssiDbm, -100, -20),
      bssid: ap.bssid ?? syntheticBssid(ap.ssid, channel),
    });
  }

  removeAccessPoint(ssid: string): boolean {
    return this.accessPoints.delete(ssid);
  }

  scan(): WifiAccessPoint[] {
    const list = [...this.accessPoints.values()]
      .map((ap) => ({ ...ap }))
      .sort((a, b) => b.rssiDbm - a.rssiDbm || a.ssid.localeCompare(b.ssid));
    this.emit({ type: 'scan_complete', atMs: this.nowMs, accessPoints: list });
    return list;
  }

  connect(options: WifiConnectOptions): WifiSnapshot {
    const ssidBytes = byteLength(options.ssid);
    if (ssidBytes < 1 || ssidBytes > 32) {
      this.lastReasonCode = WIFI_REASON_CODES.NO_AP_FOUND;
      this.lastError = `Invalid SSID byte length: ${ssidBytes} (expected 1..32)`;
      this.setState('failed');
      this.emit({
        type: 'connect_failed',
        atMs: this.nowMs,
        ssid: options.ssid,
        reasonCode: this.lastReasonCode,
        reason: this.lastError,
      });
      return this.getSnapshot();
    }

    if (this.hasConnectedOnce) {
      this.reconnectCount += 1;
    }

    this.ssid = options.ssid;
    this.pendingPassword = options.password;
    this.channel = options.channel !== undefined ? Math.round(clamp(options.channel, 1, 14)) : null;
    this.bssid = options.bssid ?? null;
    this.ipConfig = null;
    this.connectedSinceMs = null;
    this.lastError = null;
    this.lastReasonCode = WIFI_REASON_CODES.NONE;
    this.connectStartedMs = this.nowMs;
    this.connectTimeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? this.defaultTimeoutMs));
    this.connectTargetMs = this.nowMs + this.connectDelayMs;
    this.setState('connecting');

    if (this.connectDelayMs === 0) {
      this.resolveConnectionAttempt();
    }
    return this.getSnapshot();
  }

  disconnect(reason = 'Client disconnect'): WifiSnapshot {
    const wasConnected = this.state === 'connected';
    const prevSsid = this.ssid;
    this.clearPendingAttempt();
    this.ipConfig = null;
    this.connectedSinceMs = null;
    this.lastReasonCode = WIFI_REASON_CODES.USER_DISCONNECT;
    this.lastError = null;
    this.setState('disconnected');
    if (wasConnected) {
      this.emit({
        type: 'disconnected',
        atMs: this.nowMs,
        ssid: prevSsid,
        reasonCode: WIFI_REASON_CODES.USER_DISCONNECT,
        unexpected: false,
        reason,
      });
    }
    return this.getSnapshot();
  }

  /** Simulate an unexpected RF/AP/brownout drop so upper layers (e.g. MQTT LWT) react. */
  dropLink(
    reasonCode: WifiReasonCode = WIFI_REASON_CODES.BEACON_TIMEOUT,
    reason = 'Unexpected link loss',
  ): WifiSnapshot {
    const prevSsid = this.ssid;
    const wasActive = this.state === 'connected' || this.state === 'connecting';
    this.clearPendingAttempt();
    this.ipConfig = null;
    this.connectedSinceMs = null;
    this.lastReasonCode = reasonCode;
    this.lastError = reason;
    this.setState('disconnected');
    if (wasActive) {
      this.emit({
        type: 'disconnected',
        atMs: this.nowMs,
        ssid: prevSsid,
        reasonCode,
        unexpected: true,
        reason,
      });
    }
    return this.getSnapshot();
  }

  injectFault(fault: WifiFaultKind): void {
    this.fault = fault;
    this.emit({ type: 'fault_injected', atMs: this.nowMs, fault });

    if (fault === 'high_latency') {
      this.latencyMs = 450;
      this.packetLossRate = 0.15;
      return;
    }

    if (fault === 'none') {
      this.latencyMs = 12;
      this.packetLossRate = 0;
      return;
    }

    if (fault === 'beacon_lost' && this.state === 'connected') {
      this.dropLink(WIFI_REASON_CODES.BEACON_TIMEOUT, 'Injected beacon timeout');
    } else if (fault === 'brownout_drop' && (this.state === 'connected' || this.state === 'connecting')) {
      this.dropLink(WIFI_REASON_CODES.BROWNOUT_RESET, 'Injected brownout radio reset');
    }
  }

  clearFault(): void {
    this.injectFault('none');
  }

  setRssi(rssiDbm: number): void {
    const clamped = clamp(rssiDbm, -100, -20);
    if (clamped === this.rssiDbm) return;
    this.rssiDbm = clamped;
    this.emit({ type: 'rssi_change', atMs: this.nowMs, rssiDbm: clamped });
  }

  recordTraffic(txBytes: number, rxBytes: number): void {
    if (Number.isFinite(txBytes) && txBytes > 0) this.txBytes += Math.floor(txBytes);
    if (Number.isFinite(rxBytes) && rxBytes > 0) this.rxBytes += Math.floor(rxBytes);
  }

  advanceMs(deltaMs: number): WifiSnapshot {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) {
      throw new Error(`deltaMs must be a non-negative finite number, got ${deltaMs}`);
    }
    this.nowMs += Math.floor(deltaMs);

    if (this.state === 'connecting' && this.connectStartedMs !== null) {
      if (this.fault === 'dhcp_timeout' && this.connectTimeoutMs !== null && this.nowMs - this.connectStartedMs >= this.connectTimeoutMs) {
        this.failConnection(WIFI_REASON_CODES.DHCP_TIMEOUT, 'DHCP lease timeout');
      } else if (this.connectTargetMs !== null && this.nowMs >= this.connectTargetMs) {
        this.resolveConnectionAttempt();
      }
    } else if (this.state === 'connected' && this.rssiJitterDbm > 0) {
      const jitter = (this.rng() * 2 - 1) * this.rssiJitterDbm;
      const nextRssi = Math.round(clamp(this.rssiDbm + jitter, -100, -20));
      if (nextRssi !== this.rssiDbm) {
        this.rssiDbm = nextRssi;
        this.emit({ type: 'rssi_change', atMs: this.nowMs, rssiDbm: nextRssi });
      }
    }

    return this.getSnapshot();
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  /** True whenever the RF subsystem is powered up (connecting or connected), relevant to ESP32 ADC2. */
  isRadioActive(): boolean {
    return this.state === 'connecting' || this.state === 'connected';
  }

  getState(): WifiConnectionState {
    return this.state;
  }

  getNowMs(): number {
    return this.nowMs;
  }

  getSnapshot(): WifiSnapshot {
    const connected = this.state === 'connected';
    return {
      state: this.state,
      radioActive: this.isRadioActive(),
      ssid: this.ssid,
      bssid: this.bssid,
      channel: this.channel,
      rssiDbm: connected ? this.rssiDbm : null,
      ipConfig: this.ipConfig ? { ...this.ipConfig } : null,
      latencyMs: this.latencyMs,
      packetLossRate: this.packetLossRate,
      fault: this.fault,
      lastReasonCode: this.lastReasonCode,
      lastError: this.lastError,
      reconnectCount: this.reconnectCount,
      txBytes: this.txBytes,
      rxBytes: this.rxBytes,
      nowMs: this.nowMs,
      connectedSinceMs: this.connectedSinceMs,
      uptimeMs: connected && this.connectedSinceMs !== null ? this.nowMs - this.connectedSinceMs : 0,
    };
  }

  reset(): void {
    this.clearPendingAttempt();
    this.state = 'disconnected';
    this.ssid = null;
    this.bssid = null;
    this.channel = null;
    this.ipConfig = null;
    this.latencyMs = 12;
    this.packetLossRate = 0;
    this.fault = 'none';
    this.lastReasonCode = WIFI_REASON_CODES.NONE;
    this.lastError = null;
    this.reconnectCount = 0;
    this.txBytes = 0;
    this.rxBytes = 0;
    this.nowMs = 0;
    this.connectedSinceMs = null;
    this.hasConnectedOnce = false;
  }

  private clearPendingAttempt(): void {
    this.connectStartedMs = null;
    this.connectTargetMs = null;
    this.connectTimeoutMs = null;
    this.pendingPassword = undefined;
  }

  private failConnection(reasonCode: WifiReasonCode, reason: string): void {
    const ssid = this.ssid ?? '';
    this.clearPendingAttempt();
    this.ipConfig = null;
    this.connectedSinceMs = null;
    this.lastReasonCode = reasonCode;
    this.lastError = reason;
    this.setState('failed');
    this.emit({ type: 'connect_failed', atMs: this.nowMs, ssid, reasonCode, reason });
  }

  private resolveConnectionAttempt(): void {
    const ssid = this.ssid;
    if (!ssid) {
      this.failConnection(WIFI_REASON_CODES.NO_AP_FOUND, 'Missing SSID');
      return;
    }

    if (this.fault === 'ap_not_found') {
      this.failConnection(WIFI_REASON_CODES.NO_AP_FOUND, `AP "${ssid}" not found (injected fault)`);
      return;
    }
    if (this.fault === 'auth_fail') {
      this.failConnection(WIFI_REASON_CODES.AUTH_FAIL, `Authentication rejected for "${ssid}" (injected fault)`);
      return;
    }
    if (this.fault === 'brownout_drop') {
      this.failConnection(WIFI_REASON_CODES.BROWNOUT_RESET, 'Brownout during RF calibration (injected fault)');
      return;
    }
    if (this.fault === 'dhcp_timeout') {
      // Remain connecting until timeout elapses inside advanceMs()
      if (this.connectStartedMs !== null && this.connectTimeoutMs !== null && this.nowMs - this.connectStartedMs >= this.connectTimeoutMs) {
        this.failConnection(WIFI_REASON_CODES.DHCP_TIMEOUT, 'DHCP lease timeout');
      }
      return;
    }

    // If access points were explicitly configured, validate SSID & password against them.
    if (this.accessPoints.size > 0) {
      const ap = this.accessPoints.get(ssid);
      if (!ap) {
        this.failConnection(WIFI_REASON_CODES.NO_AP_FOUND, `AP "${ssid}" not found in scan table`);
        return;
      }
      if (ap.authRequired && ap.password !== undefined && ap.password !== this.pendingPassword) {
        this.failConnection(WIFI_REASON_CODES.AUTH_FAIL, `Invalid password for "${ssid}"`);
        return;
      }
      this.channel = ap.channel;
      this.bssid = ap.bssid ?? syntheticBssid(ssid, ap.channel);
      this.rssiDbm = ap.rssiDbm;
    } else {
      this.channel = this.channel ?? 6;
      this.bssid = this.bssid ?? syntheticBssid(ssid, this.channel);
    }

    this.clearPendingAttempt();
    this.ipConfig = { ...this.baseIpConfig };
    this.connectedSinceMs = this.nowMs;
    this.hasConnectedOnce = true;
    this.lastReasonCode = WIFI_REASON_CODES.NONE;
    this.lastError = null;
    this.setState('connected');
    this.emit({
      type: 'connected',
      atMs: this.nowMs,
      ssid,
      ip: this.ipConfig.ip,
      rssiDbm: this.rssiDbm,
      channel: this.channel,
    });
  }
}
