import type { EntityView, SelfState } from './types';

/**
 * The console link protocol: the byte stream a client ROM consumes from
 * its link port. Both ROMs implement exactly this; see
 * docs/arena-protocol.md. Packets are never split by the ROM: it waits
 * until a whole packet is buffered before acting on it.
 */
export const PKT_NOP = 0x00;
/** SELF x.lo x.hi y.lo y.hi hp score.lo score.hi aux */
export const PKT_SELF = 0x01;
/** SMOV dx dy  (signed bytes added to the self position) */
export const PKT_SMOV = 0x02;
/** SSTAT hp score.lo score.hi aux */
export const PKT_SSTAT = 0x03;
/** SET slot kind id x.lo x.hi y.lo y.hi aux */
export const PKT_SET = 0x10;
/** MOV slot dx dy  (signed bytes; ignored when the slot is empty) */
export const PKT_MOV = 0x11;
/** AUX slot aux */
export const PKT_AUX = 0x12;
/** DEL slot */
export const PKT_DEL = 0x13;
/** CLR  (empty every slot) */
export const PKT_CLR = 0x14;

/** Total packet length in bytes, opcode included. Unknown opcodes are 1. */
export function packetLength(opcode: number): number {
  switch (opcode) {
    case PKT_SELF:
    case PKT_SET:
      return 9;
    case PKT_SMOV:
    case PKT_AUX:
      return 3;
    case PKT_SSTAT:
      return 5;
    case PKT_MOV:
      return 4;
    case PKT_DEL:
      return 2;
    default:
      return 1;
  }
}

export function encodeSelf(s: SelfState): number[] {
  return [PKT_SELF, s.x & 0xff, (s.x >> 8) & 0xff, s.y & 0xff, (s.y >> 8) & 0xff, s.hp & 0xff, s.score & 0xff, (s.score >> 8) & 0xff, s.aux & 0xff];
}

export function encodeSelfMove(dx: number, dy: number): number[] {
  return [PKT_SMOV, dx & 0xff, dy & 0xff];
}

export function encodeSelfStat(s: SelfState): number[] {
  return [PKT_SSTAT, s.hp & 0xff, s.score & 0xff, (s.score >> 8) & 0xff, s.aux & 0xff];
}

export function encodeSet(slot: number, e: EntityView): number[] {
  return [PKT_SET, slot, e.kind, e.id, e.x & 0xff, (e.x >> 8) & 0xff, e.y & 0xff, (e.y >> 8) & 0xff, e.aux & 0xff];
}

export function encodeMove(slot: number, dx: number, dy: number): number[] {
  return [PKT_MOV, slot, dx & 0xff, dy & 0xff];
}

export function encodeAux(slot: number, aux: number): number[] {
  return [PKT_AUX, slot, aux & 0xff];
}

export function encodeDelete(slot: number): number[] {
  return [PKT_DEL, slot];
}

export function encodeClear(): number[] {
  return [PKT_CLR];
}

function signed(b: number): number {
  return (b << 24) >> 24;
}

/**
 * A TypeScript model of what a client ROM does with the byte stream.
 * It exists so tests can check the ROMs against the protocol document,
 * and so encoders can be tested without booting a console.
 */
export class ClientModel {
  readonly slots: (EntityView | null)[];
  self: SelfState = { x: 0, y: 0, hp: 0, score: 0, aux: 0 };
  private pending: number[] = [];

  constructor(slotCount: number) {
    this.slots = new Array<EntityView | null>(slotCount).fill(null);
  }

  /** Feed bytes; packets may straddle calls. */
  apply(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) this.pending.push(bytes[i]! & 0xff);
    for (;;) {
      const op = this.pending[0];
      if (op === undefined) return;
      const len = packetLength(op);
      if (this.pending.length < len) return;
      this.execute(this.pending.splice(0, len));
    }
  }

  /** Bytes of an incomplete packet still waiting for the rest. */
  get buffered(): number {
    return this.pending.length;
  }

  private execute(p: number[]): void {
    const slotOk = p[1] !== undefined && p[1] < this.slots.length;
    switch (p[0]) {
      case PKT_SELF:
        this.self = { x: p[1]! | (p[2]! << 8), y: p[3]! | (p[4]! << 8), hp: p[5]!, score: p[6]! | (p[7]! << 8), aux: p[8]! };
        break;
      case PKT_SMOV:
        this.self = { ...this.self, x: (this.self.x + signed(p[1]!)) & 0xffff, y: (this.self.y + signed(p[2]!)) & 0xffff };
        break;
      case PKT_SSTAT:
        this.self = { ...this.self, hp: p[1]!, score: p[2]! | (p[3]! << 8), aux: p[4]! };
        break;
      case PKT_SET:
        if (!slotOk) break;
        this.slots[p[1]!] = p[2] === 0 ? null : { kind: p[2]!, id: p[3]!, x: p[4]! | (p[5]! << 8), y: p[6]! | (p[7]! << 8), aux: p[8]! };
        break;
      case PKT_MOV: {
        const e = slotOk ? this.slots[p[1]!] : null;
        if (e) this.slots[p[1]!] = { ...e, x: (e.x + signed(p[2]!)) & 0xffff, y: (e.y + signed(p[3]!)) & 0xffff };
        break;
      }
      case PKT_AUX: {
        const e = slotOk ? this.slots[p[1]!] : null;
        if (e) this.slots[p[1]!] = { ...e, aux: p[2]! };
        break;
      }
      case PKT_DEL:
        if (slotOk) this.slots[p[1]!] = null;
        break;
      case PKT_CLR:
        this.slots.fill(null);
        break;
      default:
        break;
    }
  }

  /** Occupied slots as a list sorted by entity id. */
  entities(): EntityView[] {
    return this.slots.filter((e): e is EntityView => e !== null).sort((a, b) => a.id - b.id);
  }
}
