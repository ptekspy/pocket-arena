import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Assembly } from '../asm/core';
import type { Device, DeviceKind } from '../core/device';
import { assembleFor, parseDeviceKind } from '../game/factory';
import { arenaRom } from '../game/roms';
import type { ParsedArgs } from '../util/args';
import { encodePng, scaleRGBA } from '../util/png';
import { renderHalfBlocks } from '../util/term';

/** Write a console's current screen as a PNG, creating directories as needed. */
export function writeScreenPng(device: Device, path: string, scale: number): void {
  const rgba = scaleRGBA(device.renderRGBA(), device.screenWidth, device.screenHeight, scale);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, encodePng(rgba, device.screenWidth * scale, device.screenHeight * scale));
}

export function screenText(device: Device, color: boolean): string {
  return renderHalfBlocks(device.renderRGBA(), device.screenWidth, device.screenHeight, {
    color,
    threshold: device.kind === 'mote' ? 96 : 56,
  });
}

/**
 * Resolve the ROM named on a command line. The word "arena" means the
 * built-in arena client; anything else is a path to assembly source. The
 * console is taken from --device or guessed from the path.
 */
export function loadRomArgument(args: ParsedArgs): { kind: DeviceKind; asm: Assembly; name: string } {
  const name = args.positional[0];
  if (name === undefined) throw new Error('missing ROM argument (a .asm path, or "arena")');
  const option = args.options.get('device');
  if (name === 'arena') {
    if (option === undefined) throw new Error('--device mote|hearth is required with the built-in arena ROM');
    const kind = parseDeviceKind(option);
    return { kind, asm: arenaRom(kind), name: `arena (${kind})` };
  }
  let kind: DeviceKind;
  if (option !== undefined) kind = parseDeviceKind(option);
  else if (/(^|[\\/])mote[\\/]/.test(name)) kind = 'mote';
  else if (/(^|[\\/])hearth[\\/]/.test(name)) kind = 'hearth';
  else throw new Error('cannot tell the console from the path; pass --device mote|hearth');
  return { kind, asm: assembleFor(kind, readFileSync(name, 'utf8')), name };
}

/** Run a tool's main function, turning thrown errors into a message and exit code 1. */
export function runTool(main: () => void | Promise<void>): void {
  Promise.resolve()
    .then(main)
    .catch((e: unknown) => {
      console.error(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      process.exitCode = 1;
    });
}
