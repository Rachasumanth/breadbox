// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState, type ChangeEvent } from 'react';
import type { AgentAttachment } from '../../agentTypes';
import { Icon } from '../icons';

export const MAX_ATTACHMENTS = 4;
export const MAX_IMAGE_DIM = 1600;
export const MAX_TEXT_CHARS = 100_000;
export const MAX_IMAGE_DATA_URL_CHARS = 1_500_000;
export const ATTACHMENT_ACCEPT = 'image/*,.ino,.cpp,.h,.hpp,.c,.py,.json,.md,.txt,.csv,.yaml,.yml,.log';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const TEXT_EXTENSIONS = new Set(['ino', 'cpp', 'h', 'hpp', 'c', 'py', 'json', 'md', 'txt', 'csv', 'yaml', 'yml', 'log']);

function extensionOf(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function isImageFile(file: File): boolean {
  return file.type.toLowerCase().startsWith('image/') || IMAGE_EXTENSIONS.has(extensionOf(file.name));
}

function isTextFile(file: File): boolean {
  const ext = extensionOf(file.name);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  const mime = file.type.toLowerCase();
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/x-yaml' ||
    mime === 'application/yaml' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = url;
  });
}

function fitDimensions(width: number, height: number, max: number): { w: number; h: number } {
  if (width <= max && height <= max) return { w: Math.max(1, width), h: Math.max(1, height) };
  const scale = Math.min(max / width, max / height);
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

function drawToCanvas(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable in this browser.');
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

function hasTransparency(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4 * 5) {
      if (data[i] < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function imageToAttachment(file: File): Promise<AgentAttachment> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) throw new Error(`Could not read image dimensions for "${file.name}".`);
    const { w, h } = fitDimensions(naturalW, naturalH, MAX_IMAGE_DIM);
    const canvas = drawToCanvas(img, w, h);
    const transparent = hasTransparency(canvas);

    let mime = transparent ? 'image/png' : 'image/jpeg';
    let dataUrl = transparent ? canvas.toDataURL(mime) : canvas.toDataURL(mime, 0.85);

    if (!transparent) {
      for (const quality of [0.7, 0.55, 0.4]) {
        if (dataUrl.length <= MAX_IMAGE_DATA_URL_CHARS) break;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
    }

    // If still large, progressively downscale the image.
    let scale = 0.8;
    while (dataUrl.length > MAX_IMAGE_DATA_URL_CHARS && scale >= 0.35) {
      const sw = Math.max(1, Math.round(w * scale));
      const sh = Math.max(1, Math.round(h * scale));
      const scaled = drawToCanvas(img, sw, sh);
      mime = transparent ? 'image/png' : 'image/jpeg';
      dataUrl = transparent ? scaled.toDataURL(mime) : scaled.toDataURL(mime, 0.8);
      scale -= 0.15;
    }

    if (dataUrl.length > 6_000_000) {
      throw new Error(`Image "${file.name}" is too large even after downscaling.`);
    }
    return { kind: 'image', name: file.name, mime, dataUrl, size: file.size };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function textToAttachment(file: File): Promise<AgentAttachment> {
  const raw = await file.text();
  const text = raw.length > MAX_TEXT_CHARS ? raw.slice(0, MAX_TEXT_CHARS) : raw;
  return {
    kind: 'file',
    name: file.name,
    mime: file.type || 'text/plain',
    text,
    size: file.size,
  };
}

/** Convert a browser File into an AgentAttachment (downscaled image or UTF-8 text file). */
export async function fileToAttachment(file: File): Promise<AgentAttachment> {
  if (isImageFile(file)) return imageToAttachment(file);
  if (isTextFile(file)) return textToAttachment(file);
  throw new Error(
    `Unsupported file type: ${file.name}. Attach images or text/code files (.ino, .cpp, .h, .hpp, .c, .py, .json, .md, .txt, .csv, .yaml, .yml, .log).`,
  );
}

/** Convert a list of Files to attachments, respecting the max count and reporting problems via onToast. */
export async function attachmentsFromFiles(
  files: File[] | FileList,
  existingCount: number,
  onToast?: (msg: string) => void,
): Promise<AgentAttachment[]> {
  const list = Array.from(files);
  if (list.length === 0) return [];
  const room = Math.max(0, MAX_ATTACHMENTS - existingCount);
  if (room <= 0) {
    onToast?.(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
    return [];
  }
  if (list.length > room) {
    onToast?.(`Only ${room} more attachment${room === 1 ? '' : 's'} allowed (max ${MAX_ATTACHMENTS}).`);
  }
  const selected = list.slice(0, room);
  const out: AgentAttachment[] = [];
  for (const file of selected) {
    try {
      const att = await fileToAttachment(file);
      if (att.kind === 'file' && att.text && att.text.length >= MAX_TEXT_CHARS && file.size > MAX_TEXT_CHARS) {
        onToast?.(`"${file.name}" was truncated to ${MAX_TEXT_CHARS.toLocaleString()} characters.`);
      }
      out.push(att);
    } catch (e) {
      onToast?.((e as Error).message || `Could not attach ${file.name}.`);
    }
  }
  return out;
}

/** Extract dropped/pasted files from a DataTransfer, including clipboard image items. */
export function filesFromDataTransfer(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const files: File[] = [];
  if (dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) files.push(f);
  }
  if (files.length === 0 && dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  return files;
}

export function AttachmentChips({
  attachments,
  onRemove,
  compact = false,
  testId = 'agent-attachments',
}: {
  attachments?: AgentAttachment[];
  onRemove?: (index: number) => void;
  compact?: boolean;
  testId?: string;
}) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div
      data-testid={testId}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: compact ? 4 : 6,
        padding: compact ? '0 0 4px' : '6px 8px',
        maxWidth: '100%',
      }}
    >
      {attachments.map((a, i) => (
        <div
          key={`${a.name}-${i}`}
          data-testid="agent-attachment-chip"
          title={a.name}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            maxWidth: compact ? 150 : 210,
            padding: compact ? '2px 4px' : '3px 6px',
            border: '1px solid var(--border, #ddd)',
            borderRadius: 7,
            background: 'var(--surface, #fff)',
            fontSize: compact ? 10 : 11,
            lineHeight: 1.2,
          }}
        >
          {a.kind === 'image' && a.dataUrl ? (
            <img
              src={a.dataUrl}
              alt={a.name}
              style={{
                width: compact ? 26 : 32,
                height: compact ? 26 : 32,
                objectFit: 'cover',
                borderRadius: 4,
                flex: '0 0 auto',
              }}
            />
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--ink-2, #555)', flex: '0 0 auto' }}>
              <Icon name="fileText" size={compact ? 12 : 14} />
            </span>
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
          {typeof a.size === 'number' && a.size > 0 && (
            <span style={{ color: 'var(--ink-3, #888)', fontSize: compact ? 9 : 10, flex: '0 0 auto' }}>{formatBytes(a.size)}</span>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove ${a.name}`}
              title="Remove attachment"
              data-testid={`agent-attachment-remove-${i}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: 'none',
                background: 'transparent',
                padding: 1,
                marginLeft: 1,
                cursor: 'pointer',
                color: 'var(--ink-3, #777)',
                flex: '0 0 auto',
              }}
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function AttachmentButton({
  onFiles,
  onToast,
  existingCount = 0,
  disabled = false,
}: {
  onFiles: (attachments: AgentAttachment[]) => void;
  onToast?: (msg: string) => void;
  existingCount?: number;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const handleChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    try {
      const atts = await attachmentsFromFiles(files, existingCount, onToast);
      if (atts.length > 0) onFiles(atts);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        style={{ display: 'none' }}
        onChange={handleChange}
        aria-label="Attach images or files"
        data-testid="agent-attach-input"
      />
      <button
        type="button"
        className="mini-icon"
        title={existingCount >= MAX_ATTACHMENTS ? `Maximum ${MAX_ATTACHMENTS} attachments` : 'Attach images or files (max 4)'}
        aria-label="Attach images or files"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || busy || existingCount >= MAX_ATTACHMENTS}
        data-testid="agent-attach-btn"
      >
        <Icon name="paperclip" size={15} />
      </button>
    </>
  );
}
