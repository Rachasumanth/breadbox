// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Breadbox sandboxed compiler service.
 *
 * Accepts a VFS snapshot + target board profile, validates/sanitizes paths and
 * sizes, then runs the real toolchain (arduino-cli for C/C++ or CPython AST
 * syntax validation for MicroPython/CircuitPython) and returns structured
 * compiler JSON: diagnostics with file/line/column, Flash/SRAM usage and
 * downloadable artifacts (.hex/.bin/.uf2/.py).
 */
import { compileFirmware, type CompileInput, type CompileResult } from '@breadbox/sim';
import type { ProjectDoc } from '@breadbox/schema';

export interface CompileRequest {
  doc: ProjectDoc;
  boardInstanceId?: string;
  language?: 'cpp' | 'python';
  framework?: string;
}

export interface CompilerArtifact {
  name: string;
  format: string;
  sizeBytes: number;
  base64: string;
  downloadUrl?: string;
}

const MAX_FILES = 400;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

export function sanitizeVfs(files: Record<string, string>): { files: Record<string, string>; errors: string[] } {
  const errors: string[] = [];
  const out: Record<string, string> = {};
  let total = 0;
  const entries = Object.entries(files ?? {});
  if (entries.length > MAX_FILES) errors.push(`VFS has ${entries.length} files (max ${MAX_FILES}).`);
  for (const [rawPath, content] of entries.slice(0, MAX_FILES)) {
    const path = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (path.includes('..')) {
      errors.push(`Rejected unsafe path: ${rawPath}`);
      continue;
    }
    const size = Buffer.byteLength(content ?? '', 'utf8');
    if (size > MAX_FILE_BYTES) {
      errors.push(`File ${path} is ${size} bytes (max ${MAX_FILE_BYTES}).`);
      continue;
    }
    total += size;
    out[path] = content;
  }
  if (total > MAX_TOTAL_BYTES) errors.push(`VFS total size ${total} bytes exceeds ${MAX_TOTAL_BYTES}.`);
  return { files: out, errors };
}

export function activeBoardForCompile(doc: ProjectDoc, catalogLookup?: (partId: string) => { electrical: { boardRules?: unknown } } | undefined): string | undefined {
  const fw = doc.firmware as any;
  if (fw.activeBoardId && doc.components[fw.activeBoardId]) return fw.activeBoardId;
  if (catalogLookup) {
    for (const [id, comp] of Object.entries(doc.components)) {
      if (catalogLookup(comp.partId)?.electrical.boardRules) return id;
    }
  }
  return Object.keys(doc.components).find((id) => doc.firmware.files && Object.keys(doc.firmware?.files ?? {}).some((p) => p.startsWith(`firmware/${id}/`)));
}

export async function compileVfsProject(req: CompileRequest, catalogLookup?: (partId: string) => { electrical: { boardRules?: unknown } } | undefined): Promise<CompileResult> {
  const doc = req.doc;
  const fw = doc.firmware as any;
  const { files, errors } = sanitizeVfs(fw.files ?? {});
  if (errors.length > 0) {
    return {
      success: false,
      diagnostics: errors.map((message) => ({ code: 'FW_VFS_INVALID', severity: 'error' as const, title: 'Invalid VFS snapshot', message, anchors: [] })),
      stderr: errors.join('\n'),
      cached: false,
      durationMs: 0,
    };
  }
  const boardInstanceId = req.boardInstanceId ?? activeBoardForCompile(doc, catalogLookup);
  const board = req.doc.firmware.board;
  const input: CompileInput = {
    board,
    files,
    entry: doc.firmware.entry,
    libraries: doc.firmware.libraries ?? [],
    boardInstanceId,
    language: req.language ?? fw.language ?? 'cpp',
    framework: req.framework ?? fw.framework ?? 'arduino',
    vfs: !!fw.vfs || Object.keys(files).some((p) => p.includes('/')),
  };
  return compileFirmware(input);
}
