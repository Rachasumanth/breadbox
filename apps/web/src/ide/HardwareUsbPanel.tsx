import { useEffect, useRef, useState } from 'react';
import type { ProjectDoc } from '../types';
import type { BoardInstance } from './toolchains';
import { Icon } from '../ui/icons';
import { downloadText } from '../serial';

interface Props {
  doc: ProjectDoc;
  board: BoardInstance;
  compileRes: any;
  flashStatus: string | null;
  onFlash: () => void;
  onDownloadBinary: () => void;
  onToast: (msg: string) => void;
}

const USB_BRIDGES: Array<{ vid: number; pid?: number; name: string; family: string }> = [
  { vid: 0x10c4, pid: 0xea60, name: 'CP2102 USB-UART', family: 'espressif' },
  { vid: 0x1a86, pid: 0x7523, name: 'CH340 USB-UART (ESP32 / Arduino Nano clone)', family: 'any' },
  { vid: 0x1a86, pid: 0x55d4, name: 'CH9102 USB-UART', family: 'espressif' },
  { vid: 0x0403, pid: 0x6001, name: 'FT232 USB-UART', family: 'any' },
  { vid: 0x2341, pid: 0x0043, name: 'ATmega16U2 (Arduino Uno)', family: 'avr' },
  { vid: 0x2341, pid: 0x0001, name: 'Arduino Uno bootloader', family: 'avr' },
  { vid: 0x2e8a, pid: 0x0005, name: 'RP2040 Bootsel (RPI-RP2)', family: 'rp2040' },
  { vid: 0x2e8a, pid: 0x000a, name: 'RP2040 CDC', family: 'rp2040' },
  { vid: 0x303a, pid: 0x1001, name: 'ESP32-S3 Native USB', family: 'espressif' },
];

function identifyUsb(vid?: number, pid?: number): { name: string; family: string } {
  if (vid === undefined || pid === undefined) return { name: 'Unknown USB serial device', family: 'any' };
  const hit = USB_BRIDGES.find((b) => b.vid === vid && (b.pid === undefined || b.pid === pid));
  if (hit) return { name: hit.name, family: hit.family };
  return { name: `USB device ${vid.toString(16).padStart(4, '0')}:${pid.toString(16).padStart(4, '0')}`, family: 'any' };
}

export function HardwareUsbPanel({ doc, board, compileRes, flashStatus, onFlash, onDownloadBinary, onToast }: Props) {
  const serialSupported = typeof navigator !== 'undefined' && !!(navigator as any).serial;
  const usbSupported = typeof navigator !== 'undefined' && !!(navigator as any).usb;
  const [baud, setBaud] = useState(115200);
  const [connected, setConnected] = useState(false);
  const [info, setInfo] = useState<{ vid?: number; pid?: number; name: string; family: string } | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [logs, setLogs] = useState<Array<{ t: string; dir: 'rx' | 'tx' | 'sys'; text: string }>>([]);
  const [sendText, setSendText] = useState('');
  const [hexView, setHexView] = useState(false);
  const [timestamps, setTimestamps] = useState(true);
  const [lineEnding, setLineEnding] = useState<'LF' | 'CRLF'>('LF');
  const portRef = useRef<any>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const readLoopPromiseRef = useRef<Promise<void> | null>(null);
  const stopReadRef = useRef(false);
  const mountedRef = useRef(true);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);

  const appendLog = (dir: 'rx' | 'tx' | 'sys', text: string) => {
    if (!mountedRef.current) return;
    setLogs((prev) => [...prev.slice(-400), { t: new Date().toISOString().slice(11, 23), dir, text }]);
  };

  const stopReadLoop = async () => {
    stopReadRef.current = true;
    const reader = readerRef.current;
    readerRef.current = null;
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
    }
    if (readLoopPromiseRef.current) {
      try {
        await readLoopPromiseRef.current;
      } catch {
        /* ignore */
      }
      readLoopPromiseRef.current = null;
    }
  };

  const cleanupPort = async (logMsg?: string) => {
    await stopReadLoop();
    const writer = writerRef.current;
    writerRef.current = null;
    if (writer) {
      try {
        writer.releaseLock();
      } catch {
        /* ignore */
      }
    }
    const port = portRef.current;
    portRef.current = null;
    if (port) {
      try {
        await port.close();
      } catch {
        /* ignore */
      }
    }
    if (mountedRef.current) {
      setInfo(null);
      setConnected(false);
      setStatus('Not connected');
      if (logMsg) appendLog('sys', logMsg);
    }
  };

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [logs]);

  useEffect(() => {
    if (flashStatus) appendLog('sys', flashStatus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashStatus]);

  useEffect(() => {
    mountedRef.current = true;
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    const onConnect = (e: any) => {
      const pi = e.target?.getInfo?.() ?? {};
      appendLog('sys', `USB device connected: ${identifyUsb(pi.usbVendorId, pi.usbProductId).name}`);
    };
    const onDisconnect = (e: any) => {
      if (!portRef.current || e.target === portRef.current) {
        void cleanupPort('USB device disconnected');
      } else {
        appendLog('sys', 'USB device disconnected');
      }
    };
    if (nav?.serial?.addEventListener) {
      nav.serial.addEventListener('connect', onConnect);
      nav.serial.addEventListener('disconnect', onDisconnect);
    }
    return () => {
      mountedRef.current = false;
      if (progressTimerRef.current !== null) {
        clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      if (nav?.serial?.removeEventListener) {
        nav.serial.removeEventListener('connect', onConnect);
        nav.serial.removeEventListener('disconnect', onDisconnect);
      }
      void cleanupPort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const readLoop = (port: any) => {
    stopReadRef.current = false;
    const loop = (async () => {
      try {
        while (!stopReadRef.current && portRef.current === port && port.readable && !port.readable.locked) {
          const reader = port.readable.getReader();
          readerRef.current = reader;
          let buf = '';
          try {
            while (!stopReadRef.current) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) {
                buf += new TextDecoder().decode(value);
                const parts = buf.split(/\r?\n/);
                buf = parts.pop() ?? '';
                for (const line of parts) if (line.length > 0) appendLog('rx', line);
              }
            }
            if (buf.length > 0 && !stopReadRef.current) appendLog('rx', buf);
          } finally {
            if (readerRef.current === reader) readerRef.current = null;
            try {
              reader.releaseLock();
            } catch {
              /* ignore */
            }
          }
          if (stopReadRef.current) break;
        }
      } catch (e) {
        if (!stopReadRef.current) {
          appendLog('sys', `Serial read stopped: ${(e as Error).message}`);
        }
      }
    })();
    readLoopPromiseRef.current = loop;
  };

  const connect = async () => {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (!nav?.serial) {
      const msg = 'WebSerial is unavailable in this browser — use Download Binary or CLI command fallback.';
      setStatus(msg);
      appendLog('sys', msg);
      onToast(msg);
      return;
    }
    try {
      setBusy('Requesting USB serial port…');
      if (portRef.current) await cleanupPort('Closing previous serial connection');
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: baud });
      if (!mountedRef.current) {
        try {
          await port.close();
        } catch {
          /* ignore */
        }
        return;
      }
      portRef.current = port;
      const pi = port.getInfo?.() ?? {};
      const id = identifyUsb(pi.usbVendorId, pi.usbProductId);
      setInfo({ vid: pi.usbVendorId, pid: pi.usbProductId, ...id });
      setConnected(true);
      const expectedFamily = board.profile.family;
      const mismatch = id.family !== 'any' && id.family !== expectedFamily;
      setStatus(`USB Connected: ${id.name} @ ${baud} baud${mismatch ? ` — ⚠ target is ${board.profile.label}` : ''}`);
      appendLog('sys', `Connected ${id.name} (${pi.usbVendorId?.toString(16) ?? '----'}:${pi.usbProductId?.toString(16) ?? '----'}) @ ${baud} baud`);
      if (mismatch) onToast(`Connected device (${id.name}) does not match selected target ${board.profile.label}.`);
      readLoop(port);
    } catch (e) {
      const msg = (e as Error).message;
      if (mountedRef.current) {
        setStatus(`Connection failed: ${msg}`);
        appendLog('sys', `Connection failed: ${msg}`);
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const disconnect = async () => {
    await cleanupPort('Disconnected');
  };

  const pulseReset = async () => {
    if (!portRef.current?.setSignals) {
      onToast('DTR/RTS reset requires an open WebSerial port.');
      return;
    }
    try {
      await portRef.current.setSignals({ dataTerminalReady: false, requestToSend: false });
      await new Promise((r) => setTimeout(r, 80));
      if (!portRef.current) return;
      await portRef.current.setSignals({ dataTerminalReady: true, requestToSend: true });
      await new Promise((r) => setTimeout(r, 80));
      if (!portRef.current) return;
      await portRef.current.setSignals({ dataTerminalReady: false, requestToSend: false });
      appendLog('sys', 'Pulsed DTR/RTS reset');
    } catch (e) {
      appendLog('sys', `Reset failed: ${(e as Error).message}`);
    }
  };

  const sendLine = async () => {
    const text = sendText;
    if (!text) return;
    if (!portRef.current?.writable) {
      onToast('Connect a USB serial device to send data.');
      return;
    }
    const line = text + (lineEnding === 'CRLF' ? '\r\n' : '\n');
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    try {
      writer = portRef.current.writable.getWriter();
      writerRef.current = writer;
      await writer!.write(new TextEncoder().encode(line));
      appendLog('tx', text);
      setSendText('');
    } catch (e) {
      appendLog('sys', `TX failed: ${(e as Error).message}`);
    } finally {
      if (writerRef.current === writer) writerRef.current = null;
      try {
        writer?.releaseLock();
      } catch {
        /* ignore */
      }
    }
  };

  const flashEsp32 = async () => {
    if (!compileRes?.binBase64) {
      onToast('Compile the ESP32 project first to produce a .bin image.');
      return;
    }
    const port = portRef.current;
    if (!port) {
      onToast('Connect the ESP32 over USB first (WebSerial).');
      return;
    }
    let bin: Uint8Array;
    try {
      const raw = atob(String(compileRes.binBase64).replace(/\s+/g, ''));
      bin = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    } catch {
      const msg = 'Compiled .bin image is malformed base64 — recompile and try again.';
      setStatus(`Flash failed: ${msg}`);
      appendLog('sys', msg);
      onToast(msg);
      return;
    }
    let transport: any = null;
    try {
      setBusy('Flashing ESP32 via esptool-js…');
      setProgress(0);
      await stopReadLoop();
      const { ESPLoader, Transport } = await import('esptool-js');
      transport = new Transport(port, true);
      const loader = new ESPLoader({
        transport,
        baudrate: 921600,
        terminal: {
          clean: () => {},
          writeLine: (data: string) => appendLog('sys', `esptool: ${data}`),
          write: (data: string) => appendLog('sys', `esptool: ${data}`),
        } as any,
      });
      appendLog('sys', 'Connecting to ESP32 ROM bootloader…');
      await loader.main();
      await loader.writeFlash({
        fileArray: [{ data: bin, address: 0x10000 }],
        flashMode: 'keep',
        flashFreq: 'keep',
        flashSize: 'keep',
        eraseAll: false,
        compress: true,
        reportProgress: (_i: number, written: number, total: number) => {
          if (mountedRef.current) setProgress(Math.round((written / Math.max(1, total)) * 100));
        },
      });
      appendLog('sys', 'ESP32 flash complete — rebooting.');
      if (mountedRef.current) {
        setStatus('✓ ESP32 flashed via esptool-js');
        onToast('ESP32 firmware flashed over WebSerial.');
      }
    } catch (e) {
      appendLog('sys', `ESP32 flash failed: ${(e as Error).message}`);
      if (mountedRef.current) setStatus(`Flash failed: ${(e as Error).message}`);
    } finally {
      if (transport?.disconnect) {
        try {
          await transport.disconnect();
        } catch {
          /* ignore */
        }
      }
      if (mountedRef.current) {
        setBusy(null);
        if (progressTimerRef.current !== null) clearTimeout(progressTimerRef.current);
        progressTimerRef.current = setTimeout(() => {
          progressTimerRef.current = null;
          if (mountedRef.current) setProgress(null);
        }, 1500);
        if (portRef.current === port && port.readable && !port.readable.locked) {
          readLoop(port);
        }
      }
    }
  };

  const syncMicroPython = async () => {
    if (!portRef.current?.writable) {
      onToast('Connect the MicroPython board over USB first.');
      return;
    }
    const files = Object.entries(doc.firmware.files ?? {}).filter(([p]) => p.endsWith('.py') && p.startsWith(`firmware/${board.id}/`));
    if (files.length === 0) {
      const msg = `No .py files found under firmware/${board.id}/ to sync.`;
      appendLog('sys', msg);
      onToast(msg);
      return;
    }
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    try {
      setBusy('Sending .py files over MicroPython Raw-REPL…');
      writer = portRef.current.writable.getWriter();
      writerRef.current = writer;
      const enc = new TextEncoder();
      await writer!.write(enc.encode('\r\x03\r\x03'));
      await new Promise((r) => setTimeout(r, 120));
      await writer!.write(enc.encode('\x01')); // enter raw REPL
      await new Promise((r) => setTimeout(r, 120));
      for (const [path, content] of files) {
        const rel = path.replace(`firmware/${board.id}/src/`, '').replace(/^.*\/lib\//, '').replace(/[^a-zA-Z0-9_.-]/g, '_');
        const payload = `f=open('${rel}','w')\nf.write(${JSON.stringify(content)})\nf.close()\n`;
        await writer!.write(enc.encode(payload + '\x04'));
        await new Promise((r) => setTimeout(r, 200));
        appendLog('sys', `Raw-REPL transmitted ${rel} (${content.length} bytes)`);
      }
      await writer!.write(enc.encode('\x02')); // soft reboot
      if (mountedRef.current) {
        setStatus(`Sent ${files.length} .py file(s) via Raw-REPL (unverified — inspect serial log for OK/errors)`);
      }
    } catch (e) {
      appendLog('sys', `Raw-REPL sync failed: ${(e as Error).message}`);
      if (mountedRef.current) setStatus(`Raw-REPL sync failed: ${(e as Error).message}`);
    } finally {
      if (writerRef.current === writer) writerRef.current = null;
      try {
        writer?.releaseLock();
      } catch {
        /* ignore */
      }
      if (mountedRef.current) setBusy(null);
    }
  };

  const espChip = board.boardId.includes('s3') ? 'esp32s3' : board.boardId.includes('8266') ? 'esp8266' : 'esp32';
  const cliCommand =
    board.profile.family === 'espressif'
      ? `esptool.py --chip ${espChip} --port /dev/ttyUSB0 --baud 921600 write_flash 0x10000 firmware.bin`
      : board.profile.family === 'rp2040'
        ? `# Hold BOOTSEL, copy firmware.uf2 to the RPI-RP2 drive\ncp firmware.uf2 /media/$USER/RPI-RP2/`
        : `arduino-cli upload -p /dev/ttyACM0 --fqbn ${board.profile.fqbn ?? 'arduino:avr:uno'} --input-dir build`;

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onToast(`${label} copied.`);
    } catch {
      onToast(text);
    }
  };

  return (
    <div className="usb-panel">
      <div className="usb-status-card">
        <div className="usb-status-head">
          <span className={`usb-dot ${connected ? 'is-on' : ''}`} />
          <b>{status}</b>
        </div>
        <div className="usb-meta mono">
          Target: {board.label} · {board.profile.mcu} · {board.framework}
        </div>
        <div className="usb-row">
          <label className="usb-field">
            <span>Baud</span>
            <select value={baud} onChange={(e) => setBaud(Number(e.target.value))} disabled={connected}>
              {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          {!connected ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void connect()} disabled={!!busy}>
              <Icon name="plug" size={13} /> Connect USB
            </button>
          ) : (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void disconnect()}>
              Disconnect
            </button>
          )}
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void pulseReset()} disabled={!connected}>
            Reset (DTR/RTS)
          </button>
        </div>
        {info && (
          <div className="usb-bridge mono">
            Detected bridge: {info.name} · VID {info.vid?.toString(16).padStart(4, '0') ?? '----'} PID {info.pid?.toString(16).padStart(4, '0') ?? '----'}
            {info.family !== 'any' && info.family !== board.profile.family && <span className="bad-text"> · ⚠ board mismatch</span>}
          </div>
        )}
        {!serialSupported && (
          <div className="usb-warning">
            <Icon name="warning" size={13} /> WebSerial is unavailable in this browser/context. Use one of the fallback options below — all work without WebSerial.
          </div>
        )}
        {!usbSupported && (
          <div className="usb-meta">
            WebUSB: unavailable — {serialSupported ? 'WebSerial / binary download fallbacks active' : 'use binary download or CLI fallbacks below'}
          </div>
        )}
        {progress !== null && (
          <div className="usb-progress">
            <div className="usb-progress-bar" style={{ width: `${progress}%` }} />
            <span className="mono">{progress}%</span>
          </div>
        )}
        <div className="usb-flash-actions">
          {board.language === 'python' ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void syncMicroPython()} disabled={!connected || !!busy}>
              <Icon name="upload" size={13} /> Sync .py via Raw-REPL
            </button>
          ) : board.profile.family === 'espressif' ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void flashEsp32()} disabled={!connected || !!busy || !compileRes?.binBase64}>
              <Icon name="zap" size={13} /> Flash via esptool-js
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (connected) {
                  void disconnect().then(() => onFlash());
                } else {
                  onFlash();
                }
              }}
              disabled={!!busy || !compileRes?.hexBase64}
            >
              <Icon name="zap" size={13} /> Flash AVR via STK500
            </button>
          )}
          <button type="button" className="btn btn-outline btn-sm" onClick={onDownloadBinary}>
            <Icon name="download" size={13} /> Download Ready Binary
          </button>
        </div>
      </div>

      <div className="usb-fallbacks">
        <div className="usb-fallback-title">Multi-option Flash Fallbacks</div>
        <button type="button" className="usb-fallback-row" onClick={onDownloadBinary}>
          <Icon name="download" size={13} />
          <span>
            <b>1 · Download Ready Binary</b>
            <em className="mono">.{board.toolchain.artifact} for drag-and-drop / vendor tool</em>
          </span>
        </button>
        <button type="button" className="usb-fallback-row" onClick={() => void copyText(cliCommand, 'CLI flash command')}>
          <Icon name="terminal" size={13} />
          <span>
            <b>2 · One-Click CLI Flash Command</b>
            <em className="mono">{cliCommand.split('\n')[0].slice(0, 52)}…</em>
          </span>
        </button>
        <button
          type="button"
          className="usb-fallback-row"
          onClick={() => {
            const bin = compileRes?.binBase64 ?? compileRes?.uf2Base64 ?? compileRes?.hexBase64;
            if (!bin) {
              onToast('Compile first to create an OTA upload pack.');
              return;
            }
            const manifest = `Breadbox OTA / Wi-Fi Upload Pack\nBoard: ${board.profile.label}\nTarget: ${board.boardId}\nArtifact: ${board.toolchain.artifact}\nGenerated: ${new Date().toISOString()}\n\nInstructions:\n1. Upload the firmware image via your board's OTA/web updater.\n2. ESP32: use ArduinoOTA / esp_ota_write or the web flasher at the device IP.\n3. Pico W: copy to CIRCUITPY or flash via UF2.\n`;
            downloadText(`${doc.meta.name.replace(/\s+/g, '_')}_ota_pack.txt`, manifest, 'text/plain');
            onToast('OTA upload pack instructions downloaded.');
          }}
        >
          <Icon name="wifi" size={13} />
          <span>
            <b>3 · OTA / Wi-Fi Upload Instructions (.txt)</b>
            <em className="mono">Manual steps for ESP32 / Pico W boards</em>
          </span>
        </button>
        <button
          type="button"
          className="usb-fallback-row"
          onClick={() => void copyText(typeof window !== 'undefined' ? window.location.href : '', 'Desktop handoff link')}
        >
          <Icon name="monitor" size={13} />
          <span>
            <b>4 · Desktop Handoff Link</b>
            <em className="mono">Continue this cloud project on a desktop browser</em>
          </span>
        </button>
      </div>

      <div className="usb-serial">
        <div className="usb-serial-head">
          <b>Live USB Serial Monitor</b>
          <div className="usb-serial-tools">
            <label className="check-row">
              <input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} />
              <span>Timestamps</span>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={hexView} onChange={(e) => setHexView(e.target.checked)} />
              <span>Hex</span>
            </label>
            <select value={lineEnding} onChange={(e) => setLineEnding(e.target.value as any)} aria-label="Line ending">
              <option value="LF">LF</option>
              <option value="CRLF">CRLF</option>
            </select>
            <button type="button" className="mini-btn" onClick={() => setLogs([])}>
              Clear
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => downloadText(`usb-serial-${Date.now()}.log`, logs.map((l) => `${timestamps ? `[${l.t}] ` : ''}${l.dir.toUpperCase()} ${l.text}`).join('\n'), 'text/plain')}
            >
              Export .log
            </button>
          </div>
        </div>
        <div className="usb-serial-log mono">
          {logs.length === 0 && <div className="term-line dim">Connect a board to stream serial output (9600–921600 baud).</div>}
          {logs.map((l, i) => (
            <div key={i} className={`usb-log-line is-${l.dir}`}>
              {timestamps && <span className="usb-log-t">{l.t}</span>}
              <span className="usb-log-dir">{l.dir.toUpperCase()}</span>
              <span>{hexView ? Array.from(new TextEncoder().encode(l.text)).map((b) => b.toString(16).padStart(2, '0')).join(' ') : l.text}</span>
            </div>
          ))}
          <div ref={logEndRef} />
        </div>
        <div className="usb-send-row">
          <input
            placeholder={board.language === 'python' ? 'MicroPython REPL command…' : 'Send line to board…'}
            value={sendText}
            onChange={(e) => setSendText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void sendLine()}
            aria-label="Send serial line"
          />
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void sendLine()}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
