export interface TermOptions {
  /** Emit 24-bit colour escapes. Without it, pixels are thresholded. */
  color?: boolean;
  /** Luminance (0-255) above which a pixel counts as lit in mono mode. */
  threshold?: number;
}

function luminance(rgba: Uint8Array, i: number): number {
  return (rgba[i]! * 299 + rgba[i + 1]! * 587 + rgba[i + 2]! * 114) / 1000;
}

/**
 * Render an RGBA image with half-block characters: each text cell shows
 * two vertically stacked pixels.
 */
export function renderHalfBlocks(rgba: Uint8Array, width: number, height: number, options: TermOptions = {}): string {
  const threshold = options.threshold ?? 96;
  const lines: string[] = [];
  for (let y = 0; y < height; y += 2) {
    let line = '';
    for (let x = 0; x < width; x++) {
      const top = (y * width + x) * 4;
      const bottom = y + 1 < height ? ((y + 1) * width + x) * 4 : -1;
      if (options.color) {
        const fg = `38;2;${rgba[top]!};${rgba[top + 1]!};${rgba[top + 2]!}`;
        const bg = bottom >= 0 ? `48;2;${rgba[bottom]!};${rgba[bottom + 1]!};${rgba[bottom + 2]!}` : '49';
        line += `\x1b[${fg};${bg}m▀`;
      } else {
        const t = luminance(rgba, top) > threshold;
        const b = bottom >= 0 && luminance(rgba, bottom) > threshold;
        line += t ? (b ? '█' : '▀') : b ? '▄' : ' ';
      }
    }
    lines.push(options.color ? line + '\x1b[0m' : line.replace(/ +$/, ''));
  }
  return lines.join('\n');
}
