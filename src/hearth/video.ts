export const HEARTH_WIDTH = 160;
export const HEARTH_HEIGHT = 120;

/** Offsets inside video memory (which starts at $4000 on the bus). */
export const VRAM_SIZE = 0x0f00;
export const VRAM_PATTERNS = 0x0000;
export const VRAM_TILEMAP = 0x0800;
export const VRAM_SPRITES = 0x0c00;
export const VRAM_PALETTE = 0x0e00;

export const PATTERN_COUNT = 64;
export const PATTERN_BYTES = 32;
export const TILEMAP_SIZE = 32;
export const SPRITE_COUNT = 80;
export const SPRITE_OFFSET = 8;

export const VCTL_BG = 0x01;
export const VCTL_SPRITES = 0x02;

export const SPR_FLIP_X = 0x01;
export const SPR_FLIP_Y = 0x02;
export const SPR_BEHIND = 0x04;
export const SPR_ENABLE = 0x80;

export interface HearthVideoRegs {
  vctl: number;
  backdrop: number;
  scrollX: number;
  scrollY: number;
}

/** Colour index (0-15) of pixel (px, py) inside pattern `pattern`. */
export function patternPixel(vram: Uint8Array, pattern: number, px: number, py: number): number {
  const byte = vram[VRAM_PATTERNS + (pattern & (PATTERN_COUNT - 1)) * PATTERN_BYTES + py * 4 + (px >> 1)]!;
  return px & 1 ? byte & 15 : byte >> 4;
}

/**
 * Compose one frame as palette indices. Layers from back to front:
 * backdrop colour, sprites flagged "behind", background tiles, sprites.
 * Colour 0 is transparent in tiles and sprites; among sprites the lowest
 * table index wins.
 */
export function renderHearthIndexed(vram: Uint8Array, regs: HearthVideoRegs): Uint8Array {
  const out = new Uint8Array(HEARTH_WIDTH * HEARTH_HEIGHT).fill(regs.backdrop & 15);
  const bgMask = new Uint8Array(HEARTH_WIDTH * HEARTH_HEIGHT);

  if (regs.vctl & VCTL_BG) {
    for (let y = 0; y < HEARTH_HEIGHT; y++) {
      const wy = (y + regs.scrollY) & 255;
      for (let x = 0; x < HEARTH_WIDTH; x++) {
        const wx = (x + regs.scrollX) & 255;
        const tile = vram[VRAM_TILEMAP + (wy >> 3) * TILEMAP_SIZE + (wx >> 3)]!;
        const c = patternPixel(vram, tile, wx & 7, wy & 7);
        if (c !== 0) {
          out[y * HEARTH_WIDTH + x] = c;
          bgMask[y * HEARTH_WIDTH + x] = 1;
        }
      }
    }
  }

  if (regs.vctl & VCTL_SPRITES) {
    for (let i = SPRITE_COUNT - 1; i >= 0; i--) {
      const base = VRAM_SPRITES + i * 4;
      const attr = vram[base + 3]!;
      if (!(attr & SPR_ENABLE)) continue;
      const left = vram[base]! - SPRITE_OFFSET;
      const top = vram[base + 1]! - SPRITE_OFFSET;
      const pattern = vram[base + 2]!;
      for (let py = 0; py < 8; py++) {
        const y = top + py;
        if (y < 0 || y >= HEARTH_HEIGHT) continue;
        for (let px = 0; px < 8; px++) {
          const x = left + px;
          if (x < 0 || x >= HEARTH_WIDTH) continue;
          const c = patternPixel(vram, pattern, attr & SPR_FLIP_X ? 7 - px : px, attr & SPR_FLIP_Y ? 7 - py : py);
          if (c === 0) continue;
          if (attr & SPR_BEHIND && bgMask[y * HEARTH_WIDTH + x]) continue;
          out[y * HEARTH_WIDTH + x] = c;
        }
      }
    }
  }
  return out;
}

/** Decode palette entry `index` (stored as little-endian $0RGB) to 8-bit RGB. */
export function paletteColour(vram: Uint8Array, index: number): [number, number, number] {
  const lo = vram[VRAM_PALETTE + index * 2]!;
  const hi = vram[VRAM_PALETTE + index * 2 + 1]!;
  return [(hi & 15) * 17, (lo >> 4) * 17, (lo & 15) * 17];
}

export function renderHearthRGBA(vram: Uint8Array, regs: HearthVideoRegs): Uint8Array {
  const indexed = renderHearthIndexed(vram, regs);
  const palette: [number, number, number][] = [];
  for (let i = 0; i < 16; i++) palette.push(paletteColour(vram, i));
  const out = new Uint8Array(indexed.length * 4);
  for (let i = 0; i < indexed.length; i++) {
    const c = palette[indexed[i]!]!;
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = 0xff;
  }
  return out;
}
