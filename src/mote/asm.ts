import { assemble, type Assembly, type EncodeContext, type Target } from '../asm/core';
import {
  ALU_OPS,
  IMM_OPS,
  JUMP_OPS,
  MISC_OPS,
  OP_ADP_P0,
  OP_ALU_BASE,
  OP_IMM_BASE,
  OP_INP,
  OP_JUMP_BASE,
  OP_LD_ABS,
  OP_LD_P0,
  OP_LDP,
  OP_MOV,
  OP_PACK,
  OP_UNARY_BASE,
  OP_UNPK,
  UNARY_OPS,
} from './opcodes';

function reg(text: string | undefined, ctx: EncodeContext): number {
  const m = /^r([0-3])$/i.exec(text ?? '');
  if (!m) return ctx.fail(`expected a register r0-r3, got "${text ?? ''}"`);
  return Number(m[1]);
}

function ptr(text: string | undefined, ctx: EncodeContext): number {
  const m = /^p([01])$/i.exec(text ?? '');
  if (!m) return ctx.fail(`expected a pointer register p0 or p1, got "${text ?? ''}"`);
  return Number(m[1]);
}

function imm(text: string | undefined, ctx: EncodeContext, min: number, max: number): number {
  if (text === undefined || text === '') return ctx.fail('missing immediate operand');
  return ctx.value(text.startsWith('#') ? text.slice(1) : text, min, max);
}

function arity(mnemonic: string, operands: string[], n: number, ctx: EncodeContext): void {
  if (operands.length !== n) ctx.fail(`${mnemonic} takes ${n} operand(s), got ${operands.length}`);
}

function word(v: number): [number, number] {
  return [v & 0xff, (v >> 8) & 0xff];
}

function encode(mnemonic: string, operands: string[], ctx: EncodeContext): number[] {
  const misc = (MISC_OPS as readonly string[]).indexOf(mnemonic);
  if (misc >= 0) {
    arity(mnemonic, operands, 0, ctx);
    return [misc];
  }

  const jump = (JUMP_OPS as readonly string[]).indexOf(mnemonic);
  if (jump >= 0) {
    arity(mnemonic, operands, 1, ctx);
    return [OP_JUMP_BASE + jump, ...word(ctx.value(operands[0]!, 0, 0xffff))];
  }

  if (mnemonic === 'mov') {
    arity(mnemonic, operands, 2, ctx);
    const d = reg(operands[0], ctx);
    const s = reg(operands[1], ctx);
    if (d === s) ctx.fail('mov with identical registers is not encodable; use nop');
    return [OP_MOV + d * 4 + s];
  }

  const alu = (ALU_OPS as readonly string[]).indexOf(mnemonic);
  if (alu >= 0) {
    arity(mnemonic, operands, 2, ctx);
    const d = reg(operands[0], ctx);
    const s = reg(operands[1], ctx);
    if (mnemonic === 'cmp' && d === s) ctx.fail('cmp with identical registers is not encodable');
    return [OP_ALU_BASE + alu * 16 + d * 4 + s];
  }

  const immOp = (IMM_OPS as readonly string[]).indexOf(mnemonic);
  if (immOp >= 0) {
    arity(mnemonic, operands, 2, ctx);
    return [OP_IMM_BASE + immOp * 4 + reg(operands[0], ctx), imm(operands[1], ctx, -128, 255) & 0xff];
  }

  const unary = (UNARY_OPS as readonly string[]).indexOf(mnemonic);
  if (unary >= 0) {
    arity(mnemonic, operands, 1, ctx);
    return [OP_UNARY_BASE + unary * 4 + reg(operands[0], ctx)];
  }

  if (mnemonic === 'ld' || mnemonic === 'st') {
    arity(mnemonic, operands, 2, ctx);
    const r = reg(operands[0], ctx);
    const m = /^\[(.+)\]$/.exec(operands[1]!);
    if (!m) ctx.fail(`${mnemonic} needs a memory operand in brackets`);
    const inner = m![1]!.trim();
    const store = mnemonic === 'st' ? 4 : 0;
    const p = /^p([01])$/i.exec(inner);
    if (p) return [OP_LD_P0 + Number(p[1]) * 8 + store + r];
    return [OP_LD_ABS + store + r, ...word(ctx.value(inner, 0, 0xffff))];
  }

  switch (mnemonic) {
    case 'adp':
      arity(mnemonic, operands, 2, ctx);
      return [OP_ADP_P0 + ptr(operands[0], ctx) * 4 + reg(operands[1], ctx)];
    case 'ldp':
      arity(mnemonic, operands, 2, ctx);
      return [OP_LDP[ptr(operands[0], ctx)]!, ...word(imm(operands[1], ctx, 0, 0xffff))];
    case 'inp':
      arity(mnemonic, operands, 1, ctx);
      return [OP_INP[ptr(operands[0], ctx)]!];
    case 'pack':
      arity(mnemonic, operands, 1, ctx);
      return [OP_PACK[ptr(operands[0], ctx)]!];
    case 'unpk':
      arity(mnemonic, operands, 1, ctx);
      return [OP_UNPK[ptr(operands[0], ctx)]!];
    default:
      return ctx.fail(`unknown instruction "${mnemonic}"`);
  }
}

export const MOTE_TARGET: Target = {
  name: 'mote',
  defaultOrigin: 0x1000,
  encode,
};

/** Assemble M8 source text into a ROM image based at $1000. */
export function assembleMote(source: string): Assembly {
  return assemble(source, MOTE_TARGET);
}
