/**
 * SSD1306 (128×64) and SH1106 (132×64 RAM, 128×64 viewport) I2C OLED device models.
 *
 * Supports:
 * - SSD1306 horizontal, vertical, and page addressing modes with clamped col/page windows
 * - SH1106 page addressing mode with configurable column viewport offset (default: 2)
 * - Framebuffer validation and readable bitmap / ASCII inspection helpers
 */
export interface OledValidationResult {
  valid: boolean;
  errors: string[];
  width: number;
  height: number;
  byteLength: number;
  expectedByteLength: number;
  litPixels: number;
  displayOn: boolean;
}

export interface OledAsciiOptions {
  onChar?: string;
  offChar?: string;
  inverted?: boolean;
  entireDisplayOn?: boolean;
  trimEmptyRows?: boolean;
}

export interface OledSummary {
  width: number;
  height: number;
  litPixels: number;
  displayOn: boolean;
  framebufferBase64: string;
}

function popcount(x: number): number {
  let v = x & 0xff;
  let c = 0;
  while (v) {
    v &= v - 1;
    c++;
  }
  return c;
}

/** Count lit pixels in a page-major 1-bit OLED framebuffer. */
export function countLitOledPixels(framebuffer: Uint8Array): number {
  let lit = 0;
  for (let i = 0; i < framebuffer.length; i++) lit += popcount(framebuffer[i]);
  return lit;
}

/** Validate a page-major 1-bit OLED framebuffer's geometry and byte length. */
export function validateOledFramebuffer(
  framebuffer: Uint8Array,
  width = 128,
  height = 64,
  displayOn = true,
): OledValidationResult {
  const errors: string[] = [];
  if (!Number.isInteger(width) || width <= 0) errors.push(`Invalid width: ${width}`);
  if (!Number.isInteger(height) || height <= 0 || height % 8 !== 0) {
    errors.push(`Invalid height (must be positive multiple of 8): ${height}`);
  }
  const expectedByteLength = width > 0 && height > 0 && height % 8 === 0 ? width * (height / 8) : 0;
  if (framebuffer.length !== expectedByteLength) {
    errors.push(`Framebuffer length mismatch: got ${framebuffer.length}, expected ${expectedByteLength}`);
  }
  return {
    valid: errors.length === 0,
    errors,
    width,
    height,
    byteLength: framebuffer.length,
    expectedByteLength,
    litPixels: countLitOledPixels(framebuffer),
    displayOn,
  };
}

/** Convert a page-major 1-bit OLED framebuffer into a height×width boolean matrix. */
export function oledFramebufferToBitmap(
  framebuffer: Uint8Array,
  width = 128,
  height = 64,
  options: { inverted?: boolean; entireDisplayOn?: boolean } = {},
): boolean[][] {
  const inv = Boolean(options.inverted);
  const allOn = Boolean(options.entireDisplayOn);
  const rows: boolean[][] = [];
  for (let y = 0; y < height; y++) {
    const page = y >> 3;
    const bit = 1 << (y & 7);
    const row: boolean[] = new Array(width);
    for (let x = 0; x < width; x++) {
      const idx = page * width + x;
      let lit = allOn || (idx < framebuffer.length && (framebuffer[idx] & bit) !== 0);
      if (inv) lit = !lit;
      row[x] = lit;
    }
    rows.push(row);
  }
  return rows;
}

/** Render a page-major 1-bit OLED framebuffer as readable ASCII art. */
export function renderOledAscii(
  framebuffer: Uint8Array,
  width = 128,
  height = 64,
  options: OledAsciiOptions = {},
): string {
  const onChar = options.onChar ?? '#';
  const offChar = options.offChar ?? '.';
  const bitmap = oledFramebufferToBitmap(framebuffer, width, height, {
    inverted: options.inverted,
    entireDisplayOn: options.entireDisplayOn,
  });
  let lines = bitmap.map((row) => row.map((px) => (px ? onChar : offChar)).join(''));
  if (options.trimEmptyRows) {
    let start = 0;
    let end = lines.length - 1;
    while (start <= end && !bitmap[start].some(Boolean)) start++;
    while (end >= start && !bitmap[end].some(Boolean)) end--;
    lines = start > end ? [] : lines.slice(start, end + 1);
  }
  return lines.join('\n');
}

export class SSD1306Device {
  readonly width = 128;
  readonly height = 64;
  readonly framebuffer = new Uint8Array(128 * 8); // page-major, 8 pages of 128 bytes
  displayOn = false;
  inverted = false;
  entireDisplayOn = false;
  private expectingControl = true;
  private control = 0;
  private col = 0;
  private page = 0;
  private colStart = 0;
  private colEnd = 127;
  private pageStart = 0;
  private pageEnd = 7;
  private addressMode: 0 | 1 | 2 = 0; // 0=horizontal, 1=vertical, 2=page
  private argCount = 0;
  private args: number[] = [];
  private pendingCmd = 0;

  reset(): void {
    this.framebuffer.fill(0);
    this.displayOn = false;
    this.inverted = false;
    this.entireDisplayOn = false;
    this.expectingControl = true;
    this.control = 0;
    this.col = 0;
    this.page = 0;
    this.colStart = 0;
    this.colEnd = 127;
    this.pageStart = 0;
    this.pageEnd = 7;
    this.addressMode = 0;
    this.argCount = 0;
    this.args = [];
    this.pendingCmd = 0;
  }

  start(): void {
    // Each I2C transaction begins with a control byte (0x00 command / 0x40 data).
    this.expectingControl = true;
    this.control = 0;
  }

  stop(): void {
    this.expectingControl = true;
  }

  writeByte(value: number): void {
    const b = value & 0xff;
    if (this.expectingControl) {
      this.control = b;
      this.expectingControl = false;
      return;
    }
    if (this.control & 0x40) {
      // Data stream
      const idx = this.page * 128 + this.col;
      if (idx >= 0 && idx < this.framebuffer.length) {
        this.framebuffer[idx] = b;
      }
      if (this.addressMode === 0) {
        // Horizontal addressing
        this.col++;
        if (this.col > this.colEnd) {
          this.col = this.colStart;
          this.page++;
          if (this.page > this.pageEnd) this.page = this.pageStart;
        }
      } else if (this.addressMode === 1) {
        // Vertical addressing
        this.page++;
        if (this.page > this.pageEnd) {
          this.page = this.pageStart;
          this.col++;
          if (this.col > this.colEnd) this.col = this.colStart;
        }
      } else {
        // Page addressing
        this.col = (this.col + 1) & 0x7f;
      }
    } else {
      this.command(b);
    }
  }

  readByte(): number {
    return 0xff;
  }

  private command(b: number): void {
    if (this.argCount > 0) {
      this.args.push(b);
      this.argCount--;
      if (this.argCount === 0) this.applyArgs();
      return;
    }
    if (b === 0x21 || b === 0x22) {
      this.pendingCmd = b;
      this.argCount = 2;
      this.args = [];
      return;
    }
    if (b === 0x20 || b === 0xa8 || b === 0xd3 || b === 0xd5 || b === 0xd9 || b === 0xda || b === 0x81 || b === 0xdb || b === 0x8d) {
      this.pendingCmd = b;
      this.argCount = 1;
      this.args = [];
      return;
    }
    if (b >= 0xb0 && b <= 0xb7) {
      this.page = b & 0x07;
      return;
    }
    if (b <= 0x0f) {
      this.col = (this.col & 0xf0) | (b & 0x0f);
      return;
    }
    if (b >= 0x10 && b <= 0x1f) {
      this.col = (this.col & 0x0f) | ((b & 0x0f) << 4);
      return;
    }
    if (b === 0xae) this.displayOn = false;
    else if (b === 0xaf) this.displayOn = true;
    else if (b === 0xa6) this.inverted = false;
    else if (b === 0xa7) this.inverted = true;
    else if (b === 0xa4) this.entireDisplayOn = false;
    else if (b === 0xa5) this.entireDisplayOn = true;
  }

  private applyArgs(): void {
    const [a, b] = this.args;
    if (this.pendingCmd === 0x21) {
      const start = a & 0x7f;
      const end = b & 0x7f;
      this.colStart = Math.min(start, end);
      this.colEnd = Math.max(start, end);
      this.col = this.colStart;
    } else if (this.pendingCmd === 0x22) {
      const start = a & 0x07;
      const end = b & 0x07;
      this.pageStart = Math.min(start, end);
      this.pageEnd = Math.max(start, end);
      this.page = this.pageStart;
    } else if (this.pendingCmd === 0x20) {
      const mode = a & 0x03;
      this.addressMode = mode === 0 || mode === 1 ? mode : 2;
    }
    this.pendingCmd = 0;
  }

  getPixel(x: number, y: number): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return false;
    }
    return (this.framebuffer[(y >> 3) * this.width + x] & (1 << (y & 7))) !== 0;
  }

  setPixel(x: number, y: number, on: boolean): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return false;
    }
    const idx = (y >> 3) * this.width + x;
    const mask = 1 << (y & 7);
    if (on) this.framebuffer[idx] |= mask;
    else this.framebuffer[idx] &= ~mask;
    return true;
  }

  toBitmap(options: { applyDisplayModes?: boolean } = {}): boolean[][] {
    return oledFramebufferToBitmap(
      this.framebuffer,
      this.width,
      this.height,
      options.applyDisplayModes ? { inverted: this.inverted, entireDisplayOn: this.entireDisplayOn } : undefined,
    );
  }

  toAscii(options: OledAsciiOptions & { applyDisplayModes?: boolean } = {}): string {
    return renderOledAscii(this.framebuffer, this.width, this.height, {
      onChar: options.onChar,
      offChar: options.offChar,
      trimEmptyRows: options.trimEmptyRows,
      inverted: options.inverted ?? (options.applyDisplayModes ? this.inverted : false),
      entireDisplayOn: options.entireDisplayOn ?? (options.applyDisplayModes ? this.entireDisplayOn : false),
    });
  }

  validate(): OledValidationResult {
    const res = validateOledFramebuffer(this.framebuffer, this.width, this.height, this.displayOn);
    if (this.col < 0 || this.col >= this.width) res.errors.push(`Column pointer out of bounds: ${this.col}`);
    if (this.page < 0 || this.page >= this.height / 8) res.errors.push(`Page pointer out of bounds: ${this.page}`);
    res.valid = res.errors.length === 0;
    return res;
  }

  /** Return a compact summary for assertions/UI. */
  summary(): OledSummary {
    return {
      width: this.width,
      height: this.height,
      litPixels: countLitOledPixels(this.framebuffer),
      displayOn: this.displayOn,
      framebufferBase64: Buffer.from(this.framebuffer).toString('base64'),
    };
  }
}

/**
 * SH1106 128×64 I2C OLED controller model.
 * Uses 132×64 internal RAM with a configurable horizontal viewport offset (default: 2)
 * and page addressing mode only (with read-modify-write 0xE0/0xEE support).
 */
export class SH1106Device {
  readonly width = 128;
  readonly height = 64;
  readonly ramWidth = 132;
  readonly colOffset: number;
  readonly ram = new Uint8Array(132 * 8);
  readonly framebuffer = new Uint8Array(128 * 8);

  displayOn = false;
  inverted = false;
  entireDisplayOn = false;

  private expectingControl = true;
  private control = 0;
  private col = 0;
  private page = 0;
  private rmwSavedCol: number | null = null;
  private argCount = 0;
  private pendingCmd = 0;

  constructor(colOffset = 2) {
    if (!Number.isInteger(colOffset) || colOffset < 0 || colOffset > 4) {
      throw new RangeError(`SH1106 colOffset must be an integer in [0, 4], got ${colOffset}`);
    }
    this.colOffset = colOffset;
  }

  reset(): void {
    this.ram.fill(0);
    this.framebuffer.fill(0);
    this.displayOn = false;
    this.inverted = false;
    this.entireDisplayOn = false;
    this.expectingControl = true;
    this.control = 0;
    this.col = 0;
    this.page = 0;
    this.rmwSavedCol = null;
    this.argCount = 0;
    this.pendingCmd = 0;
  }

  start(): void {
    this.expectingControl = true;
    this.control = 0;
  }

  stop(): void {
    this.expectingControl = true;
  }

  writeByte(value: number): void {
    const b = value & 0xff;
    if (this.expectingControl) {
      this.control = b;
      this.expectingControl = false;
      return;
    }
    if (this.control & 0x40) {
      this.ram[this.page * this.ramWidth + this.col] = b;
      const visCol = this.col - this.colOffset;
      if (visCol >= 0 && visCol < this.width) {
        this.framebuffer[this.page * this.width + visCol] = b;
      }
      this.col = this.col + 1 >= this.ramWidth ? 0 : this.col + 1;
    } else {
      this.command(b);
    }
  }

  readByte(): number {
    if (this.control & 0x40) {
      return this.ram[this.page * this.ramWidth + this.col];
    }
    return 0xff;
  }

  private command(b: number): void {
    if (this.argCount > 0) {
      this.argCount--;
      this.pendingCmd = 0;
      return;
    }
    if (b === 0x81 || b === 0xa8 || b === 0xad || b === 0xd3 || b === 0xd5 || b === 0xd9 || b === 0xda || b === 0xdb) {
      this.pendingCmd = b;
      this.argCount = 1;
      return;
    }
    if (b >= 0xb0 && b <= 0xb7) {
      this.page = b & 0x07;
      return;
    }
    if (b <= 0x0f) {
      this.col = Math.min(this.ramWidth - 1, (this.col & 0xf0) | (b & 0x0f));
      return;
    }
    if (b >= 0x10 && b <= 0x1f) {
      this.col = Math.min(this.ramWidth - 1, (this.col & 0x0f) | ((b & 0x0f) << 4));
      return;
    }
    if (b === 0xae) this.displayOn = false;
    else if (b === 0xaf) this.displayOn = true;
    else if (b === 0xa6) this.inverted = false;
    else if (b === 0xa7) this.inverted = true;
    else if (b === 0xa4) this.entireDisplayOn = false;
    else if (b === 0xa5) this.entireDisplayOn = true;
    else if (b === 0xe0) this.rmwSavedCol = this.col;
    else if (b === 0xee && this.rmwSavedCol !== null) {
      this.col = this.rmwSavedCol;
      this.rmwSavedCol = null;
    }
    void this.pendingCmd;
  }

  getPixel(x: number, y: number): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return false;
    }
    return (this.framebuffer[(y >> 3) * this.width + x] & (1 << (y & 7))) !== 0;
  }

  setPixel(x: number, y: number, on: boolean): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return false;
    }
    const page = y >> 3;
    const mask = 1 << (y & 7);
    const visIdx = page * this.width + x;
    const ramIdx = page * this.ramWidth + x + this.colOffset;
    if (on) {
      this.framebuffer[visIdx] |= mask;
      this.ram[ramIdx] |= mask;
    } else {
      this.framebuffer[visIdx] &= ~mask;
      this.ram[ramIdx] &= ~mask;
    }
    return true;
  }

  toBitmap(options: { applyDisplayModes?: boolean } = {}): boolean[][] {
    return oledFramebufferToBitmap(
      this.framebuffer,
      this.width,
      this.height,
      options.applyDisplayModes ? { inverted: this.inverted, entireDisplayOn: this.entireDisplayOn } : undefined,
    );
  }

  toAscii(options: OledAsciiOptions & { applyDisplayModes?: boolean } = {}): string {
    return renderOledAscii(this.framebuffer, this.width, this.height, {
      onChar: options.onChar,
      offChar: options.offChar,
      trimEmptyRows: options.trimEmptyRows,
      inverted: options.inverted ?? (options.applyDisplayModes ? this.inverted : false),
      entireDisplayOn: options.entireDisplayOn ?? (options.applyDisplayModes ? this.entireDisplayOn : false),
    });
  }

  validate(): OledValidationResult {
    const res = validateOledFramebuffer(this.framebuffer, this.width, this.height, this.displayOn);
    if (this.ram.length !== this.ramWidth * (this.height / 8)) {
      res.errors.push(`SH1106 RAM length mismatch: got ${this.ram.length}, expected ${this.ramWidth * (this.height / 8)}`);
    }
    if (this.col < 0 || this.col >= this.ramWidth) res.errors.push(`Column pointer out of bounds: ${this.col}`);
    if (this.page < 0 || this.page >= this.height / 8) res.errors.push(`Page pointer out of bounds: ${this.page}`);
    res.valid = res.errors.length === 0;
    return res;
  }

  summary(): OledSummary {
    return {
      width: this.width,
      height: this.height,
      litPixels: countLitOledPixels(this.framebuffer),
      displayOn: this.displayOn,
      framebufferBase64: Buffer.from(this.framebuffer).toString('base64'),
    };
  }
}
