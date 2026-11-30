import { ByteReader, ByteWriter } from '../core/binary';
import type { Device, Disassembled } from '../core/device';
import { FormatError } from '../core/errors';
import { stateHashHex } from '../core/hash';
import { LinkPort, type LinkConfig } from '../core/linkport';
import { Timer } from '../core/timer';
import { MoteCpu, type MoteBus } from './cpu';
import { disassembleMote } from './disasm';
import { MOTE_FB_BYTES, MOTE_HEIGHT, MOTE_WIDTH, moteToRGBA } from './video';

export const MOTE_RAM_SIZE = 0x0c00;
export const MOTE_FB_BASE = 0x0c00;
export const MOTE_IO_BASE = 0x0f00;
export const MOTE_ROM_BASE = 0x1000;
export const MOTE_IRQ_VECTOR = 0x1003;
export const MOTE_FRAME_CYCLES = 40_000;
export const MOTE_TIMER_PRESCALE = 64;

/** I/O register offsets from MOTE_IO_BASE. */
export const MOTE_REG = {
  PAD: 0x00,
  VCTL: 0x01,
  FRAME: 0x02,
  TREL: 0x03,
  TCNT: 0x04,
  TCTL: 0x05,
  IFLG: 0x06,
  IENA: 0x07,
  LDAT: 0x08,
  LSTA: 0x09,
  LCNT: 0x0a,
} as const;

export const MOTE_IRQ_VBLANK = 0x01;
export const MOTE_IRQ_TIMER = 0x02;
export const MOTE_IRQ_LINK = 0x04;

export const MOTE_LINK: LinkConfig = {
  rxCapacity: 96,
  rxPerFrame: 64,
  txCapacity: 8,
  txPerFrame: 4,
};

const STATE_TAG = 'MOTE1';

/** The Mote handheld: M8 CPU, 3 KB RAM, 64x64 one-bit screen, link port. */
export class Mote implements Device, MoteBus {
  readonly kind = 'mote' as const;
  readonly screenWidth = MOTE_WIDTH;
  readonly screenHeight = MOTE_HEIGHT;
  readonly cpu = new MoteCpu(this);
  readonly link = new LinkPort(MOTE_LINK);
  readonly timer = new Timer(MOTE_TIMER_PRESCALE);
  readonly ram = new Uint8Array(MOTE_RAM_SIZE);
  readonly fb = new Uint8Array(MOTE_FB_BYTES);
  private rom = new Uint8Array(0);
  private pad = 0;
  private invert = false;
  private iflg = 0;
  private iena = 0;
  private frameCycles = 0;
  frame = 0;

  constructor(rom?: Uint8Array) {
    this.link.onReceive = () => {
      this.iflg |= MOTE_IRQ_LINK;
    };
    if (rom) this.loadRom(rom);
    else this.reset();
  }

  get halted(): boolean {
    return this.cpu.halted;
  }

  get pc(): number {
    return this.cpu.pc;
  }

  loadRom(image: Uint8Array): void {
    if (image.length > 0x10000 - MOTE_ROM_BASE) throw new RangeError('ROM image too large for the Mote');
    this.rom = image.slice();
    this.reset();
  }

  reset(): void {
    this.ram.fill(0);
    this.fb.fill(0);
    this.cpu.reset(MOTE_ROM_BASE, MOTE_RAM_SIZE);
    this.link.reset();
    this.timer.reset();
    this.pad = 0;
    this.invert = false;
    this.iflg = 0;
    this.iena = 0;
    this.frameCycles = 0;
    this.frame = 0;
  }

  setPad(bits: number): void {
    this.pad = bits & 0x3f;
  }

  // ---- bus ----------------------------------------------------------

  read(addr: number): number {
    if (addr < MOTE_RAM_SIZE) return this.ram[addr]!;
    if (addr >= MOTE_ROM_BASE) {
      const off = addr - MOTE_ROM_BASE;
      return off < this.rom.length ? this.rom[off]! : 0xff;
    }
    if (addr < MOTE_FB_BASE + MOTE_FB_BYTES) return this.fb[addr - MOTE_FB_BASE]!;
    if (addr >= MOTE_IO_BASE && addr < MOTE_IO_BASE + 0x20) {
      if (addr - MOTE_IO_BASE === MOTE_REG.LDAT) return this.link.readData();
      return this.peekIo(addr - MOTE_IO_BASE);
    }
    return 0xff;
  }

  private peekIo(reg: number): number {
    switch (reg) {
      case MOTE_REG.PAD:
        return this.pad;
      case MOTE_REG.VCTL:
        return this.invert ? 2 : 0;
      case MOTE_REG.FRAME:
        return this.frame & 0xff;
      case MOTE_REG.TREL:
        return this.timer.reload;
      case MOTE_REG.TCNT:
        return this.timer.counter;
      case MOTE_REG.TCTL:
        return this.timer.readControl();
      case MOTE_REG.IFLG:
        return this.iflg;
      case MOTE_REG.IENA:
        return this.iena;
      case MOTE_REG.LSTA:
        return this.link.readStatus();
      case MOTE_REG.LCNT:
        return this.link.readCount();
      default:
        return 0;
    }
  }

  write(addr: number, value: number): void {
    if (addr < MOTE_RAM_SIZE) {
      this.ram[addr] = value;
      return;
    }
    if (addr >= MOTE_ROM_BASE) return;
    if (addr < MOTE_FB_BASE + MOTE_FB_BYTES) {
      this.fb[addr - MOTE_FB_BASE] = value;
      return;
    }
    if (addr < MOTE_IO_BASE || addr >= MOTE_IO_BASE + 0x20) return;
    switch (addr - MOTE_IO_BASE) {
      case MOTE_REG.VCTL:
        if (value & 1) this.fb.fill(0);
        this.invert = (value & 2) !== 0;
        break;
      case MOTE_REG.TREL:
        this.timer.writeReload(value);
        break;
      case MOTE_REG.TCTL:
        this.timer.writeControl(value);
        break;
      case MOTE_REG.IFLG:
        this.iflg &= ~value & 0x07;
        break;
      case MOTE_REG.IENA:
        this.iena = value & 0x07;
        break;
      case MOTE_REG.LDAT:
        this.link.writeData(value);
        break;
      case MOTE_REG.LSTA:
        this.link.writeStatus();
        break;
      default:
        break;
    }
  }

  peek(addr: number): number {
    addr &= 0xffff;
    if (addr >= MOTE_IO_BASE && addr < MOTE_IO_BASE + 0x20) return this.peekIo(addr - MOTE_IO_BASE);
    return this.read(addr);
  }

  poke(addr: number, value: number): void {
    this.write(addr & 0xffff, value & 0xff);
  }

  // ---- execution ----------------------------------------------------

  step(): number {
    const cpu = this.cpu;
    let n: number;
    if (cpu.halted) {
      n = MOTE_FRAME_CYCLES - this.frameCycles;
    } else if (cpu.ie && (this.iflg & this.iena) !== 0) {
      n = cpu.interrupt(MOTE_IRQ_VECTOR);
    } else if (cpu.waiting) {
      n = Math.min(MOTE_FRAME_CYCLES - this.frameCycles, this.timer.cyclesToFire());
    } else {
      n = cpu.step();
    }
    if (this.timer.running && this.timer.advance(n) > 0) this.iflg |= MOTE_IRQ_TIMER;
    this.frameCycles += n;
    if (this.frameCycles >= MOTE_FRAME_CYCLES) {
      this.frameCycles -= MOTE_FRAME_CYCLES;
      this.frame++;
      this.iflg |= MOTE_IRQ_VBLANK;
      cpu.waiting = false;
      this.link.endFrame();
    }
    return n;
  }

  runFrame(): void {
    const start = this.frame;
    while (this.frame === start) this.step();
  }

  // ---- inspection ---------------------------------------------------

  get inverted(): boolean {
    return this.invert;
  }

  renderRGBA(): Uint8Array {
    return moteToRGBA(this.fb, this.invert);
  }

  registers(): Record<string, number> {
    const c = this.cpu;
    return {
      r0: c.r[0]!,
      r1: c.r[1]!,
      r2: c.r[2]!,
      r3: c.r[3]!,
      p0: c.p[0]!,
      p1: c.p[1]!,
      sp: c.sp,
      pc: c.pc,
      flags: c.flags,
    };
  }

  disassembleAt(addr: number): Disassembled {
    return disassembleMote((a) => this.peek(a), addr);
  }

  // ---- save states --------------------------------------------------

  saveState(): Uint8Array {
    const w = new ByteWriter(MOTE_RAM_SIZE + MOTE_FB_BYTES + 256);
    w.tag(STATE_TAG);
    this.cpu.save(w);
    w.bytes(this.ram).bytes(this.fb);
    w.u8(this.pad).bool(this.invert).u8(this.iflg).u8(this.iena);
    w.u32(this.frameCycles).u32(this.frame);
    this.timer.save(w);
    this.link.save(w);
    return w.finish();
  }

  loadState(data: Uint8Array): void {
    const r = new ByteReader(data);
    r.expectTag(STATE_TAG);
    this.cpu.load(r);
    this.ram.set(r.bytes(MOTE_RAM_SIZE));
    this.fb.set(r.bytes(MOTE_FB_BYTES));
    this.pad = r.u8();
    this.invert = r.bool();
    this.iflg = r.u8();
    this.iena = r.u8();
    this.frameCycles = r.u32();
    this.frame = r.u32();
    this.timer.load(r);
    this.link.load(r);
    r.expectEnd();
    if (this.frameCycles >= MOTE_FRAME_CYCLES) throw new FormatError('corrupt frame position');
  }

  stateHash(): string {
    return stateHashHex(this.saveState());
  }
}
