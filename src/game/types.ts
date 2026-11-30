/** Entity kinds as they appear on the wire and in console RAM. 0 = empty slot. */
export const KIND_PLAYER = 1;
export const KIND_PICKUP = 2;
export const KIND_SHOT = 3;

/** Facing / travel directions (low two bits of a player's or shot's aux byte). */
export const DIR_UP = 0;
export const DIR_DOWN = 1;
export const DIR_LEFT = 2;
export const DIR_RIGHT = 3;

export const AUX_DIR_MASK = 0x03;
/** Player aux bit: stunned by a tag. */
export const AUX_STUNNED = 0x04;
/** Self-state aux bit: knocked out and waiting to respawn. */
export const AUX_DOWNED = 0x08;

/** Pickup aux values. */
export const PICKUP_HEAL = 0;
export const PICKUP_GEM = 1;

/** Input byte sent by a console each frame (same layout as the pad bits). */
export const IN_UP = 0x01;
export const IN_DOWN = 0x02;
export const IN_LEFT = 0x04;
export const IN_RIGHT = 0x08;
export const IN_FIRE = 0x10;
export const IN_TAG = 0x20;
export const IN_MASK = 0x3f;

/** One entity as a console can know it. */
export interface EntityView {
  id: number;
  kind: number;
  x: number;
  y: number;
  aux: number;
}

/** A player's own state, mirrored in the console's self block. */
export interface SelfState {
  x: number;
  y: number;
  hp: number;
  score: number;
  aux: number;
}

export function sameEntity(a: EntityView, b: EntityView): boolean {
  return a.id === b.id && a.kind === b.kind && a.x === b.x && a.y === b.y && a.aux === b.aux;
}

export function sameSelf(a: SelfState, b: SelfState): boolean {
  return a.x === b.x && a.y === b.y && a.hp === b.hp && a.score === b.score && a.aux === b.aux;
}

export function describeEntity(e: EntityView): string {
  const kind = e.kind === KIND_PLAYER ? 'player' : e.kind === KIND_PICKUP ? 'pickup' : e.kind === KIND_SHOT ? 'shot' : `kind${e.kind}`;
  return `${kind}#${e.id}@(${e.x},${e.y}) aux=${e.aux}`;
}
