/**
 * Minimal HD44780 16×2 LCD with PCF8574 I2C backpack (4-bit mode).
 * Captures the two DDRAM rows for assertions; ignores timing details.
 */
export class LCD1602Device {
  readonly cols: number;
  readonly rows: number;
  private ddram: Uint8Array;
  private addr = 0;
  private prevEn = 0;
  private expectHigh = true;
  private highNibble = 0;
  backlight = true;

  constructor(cols = 16, rows = 2) {
    this.cols = cols;
    this.rows = rows;
    this.ddram = new Uint8Array(80).fill(0x20);
  }

  start(): void {}
  stop(): void {}

  writeByte(value: number): void {
    const rs = value & 0x01;
    const en = (value >> 2) & 0x01;
    const data = (value >> 4) & 0x0f;
    this.backlight = !!(value & 0x08);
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
      this.ddram[this.addr] = byte;
      this.addr = (this.addr + 1) % 80;
    } else if (byte === 0x01) {
      this.ddram.fill(0x20);
      this.addr = 0;
    } else if (byte === 0x02) {
      this.addr = 0;
    } else if (byte & 0x80) {
      this.addr = byte & 0x7f;
    }
  }

  text(): string[] {
    const rows: string[] = [];
    const offsets = [0x00, 0x40, 0x14, 0x54];
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      for (let c = 0; c < this.cols; c++) {
        const ch = this.ddram[offsets[r] + c] & 0x7f;
        line += String.fromCharCode(ch >= 0x20 ? ch : 0x20);
      }
      rows.push(line.replace(/\s+$/, ''));
    }
    return rows;
  }
}
