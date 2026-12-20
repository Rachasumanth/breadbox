// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Deterministic in-memory MQTT 3.1.1-style pub/sub broker for IoT simulation.
 *
 * Supports strict topic/filter validation, single-level (`+`) and multi-level
 * (`#`) wildcards (including `$`-prefix isolation per §4.7.2), QoS 0/1 flags
 * with PUBACK tracking, retained messages, Last Will & Testament (LWT) on
 * unexpected disconnect or keep-alive expiry, and configurable resource caps.
 * Never opens sockets or performs real network I/O.
 */

export type MqttQos = 0 | 1;

export interface MqttWill {
  topic: string;
  payload: string | Uint8Array;
  qos?: MqttQos;
  retain?: boolean;
}

export interface MqttConnectOptions {
  cleanSession?: boolean;
  keepAliveSec?: number;
  username?: string;
  password?: string;
  will?: MqttWill;
  nowMs?: number;
}

export interface MqttPublishOptions {
  qos?: MqttQos;
  retain?: boolean;
  dup?: boolean;
  nowMs?: number;
}

export interface MqttMessage {
  topic: string;
  payload: Uint8Array;
  payloadText: string;
  qos: MqttQos;
  retain: boolean;
  dup: boolean;
  packetId?: number;
  fromClientId: string;
  timestampMs: number;
  isWill?: boolean;
}

export interface MqttSubscription {
  filter: string;
  qos: MqttQos;
}

export interface MqttBrokerOptions {
  maxQos?: MqttQos;
  maxPayloadBytes?: number;
  maxTopicBytes?: number;
  maxTopicLevels?: number;
  maxSubscriptionsPerClient?: number;
  maxRetainedMessages?: number;
  maxHistoryMessages?: number;
  maxQueuedMessagesPerClient?: number;
  maxTotalMessages?: number;
  allowSysPublish?: boolean;
  authenticate?: (username?: string, password?: string, clientId?: string) => boolean;
}

export interface MqttClientInfo {
  clientId: string;
  connected: boolean;
  cleanSession: boolean;
  keepAliveSec: number;
  hasWill: boolean;
  willTopic: string | null;
  subscriptions: MqttSubscription[];
  inFlightQos1: number;
  queuedMessages: number;
  lastActivityMs: number;
}

export interface MqttBrokerStats {
  connectedClients: number;
  totalClients: number;
  totalSubscriptions: number;
  retainedCount: number;
  publishedCount: number;
  deliveredCount: number;
  lwtPublishedCount: number;
  historyCount: number;
  droppedByCapCount: number;
}

export type MqttMessageListener = (message: MqttMessage) => void;

interface ClientSession {
  clientId: string;
  connected: boolean;
  cleanSession: boolean;
  keepAliveSec: number;
  will: { topic: string; payload: Uint8Array; qos: MqttQos; retain: boolean } | null;
  subscriptions: Map<string, MqttQos>;
  listeners: Set<MqttMessageListener>;
  inbox: MqttMessage[];
  inFlightQos1: Map<number, MqttMessage>;
  lastActivityMs: number;
  nextPacketId: number;
}

interface RetainedEntry {
  topic: string;
  payload: Uint8Array;
  qos: MqttQos;
  timestampMs: number;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function toBytes(payload: string | Uint8Array): Uint8Array {
  if (typeof payload === 'string') return utf8Encoder.encode(payload);
  return new Uint8Array(payload);
}

function assertValidQos(qos: number): MqttQos {
  if (qos !== 0 && qos !== 1) {
    throw new Error(`Unsupported MQTT QoS ${qos}; mock broker supports QoS 0 and 1`);
  }
  return qos;
}

export interface TopicValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateTopicName(
  topic: string,
  limits: { maxTopicBytes?: number; maxTopicLevels?: number; allowSysPublish?: boolean } = {},
): TopicValidationResult {
  if (typeof topic !== 'string' || topic.length === 0) {
    return { valid: false, reason: 'Topic name must be a non-empty string' };
  }
  if (topic.includes('\0')) {
    return { valid: false, reason: 'Topic name must not contain null characters (U+0000)' };
  }
  if (topic.includes('+') || topic.includes('#')) {
    return { valid: false, reason: 'Topic name must not contain wildcard characters (+ or #)' };
  }
  const bytes = utf8Encoder.encode(topic).byteLength;
  const maxBytes = limits.maxTopicBytes ?? 1024;
  if (bytes > maxBytes) {
    return { valid: false, reason: `Topic name exceeds max length (${bytes} > ${maxBytes} bytes)` };
  }
  const levels = topic.split('/').length;
  const maxLevels = limits.maxTopicLevels ?? 32;
  if (levels > maxLevels) {
    return { valid: false, reason: `Topic name exceeds max level depth (${levels} > ${maxLevels})` };
  }
  if (!limits.allowSysPublish && topic.startsWith('$SYS/')) {
    return { valid: false, reason: 'Publishing to $SYS/ topics is reserved for the broker' };
  }
  return { valid: true };
}

export function validateTopicFilter(
  filter: string,
  limits: { maxTopicBytes?: number; maxTopicLevels?: number } = {},
): TopicValidationResult {
  if (typeof filter !== 'string' || filter.length === 0) {
    return { valid: false, reason: 'Topic filter must be a non-empty string' };
  }
  if (filter.includes('\0')) {
    return { valid: false, reason: 'Topic filter must not contain null characters (U+0000)' };
  }
  const bytes = utf8Encoder.encode(filter).byteLength;
  const maxBytes = limits.maxTopicBytes ?? 1024;
  if (bytes > maxBytes) {
    return { valid: false, reason: `Topic filter exceeds max length (${bytes} > ${maxBytes} bytes)` };
  }
  const levels = filter.split('/');
  const maxLevels = limits.maxTopicLevels ?? 32;
  if (levels.length > maxLevels) {
    return { valid: false, reason: `Topic filter exceeds max level depth (${levels.length} > ${maxLevels})` };
  }
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    if (level.includes('+') && level !== '+') {
      return { valid: false, reason: `Single-level wildcard "+" must occupy an entire topic level in "${filter}"` };
    }
    if (level.includes('#')) {
      if (level !== '#') {
        return { valid: false, reason: `Multi-level wildcard "#" must occupy an entire topic level in "${filter}"` };
      }
      if (i !== levels.length - 1) {
        return { valid: false, reason: `Multi-level wildcard "#" must be the last level in "${filter}"` };
      }
    }
  }
  return { valid: true };
}

/** MQTT 3.1.1 §4.7 topic matching including `$`-prefixed topic isolation (§4.7.2). */
export function topicMatchesFilter(topic: string, filter: string): boolean {
  if (!topic || !filter) return false;
  if (topic.startsWith('$') && (filter.startsWith('#') || filter.startsWith('+'))) {
    return false;
  }
  const topicLevels = topic.split('/');
  const filterLevels = filter.split('/');

  for (let i = 0; i < filterLevels.length; i++) {
    const fl = filterLevels[i];
    if (fl === '#') {
      return true;
    }
    if (i >= topicLevels.length) {
      return false;
    }
    if (fl !== '+' && fl !== topicLevels[i]) {
      return false;
    }
  }
  return topicLevels.length === filterLevels.length;
}

export class MockMqttBroker {
  private readonly maxQos: MqttQos;
  private readonly maxPayloadBytes: number;
  private readonly maxTopicBytes: number;
  private readonly maxTopicLevels: number;
  private readonly maxSubscriptionsPerClient: number;
  private readonly maxRetainedMessages: number;
  private readonly maxHistoryMessages: number;
  private readonly maxQueuedMessagesPerClient: number;
  private readonly maxTotalMessages: number;
  private readonly allowSysPublish: boolean;
  private readonly authenticate?: (username?: string, password?: string, clientId?: string) => boolean;

  private readonly clients = new Map<string, ClientSession>();
  private readonly retained = new Map<string, RetainedEntry>();
  private readonly history: MqttMessage[] = [];
  private syntheticClientSeq = 0;
  private nowMs = 0;
  private publishedCount = 0;
  private deliveredCount = 0;
  private lwtPublishedCount = 0;
  private droppedByCapCount = 0;

  constructor(options: MqttBrokerOptions = {}) {
    this.maxQos = assertValidQos(options.maxQos ?? 1);
    this.maxPayloadBytes = Math.max(1, Math.floor(options.maxPayloadBytes ?? 16 * 1024));
    this.maxTopicBytes = Math.max(1, Math.floor(options.maxTopicBytes ?? 1024));
    this.maxTopicLevels = Math.max(1, Math.floor(options.maxTopicLevels ?? 32));
    this.maxSubscriptionsPerClient = Math.max(1, Math.floor(options.maxSubscriptionsPerClient ?? 128));
    this.maxRetainedMessages = Math.max(0, Math.floor(options.maxRetainedMessages ?? 256));
    this.maxHistoryMessages = Math.max(0, Math.floor(options.maxHistoryMessages ?? 1000));
    this.maxQueuedMessagesPerClient = Math.max(1, Math.floor(options.maxQueuedMessagesPerClient ?? 256));
    this.maxTotalMessages = Math.max(1, Math.floor(options.maxTotalMessages ?? 100_000));
    this.allowSysPublish = options.allowSysPublish ?? false;
    this.authenticate = options.authenticate;
  }

  connect(clientId: string, options: MqttConnectOptions = {}): { clientId: string; sessionPresent: boolean } {
    const cleanSession = options.cleanSession ?? true;
    const nowMs = options.nowMs ?? this.nowMs;
    this.nowMs = Math.max(this.nowMs, nowMs);

    let resolvedId = clientId;
    if (!resolvedId) {
      if (!cleanSession) {
        throw new Error('Empty MQTT clientId requires cleanSession=true');
      }
      this.syntheticClientSeq += 1;
      resolvedId = `sim-client-${this.syntheticClientSeq}`;
    }
    if (resolvedId.includes('\0') || utf8Encoder.encode(resolvedId).byteLength > 128) {
      throw new Error('Invalid MQTT clientId');
    }

    if (this.authenticate && !this.authenticate(options.username, options.password, resolvedId)) {
      throw new Error(`MQTT authentication failed for client "${resolvedId}"`);
    }

    let validatedWill: ClientSession['will'] = null;
    if (options.will) {
      const check = validateTopicName(options.will.topic, {
        maxTopicBytes: this.maxTopicBytes,
        maxTopicLevels: this.maxTopicLevels,
        allowSysPublish: this.allowSysPublish,
      });
      if (!check.valid) {
        throw new Error(`Invalid MQTT will topic: ${check.reason}`);
      }
      const willBytes = toBytes(options.will.payload);
      if (willBytes.byteLength > this.maxPayloadBytes) {
        throw new Error(`MQTT will payload exceeds max size (${willBytes.byteLength} > ${this.maxPayloadBytes})`);
      }
      validatedWill = {
        topic: options.will.topic,
        payload: willBytes,
        qos: Math.min(assertValidQos(options.will.qos ?? 0), this.maxQos) as MqttQos,
        retain: Boolean(options.will.retain),
      };
    }

    const keepAliveSec = Math.max(0, Math.floor(options.keepAliveSec ?? 60));
    const existing = this.clients.get(resolvedId);
    const sessionPresent = Boolean(existing && !cleanSession);

    let session: ClientSession;
    if (existing && !cleanSession) {
      session = existing;
      session.connected = true;
      session.cleanSession = false;
      session.keepAliveSec = keepAliveSec;
      session.will = validatedWill;
      session.lastActivityMs = nowMs;
      // Replay any offline-queued messages now that the client reconnected.
      if (session.inbox.length > 0 && session.listeners.size > 0) {
        const queued = session.inbox.slice();
        for (const msg of queued) {
          for (const listener of session.listeners) {
            listener(this.cloneMessage(msg));
          }
        }
      }
    } else {
      session = {
        clientId: resolvedId,
        connected: true,
        cleanSession,
        keepAliveSec,
        will: validatedWill,
        subscriptions: new Map(),
        listeners: existing ? existing.listeners : new Set(),
        inbox: [],
        inFlightQos1: new Map(),
        lastActivityMs: nowMs,
        nextPacketId: 1,
      };
      this.clients.set(resolvedId, session);
    }

    return { clientId: resolvedId, sessionPresent };
  }

  /** Graceful MQTT DISCONNECT: clears Will message without publishing it. */
  disconnect(clientId: string): boolean {
    const session = this.clients.get(clientId);
    if (!session) return false;
    session.will = null;
    session.connected = false;
    if (session.cleanSession) {
      this.clients.delete(clientId);
    }
    return true;
  }

  /** Unexpected transport loss: publishes registered Last Will & Testament (if any). */
  unexpectedDisconnect(clientId: string, nowMs: number = this.nowMs): boolean {
    const session = this.clients.get(clientId);
    if (!session) return false;
    const will = session.will;
    session.will = null;
    session.connected = false;
    if (session.cleanSession) {
      this.clients.delete(clientId);
    }
    if (will) {
      this.lwtPublishedCount += 1;
      this.dispatchPublish(clientId, will.topic, will.payload, {
        qos: will.qos,
        retain: will.retain,
        dup: false,
        nowMs,
        isWill: true,
      });
    }
    return true;
  }

  ping(clientId: string, nowMs: number = this.nowMs): boolean {
    const session = this.clients.get(clientId);
    if (!session || !session.connected) return false;
    session.lastActivityMs = Math.max(session.lastActivityMs, nowMs);
    this.nowMs = Math.max(this.nowMs, nowMs);
    return true;
  }

  /** Expire clients exceeding 1.5x keepAliveSec (MQTT 3.1.1 §3.1.2.10), triggering LWT. */
  checkKeepAlive(nowMs: number = this.nowMs): string[] {
    this.nowMs = Math.max(this.nowMs, nowMs);
    const expired: string[] = [];
    for (const session of [...this.clients.values()]) {
      if (!session.connected || session.keepAliveSec <= 0) continue;
      const deadlineMs = session.keepAliveSec * 1500;
      if (this.nowMs - session.lastActivityMs > deadlineMs) {
        expired.push(session.clientId);
        this.unexpectedDisconnect(session.clientId, this.nowMs);
      }
    }
    return expired;
  }

  subscribe(clientId: string, filter: string, requestedQos: MqttQos = 0): MqttQos {
    const session = this.requireConnectedClient(clientId);
    const qos = Math.min(assertValidQos(requestedQos), this.maxQos) as MqttQos;
    const check = validateTopicFilter(filter, {
      maxTopicBytes: this.maxTopicBytes,
      maxTopicLevels: this.maxTopicLevels,
    });
    if (!check.valid) {
      throw new Error(`Invalid MQTT topic filter: ${check.reason}`);
    }
    if (!session.subscriptions.has(filter) && session.subscriptions.size >= this.maxSubscriptionsPerClient) {
      throw new Error(`Client "${clientId}" reached max subscriptions (${this.maxSubscriptionsPerClient})`);
    }
    session.subscriptions.set(filter, qos);
    session.lastActivityMs = this.nowMs;

    // Immediately deliver any matching retained messages with retain=true.
    for (const entry of this.retained.values()) {
      if (topicMatchesFilter(entry.topic, filter)) {
        const effectiveQos = Math.min(entry.qos, qos) as MqttQos;
        const msg = this.buildMessage('$RETAINED', entry.topic, entry.payload, {
          qos: effectiveQos,
          retain: true,
          dup: false,
          timestampMs: entry.timestampMs,
        });
        this.deliverToSession(session, msg);
      }
    }

    return qos;
  }

  unsubscribe(clientId: string, filter: string): boolean {
    const session = this.requireConnectedClient(clientId);
    session.lastActivityMs = this.nowMs;
    return session.subscriptions.delete(filter);
  }

  onMessage(clientId: string, listener: MqttMessageListener): () => void {
    const session = this.clients.get(clientId);
    if (!session) {
      throw new Error(`Unknown MQTT client "${clientId}"`);
    }
    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
    };
  }

  drainInbox(clientId: string): MqttMessage[] {
    const session = this.clients.get(clientId);
    if (!session) return [];
    const items = session.inbox.map((m) => this.cloneMessage(m));
    session.inbox.length = 0;
    return items;
  }

  puback(clientId: string, packetId: number): boolean {
    const session = this.clients.get(clientId);
    if (!session) return false;
    session.lastActivityMs = this.nowMs;
    return session.inFlightQos1.delete(packetId);
  }

  /** Publish from the broker/harness itself (bypasses connected-client check). */
  publish(topic: string, payload: string | Uint8Array, options: MqttPublishOptions = {}): MqttMessage {
    return this.dispatchPublish('$BROKER', topic, toBytes(payload), {
      qos: assertValidQos(options.qos ?? 0),
      retain: Boolean(options.retain),
      dup: Boolean(options.dup),
      nowMs: options.nowMs ?? this.nowMs,
      isWill: false,
    });
  }

  publishFromClient(
    clientId: string,
    topic: string,
    payload: string | Uint8Array,
    options: MqttPublishOptions = {},
  ): MqttMessage {
    const session = this.requireConnectedClient(clientId);
    session.lastActivityMs = options.nowMs ?? this.nowMs;
    return this.dispatchPublish(clientId, topic, toBytes(payload), {
      qos: assertValidQos(options.qos ?? 0),
      retain: Boolean(options.retain),
      dup: Boolean(options.dup),
      nowMs: options.nowMs ?? this.nowMs,
      isWill: false,
    });
  }

  getRetainedMessages(): Array<{ topic: string; payloadText: string; qos: MqttQos; timestampMs: number }> {
    return [...this.retained.values()].map((r) => ({
      topic: r.topic,
      payloadText: utf8Decoder.decode(r.payload),
      qos: r.qos,
      timestampMs: r.timestampMs,
    }));
  }

  getHistory(topicFilter?: string): MqttMessage[] {
    const source = topicFilter
      ? this.history.filter((m) => topicMatchesFilter(m.topic, topicFilter))
      : this.history;
    return source.map((m) => this.cloneMessage(m));
  }

  getClients(): MqttClientInfo[] {
    return [...this.clients.values()].map((s) => ({
      clientId: s.clientId,
      connected: s.connected,
      cleanSession: s.cleanSession,
      keepAliveSec: s.keepAliveSec,
      hasWill: s.will !== null,
      willTopic: s.will ? s.will.topic : null,
      subscriptions: [...s.subscriptions.entries()].map(([filter, qos]) => ({ filter, qos })),
      inFlightQos1: s.inFlightQos1.size,
      queuedMessages: s.inbox.length,
      lastActivityMs: s.lastActivityMs,
    }));
  }

  getStats(): MqttBrokerStats {
    let connectedClients = 0;
    let totalSubscriptions = 0;
    for (const s of this.clients.values()) {
      if (s.connected) connectedClients += 1;
      totalSubscriptions += s.subscriptions.size;
    }
    return {
      connectedClients,
      totalClients: this.clients.size,
      totalSubscriptions,
      retainedCount: this.retained.size,
      publishedCount: this.publishedCount,
      deliveredCount: this.deliveredCount,
      lwtPublishedCount: this.lwtPublishedCount,
      historyCount: this.history.length,
      droppedByCapCount: this.droppedByCapCount,
    };
  }

  reset(): void {
    this.clients.clear();
    this.retained.clear();
    this.history.length = 0;
    this.syntheticClientSeq = 0;
    this.nowMs = 0;
    this.publishedCount = 0;
    this.deliveredCount = 0;
    this.lwtPublishedCount = 0;
    this.droppedByCapCount = 0;
  }

  private requireConnectedClient(clientId: string): ClientSession {
    const session = this.clients.get(clientId);
    if (!session || !session.connected) {
      throw new Error(`MQTT client "${clientId}" is not connected`);
    }
    return session;
  }

  private dispatchPublish(
    fromClientId: string,
    topic: string,
    payload: Uint8Array,
    opts: { qos: MqttQos; retain: boolean; dup: boolean; nowMs: number; isWill: boolean },
  ): MqttMessage {
    if (this.publishedCount >= this.maxTotalMessages) {
      this.droppedByCapCount += 1;
      throw new Error(`Mock MQTT broker reached total message cap (${this.maxTotalMessages})`);
    }
    const check = validateTopicName(topic, {
      maxTopicBytes: this.maxTopicBytes,
      maxTopicLevels: this.maxTopicLevels,
      allowSysPublish: this.allowSysPublish || fromClientId === '$BROKER',
    });
    if (!check.valid) {
      throw new Error(`Invalid MQTT topic name: ${check.reason}`);
    }
    if (payload.byteLength > this.maxPayloadBytes) {
      throw new Error(`MQTT payload exceeds max size (${payload.byteLength} > ${this.maxPayloadBytes} bytes)`);
    }

    this.nowMs = Math.max(this.nowMs, opts.nowMs);
    const qos = Math.min(opts.qos, this.maxQos) as MqttQos;

    if (opts.retain) {
      if (payload.byteLength === 0) {
        this.retained.delete(topic);
      } else {
        if (!this.retained.has(topic) && this.retained.size >= this.maxRetainedMessages) {
          this.droppedByCapCount += 1;
          throw new Error(`Mock MQTT broker reached retained message cap (${this.maxRetainedMessages})`);
        }
        this.retained.set(topic, {
          topic,
          payload: new Uint8Array(payload),
          qos,
          timestampMs: this.nowMs,
        });
      }
    }

    const baseMsg = this.buildMessage(fromClientId, topic, payload, {
      qos,
      retain: opts.retain,
      dup: opts.dup,
      timestampMs: this.nowMs,
      isWill: opts.isWill,
    });

    this.publishedCount += 1;
    if (this.maxHistoryMessages > 0) {
      if (this.history.length >= this.maxHistoryMessages) {
        this.history.shift();
      }
      this.history.push(this.cloneMessage(baseMsg));
    }

    // Per MQTT 3.1.1 §3.3.5: deliver at most once per client with highest matching granted QoS.
    for (const session of this.clients.values()) {
      let bestQos: MqttQos | null = null;
      for (const [filter, grantedQos] of session.subscriptions.entries()) {
        if (topicMatchesFilter(topic, filter)) {
          if (bestQos === null || grantedQos > bestQos) {
            bestQos = grantedQos;
          }
        }
      }
      if (bestQos === null) continue;
      const effectiveQos = Math.min(qos, bestQos) as MqttQos;
      if (!session.connected) {
        // Only queue QoS 1 messages for persistent (cleanSession=false) offline sessions.
        if (!session.cleanSession && effectiveQos === 1) {
          this.enqueue(session, { ...this.cloneMessage(baseMsg), qos: effectiveQos, retain: false });
        }
        continue;
      }
      this.deliverToSession(session, {
        ...this.cloneMessage(baseMsg),
        qos: effectiveQos,
        retain: false,
      });
    }

    return this.cloneMessage(baseMsg);
  }

  private deliverToSession(session: ClientSession, message: MqttMessage): void {
    const outgoing = this.cloneMessage(message);
    if (outgoing.qos === 1) {
      const packetId = session.nextPacketId;
      session.nextPacketId = packetId >= 0xffff ? 1 : packetId + 1;
      outgoing.packetId = packetId;
      session.inFlightQos1.set(packetId, this.cloneMessage(outgoing));
    }
    this.enqueue(session, outgoing);
    this.deliveredCount += 1;
    if (session.connected) {
      for (const listener of session.listeners) {
        listener(this.cloneMessage(outgoing));
      }
    }
  }

  private enqueue(session: ClientSession, message: MqttMessage): void {
    if (session.inbox.length >= this.maxQueuedMessagesPerClient) {
      session.inbox.shift();
      this.droppedByCapCount += 1;
    }
    session.inbox.push(message);
  }

  private buildMessage(
    fromClientId: string,
    topic: string,
    payload: Uint8Array,
    opts: { qos: MqttQos; retain: boolean; dup: boolean; timestampMs: number; isWill?: boolean },
  ): MqttMessage {
    return {
      topic,
      payload: new Uint8Array(payload),
      payloadText: utf8Decoder.decode(payload),
      qos: opts.qos,
      retain: opts.retain,
      dup: opts.dup,
      fromClientId,
      timestampMs: opts.timestampMs,
      ...(opts.isWill ? { isWill: true } : {}),
    };
  }

  private cloneMessage(msg: MqttMessage): MqttMessage {
    return {
      ...msg,
      payload: new Uint8Array(msg.payload),
    };
  }
}
