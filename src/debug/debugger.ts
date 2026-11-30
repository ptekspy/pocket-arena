import type { Device } from '../core/device';
import { hex, parseNumber } from '../util/args';

export const DEBUGGER_HELP = [
  'step [n]            execute n instructions (default 1)',
  'cont [max]          run until a breakpoint, a halt or max instructions',
  'frame [n]           run n whole frames (default 1), stopping at breakpoints',
  'break <addr|label>  set a breakpoint',
  'delete <addr|label> remove a breakpoint',
  'breaks              list breakpoints',
  'regs                show CPU registers',
  'mem <addr> [len]    hex dump (default 64 bytes)',
  'dis [addr] [n]      disassemble n instructions (default 8, from pc)',
  'poke <addr> <byte>  write a byte',
  'pad <bits> [pad]    hold pad buttons',
  'link <byte...>      push bytes into the link port',
  'sym [prefix]        list symbols',
  'hash                show the machine state hash',
  'reset               power-cycle the machine',
  'help                this text',
  'quit                leave the debugger',
].join('\n');

const DEFAULT_CONTINUE_LIMIT = 5_000_000;

/**
 * A line-oriented machine debugger. `execute` takes one command and
 * returns the text to show, so the same core serves the interactive
 * CLI, scripted sessions and the tests.
 */
export class Debugger {
  readonly breakpoints = new Set<number>();
  /** Set by the `quit` command. */
  done = false;
  private readonly labelAt = new Map<number, string>();

  constructor(
    readonly device: Device,
    private readonly symbols: ReadonlyMap<string, number> = new Map(),
    labels: Iterable<string> = symbols.keys(),
  ) {
    for (const name of labels) {
      const addr = symbols.get(name);
      if (addr !== undefined && !this.labelAt.has(addr)) this.labelAt.set(addr, name);
    }
  }

  private address(text: string | undefined): number {
    if (text === undefined) throw new Error('missing address');
    const sym = this.symbols.get(text);
    if (sym !== undefined) return sym & 0xffff;
    const v = parseNumber(text);
    if (v === null) throw new Error(`"${text}" is neither a number nor a known symbol`);
    return v & 0xffff;
  }

  private count(text: string | undefined, fallback: number): number {
    if (text === undefined) return fallback;
    const v = parseNumber(text);
    if (v === null || v < 0) throw new Error(`bad count "${text}"`);
    return v;
  }

  private where(): string {
    const pc = this.device.pc;
    const label = this.labelAt.get(pc);
    return `${hex(pc, 4)}: ${this.device.disassembleAt(pc).text}${label ? `    ; ${label}` : ''}`;
  }

  /** Step until a breakpoint or limit; returns the reason for stopping. */
  private runUntil(limit: number, stopAtFrame: number | null): string {
    for (let i = 0; i < limit; i++) {
      if (this.device.halted) return 'halted';
      this.device.step();
      if (this.breakpoints.has(this.device.pc)) return `breakpoint at ${hex(this.device.pc, 4)}`;
      if (stopAtFrame !== null && this.device.frame >= stopAtFrame) return `frame ${this.device.frame}`;
    }
    return `stopped after ${limit} instructions`;
  }

  registersLine(): string {
    return Object.entries(this.device.registers())
      .map(([name, v]) => `${name}=${hex(v, name === 'flags' || /^r\d$/.test(name) ? 2 : 4)}`)
      .join(' ');
  }

  dump(addr: number, len: number): string {
    const lines: string[] = [];
    for (let row = 0; row < len; row += 16) {
      const bytes: string[] = [];
      let text = '';
      for (let i = row; i < Math.min(len, row + 16); i++) {
        const b = this.device.peek((addr + i) & 0xffff);
        bytes.push(hex(b, 2));
        text += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.';
      }
      lines.push(`${hex((addr + row) & 0xffff, 4)}  ${bytes.join(' ').padEnd(47)}  ${text}`);
    }
    return lines.join('\n');
  }

  disassemble(addr: number, n: number): string {
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
      const label = this.labelAt.get(addr);
      if (label) lines.push(`${label}:`);
      const d = this.device.disassembleAt(addr);
      const mark = this.breakpoints.has(addr) ? '*' : addr === this.device.pc ? '>' : ' ';
      lines.push(`${mark} ${hex(addr, 4)}: ${d.text}`);
      addr = (addr + d.length) & 0xffff;
    }
    return lines.join('\n');
  }

  /** Run one command line and return its output. Errors come back as text. */
  execute(line: string): string {
    const [cmd, ...args] = line.trim().split(/\s+/);
    try {
      switch (cmd) {
        case undefined:
        case '':
          return '';
        case 'step':
        case 's': {
          const n = this.count(args[0], 1);
          for (let i = 0; i < n && !this.device.halted; i++) this.device.step();
          return `${this.where()}\n${this.registersLine()}`;
        }
        case 'cont':
        case 'c': {
          const reason = this.runUntil(this.count(args[0], DEFAULT_CONTINUE_LIMIT), null);
          return `${reason}\n${this.where()}`;
        }
        case 'frame':
        case 'f': {
          const reason = this.runUntil(Infinity, this.device.frame + this.count(args[0], 1));
          return `${reason}\n${this.where()}`;
        }
        case 'break':
        case 'b': {
          const addr = this.address(args[0]);
          this.breakpoints.add(addr);
          return `breakpoint set at ${hex(addr, 4)}`;
        }
        case 'delete': {
          const addr = this.address(args[0]);
          return this.breakpoints.delete(addr) ? `breakpoint at ${hex(addr, 4)} removed` : `no breakpoint at ${hex(addr, 4)}`;
        }
        case 'breaks':
          return this.breakpoints.size === 0
            ? 'no breakpoints'
            : [...this.breakpoints].sort((a, b) => a - b).map((a) => `${hex(a, 4)} ${this.labelAt.get(a) ?? ''}`.trimEnd()).join('\n');
        case 'regs':
        case 'r':
          return this.registersLine();
        case 'mem':
        case 'm':
          return this.dump(this.address(args[0]), this.count(args[1], 64));
        case 'dis':
        case 'd':
          return this.disassemble(args[0] === undefined ? this.device.pc : this.address(args[0]), this.count(args[1], 8));
        case 'poke': {
          const addr = this.address(args[0]);
          const value = this.count(args[1], -1);
          if (value < 0 || value > 255) throw new Error('poke needs a byte value');
          this.device.poke(addr, value);
          return `${hex(addr, 4)} <- ${hex(value, 2)}`;
        }
        case 'pad': {
          const bits = this.count(args[0], 0);
          this.device.setPad(bits, this.count(args[1], 0));
          return `pad = ${hex(bits, 2)}`;
        }
        case 'link': {
          const bytes = args.map((a) => this.count(a, 0) & 0xff);
          const accepted = this.device.link.hostWrite(bytes);
          return `${accepted} of ${bytes.length} byte(s) accepted`;
        }
        case 'sym': {
          const prefix = args[0] ?? '';
          const rows = [...this.symbols].filter(([name]) => name.startsWith(prefix)).sort((a, b) => a[1] - b[1]);
          return rows.length === 0 ? 'no symbols' : rows.map(([name, v]) => `${hex(v & 0xffff, 4)} ${name}`).join('\n');
        }
        case 'hash':
          return this.device.stateHash();
        case 'reset':
          this.device.reset();
          return `reset\n${this.where()}`;
        case 'help':
        case '?':
          return DEBUGGER_HELP;
        case 'quit':
        case 'q':
          this.done = true;
          return '';
        default:
          return `unknown command "${cmd}" (try help)`;
      }
    } catch (e) {
      return `error: ${(e as Error).message}`;
    }
  }

  /** Run several commands separated by ';' or newlines; returns a transcript. */
  script(text: string): string {
    const out: string[] = [];
    for (const line of text.split(/[;\n]/)) {
      if (this.done) break;
      if (line.trim() === '') continue;
      out.push(`> ${line.trim()}`);
      const result = this.execute(line);
      if (result !== '') out.push(result);
    }
    return out.join('\n');
  }
}
