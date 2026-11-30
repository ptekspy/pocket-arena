import type { Disassembled } from '../core/device';
import { BRANCH_NAMES, OP_NAMES, Op, hasExtension, isLegal } from './opcodes';

function hex4(v: number): string {
  return '$' + (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Disassemble the instruction at `addr`. Undefined encodings are shown as
 * a `.word` directive so the output always assembles back to the input
 * (for canonical encodings, i.e. unused fields zero).
 */
export function disassembleHearth(read: (addr: number) => number, addr: number): Disassembled {
  const read16 = (a: number): number => (read(a & 0xffff) & 0xff) | ((read((a + 1) & 0xffff) & 0xff) << 8);
  const word = read16(addr);
  if (!isLegal(word)) return { text: `.word ${hex4(word)}`, length: 2 };

  const op = word >> 10;
  const rd = (word >> 7) & 7;
  const rs = (word >> 4) & 7;
  const n = word & 15;
  const ext = hex4(read16(addr + 2));
  const length = hasExtension(word) ? 4 : 2;
  const name = OP_NAMES[op]!;
  let text: string;

  if (op <= Op.DI) {
    text = name;
  } else if (op <= Op.TST) {
    text = `${name} w${rd}, ${n === 1 ? '#' + ext : 'w' + rs}`;
  } else if (op === Op.ADDQ || op === Op.SUBQ) {
    text = `${name} w${rd}, #${n === 0 ? 16 : n}`;
  } else if (op === Op.MOVQ) {
    text = `${name} w${rd}, #${n}`;
  } else if (op <= Op.SAR) {
    text = `${name} w${rd}, ${n === 0 ? 'w' + rs : '#' + n}`;
  } else if (op <= Op.SXT) {
    text = `${name} w${rd}`;
  } else if (op <= Op.STB) {
    const operand = n === 0 ? `[w${rs}]` : n === 1 ? `[w${rs}+${ext}]` : n === 2 ? `[${ext}]` : `[w${rs}]+`;
    text = `${name} w${rd}, ${operand}`;
  } else if (op === Op.BR) {
    text = `${BRANCH_NAMES[n]!} ${ext}`;
  } else if (op === Op.JSR) {
    text = `${name} ${ext}`;
  } else if (op === Op.JMPR || op === Op.JSRR || op === Op.LSP) {
    text = `${name} w${rs}`;
  } else if (op === Op.LOOP) {
    text = `${name} w${rd}, ${ext}`;
  } else {
    text = `${name} w${rd}`;
  }
  return { text, length };
}

/** Disassemble a whole image into "addr: text" lines. */
export function disassembleHearthImage(image: Uint8Array, origin: number): string[] {
  const out: string[] = [];
  let addr = origin;
  const end = origin + image.length;
  const read = (a: number): number => (a >= origin && a < end ? image[a - origin]! : 0);
  while (addr < end) {
    const { text, length } = disassembleHearth(read, addr);
    out.push(`${addr.toString(16).padStart(4, '0')}: ${text}`);
    addr += length;
  }
  return out;
}
