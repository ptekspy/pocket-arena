import type { ByteReader, ByteWriter } from './binary';

/**
 * Down-counting 8-bit interval timer shared by both consoles. The counter
 * drops by one every `prescale` CPU cycles while running; stepping below
 * zero reloads it from the reload register and reports a fire.
 */
export class Timer {
  reload = 0;
  counter = 0;
  running = false;
  private phase = 0;

  constructor(readonly prescale: number) {}

  reset(): void {
    this.reload = 0;
    this.counter = 0;
    this.running = false;
    this.phase = 0;
  }

  writeReload(v: number): void {
    this.reload = v & 0xff;
  }

  /** Control register: bit 0 run, bit 1 (strobe) restart from reload. */
  writeControl(v: number): void {
    this.running = (v & 1) !== 0;
    if (v & 2) {
      this.counter = this.reload;
      this.phase = 0;
    }
  }

  readControl(): number {
    return this.running ? 1 : 0;
  }

  /** Cycles until the next fire, or Infinity when stopped. */
  cyclesToFire(): number {
    if (!this.running) return Infinity;
    return (this.counter + 1) * this.prescale - this.phase;
  }

  /** Advance by CPU cycles; returns how many times the timer fired. */
  advance(cycles: number): number {
    if (!this.running) return 0;
    let fires = 0;
    this.phase += cycles;
    while (this.phase >= this.prescale) {
      this.phase -= this.prescale;
      if (this.counter === 0) {
        this.counter = this.reload;
        fires++;
      } else {
        this.counter--;
      }
    }
    return fires;
  }

  save(w: ByteWriter): void {
    w.u8(this.reload).u8(this.counter).bool(this.running).u32(this.phase);
  }

  load(r: ByteReader): void {
    this.reload = r.u8();
    this.counter = r.u8();
    this.running = r.bool();
    this.phase = r.u32();
  }
}
