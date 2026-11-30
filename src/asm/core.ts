import { evaluate, type EvalResult } from './expr';

export class AsmError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`line ${line}: ${message}`);
    this.name = 'AsmError';
  }
}

export interface EncodeContext {
  readonly pass: 1 | 2;
  /** Address of the instruction being encoded. */
  readonly pc: number;
  /** Size in bytes this statement was given in pass 1 (0 while in pass 1). */
  readonly firstPassSize: number;
  /** Evaluate an operand expression. In pass 2 an unknown symbol is an error. */
  eval(expr: string): EvalResult;
  /** Evaluate and range-check: accepts min..max, throws otherwise. */
  value(expr: string, min: number, max: number): number;
  fail(message: string): never;
}

/** A CPU-specific instruction encoder plugged into the shared assembler. */
export interface Target {
  readonly name: string;
  readonly defaultOrigin: number;
  /** Encode one instruction. Mnemonic arrives lower-cased, operands trimmed. */
  encode(mnemonic: string, operands: string[], ctx: EncodeContext): number[];
}

export interface ListingLine {
  line: number;
  address: number;
  bytes: number[];
  source: string;
}

export interface Assembly {
  /** Address of image[0]. */
  origin: number;
  image: Uint8Array;
  /** Every symbol: labels (locals as `scope.name`) and `.equ` constants. */
  symbols: Map<string, number>;
  /** Names in `symbols` that are code or data labels rather than constants. */
  labels: Set<string>;
  listing: ListingLine[];
}

interface Statement {
  line: number;
  source: string;
  labels: string[];
  /** Lower-cased mnemonic or directive (with leading dot), or '' if none. */
  op: string;
  operands: string[];
  scope: string;
}

function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ';') {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Split an operand list on top-level commas (not inside quotes or brackets). */
export function splitOperands(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (const c of text) {
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === '[' || c === '(') depth++;
    if (c === ']' || c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim() !== '' || out.length > 0) out.push(cur.trim());
  return out;
}

const LABEL_RE = /^\s*(\.?[A-Za-z_][A-Za-z0-9_]*):/;
const EQU_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/;

function parse(source: string): Statement[] {
  const out: Statement[] = [];
  let scope = '';
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    let text = stripComment(raw);
    const labels: string[] = [];
    for (;;) {
      const m = LABEL_RE.exec(text);
      if (!m) break;
      const name = m[1]!;
      if (name.startsWith('.')) {
        if (scope === '') throw new AsmError(`local label ${name} before any global label`, i + 1);
        labels.push(scope + name);
      } else {
        scope = name;
        labels.push(name);
      }
      text = text.slice(m[0].length);
    }
    text = text.trim();
    let op = '';
    let operands: string[] = [];
    const equ = EQU_RE.exec(text);
    if (equ) {
      op = '.equ';
      operands = [equ[1]!, equ[2]!.trim()];
    } else if (text !== '') {
      const m = /^(\.?[A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/.exec(text);
      if (!m) throw new AsmError(`cannot parse "${text}"`, i + 1);
      op = m[1]!.toLowerCase();
      operands = splitOperands(m[2]!);
    }
    if (op !== '' || labels.length > 0) {
      out.push({ line: i + 1, source: raw, labels, op, operands, scope });
    }
  }
  return out;
}

function parseString(text: string, line: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < text.length - 1; i++) {
    let c = text[i]!;
    if (c === '\\') {
      const n = text[++i];
      if (n === 'n') c = '\n';
      else if (n === '0') c = '\0';
      else if (n === '\\' || n === '"') c = n;
      else throw new AsmError(`unknown escape \\${n ?? ''}`, line);
    }
    out.push(c.charCodeAt(0) & 0xff);
  }
  return out;
}

/**
 * Two-pass assembler driver. Pass 1 sizes every statement and assigns
 * label addresses; pass 2 encodes with the complete symbol table. A
 * target must return the same size for a statement in both passes; the
 * `firstPassSize` field lets it honour size choices made in pass 1.
 */
export function assemble(source: string, target: Target): Assembly {
  const statements = parse(source);
  const symbols = new Map<string, number>();
  const labels = new Set<string>();
  const sizes: number[] = [];
  const chunks: { address: number; bytes: number[] }[] = [];
  const listing: ListingLine[] = [];

  for (const pass of [1, 2] as const) {
    let pc = target.defaultOrigin;
    statements.forEach((st, index) => {
      const fail = (message: string): never => {
        throw new AsmError(message, st.line);
      };
      const lookup = (name: string): number | undefined =>
        symbols.get(name.startsWith('.') ? st.scope + name : name);
      const evalExpr = (expr: string): EvalResult => {
        let res: EvalResult;
        try {
          res = evaluate(expr, lookup, pc);
        } catch (e) {
          return fail((e as Error).message);
        }
        if (!res.known && pass === 2) fail(`undefined symbol in "${expr}"`);
        return res;
      };
      const mustKnow = (expr: string): number => {
        const res = evalExpr(expr);
        if (!res.known) fail(`"${expr}" must be defined before it is used here`);
        return res.value;
      };
      const ctx: EncodeContext = {
        pass,
        pc,
        firstPassSize: pass === 1 ? 0 : sizes[index]!,
        eval: evalExpr,
        value(expr, min, max) {
          const res = evalExpr(expr);
          if (res.known && (res.value < min || res.value > max)) {
            fail(`value ${res.value} out of range ${min}..${max}`);
          }
          return res.value;
        },
        fail,
      };

      if (pass === 1) {
        for (const label of st.labels) {
          if (symbols.has(label)) fail(`duplicate label ${label}`);
          symbols.set(label, pc);
          labels.add(label);
        }
      }

      let bytes: number[] = [];
      const need = (n: number, max = n): void => {
        if (st.operands.length < n || st.operands.length > max) {
          fail(`${st.op} takes ${n === max ? n : `${n}..${max}`} operand(s)`);
        }
      };
      switch (st.op) {
        case '':
          break;
        case '.org':
          need(1);
          pc = mustKnow(st.operands[0]!) & 0xffff;
          if (pass === 1) for (const label of st.labels) symbols.set(label, pc);
          break;
        case '.equ': {
          need(2);
          const name = st.operands[0]!;
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) fail(`bad symbol name "${name}"`);
          if (pass === 1) {
            if (symbols.has(name)) fail(`duplicate symbol ${name}`);
            symbols.set(name, mustKnow(st.operands[1]!));
          }
          break;
        }
        case '.byte':
        case '.ascii':
          if (st.operands.length === 0) fail(`${st.op} needs at least one value`);
          for (const operand of st.operands) {
            if (operand.startsWith('"')) {
              if (!operand.endsWith('"') || operand.length < 2) fail('unterminated string');
              bytes.push(...parseString(operand, st.line));
            } else {
              bytes.push(ctx.value(operand, -128, 255) & 0xff);
            }
          }
          break;
        case '.word':
          if (st.operands.length === 0) fail('.word needs at least one value');
          for (const operand of st.operands) {
            const v = ctx.value(operand, -32768, 65535) & 0xffff;
            bytes.push(v & 0xff, v >> 8);
          }
          break;
        case '.fill': {
          need(1, 2);
          const count = mustKnow(st.operands[0]!);
          if (count < 0 || count > 0x10000) fail(`bad fill count ${count}`);
          const v = st.operands[1] !== undefined ? ctx.value(st.operands[1], -128, 255) & 0xff : 0;
          bytes = new Array<number>(count).fill(v);
          break;
        }
        case '.align': {
          need(1);
          const n = mustKnow(st.operands[0]!);
          if (n <= 0) fail(`bad alignment ${n}`);
          bytes = new Array<number>((n - (pc % n)) % n).fill(0);
          break;
        }
        default:
          if (st.op.startsWith('.')) fail(`unknown directive ${st.op}`);
          bytes = target.encode(st.op, st.operands, ctx);
      }

      if (pass === 1) {
        sizes[index] = bytes.length;
      } else {
        if (bytes.length !== sizes[index]) {
          fail(`internal: size changed between passes (${sizes[index]} -> ${bytes.length})`);
        }
        if (bytes.length > 0) chunks.push({ address: pc, bytes });
        listing.push({ line: st.line, address: pc, bytes, source: st.source });
      }
      pc += bytes.length;
      if (pc > 0x10000) fail('address space exceeded');
    });
  }

  if (chunks.length === 0) {
    return { origin: target.defaultOrigin, image: new Uint8Array(0), symbols, labels, listing };
  }
  const origin = Math.min(...chunks.map((c) => c.address));
  const end = Math.max(...chunks.map((c) => c.address + c.bytes.length));
  const image = new Uint8Array(end - origin);
  for (const c of chunks) image.set(c.bytes, c.address - origin);
  return { origin, image, symbols, labels, listing };
}

/** Render a listing as text: address, bytes, source. */
export function formatListing(asm: Assembly): string {
  return asm.listing
    .map((l) => {
      const addr = l.address.toString(16).padStart(4, '0');
      const shown = l.bytes.slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join(' ');
      const more = l.bytes.length > 6 ? '+' : ' ';
      return `${addr}  ${(shown + more).padEnd(19)} ${l.source}`;
    })
    .join('\n');
}

/** Reverse symbol table: address -> first global label defined there. */
export function labelsByAddress(asm: Assembly): Map<number, string> {
  const out = new Map<number, string>();
  for (const name of asm.labels) {
    const addr = asm.symbols.get(name)!;
    if (!out.has(addr) && !name.includes('.')) out.set(addr, name);
  }
  return out;
}
