/**
 * Assemble a ROM and run it headless.
 *
 *   npm run rom -- roms/mote/clock.asm --frames 120 --term
 *   npm run rom -- arena --device hearth --frames 10 --png out/hearth.png --scale 3
 *
 * Options:
 *   --device mote|hearth   console (guessed from a roms/<console>/ path)
 *   --frames N             frames to run (default 60)
 *   --pad BITS             buttons held for the whole run (default 0)
 *   --png FILE             write the final screen as a PNG
 *   --scale N              integer upscale for the PNG (default 4)
 *   --term                 print the final screen with half-block characters
 *   --color                use 24-bit colour in the terminal output
 *   --listing              print the assembly listing instead of running
 *   --hash                 print the machine state hash after the run
 */
import { formatListing } from '../asm/core';
import { createDevice } from '../game/factory';
import { intOption, parseArgs } from '../util/args';
import { loadRomArgument, runTool, screenText, writeScreenPng } from './common';

runTool(() => {
  const args = parseArgs(process.argv.slice(2), ['term', 'color', 'listing', 'hash']);
  const { kind, asm, name } = loadRomArgument(args);
  if (args.options.has('listing')) {
    console.log(formatListing(asm));
    return;
  }
  const frames = intOption(args, 'frames', 60);
  const device = createDevice(kind, asm.image);
  device.setPad(intOption(args, 'pad', 0));
  for (let i = 0; i < frames; i++) device.runFrame();
  console.log(`${name}: ${asm.image.length} bytes, ran ${device.frame} frames on a ${kind}${device.halted ? ' (CPU halted)' : ''}`);
  const png = args.options.get('png');
  if (png !== undefined) {
    writeScreenPng(device, png, intOption(args, 'scale', 4));
    console.log(`screen written to ${png}`);
  }
  if (args.options.has('term')) console.log(screenText(device, args.options.has('color')));
  if (args.options.has('hash')) console.log(`state hash ${device.stateHash()}`);
});
