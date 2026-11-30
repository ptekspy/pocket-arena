import type { ByteReader, ByteWriter } from '../core/binary';
import { FLAG_C, FLAG_I, FLAG_N, FLAG_Z } from './opcodes';

export interface MoteBus {
  read(addr: number): number;
  write(addr: number, value: number): void;
}

/**
 * The M8: four 8-bit registers (r0-r3), two 16-bit pointer registers
 * (p0, p1), a 16-bit stack pointer and program counter, and the flags
 * Z (zero), C (carry / borrow), N (negative) and I (interrupts enabled).
 */
export class MoteCpu {
  readonly r = new Uint8Array(4);
  readonly p = new Uint16Array(2);
  sp = 0;
  pc = 0;
  z = false;
  c = false;
  n = false;
  ie = false;
  halted = false;
  waiting = false;

  constructor(private readonly bus: MoteBus) {}

  reset(pc: number, sp: number): void {
    this.r.fill(0);
    this.p.fill(0);
    this.sp = sp;
    this.pc = pc;
    this.z = this.c = this.n = this.ie = false;
    this.halted = this.waiting = false;
  }

  get flags(): number {
    return (this.z ? FLAG_Z : 0) | (this.c ? FLAG_C : 0) | (this.n ? FLAG_N : 0) | (this.ie ? FLAG_I : 0);
  }

  set flags(v: number) {
    this.z = (v & FLAG_Z) !== 0;
    this.c = (v & FLAG_C) !== 0;
    this.n = (v & FLAG_N) !== 0;
    this.ie = (v & FLAG_I) !== 0;
  }

  private fetch(): number {
    const v = this.bus.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private fetch16(): number {
    const lo = this.fetch();
    return lo | (this.fetch() << 8);
  }

  private push(v: number): void {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, v & 0xff);
  }

  private pop(): number {
    const v = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return v;
  }

  private setZN(v: number): number {
    v &= 0xff;
    this.z = v === 0;
    this.n = (v & 0x80) !== 0;
    return v;
  }

  /** ALU operation `kind` (index into ALU_OPS); returns the 8-bit result. */
  private alu(kind: number, a: number, b: number): number {
    let res: number;
    switch (kind) {
      case 0:
        res = a + b;
        this.c = res > 0xff;
        break;
      case 1:
        res = a + b + (this.c ? 1 : 0);
        this.c = res > 0xff;
        break;
      case 2:
      case 7:
        res = a - b;
        this.c = res < 0;
        break;
      case 3:
        res = a - b - (this.c ? 1 : 0);
        this.c = res < 0;
        break;
      case 4:
        res = a & b;
        break;
      case 5:
        res = a | b;
        break;
      default:
        res = a ^ b;
        break;
    }
    return this.setZN(res);
  }

  /** Enter the interrupt handler at `vector`; returns cycles consumed. */
  interrupt(vector: number): number {
    this.waiting = false;
    this.push(this.pc >> 8);
    this.push(this.pc);
    this.push(this.flags);
    this.ie = false;
    this.pc = vector;
    return 8;
  }

  /** Execute one instruction; returns cycles consumed. */
  step(): number {
    const op = this.fetch();
    const d = (op >> 2) & 3;
    const s = op & 3;
    const r = this.r;

    if (op < 0x10) {
      switch (op) {
        case 0x00:
          return 2;
        case 0x01:
          this.halted = true;
          return 2;
        case 0x02:
          this.waiting = true;
          return 2;
        case 0x03: {
          const lo = this.pop();
          this.pc = lo | (this.pop() << 8);
          return 5;
        }
        case 0x04: {
          this.flags = this.pop();
          const lo = this.pop();
          this.pc = lo | (this.pop() << 8);
          return 6;
        }
        case 0x05:
          this.ie = true;
          return 2;
        case 0x06:
          this.ie = false;
          return 2;
        case 0x07:
          this.c = false;
          return 2;
        case 0x08:
          this.c = true;
          return 2;
        default: {
          const target = this.fetch16();
          let take: boolean;
          switch (op) {
            case 0x0a:
              take = this.z;
              break;
            case 0x0b:
              take = !this.z;
              break;
            case 0x0c:
              take = this.c;
              break;
            case 0x0d:
              take = !this.c;
              break;
            case 0x0e:
              take = this.n;
              break;
            default:
              take = true;
          }
          if (op === 0x0f) {
            this.push(this.pc >> 8);
            this.push(this.pc);
            this.pc = target;
            return 6;
          }
          if (take) this.pc = target;
          return 4;
        }
      }
    }

    if (op < 0x20) {
      if (d !== s) {
        r[d] = r[s]!;
        return 2;
      }
      if (op === 0x10 || op === 0x15) {
        this.p[d] = this.fetch16();
        return 4;
      }
      const i = op === 0x1a ? 0 : 1;
      this.p[i] = this.p[i]! + 1;
      return 2;
    }

    if (op < 0xa0) {
      const kind = (op >> 4) - 2;
      if (kind === 7) {
        if (d === s) {
          switch (op) {
            case 0x90:
              this.p[0] = (r[1]! << 8) | r[0]!;
              break;
            case 0x95:
              this.p[1] = (r[3]! << 8) | r[2]!;
              break;
            case 0x9a:
              r[0] = this.p[0]!;
              r[1] = this.p[0]! >> 8;
              break;
            default:
              r[2] = this.p[1]!;
              r[3] = this.p[1]! >> 8;
          }
          return 2;
        }
        this.alu(7, r[d]!, r[s]!);
        return 2;
      }
      r[d] = this.alu(kind, r[d]!, r[s]!);
      return 2;
    }

    if (op < 0xc0) {
      const imm = this.fetch();
      switch ((op - 0xa0) >> 2) {
        case 0:
          r[s] = imm;
          break;
        case 1:
          r[s] = this.alu(0, r[s]!, imm);
          break;
        case 2:
          r[s] = this.alu(2, r[s]!, imm);
          break;
        case 3:
          this.alu(7, r[s]!, imm);
          break;
        case 4:
          r[s] = this.alu(4, r[s]!, imm);
          break;
        case 5:
          r[s] = this.alu(5, r[s]!, imm);
          break;
        case 6:
          r[s] = this.alu(6, r[s]!, imm);
          break;
        default:
          r[s] = this.alu(1, r[s]!, imm);
      }
      return 3;
    }

    if (op < 0xe0) {
      const v = r[s]!;
      switch ((op - 0xc0) >> 2) {
        case 0:
          r[s] = this.setZN(v + 1);
          return 2;
        case 1:
          r[s] = this.setZN(v - 1);
          return 2;
        case 2:
          this.c = (v & 0x80) !== 0;
          r[s] = this.setZN(v << 1);
          return 2;
        case 3:
          this.c = (v & 1) !== 0;
          r[s] = this.setZN(v >> 1);
          return 2;
        case 4: {
          const carryIn = this.c ? 1 : 0;
          this.c = (v & 0x80) !== 0;
          r[s] = this.setZN((v << 1) | carryIn);
          return 2;
        }
        case 5: {
          const carryIn = this.c ? 0x80 : 0;
          this.c = (v & 1) !== 0;
          r[s] = this.setZN((v >> 1) | carryIn);
          return 2;
        }
        case 6:
          this.push(v);
          return 3;
        default:
          r[s] = this.pop();
          return 3;
      }
    }

    switch ((op - 0xe0) >> 2) {
      case 0:
        r[s] = this.bus.read(this.fetch16());
        return 5;
      case 1:
        this.bus.write(this.fetch16(), r[s]!);
        return 5;
      case 2:
        r[s] = this.bus.read(this.p[0]!);
        return 3;
      case 3:
        this.bus.write(this.p[0]!, r[s]!);
        return 3;
      case 4:
        r[s] = this.bus.read(this.p[1]!);
        return 3;
      case 5:
        this.bus.write(this.p[1]!, r[s]!);
        return 3;
      case 6:
        this.p[0] = this.p[0]! + r[s]!;
        return 2;
      default:
        this.p[1] = this.p[1]! + r[s]!;
        return 2;
    }
  }

  save(w: ByteWriter): void {
    w.bytes(this.r).u16(this.p[0]!).u16(this.p[1]!).u16(this.sp).u16(this.pc);
    w.u8(this.flags).bool(this.halted).bool(this.waiting);
  }

  load(r: ByteReader): void {
    this.r.set(r.bytes(4));
    this.p[0] = r.u16();
    this.p[1] = r.u16();
    this.sp = r.u16();
    this.pc = r.u16();
    this.flags = r.u8();
    this.halted = r.bool();
    this.waiting = r.bool();
  }
}
