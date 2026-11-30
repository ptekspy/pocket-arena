/**
 * Run a scripted N-player match over a simulated network and report on it.
 *
 *   npm run match -- --players 100 --motes 60 --seed 1 --network cellular
 *
 * The flags are documented on `matchCli` in src/net/runner.ts, which this
 * file only wraps. That function is not implemented yet, so today this
 * command exits with status 1 and says so.
 */
import { matchCli } from '../net/runner';
import { runTool } from './common';

runTool(() => {
  process.exitCode = matchCli(process.argv.slice(2), (text) => console.log(text));
});
