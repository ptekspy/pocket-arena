const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a over a byte sequence, with a selectable offset basis. */
export function fnv1a32(data: ArrayLike<number>, basis = 0x811c9dc5): number {
  let h = basis >>> 0;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i]! & 0xff;
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h;
}

function hex8(v: number): string {
  return (v >>> 0).toString(16).padStart(8, '0');
}

/**
 * 64-bit state hash as 16 hex digits: two independent FNV-1a passes with
 * different offset bases. Used for machine states and arena states alike.
 */
export function stateHashHex(data: ArrayLike<number>): string {
  return hex8(fnv1a32(data)) + hex8(fnv1a32(data, 0x9747b28c));
}
