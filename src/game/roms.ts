import { readFileSync } from 'node:fs';
import type { Assembly } from '../asm/core';
import type { Device, DeviceKind } from '../core/device';
import { assembleFor, createDevice } from './factory';

const cache = new Map<DeviceKind, Assembly>();

/** Source text of the arena client ROM for a console (Node only). */
export function arenaRomSource(kind: DeviceKind): string {
  return readFileSync(new URL(`../../roms/${kind}/arena.asm`, import.meta.url), 'utf8');
}

/** The assembled arena client ROM for a console, assembled once per process. */
export function arenaRom(kind: DeviceKind): Assembly {
  let asm = cache.get(kind);
  if (!asm) {
    asm = assembleFor(kind, arenaRomSource(kind));
    cache.set(kind, asm);
  }
  return asm;
}

/** A freshly reset console running the arena client. */
export function createArenaDevice(kind: DeviceKind): Device {
  return createDevice(kind, arenaRom(kind).image);
}
