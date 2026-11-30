/**
 * Machine-level debugger.
 *
 *   npm run debug -- roms/mote/arena.asm
 *   npm run debug -- arena --device hearth --script "break draw; cont; regs; dis"
 *
 * Without --script it reads commands from standard input (type help).
 */
import { createInterface } from 'node:readline';
import { Debugger } from '../debug/debugger';
import { createDevice } from '../game/factory';
import { parseArgs } from '../util/args';
import { loadRomArgument, runTool } from './common';

runTool(async () => {
  const args = parseArgs(process.argv.slice(2));
  const { kind, asm, name } = loadRomArgument(args);
  const dbg = new Debugger(createDevice(kind, asm.image), asm.symbols, asm.labels);
  const script = args.options.get('script');
  if (script !== undefined) {
    console.log(dbg.script(script));
    return;
  }
  console.log(`${name} on a ${kind}; type help for commands`);
  console.log(dbg.execute('dis'));
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '(dbg) ' });
  rl.prompt();
  for await (const line of rl) {
    const out = dbg.execute(line);
    if (out !== '') console.log(out);
    if (dbg.done) break;
    rl.prompt();
  }
  rl.close();
});
