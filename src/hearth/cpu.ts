import type { ByteReader, ByteWriter } from '../core/binary';
import { HFLAG_C, HFLAG_I, HFLAG_N, HFLAG_V, HFLAG_Z, Op, isLegal } from './opcodes';

export interface HearthBus {
  read(addr: number): number;
  write(addr: number, value: number): void;
}

/**
 * The H16: eight 16-bit registers (w0-w7), a separate stack pointer, and
 * the flags Z, C (carry / borrow), N, V (signed overflow) and I.
 * Words are little-endian and need not be aligned.
 */
export class HearthCpu {
  readonly w = new Uint16Array(8);
  sp = 0;
  pc = 0;
  z = false;
  c = false;
  n = false;
  v = false;
  ie = false;
  halted = false;
  waiting = false;
  /** Set when the CPU stopped because it fetched an undefined instruction. */
  fault = false;

  constructor(private readonly bus: HearthBus) {}

  reset(pc: number, sp: number): void {
    this.w.fill(0);
    this.sp = sp;
    this.pc = pc;
    this.z = this.c = this.n = this.v = this.ie = false;
    this.halted = this.waiting = this.fault = false;
  }

  get flags(): number {
    return (
      (this.z ? HFLAG_Z : 0) |
      (this.c ? HFLAG_C : 0) |
      (this.n ? HFLAG_N : 0) |
      (this.v ? HFLAG_V : 0) |
      (this.ie ? HFLAG_I : 0)
    );
  }

  set flags(f: number) {
    this.z = (f & HFLAG_Z) !== 0;
    this.c = (f & HFLAG_C) !== 0;
    this.n = (f & HFLAG_N) !== 0;
    this.v = (f & HFLAG_V) !== 0;
    this.ie = (f & HFLAG_I) !== 0;
  }

  private read16(addr: number): number {
    return this.bus.read(addr & 0xffff) | (this.bus.read((addr + 1) & 0xffff) << 8);
  }

  private write16(addr: number, value: number): void {
    this.bus.write(addr & 0xffff, value & 0xff);
    this.bus.write((addr + 1) & 0xffff, (value >> 8) & 0xff);
  }

  private fetch(): number {
    const v = this.read16(this.pc);
    this.pc = (this.pc + 2) & 0xffff;
    return v;
  }

  private push(v: number): void {
    this.sp = (this.sp - 2) & 0xffff;
    this.write16(this.sp, v);
  }

  private pop(): number {
    const v = this.read16(this.sp);
    this.sp = (this.sp + 2) & 0xffff;
    return v;
  }

  private setZN(v: number): number {
    v &= 0xffff;
    this.z = v === 0;
    this.n = (v & 0x8000) !== 0;
    return v;
  }

  private addFlags(a: number, b: number, carry: number): number {
    const res = a + b + carry;
    this.c = res > 0xffff;
    this.v = (~(a ^ b) & (a ^ res) & 0x8000) !== 0;
    return this.setZN(res);
  }

  private subFlags(a: number, b: number, borrow: number): number {
    const res = a - b - borrow;
    this.c = res < 0;
    this.v = ((a ^ b) & (a ^ res) & 0x8000) !== 0;
    return this.setZN(res);
  }

  private condition(cc: number): boolean {
    switch (cc) {
      case 0:
        return true;
      case 1:
        return this.z;
      case 2:
        return !this.z;
      case 3:
        return this.c;
      case 4:
        return !this.c;
      case 5:
        return this.n;
      case 6:
        return !this.n;
      case 7:
        return this.v;
      case 8:
        return !this.v;
      case 9:
        return this.n !== this.v;
      case 10:
        return this.n === this.v;
      case 11:
        return !this.z && this.n === this.v;
      case 12:
        return this.z || this.n !== this.v;
      case 13:
        return !this.c && !this.z;
      default:
        return this.c || this.z;
    }
  }

  /** Enter the interrupt handler at `vector`; returns cycles consumed. */
  interrupt(vector: number): number {
    this.waiting = false;
    this.push(this.pc);
    this.push(this.flags);
    this.ie = false;
    this.pc = vector;
    return 10;
  }

  /** Effective address of a memory operand; applies post-increment. */
  private address(rs: number, mode: number, size: number): number {
    const w = this.w;
    switch (mode) {
      case 0:
        return w[rs]!;
      case 1:
        return (w[rs]! + this.fetch()) & 0xffff;
      case 2:
        return this.fetch();
      default: {
        const a = w[rs]!;
        w[rs] = a + size;
        return a;
      }
    }
  }

  /** Execute one instruction; returns cycles consumed. */
  step(): number {
    const word = this.fetch();
    const op = word >> 10;
    const rd = (word >> 7) & 7;
    const rs = (word >> 4) & 7;
    const n = word & 15;
    const w = this.w;

    if (!isLegal(word)) {
      this.halted = true;
      this.fault = true;
      return 2;
    }

    if (op >= Op.MOVE && op <= Op.TST) {
      const b = n === 1 ? this.fetch() : w[rs]!;
      const a = w[rd]!;
      const cycles = n === 1 ? 4 : 2;
      switch (op) {
        case Op.MOVE:
          w[rd] = b;
          break;
        case Op.ADD:
          w[rd] = this.addFlags(a, b, 0);
          break;
        case Op.ADC:
          w[rd] = this.addFlags(a, b, this.c ? 1 : 0);
          break;
        case Op.SUB:
          w[rd] = this.subFlags(a, b, 0);
          break;
        case Op.SBC:
          w[rd] = this.subFlags(a, b, this.c ? 1 : 0);
          break;
        case Op.AND:
          w[rd] = this.setZN(a & b);
          break;
        case Op.OR:
          w[rd] = this.setZN(a | b);
          break;
        case Op.XOR:
          w[rd] = this.setZN(a ^ b);
          break;
        case Op.CMP:
          this.subFlags(a, b, 0);
          break;
        case Op.MUL:
          w[rd] = this.setZN(Math.imul(a, b));
          return cycles + 6;
        default:
          this.setZN(a & b);
      }
      return cycles;
    }

    if (op >= Op.LDW && op <= Op.STB) {
      const wide = op === Op.LDW || op === Op.STW;
      const addr = this.address(rs, n, wide ? 2 : 1);
      switch (op) {
        case Op.LDW:
          w[rd] = this.read16(addr);
          break;
        case Op.LDB:
          w[rd] = this.bus.read(addr);
          break;
        case Op.STW:
          this.write16(addr, w[rd]!);
          break;
        default:
          this.bus.write(addr, w[rd]! & 0xff);
      }
      return n === 1 || n === 2 ? 6 : 4;
    }

    switch (op) {
      case Op.NOP:
        return 2;
      case Op.STOP:
        this.halted = true;
        return 2;
      case Op.SYNC:
        this.waiting = true;
        return 2;
      case Op.RTS:
        this.pc = this.pop();
        return 6;
      case Op.RTI:
        this.flags = this.pop();
        this.pc = this.pop();
        return 8;
      case Op.EI:
        this.ie = true;
        return 2;
      case Op.DI:
        this.ie = false;
        return 2;
      case Op.ADDQ:
        w[rd] = this.addFlags(w[rd]!, n === 0 ? 16 : n, 0);
        return 2;
      case Op.SUBQ:
        w[rd] = this.subFlags(w[rd]!, n === 0 ? 16 : n, 0);
        return 2;
      case Op.MOVQ:
        w[rd] = n;
        return 2;
      case Op.SHL:
      case Op.SHR:
      case Op.SAR: {
        const count = n !== 0 ? n : w[rs]! & 15;
        const a = w[rd]!;
        if (count === 0) {
          this.setZN(a);
          return 2;
        }
        if (op === Op.SHL) {
          this.c = ((a >> (16 - count)) & 1) !== 0;
          w[rd] = this.setZN(a << count);
        } else {
          this.c = ((a >> (count - 1)) & 1) !== 0;
          const signed = op === Op.SAR ? (a << 16) >> 16 : a;
          w[rd] = this.setZN(signed >> count);
        }
        return 2 + (count >> 2);
      }
      case Op.NEG:
        w[rd] = this.subFlags(0, w[rd]!, 0);
        return 2;
      case Op.NOT:
        w[rd] = this.setZN(~w[rd]!);
        return 2;
      case Op.SWAP: {
        const a = w[rd]!;
        w[rd] = this.setZN((a << 8) | (a >> 8));
        return 2;
      }
      case Op.SXT:
        w[rd] = this.setZN(((w[rd]! & 0xff) << 24) >> 24);
        return 2;
      case Op.BR: {
        const target = this.fetch();
        if (this.condition(n)) this.pc = target;
        return 4;
      }
      case Op.JSR: {
        const target = this.fetch();
        this.push(this.pc);
        this.pc = target;
        return 8;
      }
      case Op.JMPR:
        this.pc = w[rs]!;
        return 4;
      case Op.JSRR:
        this.push(this.pc);
        this.pc = w[rs]!;
        return 6;
      case Op.PUSH:
        this.push(w[rd]!);
        return 4;
      case Op.POP:
        w[rd] = this.pop();
        return 4;
      case Op.LOOP: {
        const target = this.fetch();
        const left = (w[rd]! - 1) & 0xffff;
        w[rd] = left;
        if (left !== 0) this.pc = target;
        return 4;
      }
      case Op.LSP:
        this.sp = w[rs]!;
        return 2;
      default:
        w[rd] = this.sp;
        return 2;
    }
  }

  save(wr: ByteWriter): void {
    for (const v of this.w) wr.u16(v);
    wr.u16(this.sp).u16(this.pc).u8(this.flags);
    wr.bool(this.halted).bool(this.waiting).bool(this.fault);
  }

  load(r: ByteReader): void {
    for (let i = 0; i < 8; i++) this.w[i] = r.u16();
    this.sp = r.u16();
    this.pc = r.u16();
    this.flags = r.u8();
    this.halted = r.bool();
    this.waiting = r.bool();
    this.fault = r.bool();
  }
}
