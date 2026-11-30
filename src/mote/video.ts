export const MOTE_WIDTH = 64;
export const MOTE_HEIGHT = 64;
export const MOTE_FB_BYTES = (MOTE_WIDTH * MOTE_HEIGHT) / 8;

/** Lit and unlit pixel colours of the Mote panel (amber on near-black). */
export const MOTE_LIT: readonly [number, number, number] = [0xff, 0xb0, 0x1c];
export const MOTE_UNLIT: readonly [number, number, number] = [0x1b, 0x16, 0x10];

/** Is the pixel at (x, y) set? Bit 7 of each byte is the leftmost pixel. */
export function motePixel(fb: Uint8Array, x: number, y: number): boolean {
  return (fb[y * 8 + (x >> 3)]! & (0x80 >> (x & 7))) !== 0;
}

/** Expand the one-bit framebuffer to RGBA. `invert` swaps lit and unlit. */
export function moteToRGBA(fb: Uint8Array, invert: boolean): Uint8Array {
  const out = new Uint8Array(MOTE_WIDTH * MOTE_HEIGHT * 4);
  let o = 0;
  for (let y = 0; y < MOTE_HEIGHT; y++) {
    for (let x = 0; x < MOTE_WIDTH; x++) {
      const c = motePixel(fb, x, y) !== invert ? MOTE_LIT : MOTE_UNLIT;
      out[o++] = c[0];
      out[o++] = c[1];
      out[o++] = c[2];
      out[o++] = 0xff;
    }
  }
  return out;
}

/** Number of lit pixels; handy for tests and sanity checks. */
export function moteLitCount(fb: Uint8Array): number {
  let n = 0;
  for (const byte of fb) {
    let b = byte;
    while (b) {
      n += b & 1;
      b >>= 1;
    }
  }
  return n;
}
