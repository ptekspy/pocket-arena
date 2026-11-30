/**
 * Opcode map of the M8 CPU, shared by the core, the assembler and the
 * disassembler. See docs/mote.md for the full description.
 *
 *   00-08  nop hlt wait ret rti ei di clc sec
 *   09-0F  jmp jz jnz jc jnc jn call          (+ 16-bit address)
 *   10-1F  mov rd,rs      (rd == rs slots: 10 ldp p0, 15 ldp p1, 1A inp p0, 1F inp p1)
 *   20-9F  add adc sub sbc and or xor cmp  rd,rs
 *          (cmp rd == rs slots: 90 pack p0, 95 pack p1, 9A unpk p0, 9F unpk p1)
 *   A0-BF  ldi addi subi cmpi andi ori xori adci  rd,#imm8
 *   C0-DF  inc dec shl shr rol ror push pop  rd
 *   E0-E7  ld rd,[abs] / st rd,[abs]
 *   E8-F7  ld/st rd,[p0] then ld/st rd,[p1]
 *   F8-FF  adp p0,rd / adp p1,rd
 */

export const MISC_OPS = ['nop', 'hlt', 'wait', 'ret', 'rti', 'ei', 'di', 'clc', 'sec'] as const;
export const JUMP_OPS = ['jmp', 'jz', 'jnz', 'jc', 'jnc', 'jn', 'call'] as const;
export const ALU_OPS = ['add', 'adc', 'sub', 'sbc', 'and', 'or', 'xor', 'cmp'] as const;
export const IMM_OPS = ['ldi', 'addi', 'subi', 'cmpi', 'andi', 'ori', 'xori', 'adci'] as const;
export const UNARY_OPS = ['inc', 'dec', 'shl', 'shr', 'rol', 'ror', 'push', 'pop'] as const;

export const OP_JUMP_BASE = 0x09;
export const OP_MOV = 0x10;
export const OP_ALU_BASE = 0x20;
export const OP_CMP = 0x90;
export const OP_IMM_BASE = 0xa0;
export const OP_UNARY_BASE = 0xc0;
export const OP_LD_ABS = 0xe0;
export const OP_ST_ABS = 0xe4;
export const OP_LD_P0 = 0xe8;
export const OP_ST_P0 = 0xec;
export const OP_LD_P1 = 0xf0;
export const OP_ST_P1 = 0xf4;
export const OP_ADP_P0 = 0xf8;
export const OP_ADP_P1 = 0xfc;

/** Pointer instructions living in the `mov r,r` and `cmp r,r` diagonal. */
export const OP_LDP = [0x10, 0x15] as const;
export const OP_INP = [0x1a, 0x1f] as const;
export const OP_PACK = [0x90, 0x95] as const;
export const OP_UNPK = [0x9a, 0x9f] as const;

export const FLAG_Z = 0x01;
export const FLAG_C = 0x02;
export const FLAG_N = 0x04;
export const FLAG_I = 0x08;

/** Total instruction length in bytes for an opcode. */
export function instructionLength(op: number): number {
  if (op >= 0x09 && op <= 0x0f) return 3;
  if (op === 0x10 || op === 0x15) return 3;
  if (op >= 0xa0 && op <= 0xbf) return 2;
  if (op >= 0xe0 && op <= 0xe7) return 3;
  return 1;
}
