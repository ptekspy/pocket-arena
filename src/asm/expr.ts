/**
 * Integer expression evaluator used by both assemblers.
 *
 * Grammar (lowest to highest precedence):
 *   or     := xor ('|' xor)*
 *   xor    := and ('^' and)*
 *   and    := shift ('&' shift)*
 *   shift  := sum (('<<' | '>>') sum)*
 *   sum    := term (('+' | '-') term)*
 *   term   := unary (('*' | '/' | '%') unary)*
 *   unary  := ('-' | '~' | '<' | '>') unary | primary
 *   primary:= number | 'c' | symbol | '@' | '(' or ')'
 *
 * `<x` is the low byte of x and `>x` the high byte. `@` is the address of
 * the current statement. Numbers: decimal, $hex, 0xhex, %binary.
 */

export type SymbolLookup = (name: string) => number | undefined;

export interface EvalResult {
  value: number;
  /** False when a symbol was not defined yet (first pass forward reference). */
  known: boolean;
}

type Token =
  | { t: 'num'; v: number }
  | { t: 'sym'; v: string }
  | { t: 'op'; v: string };

const OPS2 = ['<<', '>>'];
const OPS1 = '+-*/%&|^~()<>@';

function isIdentStart(c: string): boolean {
  return /[A-Za-z_.]/.test(c);
}

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const expectOperand = (): boolean => {
    const last = out[out.length - 1];
    return !last || (last.t === 'op' && last.v !== ')' && last.v !== '@');
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t') {
      i++;
      continue;
    }
    if (c === "'") {
      if (src[i + 2] !== "'") throw new Error(`bad character literal in "${src}"`);
      out.push({ t: 'num', v: src.charCodeAt(i + 1) });
      i += 3;
      continue;
    }
    if (c === '$') {
      const m = /^[0-9A-Fa-f]+/.exec(src.slice(i + 1));
      if (!m) throw new Error(`bad hex literal in "${src}"`);
      out.push({ t: 'num', v: parseInt(m[0], 16) });
      i += 1 + m[0].length;
      continue;
    }
    if (c === '%' && expectOperand()) {
      const m = /^[01]+/.exec(src.slice(i + 1));
      if (!m) throw new Error(`bad binary literal in "${src}"`);
      out.push({ t: 'num', v: parseInt(m[0], 2) });
      i += 1 + m[0].length;
      continue;
    }
    if (c >= '0' && c <= '9') {
      const m = /^(0[xX][0-9A-Fa-f]+|[0-9]+)/.exec(src.slice(i))!;
      if (/^[A-Za-z_]/.test(src.slice(i + m[0].length))) throw new Error(`bad number in "${src}"`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (isIdentStart(c)) {
      const m = /^[A-Za-z_.][A-Za-z0-9_.]*/.exec(src.slice(i))!;
      out.push({ t: 'sym', v: m[0] });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two) && !expectOperand()) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if (OPS1.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    throw new Error(`unexpected "${c}" in expression "${src}"`);
  }
  return out;
}

class Parser {
  private pos = 0;
  known = true;

  constructor(
    private readonly toks: Token[],
    private readonly lookup: SymbolLookup,
    private readonly here: number,
    private readonly src: string,
  ) {}

  private peekOp(): string | null {
    const t = this.toks[this.pos];
    return t && t.t === 'op' ? t.v : null;
  }

  private binary(next: () => number, ops: string[], apply: (op: string, a: number, b: number) => number): number {
    let a = next();
    for (;;) {
      const op = this.peekOp();
      if (op === null || !ops.includes(op)) return a;
      this.pos++;
      a = apply(op, a, next());
    }
  }

  parse(): number {
    const v = this.or();
    if (this.pos !== this.toks.length) throw new Error(`trailing input in expression "${this.src}"`);
    return v;
  }

  private or = (): number => this.binary(this.xor, ['|'], (_o, a, b) => a | b);
  private xor = (): number => this.binary(this.and, ['^'], (_o, a, b) => a ^ b);
  private and = (): number => this.binary(this.shift, ['&'], (_o, a, b) => a & b);
  private shift = (): number => this.binary(this.sum, ['<<', '>>'], (o, a, b) => (o === '<<' ? a << b : a >> b));
  private sum = (): number => this.binary(this.term, ['+', '-'], (o, a, b) => (o === '+' ? a + b : a - b));
  private term = (): number =>
    this.binary(this.unary, ['*', '/', '%'], (o, a, b) => {
      if (o === '*') return Math.imul(a, b);
      if (b === 0) {
        if (!this.known) return 0;
        throw new Error(`division by zero in "${this.src}"`);
      }
      return o === '/' ? Math.trunc(a / b) : a % b;
    });

  private unary = (): number => {
    const op = this.peekOp();
    if (op === '-' || op === '~' || op === '<' || op === '>') {
      this.pos++;
      const v = this.unary();
      if (op === '-') return -v;
      if (op === '~') return ~v;
      return op === '<' ? v & 0xff : (v >> 8) & 0xff;
    }
    return this.primary();
  };

  private primary(): number {
    const t = this.toks[this.pos++];
    if (!t) throw new Error(`unexpected end of expression "${this.src}"`);
    if (t.t === 'num') return t.v;
    if (t.t === 'sym') {
      const v = this.lookup(t.v);
      if (v === undefined) {
        this.known = false;
        return 0;
      }
      return v;
    }
    if (t.v === '@') return this.here;
    if (t.v === '(') {
      const v = this.or();
      const close = this.toks[this.pos++];
      if (!close || close.t !== 'op' || close.v !== ')') throw new Error(`missing ")" in "${this.src}"`);
      return v;
    }
    throw new Error(`unexpected "${t.v}" in expression "${this.src}"`);
  }
}

/** Evaluate an expression; unknown symbols evaluate as 0 with known=false. */
export function evaluate(src: string, lookup: SymbolLookup, here = 0): EvalResult {
  const parser = new Parser(tokenize(src), lookup, here, src);
  const value = parser.parse();
  return { value, known: parser.known };
}

/** Names of all symbols referenced by an expression. */
export function symbolsIn(src: string): string[] {
  return tokenize(src)
    .filter((t): t is { t: 'sym'; v: string } => t.t === 'sym')
    .map((t) => t.v);
}
