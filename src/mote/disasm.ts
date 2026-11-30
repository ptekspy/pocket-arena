import type { Disassembled } from '../core/device';
import {
  ALU_OPS,
  IMM_OPS,
  JUMP_OPS,
  MISC_OPS,
  UNARY_OPS,
  instructionLength,
} from './opcodes';

function hex(v: number, digits: number): string {
  return '$' + v.toString(16).toUpperCase().padStart(digits, '0');
}

/**
 * Disassemble the instruction at `addr`. Every byte value decodes to some
 * instruction, and the produced text assembles back to the same bytes.
 */
export function disassembleMote(read: (addr: number) => number, addr: number): Disassembled {
  const op = read(addr & 0xffff) & 0xff;
  const length = instructionLength(op);
  const b1 = read((addr + 1) & 0xffff) & 0xff;
  const b2 = read((addr + 2) & 0xffff) & 0xff;
  const abs = hex(b1 | (b2 << 8), 4);
  const d = (op >> 2) & 3;
  const s = op & 3;
  let text: string;

  if (op <= 0x08) {
    text = MISC_OPS[op]!;
  } else if (op <= 0x0f) {
    text = `${JUMP_OPS[op - 0x09]!} ${abs}`;
  } else if (op < 0x20) {
    if (d !== s) text = `mov r${d}, r${s}`;
    else if (op === 0x10 || op === 0x15) text = `ldp p${d}, #${abs}`;
    else text = `inp p${op === 0x1a ? 0 : 1}`;
  } else if (op < 0xa0) {
    const name = ALU_OPS[(op >> 4) - 2]!;
    if (name === 'cmp' && d === s) text = `${d < 2 ? 'pack' : 'unpk'} p${d & 1}`;
    else text = `${name} r${d}, r${s}`;
  } else if (op < 0xc0) {
    text = `${IMM_OPS[(op - 0xa0) >> 2]!} r${s}, #${hex(b1, 2)}`;
  } else if (op < 0xe0) {
    text = `${UNARY_OPS[(op - 0xc0) >> 2]!} r${s}`;
  } else {
    const group = (op - 0xe0) >> 2;
    if (group === 0) text = `ld r${s}, [${abs}]`;
    else if (group === 1) text = `st r${s}, [${abs}]`;
    else if (group < 6) text = `${group & 1 ? 'st' : 'ld'} r${s}, [p${group < 4 ? 0 : 1}]`;
    else text = `adp p${group - 6}, r${s}`;
  }
  return { text, length };
}

/** Disassemble a whole image into "addr: text" lines. */
export function disassembleMoteImage(image: Uint8Array, origin: number): string[] {
  const out: string[] = [];
  let addr = origin;
  const end = origin + image.length;
  const read = (a: number): number => (a >= origin && a < end ? image[a - origin]! : 0);
  while (addr < end) {
    const { text, length } = disassembleMote(read, addr);
    out.push(`${addr.toString(16).padStart(4, '0')}: ${text}`);
    addr += length;
  }
  return out;
}
