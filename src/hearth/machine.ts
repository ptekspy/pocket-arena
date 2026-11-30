import { ByteReader, ByteWriter } from '../core/binary';
import type { Device, Disassembled } from '../core/device';
import { FormatError } from '../core/errors';
import { stateHashHex } from '../core/hash';
import { LinkPort, type LinkConfig } from '../core/linkport';
import { Timer } from '../core/timer';
import { HearthCpu, type HearthBus } from './cpu';
import { disassembleHearth } from './disasm';
import {
  HEARTH_HEIGHT,
  HEARTH_WIDTH,
  VRAM_SIZE,
  renderHearthIndexed,
  renderHearthRGBA,
  type HearthVideoRegs,
} from './video';

export const HEARTH_RAM_SIZE = 0x4000;
export const HEARTH_VRAM_BASE = 0x4000;
export const HEARTH_IO_BASE = 0x4f00;
export const HEARTH_ROM_BASE = 0x5000;
export const HEARTH_IRQ_VECTOR = 0x5004;
export const HEARTH_FRAME_CYCLES = 120_000;
export const HEARTH_TIMER_PRESCALE = 16;

/** I/O register offsets from HEARTH_IO_BASE; every register is one byte. */
export const HEARTH_REG = {
  PAD1: 0x00,
  PAD2: 0x01,
  VCTL: 0x02,
  BGCOL: 0x03,
  SCRX: 0x04,
  SCRY: 0x05,
  FRAME: 0x06,
  TREL: 0x07,
  TCNT: 0x08,
  TCTL: 0x09,
  IFLG: 0x0a,
  IENA: 0x0b,
  LDAT: 0x0c,
  LSTA: 0x0d,
  LCNT: 0x0e,
} as const;

export const HEARTH_IRQ_VBLANK = 0x01;
export const HEARTH_IRQ_TIMER = 0x02;
export const HEARTH_IRQ_LINK = 0x04;

export const HEARTH_LINK: LinkConfig = {
  rxCapacity: 512,
  rxPerFrame: 256,
  txCapacity: 32,
  txPerFrame: 16,
};

const STATE_TAG = 'HRTH1';

/** The Hearth home console: H16 CPU, 16 KB RAM, tile and sprite video. */
export class Hearth implements Device, HearthBus {
  readonly kind = 'hearth' as const;
  readonly screenWidth = HEARTH_WIDTH;
  readonly screenHeight = HEARTH_HEIGHT;
  readonly cpu = new HearthCpu(this);
  readonly link = new LinkPort(HEARTH_LINK);
  readonly timer = new Timer(HEARTH_TIMER_PRESCALE);
  readonly ram = new Uint8Array(HEARTH_RAM_SIZE);
  readonly vram = new Uint8Array(VRAM_SIZE);
  private rom = new Uint8Array(0);
  private readonly pads = new Uint8Array(2);
  private readonly video: HearthVideoRegs = { vctl: 0, backdrop: 0, scrollX: 0, scrollY: 0 };
  private iflg = 0;
  private iena = 0;
  private frameCycles = 0;
  frame = 0;

  constructor(rom?: Uint8Array) {
    this.link.onReceive = () => {
      this.iflg |= HEARTH_IRQ_LINK;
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
    if (image.length > 0x10000 - HEARTH_ROM_BASE) throw new RangeError('ROM image too large for the Hearth');
    this.rom = image.slice();
    this.reset();
  }

  reset(): void {
    this.ram.fill(0);
    this.vram.fill(0);
    this.cpu.reset(HEARTH_ROM_BASE, HEARTH_RAM_SIZE);
    this.link.reset();
    this.timer.reset();
    this.pads.fill(0);
    this.video.vctl = 0;
    this.video.backdrop = 0;
    this.video.scrollX = 0;
    this.video.scrollY = 0;
    this.iflg = 0;
    this.iena = 0;
    this.frameCycles = 0;
    this.frame = 0;
  }

  setPad(bits: number, pad = 0): void {
    this.pads[pad & 1] = bits;
  }

  // ---- bus ----------------------------------------------------------

  read(addr: number): number {
    if (addr < HEARTH_RAM_SIZE) return this.ram[addr]!;
    if (addr >= HEARTH_ROM_BASE) {
      const off = addr - HEARTH_ROM_BASE;
      return off < this.rom.length ? this.rom[off]! : 0xff;
    }
    if (addr < HEARTH_VRAM_BASE + VRAM_SIZE) return this.vram[addr - HEARTH_VRAM_BASE]!;
    if (addr < HEARTH_IO_BASE + 0x20) {
      if (addr - HEARTH_IO_BASE === HEARTH_REG.LDAT) return this.link.readData();
      return this.peekIo(addr - HEARTH_IO_BASE);
    }
    return 0xff;
  }

  private peekIo(reg: number): number {
    switch (reg) {
      case HEARTH_REG.PAD1:
        return this.pads[0]!;
      case HEARTH_REG.PAD2:
        return this.pads[1]!;
      case HEARTH_REG.VCTL:
        return this.video.vctl;
      case HEARTH_REG.BGCOL:
        return this.video.backdrop;
      case HEARTH_REG.SCRX:
        return this.video.scrollX;
      case HEARTH_REG.SCRY:
        return this.video.scrollY;
      case HEARTH_REG.FRAME:
        return this.frame & 0xff;
      case HEARTH_REG.TREL:
        return this.timer.reload;
      case HEARTH_REG.TCNT:
        return this.timer.counter;
      case HEARTH_REG.TCTL:
        return this.timer.readControl();
      case HEARTH_REG.IFLG:
        return this.iflg;
      case HEARTH_REG.IENA:
        return this.iena;
      case HEARTH_REG.LSTA:
        return this.link.readStatus();
      case HEARTH_REG.LCNT:
        return this.link.readCount();
      default:
        return 0;
    }
  }

  write(addr: number, value: number): void {
    if (addr < HEARTH_RAM_SIZE) {
      this.ram[addr] = value;
      return;
    }
    if (addr >= HEARTH_ROM_BASE) return;
    if (addr < HEARTH_VRAM_BASE + VRAM_SIZE) {
      this.vram[addr - HEARTH_VRAM_BASE] = value;
      return;
    }
    if (addr >= HEARTH_IO_BASE + 0x20) return;
    switch (addr - HEARTH_IO_BASE) {
      case HEARTH_REG.VCTL:
        this.video.vctl = value & 0x03;
        break;
      case HEARTH_REG.BGCOL:
        this.video.backdrop = value & 0x0f;
        break;
      case HEARTH_REG.SCRX:
        this.video.scrollX = value;
        break;
      case HEARTH_REG.SCRY:
        this.video.scrollY = value;
        break;
      case HEARTH_REG.TREL:
        this.timer.writeReload(value);
        break;
      case HEARTH_REG.TCTL:
        this.timer.writeControl(value);
        break;
      case HEARTH_REG.IFLG:
        this.iflg &= ~value & 0x07;
        break;
      case HEARTH_REG.IENA:
        this.iena = value & 0x07;
        break;
      case HEARTH_REG.LDAT:
        this.link.writeData(value);
        break;
      case HEARTH_REG.LSTA:
        this.link.writeStatus();
        break;
      default:
        break;
    }
  }

  peek(addr: number): number {
    addr &= 0xffff;
    if (addr >= HEARTH_IO_BASE && addr < HEARTH_IO_BASE + 0x20) return this.peekIo(addr - HEARTH_IO_BASE);
    return this.read(addr);
  }

  poke(addr: number, value: number): void {
    this.write(addr & 0xffff, value & 0xff);
  }

  /** Read a little-endian word without side effects. */
  peek16(addr: number): number {
    return this.peek(addr) | (this.peek(addr + 1) << 8);
  }

  // ---- execution ----------------------------------------------------

  step(): number {
    const cpu = this.cpu;
    let n: number;
    if (cpu.halted) {
      n = HEARTH_FRAME_CYCLES - this.frameCycles;
    } else if (cpu.ie && (this.iflg & this.iena) !== 0) {
      n = cpu.interrupt(HEARTH_IRQ_VECTOR);
    } else if (cpu.waiting) {
      n = Math.min(HEARTH_FRAME_CYCLES - this.frameCycles, this.timer.cyclesToFire());
    } else {
      n = cpu.step();
    }
    if (this.timer.running && this.timer.advance(n) > 0) this.iflg |= HEARTH_IRQ_TIMER;
    this.frameCycles += n;
    if (this.frameCycles >= HEARTH_FRAME_CYCLES) {
      this.frameCycles -= HEARTH_FRAME_CYCLES;
      this.frame++;
      this.iflg |= HEARTH_IRQ_VBLANK;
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

  videoRegs(): Readonly<HearthVideoRegs> {
    return this.video;
  }

  renderIndexed(): Uint8Array {
    return renderHearthIndexed(this.vram, this.video);
  }

  renderRGBA(): Uint8Array {
    return renderHearthRGBA(this.vram, this.video);
  }

  registers(): Record<string, number> {
    const c = this.cpu;
    const out: Record<string, number> = {};
    for (let i = 0; i < 8; i++) out[`w${i}`] = c.w[i]!;
    out.sp = c.sp;
    out.pc = c.pc;
    out.flags = c.flags;
    return out;
  }

  disassembleAt(addr: number): Disassembled {
    return disassembleHearth((a) => this.peek(a), addr);
  }

  // ---- save states --------------------------------------------------

  saveState(): Uint8Array {
    const w = new ByteWriter(HEARTH_RAM_SIZE + VRAM_SIZE + 1024);
    w.tag(STATE_TAG);
    this.cpu.save(w);
    w.bytes(this.ram).bytes(this.vram).bytes(this.pads);
    w.u8(this.video.vctl).u8(this.video.backdrop).u8(this.video.scrollX).u8(this.video.scrollY);
    w.u8(this.iflg).u8(this.iena).u32(this.frameCycles).u32(this.frame);
    this.timer.save(w);
    this.link.save(w);
    return w.finish();
  }

  loadState(data: Uint8Array): void {
    const r = new ByteReader(data);
    r.expectTag(STATE_TAG);
    this.cpu.load(r);
    this.ram.set(r.bytes(HEARTH_RAM_SIZE));
    this.vram.set(r.bytes(VRAM_SIZE));
    this.pads.set(r.bytes(2));
    this.video.vctl = r.u8();
    this.video.backdrop = r.u8();
    this.video.scrollX = r.u8();
    this.video.scrollY = r.u8();
    this.iflg = r.u8();
    this.iena = r.u8();
    this.frameCycles = r.u32();
    this.frame = r.u32();
    this.timer.load(r);
    this.link.load(r);
    r.expectEnd();
    if (this.frameCycles >= HEARTH_FRAME_CYCLES) throw new FormatError('corrupt frame position');
  }

  stateHash(): string {
    return stateHashHex(this.saveState());
  }
}
