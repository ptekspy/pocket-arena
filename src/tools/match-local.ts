/**
 * Play a scripted two-player match on a LocalHub and show the result.
 *
 *   npm run match:local -- --p1 mote --p2 hearth --seed 3 --term
 *   npm run match:local -- --png out --ticks 200
 *
 * Options:
 *   --p1, --p2 mote|hearth  console of each seat (default mote, hearth)
 *   --seed N                arena and bot seed (default 1)
 *   --ticks N               ticks with bot input (default 300)
 *   --settle N              further ticks with pads released (default 0)
 *   --png DIR               write DIR/p1-<console>.png and DIR/p2-<console>.png
 *   --scale N               integer upscale for the PNGs (default 4)
 *   --term                  print both screens with half-block characters
 *   --color                 use 24-bit colour in the terminal output
 *   --watch N               print both screens every N ticks while playing
 */
import { join } from 'node:path';
import type { Device } from '../core/device';
import { readEntities, readSelf } from '../game/abi';
import { createBots } from '../game/bots';
import { parseDeviceKind } from '../game/factory';
import { LocalHub } from '../game/localhub';
import { createArenaDevice } from '../game/roms';
import { ArenaSim, duelConfig } from '../game/sim';
import { describeEntity, sameEntity, sameSelf } from '../game/types';
import { intOption, parseArgs } from '../util/args';
import { runTool, screenText, writeScreenPng } from './common';

runTool(() => {
  const args = parseArgs(process.argv.slice(2), ['term', 'color']);
  const seed = intOption(args, 'seed', 1);
  const ticks = intOption(args, 'ticks', 300);
  const settle = intOption(args, 'settle', 0);
  const watch = intOption(args, 'watch', 0);
  const color = args.options.has('color');
  const kinds = [parseDeviceKind(args.options.get('p1') ?? 'mote'), parseDeviceKind(args.options.get('p2') ?? 'hearth')] as const;
  const sim = new ArenaSim(duelConfig(seed));
  const devices: [Device, Device] = [createArenaDevice(kinds[0]), createArenaDevice(kinds[1])];
  const hub = new LocalHub(sim, devices);
  const bots = createBots(seed, 2);
  const show = (): void => {
    devices.forEach((device, seat) => {
      console.log(`--- seat ${seat + 1}: ${bots[seat]!.name} on a ${device.kind} ---`);
      console.log(screenText(device, color));
    });
  };

  for (let t = 0; t < ticks + settle; t++) {
    devices.forEach((device, seat) => device.setPad(t < ticks ? bots[seat]!.next() : 0));
    hub.tick();
    if (watch > 0 && (t + 1) % watch === 0) {
      console.log(`=== tick ${t + 1} ===`);
      show();
    }
  }

  console.log(`seed ${seed}: ${sim.tick} ticks, arena hash ${sim.hash()}`);
  devices.forEach((device, seat) => {
    const playerId = seat + 1;
    const self = sim.selfState(playerId);
    const want = sim.entities().filter((e) => e.id !== playerId);
    const have = readEntities(device);
    const inSync = sameSelf(readSelf(device), self) && want.length === have.length && want.every((e, i) => sameEntity(e, have[i]!));
    console.log(
      `seat ${playerId} ${bots[seat]!.name} (${device.kind}): score ${self.score}, hp ${self.hp}, at (${self.x},${self.y}), ` +
        `console ${inSync ? 'in sync with' : 'BEHIND'} the server, state ${device.stateHash()}`,
    );
  });
  console.log(`world: ${sim.entities().map(describeEntity).join(', ')}`);

  const dir = args.options.get('png');
  if (dir !== undefined) {
    devices.forEach((device, seat) => {
      const path = join(dir, `p${seat + 1}-${device.kind}.png`);
      writeScreenPng(device, path, intOption(args, 'scale', 4));
      console.log(`screen written to ${path}`);
    });
  }
  if (args.options.has('term')) show();
});
