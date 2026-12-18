/**
 * Minimal SSD1306 128×64 I2C device model: tracks addressing state and a 1-bit framebuffer.
 * Supports horizontal addressing (used by Adafruit_SSD1306) and page addressing.
 */
export class SSD1306Device {
  readonly width = 128;
  readonly height = 64;
  readonly framebuffer = new Uint8Array(128 * 8); // page-major, 8 pages of 128 bytes
  displayOn = false;
  private expectingControl = true;
  private control = 0;
  private col = 0;
  private page = 0;
  private colStart = 0;
  private colEnd = 127;
  private pageStart = 0;
  private pageEnd = 7;
  private horizontal = true;
  private argCount = 0;
  private args: number[] = [];

  start(): void {
    // Each I2C transaction begins with a control byte (0x00 command / 0x40 data).
    this.expectingControl = true;
    this.control = 0;
  }

  stop(): void {
    this.expectingControl = true;
  }

  writeByte(value: number): void {
    if (this.expectingControl) {
      this.control = value;
      this.expectingControl = false;
      return;
    }
    if (this.control & 0x40) {
      // Data stream
      if (this.horizontal) {
        this.framebuffer[this.page * 128 + this.col] = value;
        this.col++;
        if (this.col > this.colEnd) {
          this.col = this.colStart;
          this.page++;
          if (this.page > this.pageEnd) this.page = this.pageStart;
        }
      } else {
        this.framebuffer[this.page * 128 + this.col] = value;
        this.col = (this.col + 1) & 0x7f;
      }
    } else {
      this.command(value);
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
    if (b === 0xaf) this.displayOn = true;
    // Remaining commands (0x40-0x7f start line, 0xa0-0xa7, 0xc0/0xc8, 0x2e/0x2f, 0xe3...) need no state for simulation.
  }

  private applyArgs(): void {
    // We need to know which command the args belong to; re-dispatch by remembering the last 0x21/0x22/0x20.
    // Store the command id when argCount is set.
    const [a, b] = this.args;
    if (this.pendingCmd === 0x21) {
      this.colStart = a & 0x7f;
      this.colEnd = b & 0x7f;
      this.col = this.colStart;
    } else if (this.pendingCmd === 0x22) {
      this.pageStart = a & 0x07;
      this.pageEnd = b & 0x07;
      this.page = this.pageStart;
    } else if (this.pendingCmd === 0x20) {
      this.horizontal = (a & 0x03) === 0;
    }
    this.pendingCmd = 0;
  }

  private pendingCmd = 0;

  /** Return a compact summary for assertions/UI. */
  summary(): { width: number; height: number; litPixels: number; displayOn: boolean; framebufferBase64: string } {
    let lit = 0;
    for (let i = 0; i < this.framebuffer.length; i++) lit += popcount(this.framebuffer[i]);
    return {
      width: this.width,
      height: this.height,
      litPixels: lit,
      displayOn: this.displayOn,
      framebufferBase64: Buffer.from(this.framebuffer).toString('base64'),
    };
  }
}

function popcount(x: number): number {
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}
