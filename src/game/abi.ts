import type { Device, DeviceKind } from '../core/device';
import type { EntityView, SelfState } from './types';
import { VIEW_PROFILES } from './view';

/**
 * Where the arena client ROMs keep their state in console RAM. These
 * addresses are a contract between the ROMs and anything that inspects a
 * running console (tests, the match report, the debugger).
 */
export interface ClientAbi {
  /** 8-byte self block: x.lo x.hi y.lo y.hi hp score.lo score.hi aux */
  selfAddr: number;
  /** Entity table: `slots` records of 8 bytes: kind id x.lo x.hi y.lo y.hi aux 0 */
  tableAddr: number;
  slots: number;
}

export const ENTITY_RECORD_BYTES = 8;

export const CLIENT_ABI: Record<DeviceKind, ClientAbi> = {
  mote: { selfAddr: 0x0100, tableAddr: 0x0200, slots: VIEW_PROFILES.mote.slots },
  hearth: { selfAddr: 0x0100, tableAddr: 0x1000, slots: VIEW_PROFILES.hearth.slots },
};

/** Read the entity table out of console RAM, one entry per slot. */
export function readEntitySlots(device: Device): (EntityView | null)[] {
  const abi = CLIENT_ABI[device.kind];
  const out: (EntityView | null)[] = [];
  for (let slot = 0; slot < abi.slots; slot++) {
    const a = abi.tableAddr + slot * ENTITY_RECORD_BYTES;
    const kind = device.peek(a);
    if (kind === 0) {
      out.push(null);
      continue;
    }
    out.push({
      kind,
      id: device.peek(a + 1),
      x: device.peek(a + 2) | (device.peek(a + 3) << 8),
      y: device.peek(a + 4) | (device.peek(a + 5) << 8),
      aux: device.peek(a + 6),
    });
  }
  return out;
}

/** The console's entity table as a list sorted by entity id. */
export function readEntities(device: Device): EntityView[] {
  return readEntitySlots(device)
    .filter((e): e is EntityView => e !== null)
    .sort((a, b) => a.id - b.id);
}

/** Read the console's self block. */
export function readSelf(device: Device): SelfState {
  const a = CLIENT_ABI[device.kind].selfAddr;
  return {
    x: device.peek(a) | (device.peek(a + 1) << 8),
    y: device.peek(a + 2) | (device.peek(a + 3) << 8),
    hp: device.peek(a + 4),
    score: device.peek(a + 5) | (device.peek(a + 6) << 8),
    aux: device.peek(a + 7),
  };
}
