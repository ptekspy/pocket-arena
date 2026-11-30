/**
 * Instruction table of the H16 CPU, shared by the core, the assembler and
 * the disassembler. Every instruction starts with one 16-bit word:
 *
 *   bits 15-10  operation
 *   bits  9-7   rd
 *   bits  6-4   rs
 *   bits  3-0   n   (mode, small immediate, shift count or condition)
 *
 * Some forms are followed by one 16-bit extension word. See docs/hearth.md.
 */

export const enum Op {
  NOP = 0,
  STOP,
  SYNC,
  RTS,
  RTI,
  EI,
  DI,
  MOVE,
  ADD,
  ADC,
  SUB,
  SBC,
  AND,
  OR,
  XOR,
  CMP,
  MUL,
  TST,
  ADDQ,
  SUBQ,
  MOVQ,
  SHL,
  SHR,
  SAR,
  NEG,
  NOT,
  SWAP,
  SXT,
  LDW,
  LDB,
  STW,
  STB,
  BR,
  JSR,
  JMPR,
  JSRR,
  PUSH,
  POP,
  LOOP,
  LSP,
  SSP,
}

export const OP_COUNT = 41;

/** Mnemonic of each operation, indexed by operation number. */
export const OP_NAMES = [
  'nop', 'stop', 'sync', 'rts', 'rti', 'ei', 'di',
  'move', 'add', 'adc', 'sub', 'sbc', 'and', 'or', 'xor', 'cmp', 'mul', 'tst',
  'addq', 'subq', 'movq', 'shl', 'shr', 'sar',
  'neg', 'not', 'swap', 'sxt',
  'ldw', 'ldb', 'stw', 'stb',
  'br', 'jsr', 'jmpr', 'jsrr', 'push', 'pop', 'loop', 'lsp', 'ssp',
] as const;

/** Branch mnemonics indexed by condition code (the n field of BR). */
export const BRANCH_NAMES = [
  'br', 'beq', 'bne', 'bcs', 'bcc', 'bmi', 'bpl', 'bvs', 'bvc',
  'blt', 'bge', 'bgt', 'ble', 'bhi', 'bls',
] as const;

export const MODE_REG = 0;
export const MODE_IMM = 1;

export const MEM_IND = 0;
export const MEM_DISP = 1;
export const MEM_ABS = 2;
export const MEM_POSTINC = 3;

export const HFLAG_Z = 0x01;
export const HFLAG_C = 0x02;
export const HFLAG_N = 0x04;
export const HFLAG_V = 0x08;
export const HFLAG_I = 0x10;

export function packWord(op: number, rd: number, rs: number, n: number): number {
  return ((op & 0x3f) << 10) | ((rd & 7) << 7) | ((rs & 7) << 4) | (n & 15);
}

/** Does this instruction word carry an extension word? (false if illegal) */
export function hasExtension(word: number): boolean {
  const op = word >> 10;
  const n = word & 15;
  if (op >= Op.MOVE && op <= Op.TST) return n === MODE_IMM;
  if (op >= Op.LDW && op <= Op.STB) return n === MEM_DISP || n === MEM_ABS;
  return op === Op.BR || op === Op.JSR || op === Op.LOOP;
}

/** Is this a defined instruction encoding? Undefined ones act as `stop`. */
export function isLegal(word: number): boolean {
  const op = word >> 10;
  const n = word & 15;
  if (op >= OP_COUNT) return false;
  if (op >= Op.MOVE && op <= Op.TST) return n <= MODE_IMM;
  if (op >= Op.LDW && op <= Op.STB) return n <= MEM_POSTINC;
  if (op === Op.BR) return n < BRANCH_NAMES.length;
  return true;
}
