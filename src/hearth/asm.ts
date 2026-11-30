import { assemble, type Assembly, type EncodeContext, type Target } from '../asm/core';
import {
  BRANCH_NAMES,
  MEM_ABS,
  MEM_DISP,
  MEM_IND,
  MEM_POSTINC,
  MODE_IMM,
  MODE_REG,
  OP_NAMES,
  Op,
  packWord,
} from './opcodes';

const REG_RE = /^w([0-7])$/i;

function reg(text: string | undefined, ctx: EncodeContext): number {
  const m = REG_RE.exec(text ?? '');
  if (!m) return ctx.fail(`expected a register w0-w7, got "${text ?? ''}"`);
  return Number(m[1]);
}

function arity(mnemonic: string, operands: string[], n: number, ctx: EncodeContext): void {
  if (operands.length !== n) ctx.fail(`${mnemonic} takes ${n} operand(s), got ${operands.length}`);
}

function stripHash(text: string): string {
  return text.startsWith('#') ? text.slice(1) : text;
}

function words(...values: number[]): number[] {
  const out: number[] = [];
  for (const v of values) out.push(v & 0xff, (v >> 8) & 0xff);
  return out;
}

/** Quick (single word) forms the assembler substitutes when the value allows. */
const QUICK: Partial<Record<number, { op: number; min: number; max: number }>> = {
  [Op.MOVE]: { op: Op.MOVQ, min: 0, max: 15 },
  [Op.ADD]: { op: Op.ADDQ, min: 1, max: 16 },
  [Op.SUB]: { op: Op.SUBQ, min: 1, max: 16 },
};

function encodeMemory(op: number, operands: string[], ctx: EncodeContext): number[] {
  const rd = reg(operands[0], ctx);
  const text = operands[1]!;
  const post = /^\[\s*(w[0-7])\s*\]\+$/i.exec(text);
  if (post) return words(packWord(op, rd, reg(post[1], ctx), MEM_POSTINC));
  const m = /^\[(.+)\]$/.exec(text);
  if (!m) return ctx.fail(`${OP_NAMES[op]!} needs a memory operand in brackets`);
  const inner = m[1]!.trim();
  const based = /^(w[0-7])\s*(?:([+-])(.+))?$/i.exec(inner);
  if (!based) return words(packWord(op, rd, 0, MEM_ABS), ctx.value(inner, 0, 0xffff));
  const rs = reg(based[1], ctx);
  if (based[2] === undefined) return words(packWord(op, rd, rs, MEM_IND));
  const disp = ctx.value(`${based[2] === '-' ? '-' : ''}(${based[3]!})`, -32768, 65535);
  return words(packWord(op, rd, rs, MEM_DISP), disp);
}

function encode(mnemonic: string, operands: string[], ctx: EncodeContext): number[] {
  const branch = (BRANCH_NAMES as readonly string[]).indexOf(mnemonic);
  if (branch >= 0) {
    arity(mnemonic, operands, 1, ctx);
    return words(packWord(Op.BR, 0, 0, branch), ctx.value(operands[0]!, 0, 0xffff));
  }

  const op = (OP_NAMES as readonly string[]).indexOf(mnemonic);
  if (op < 0) return ctx.fail(`unknown instruction "${mnemonic}"`);

  if (op <= Op.DI) {
    arity(mnemonic, operands, 0, ctx);
    return words(packWord(op, 0, 0, 0));
  }

  if (op >= Op.MOVE && op <= Op.TST) {
    arity(mnemonic, operands, 2, ctx);
    const rd = reg(operands[0], ctx);
    if (REG_RE.test(operands[1]!)) return words(packWord(op, rd, reg(operands[1], ctx), MODE_REG));
    const expr = stripHash(operands[1]!);
    const quick = QUICK[op];
    if (quick) {
      const res = ctx.eval(expr);
      const fits = res.known && res.value >= quick.min && res.value <= quick.max;
      if (ctx.pass === 1 ? fits : ctx.firstPassSize === 2) {
        return words(packWord(quick.op, rd, 0, res.value & 15));
      }
    }
    return words(packWord(op, rd, 0, MODE_IMM), ctx.value(expr, -32768, 65535));
  }

  if (op === Op.ADDQ || op === Op.SUBQ || op === Op.MOVQ) {
    arity(mnemonic, operands, 2, ctx);
    const lo = op === Op.MOVQ ? 0 : 1;
    const v = ctx.value(stripHash(operands[1]!), lo, lo + 15);
    return words(packWord(op, reg(operands[0], ctx), 0, v & 15));
  }

  if (op >= Op.SHL && op <= Op.SAR) {
    arity(mnemonic, operands, 2, ctx);
    const rd = reg(operands[0], ctx);
    if (REG_RE.test(operands[1]!)) return words(packWord(op, rd, reg(operands[1], ctx), 0));
    return words(packWord(op, rd, 0, ctx.value(stripHash(operands[1]!), 1, 15)));
  }

  if (op >= Op.LDW && op <= Op.STB) {
    arity(mnemonic, operands, 2, ctx);
    return encodeMemory(op, operands, ctx);
  }

  switch (op) {
    case Op.NEG:
    case Op.NOT:
    case Op.SWAP:
    case Op.SXT:
    case Op.PUSH:
    case Op.POP:
    case Op.SSP:
      arity(mnemonic, operands, 1, ctx);
      return words(packWord(op, reg(operands[0], ctx), 0, 0));
    case Op.JMPR:
    case Op.JSRR:
    case Op.LSP:
      arity(mnemonic, operands, 1, ctx);
      return words(packWord(op, 0, reg(operands[0], ctx), 0));
    case Op.JSR:
      arity(mnemonic, operands, 1, ctx);
      return words(packWord(op, 0, 0, 0), ctx.value(operands[0]!, 0, 0xffff));
    case Op.LOOP:
      arity(mnemonic, operands, 2, ctx);
      return words(packWord(op, reg(operands[0], ctx), 0, 0), ctx.value(operands[1]!, 0, 0xffff));
    default:
      return ctx.fail(`unknown instruction "${mnemonic}"`);
  }
}

export const HEARTH_TARGET: Target = {
  name: 'hearth',
  defaultOrigin: 0x5000,
  encode,
};

/** Assemble H16 source text into a ROM image based at $5000. */
export function assembleHearth(source: string): Assembly {
  return assemble(source, HEARTH_TARGET);
}
