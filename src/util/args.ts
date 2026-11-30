export interface ParsedArgs {
  /** Positional arguments in order. */
  positional: string[];
  /** `--name value` and `--name=value` options; bare flags map to "true". */
  options: Map<string, string>;
}

/** Minimal command-line parser shared by the tools. */
export function parseArgs(argv: readonly string[], flags: readonly string[] = []): ParsedArgs {
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq >= 0) {
      options.set(arg.slice(2, eq), arg.slice(eq + 1));
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (flags.includes(name) || next === undefined || next.startsWith('--')) {
      options.set(name, 'true');
    } else {
      options.set(name, next);
      i++;
    }
  }
  return { positional, options };
}

/** Read an integer option; accepts decimal, 0x and $ hex. */
export function intOption(args: ParsedArgs, name: string, fallback: number): number {
  const raw = args.options.get(name);
  if (raw === undefined) return fallback;
  const v = parseNumber(raw);
  if (v === null) throw new Error(`--${name} expects a number, got "${raw}"`);
  return v;
}

export function parseNumber(text: string): number | null {
  const t = text.trim();
  let v: number;
  if (/^\$[0-9a-f]+$/i.test(t)) v = parseInt(t.slice(1), 16);
  else if (/^0x[0-9a-f]+$/i.test(t)) v = parseInt(t.slice(2), 16);
  else if (/^-?[0-9]+$/.test(t)) v = parseInt(t, 10);
  else return null;
  return v;
}

export function hex(v: number, digits: number): string {
  return v.toString(16).toUpperCase().padStart(digits, '0');
}
