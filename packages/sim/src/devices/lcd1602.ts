/**
 * HD44780 16×2 / 20×4 LCD with PCF8574 I2C backpack (4-bit mode).
 *
 * Tracks DDRAM (80 bytes), CGRAM (64 bytes, 8 custom 5×8 chars), entry mode,
 * display/cursor/blink flags, backlight state, and exposes buffer validation
 * and readable text/frame inspection helpers.
 */
const ROW_OFFSETS = [0x00, 0x40, 0x14, 0x54] as const;

export interface LcdCursorState {
  row: number;
  col: number;
  addr: number;
  displayOn: boolean;
  cursorOn: boolean;
  blinkOn: boolean;
  inCgram: boolean;
}

export interface LcdValidationResult {
  valid: boolean;
  errors: string[];
  cols: number;
  rows: number;
  addr: number;
  nonSpaceChars: number;
  nonPrintableCount: number;
}

export interface LcdSnapshot {
  cols: number;
  rows: number;
  lines: string[];
  rawLines: string[];
  backlight: boolean;
  cursor: LcdCursorState;
}

/** Validate an HD44780 DDRAM buffer and dimensions. */
export function validateLcdBuffer(
  ddram: Uint8Array,
  cols: number,
  rows: number,
  addr = 0,
): LcdValidationResult {
  const errors: string[] = [];
  if (!Number.isInteger(cols) || cols < 1 || cols > 40) errors.push(`Invalid LCD cols: ${cols}`);
  if (!Number.isInteger(rows) || rows < 1 || rows > 4) errors.push(`Invalid LCD rows: ${rows}`);
  if (ddram.length !== 80) errors.push(`DDRAM length mismatch: got ${ddram.length}, expected 80`);
  if (!Number.isInteger(addr) || addr < 0 || addr >= 80) errors.push(`DDRAM addr out of bounds: ${addr}`);

  let nonSpaceChars = 0;
  let nonPrintableCount = 0;
  if (errors.length === 0) {
    for (let r = 0; r < rows; r++) {
      const base = ROW_OFFSETS[r];
      for (let c = 0; c < cols; c++) {
        const idx = base + c;
        if (idx >= ddram.length) {
          errors.push(`Row ${r} col ${c} exceeds DDRAM bounds (addr ${idx})`);
          continue;
        }
        const ch = ddram[idx] & 0x7f;
        if (ch < 0x20) nonPrintableCount++;
        else if (ch !== 0x20) nonSpaceChars++;
      }
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    cols,
    rows,
    addr,
    nonSpaceChars,
    nonPrintableCount,
  };
}

export class LCD1602Device {
  readonly cols: number;
  readonly rows: number;
  readonly ddram: Uint8Array;
  readonly cgram: Uint8Array;
  private addr = 0;
  private cgramAddr = 0;
  private inCgram = false;
  private prevEn = 0;
  private expectHigh = true;
  private highNibble = 0;
  private entryInc = true;
  private displayOn = true;
  private cursorOn = false;
  private blinkOn = false;
  backlight = true;

  constructor(cols = 16, rows = 2) {
    if (!Number.isInteger(cols) || cols < 1 || cols > 40) {
      throw new RangeError(`LCD cols must be an integer in [1, 40], got ${cols}`);
    }
    if (!Number.isInteger(rows) || rows < 1 || rows > 4) {
      throw new RangeError(`LCD rows must be an integer in [1, 4], got ${rows}`);
    }
    this.cols = cols;
    this.rows = rows;
    this.ddram = new Uint8Array(80).fill(0x20);
    this.cgram = new Uint8Array(64);
  }

  reset(): void {
    this.ddram.fill(0x20);
    this.cgram.fill(0);
    this.addr = 0;
    this.cgramAddr = 0;
    this.inCgram = false;
    this.prevEn = 0;
    this.expectHigh = true;
    this.highNibble = 0;
    this.entryInc = true;
    this.displayOn = true;
    this.cursorOn = false;
    this.blinkOn = false;
    this.backlight = true;
  }

  start(): void {}
  stop(): void {}

  writeByte(value: number): void {
    const b = value & 0xff;
    const rs = b & 0x01;
    const en = (b >> 2) & 0x01;
    const data = (b >> 4) & 0x0f;
    this.backlight = !!(b & 0x08);
    if (this.prevEn && !en) {
      if (this.expectHigh) {
        this.highNibble = data;
        this.expectHigh = false;
      } else {
        const byte = (this.highNibble << 4) | data;
        this.expectHigh = true;
        this.handleByte(byte, rs);
      }
    }
    this.prevEn = en;
  }

  readByte(): number {
    return 0xff;
  }

  private handleByte(byte: number, rs: number): void {
    if (rs) {
      if (this.inCgram) {
        this.cgram[this.cgramAddr] = byte & 0x1f;
        this.cgramAddr = (this.cgramAddr + (this.entryInc ? 1 : -1) + 64) & 0x3f;
      } else {
        this.ddram[this.addr] = byte & 0xff;
        this.addr = (this.addr + (this.entryInc ? 1 : -1) + 80) % 80;
      }
      return;
    }

    if (byte === 0x01) {
      // Clear display
      this.ddram.fill(0x20);
      this.addr = 0;
      this.inCgram = false;
    } else if (byte === 0x02 || byte === 0x03) {
      // Return home
      this.addr = 0;
      this.inCgram = false;
    } else if (byte >= 0x04 && byte <= 0x07) {
      // Entry mode set
      this.entryInc = (byte & 0x02) !== 0;
    } else if (byte >= 0x08 && byte <= 0x0f) {
      // Display on/off control
      this.displayOn = (byte & 0x04) !== 0;
      this.cursorOn = (byte & 0x02) !== 0;
      this.blinkOn = (byte & 0x01) !== 0;
    } else if (byte >= 0x10 && byte <= 0x1f) {
      // Cursor shift (ignore display shift for static DDRAM inspection)
      if ((byte & 0x08) === 0) {
        const right = (byte & 0x04) !== 0;
        this.addr = (this.addr + (right ? 1 : -1) + 80) % 80;
      }
    } else if (byte >= 0x40 && byte <= 0x7f) {
      // Set CGRAM address
      this.cgramAddr = byte & 0x3f;
      this.inCgram = true;
    } else if (byte & 0x80) {
      // Set DDRAM address
      this.addr = (byte & 0x7f) % 80;
      this.inCgram = false;
    }
  }

  /** Read fixed-width LCD rows preserving trailing spaces. */
  rawText(): string[] {
    const out: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      const base = ROW_OFFSETS[r];
      for (let c = 0; c < this.cols; c++) {
        const idx = base + c;
        const raw = idx < this.ddram.length ? this.ddram[idx] & 0x7f : 0x20;
        line += String.fromCharCode(raw >= 0x20 ? raw : 0x20);
      }
      out.push(line);
    }
    return out;
  }

  /** Read LCD rows with trailing whitespace trimmed. */
  text(): string[] {
    return this.rawText().map((line) => line.replace(/\s+$/, ''));
  }

  /** Return the 8-row 5×8 bitmap for a custom CGRAM character (index 0..7). */
  getCgramChar(index: number): number[] {
    if (!Number.isInteger(index) || index < 0 || index > 7) return [];
    const base = index * 8;
    return Array.from(this.cgram.subarray(base, base + 8));
  }

  /** Return current cursor coordinates and display control flags. */
  getCursor(): LcdCursorState {
    let row = -1;
    let col = -1;
    for (let r = 0; r < this.rows; r++) {
      const start = ROW_OFFSETS[r];
      if (this.addr >= start && this.addr < start + this.cols) {
        row = r;
        col = this.addr - start;
        break;
      }
    }
    return {
      row,
      col,
      addr: this.addr,
      displayOn: this.displayOn,
      cursorOn: this.cursorOn,
      blinkOn: this.blinkOn,
      inCgram: this.inCgram,
    };
  }

  /** Return a boxed ASCII snapshot of the LCD viewport for debugging/assertions. */
  formatFrame(): string {
    const border = `+${'-'.repeat(this.cols)}+`;
    const body = this.rawText().map((line) => `|${line}|`);
    return [border, ...body, border].join('\n');
  }

  validate(): LcdValidationResult {
    return validateLcdBuffer(this.ddram, this.cols, this.rows, this.addr);
  }

  snapshot(): LcdSnapshot {
    return {
      cols: this.cols,
      rows: this.rows,
      lines: this.text(),
      rawLines: this.rawText(),
      backlight: this.backlight,
      cursor: this.getCursor(),
    };
  }
}
