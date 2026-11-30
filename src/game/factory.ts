import type { Assembly } from '../asm/core';
import type { Device, DeviceKind } from '../core/device';
import { assembleHearth } from '../hearth/asm';
import { Hearth } from '../hearth/machine';
import { assembleMote } from '../mote/asm';
import { Mote } from '../mote/machine';

/** Assemble source text for the given console. */
export function assembleFor(kind: DeviceKind, source: string): Assembly {
  return kind === 'mote' ? assembleMote(source) : assembleHearth(source);
}

/** Build a console of the given kind with `rom` inserted. */
export function createDevice(kind: DeviceKind, rom?: Uint8Array): Device {
  return kind === 'mote' ? new Mote(rom) : new Hearth(rom);
}

export function parseDeviceKind(text: string): DeviceKind {
  const t = text.toLowerCase();
  if (t === 'mote' || t === 'hearth') return t;
  throw new Error(`unknown device "${text}" (expected mote or hearth)`);
}
