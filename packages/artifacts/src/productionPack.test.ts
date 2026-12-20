// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import type { ProjectDoc } from '@breadbox/schema';
import {
  OtaBundleError,
  buildBenchQrJson,
  buildBenchQrUri,
  buildHarnessSchedule,
  buildOtaBundle,
  canonicalJson,
  compareSemver,
  escapeCsvCell,
  escapeHtml,
  escapeMarkdown,
  harnessToCsv,
  harnessToHtml,
  harnessToMarkdown,
  harnessToSvg,
  parseSemver,
  recommendAwg,
  sanitizeOtaPath,
  sha256Hex,
  verifyOtaBundle,
} from './index.js';

describe('otaBundle: deterministic manifest builder & verifier', () => {
  const SECRET = 'bench-hmac-secret-key-2026';

  it('produces byte-identical manifests regardless of artifact or metadata order', () => {
    const a = buildOtaBundle({
      version: '1.2.3',
      board: 'ESP32-DevKit-V1',
      framework: 'arduino',
      createdAt: '2026-12-20T00:00:00.000Z',
      rollback: { version: '1.2.2', artifactPath: 'firmware/prev.bin' },
      metadata: { z: 'last', a: 1, m: true },
      artifacts: [
        { path: 'spiffs/config.json', data: '{"ok":true}', contentType: 'application/json' },
        { path: 'firmware/app.bin', data: Buffer.from([0xe9, 0x03, 0x02, 0x20, 0xaa, 0xbb]) },
      ],
      signingSecret: SECRET,
      keyId: 'bench-k1',
    });

    const b = buildOtaBundle({
      version: '1.2.3',
      board: 'esp32-devkit-v1',
      framework: 'arduino',
      createdAt: '2026-12-20T00:00:00.000Z',
      rollback: { version: '1.2.2', artifactPath: 'firmware/prev.bin' },
      metadata: { m: true, a: 1, z: 'last' },
      artifacts: [
        { path: 'firmware/app.bin', data: Uint8Array.from([0xe9, 0x03, 0x02, 0x20, 0xaa, 0xbb]) },
        { path: 'spiffs/config.json', data: '{"ok":true}', contentType: 'application/json' },
      ],
      signingSecret: SECRET,
      keyId: 'bench-k1',
    });

    expect(canonicalJson(a.manifest)).toBe(canonicalJson(b.manifest));
    expect(a.manifest.manifestSha256).toBe(b.manifest.manifestSha256);
    expect(a.manifest.signature?.value).toBe(b.manifest.signature?.value);
    expect(a.manifest.board).toBe('esp32-devkit-v1');
    expect(a.manifest.artifacts.map((x) => x.path)).toEqual(['firmware/app.bin', 'spiffs/config.json']);
    expect(a.manifest.requirements.minBatteryPct).toBe(25);
    expect(a.manifest.requirements.headroomBytes).toBeGreaterThan(0);
    expect(a.manifest.requirements.minFlashBytes).toBe(
      a.manifest.totalBytes + a.manifest.requirements.headroomBytes,
    );
  });

  it('verifies valid signed and unsigned bundles and enforces signature policy', () => {
    const signed = buildOtaBundle({
      version: '2.0.0',
      board: 'esp32-s3-devkitc-1',
      artifacts: [{ path: 'firmware/app.bin', data: Buffer.alloc(128, 0x42) }],
      signingSecret: SECRET,
    });

    const okSigned = verifyOtaBundle(signed, SECRET, {
      expectedBoard: 'ESP32-S3-DevKitC-1',
      currentVersion: '1.9.9',
      batteryPct: 60,
      availableFlashBytes: 4096,
    });
    expect(okSigned.ok).toBe(true);
    expect(okSigned.signatureValid).toBe(true);
    expect(okSigned.errors).toEqual([]);

    // Signed bundle without secret fails
    const noSecret = verifyOtaBundle(signed);
    expect(noSecret.ok).toBe(false);
    expect(noSecret.errors.some((e) => e.code === 'MISSING_SECRET')).toBe(true);

    // Wrong secret fails via timingSafeEqual check
    const wrongSecret = verifyOtaBundle(signed, 'wrong-secret');
    expect(wrongSecret.ok).toBe(false);
    expect(wrongSecret.signatureValid).toBe(false);
    expect(wrongSecret.errors.some((e) => e.code === 'SIGNATURE_MISMATCH')).toBe(true);

    // Unsigned bundle passes without secret, fails when signature required
    const unsigned = buildOtaBundle({
      version: '1.0.0',
      board: 'arduino-uno-r3',
      artifacts: [{ path: 'app.hex', data: ':00000001FF\n' }],
    });
    expect(verifyOtaBundle(unsigned).ok).toBe(true);
    const reqSig = verifyOtaBundle(unsigned, SECRET);
    expect(reqSig.ok).toBe(false);
    expect(reqSig.errors.some((e) => e.code === 'MISSING_SIGNATURE')).toBe(true);
    expect(verifyOtaBundle(unsigned, undefined, { requireSignature: true }).ok).toBe(false);
    expect(verifyOtaBundle(unsigned, SECRET, { requireSignature: false }).ok).toBe(true);
  });

  it('detects payload tampering, missing/extra payloads, and manifest tampering', () => {
    const bundle = buildOtaBundle({
      version: '1.5.0',
      board: 'esp32-devkit-v1',
      artifacts: [{ path: 'firmware.bin', data: Buffer.from('hello-firmware') }],
      signingSecret: SECRET,
    });

    // Tamper payload bytes (same length)
    const tamperedPayload = {
      ...bundle,
      payloads: { 'firmware.bin': Buffer.from('hello-firmwarX').toString('base64') },
    };
    const r1 = verifyOtaBundle(tamperedPayload, SECRET);
    expect(r1.ok).toBe(false);
    expect(r1.errors.some((e) => e.code === 'HASH_MISMATCH')).toBe(true);

    // Extra unmanifested payload
    const extraPayload = {
      ...bundle,
      payloads: { ...bundle.payloads, 'evil.bin': Buffer.from('x').toString('base64') },
    };
    expect(verifyOtaBundle(extraPayload, SECRET).errors.some((e) => e.code === 'EXTRA_PAYLOAD')).toBe(true);

    // Missing payload
    const missingPayload = { ...bundle, payloads: {} };
    expect(verifyOtaBundle(missingPayload, SECRET).errors.some((e) => e.code === 'MISSING_PAYLOAD')).toBe(true);

    // Manifest tampered without updating digest/signature
    const tamperedManifest = {
      ...bundle,
      manifest: { ...bundle.manifest, board: 'other-board' },
    };
    const r4 = verifyOtaBundle(tamperedManifest, SECRET);
    expect(r4.ok).toBe(false);
    expect(r4.errors.some((e) => e.code === 'MANIFEST_DIGEST_MISMATCH')).toBe(true);
    expect(r4.errors.some((e) => e.code === 'SIGNATURE_MISMATCH')).toBe(true);
  });

  it('enforces board match, anti-downgrade, battery, and flash headroom checks', () => {
    const bundle = buildOtaBundle({
      version: '1.4.0-rc.1',
      board: 'esp32-devkit-v1',
      minBatteryPct: 40,
      flashHeadroomBytes: 100,
      boardFlashBytes: 500,
      artifacts: [{ path: 'app.bin', data: Buffer.alloc(100, 1) }],
    });

    // Wrong board
    const wrongBoard = verifyOtaBundle(bundle, undefined, { expectedBoard: 'raspberry-pi-pico' });
    expect(wrongBoard.ok).toBe(false);
    expect(wrongBoard.errors.some((e) => e.code === 'BOARD_MISMATCH')).toBe(true);

    // Downgrade rejected
    const downgrade = verifyOtaBundle(bundle, undefined, { currentVersion: '1.4.0' });
    expect(downgrade.ok).toBe(false);
    expect(downgrade.errors.some((e) => e.code === 'DOWNGRADE_REJECTED')).toBe(true);

    // Explicit downgrade override allowed
    expect(verifyOtaBundle(bundle, undefined, { currentVersion: '1.4.0', allowDowngrade: true }).ok).toBe(true);

    // Same version rejected when allowSameVersion=false
    expect(
      verifyOtaBundle(bundle, undefined, { currentVersion: '1.4.0-rc.1', allowSameVersion: false }).errors.some(
        (e) => e.code === 'SAME_VERSION_REJECTED',
      ),
    ).toBe(true);

    // Battery and flash headroom checks
    const lowResources = verifyOtaBundle(bundle, undefined, { batteryPct: 39, availableFlashBytes: 199 });
    expect(lowResources.ok).toBe(false);
    expect(lowResources.errors.some((e) => e.code === 'LOW_BATTERY')).toBe(true);
    expect(lowResources.errors.some((e) => e.code === 'INSUFFICIENT_FLASH')).toBe(true);
    expect(verifyOtaBundle(bundle, undefined, { batteryPct: 40, availableFlashBytes: 200 }).ok).toBe(true);
  });

  it('strictly sanitizes paths and rejects empty/oversized/invalid bundles', () => {
    expect(sanitizeOtaPath('firmware/app-v1.0.bin')).toBe('firmware/app-v1.0.bin');

    for (const bad of [
      '',
      '/etc/passwd',
      '../secret.bin',
      'a/../../b.bin',
      'a/./b.bin',
      'a\\b.bin',
      'C:/fw.bin',
      'dir/%2e%2e/fw.bin',
      'dir/%2f/fw.bin',
      'dir/fw.bin/',
      ' leading.bin',
      'bad\0name.bin',
      'weird name.bin',
      '.hidden',
    ]) {
      expect(() => sanitizeOtaPath(bad), `expected reject for "${bad}"`).toThrow(OtaBundleError);
    }

    // Empty bundle
    expect(() => buildOtaBundle({ version: '1.0.0', board: 'uno', artifacts: [] })).toThrow(OtaBundleError);
    // Empty payload
    expect(() =>
      buildOtaBundle({ version: '1.0.0', board: 'uno', artifacts: [{ path: 'a.bin', data: new Uint8Array(0) }] }),
    ).toThrow(OtaBundleError);
    // Oversized artifact
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        maxArtifactBytes: 16,
        artifacts: [{ path: 'a.bin', data: Buffer.alloc(17) }],
      }),
    ).toThrow(OtaBundleError);
    // Oversized total across multiple artifacts
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        maxArtifactBytes: 20,
        maxTotalBytes: 30,
        artifacts: [
          { path: 'a.bin', data: Buffer.alloc(20) },
          { path: 'b.bin', data: Buffer.alloc(20) },
        ],
      }),
    ).toThrow(OtaBundleError);
    // Flash overflow
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        boardFlashBytes: 50,
        flashHeadroomBytes: 20,
        artifacts: [{ path: 'a.bin', data: Buffer.alloc(40) }],
      }),
    ).toThrow(OtaBundleError);
    // Duplicate path
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        artifacts: [
          { path: 'a.bin', data: '1' },
          { path: 'a.bin', data: '2' },
        ],
      }),
    ).toThrow(OtaBundleError);
    // Invalid rollback (not strictly older)
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        rollback: { version: '1.0.0' },
        artifacts: [{ path: 'a.bin', data: '1' }],
      }),
    ).toThrow(OtaBundleError);
    // Empty signing secret
    expect(() =>
      buildOtaBundle({
        version: '1.0.0',
        board: 'uno',
        signingSecret: '',
        artifacts: [{ path: 'a.bin', data: '1' }],
      }),
    ).toThrow(OtaBundleError);
  });

  it('compares SemVer 2.0.0 precedence accurately', () => {
    expect(parseSemver('not-a-version')).toBeNull();
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1);
    expect(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10')).toBe(-1);
    expect(compareSemver('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0+build.1', '1.0.0+build.2')).toBe(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('harnessSheet: wire schedule, AWG sizing, formatters & escaping', () => {
  const doc = getTemplate('line-follower')!;

  it('sizes AWG conservatively from load current and run length', () => {
    expect(recommendAwg(20)).toBe(28);
    expect(recommendAwg(500)).toBe(26);
    expect(recommendAwg(900)).toBe(24);
    expect(recommendAwg(1500)).toBe(22);
    expect(recommendAwg(2500)).toBe(20);
    expect(recommendAwg(4500)).toBe(18);
    expect(recommendAwg(15000)).toBe(12);
    // Long run voltage drop forces thicker gauge than short run
    expect(recommendAwg(800, 3000, 0.2)).toBeLessThan(recommendAwg(800, 100, 0.2));
  });

  it('builds a deterministic wiring harness schedule with QR payload from a real template', () => {
    const s1 = buildHarnessSchedule(doc, catalog, { generatedAt: '2026-12-20T00:00:00Z' });
    const s2 = buildHarnessSchedule(doc, catalog, { generatedAt: '2026-12-20T00:00:00Z' });

    expect(s1.checksumSha256).toBe(s2.checksumSha256);
    expect(s1.wires.length).toBeGreaterThan(0);
    expect(s1.summary.wireCount).toBe(s1.wires.length);
    expect(s1.summary.totalLengthMm).toBe(s1.wires.reduce((acc, w) => acc + w.lengthMm, 0));

    // Power -> ground -> signal ordering
    const kinds = s1.wires.map((w) => w.kind);
    expect(kinds.indexOf('power')).toBeLessThan(kinds.indexOf('ground'));
    expect(kinds.indexOf('ground')).toBeLessThan(kinds.indexOf('signal'));

    // Every wire has positive length, valid AWG, color, and termination hint
    for (const w of s1.wires) {
      expect(w.wireId).toMatch(/^W\d{2,}$/);
      expect(w.lengthMm).toBeGreaterThanOrEqual(60);
      expect(w.awg).toBeGreaterThanOrEqual(12);
      expect(w.awg).toBeLessThanOrEqual(28);
      expect(w.color.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(w.terminationHint.length).toBeGreaterThan(5);
    }

    // Ground wires are black
    expect(s1.wires.filter((w) => w.kind === 'ground').every((w) => w.color.name === 'black')).toBe(true);

    // Offline QR payload round-trips cleanly without any external CDN URL
    const parsedQr = JSON.parse(buildBenchQrJson(s1));
    expect(parsedQr.t).toBe('bb-harness');
    expect(parsedQr.p).toBe(doc.id);
    expect(parsedQr.w).toBe(s1.summary.wireCount);
    expect(parsedQr.c).toBe(s1.checksumSha256.slice(0, 16));
    expect(buildBenchQrUri(s1)).toContain('breadbox://bench?');
    expect(s1.qrPayloadUri).not.toMatch(/https?:\/\//);
  });

  it('escapes HTML, SVG, Markdown, and CSV strictly against XSS and formula injection', () => {
    const xss = `<script>alert("x&'y")</script>`;
    const mdTrap = `net|name *bold* \`code\` [link] <img src=x> \n=CMD()`;
    const evilDoc: ProjectDoc = {
      ...doc,
      id: 'evil-proj',
      meta: { ...doc.meta, name: `=SUM(A1) ${xss}` },
      components: {
        c1: {
          id: 'c1',
          partId: 'arduino-uno-r3',
          label: `=HYPERLINK("http://x") ${xss}`,
          transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
        },
        c2: {
          id: 'c2',
          partId: 'sg90-servo',
          label: `+cmd|'/C calc'!A0`,
          transform: { position: [0.2, 0, 0], rotation: [0, 0, 0, 1] },
        },
      },
      nets: {
        n1: {
          id: 'n1',
          name: mdTrap,
          kind: 'signal',
          connections: [
            { componentId: 'c1', pinId: 'D9' },
            { componentId: 'c2', pinId: 'SIG' },
          ],
        },
      },
      wires: {},
    };

    expect(escapeHtml(xss)).toBe('&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;');
    expect(escapeMarkdown('a|b*c`d\ne')).toBe('a\\|b\\*c\\`d e');
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+cmd,x')).toBe('"\'+cmd,x"');

    const sheet = buildHarnessSchedule(evilDoc, catalog);

    const html = harnessToHtml(sheet);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;');
    // Zero external CDN resources
    expect(html).not.toMatch(/<(?:script|link|img)[^>]+src=|<link[^>]+href=["']https?:/i);

    const svg = harnessToSvg(sheet);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<img src=x>');
    expect(svg).toContain('&lt;script&gt;');

    const md = harnessToMarkdown(sheet);
    expect(md).not.toContain('<script>');
    expect(md).toContain('net\\|name \\*bold\\* \\`code\\` \\[link\\] &lt;img src=x&gt;');

    const csv = harnessToCsv(sheet);
    expect(csv.split('\n')[0]).toBe(
      'wireId,net,kind,fromComponent,fromPin,toComponent,toPin,currentMa,awg,color,lengthMm,terminationHint,notes',
    );
    expect(csv).toContain("'=HYPERLINK(");
    expect(csv).toContain("'+cmd|'/C calc'!A0");
  });
});
