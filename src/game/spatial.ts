/**
 * A set of points keyed by small integer ids, queried by rectangle.
 * The arena simulation runs every proximity test through this interface,
 * so the lookup strategy can be swapped without touching game rules.
 *
 * Contract every implementation must meet:
 *  - ids are unique; `insert` of an existing id moves it.
 *  - `queryRect` bounds are inclusive on all four sides.
 *  - `queryRect` clears `out`, fills it with the matching ids in ascending
 *    order and returns it. The order matters: the simulation resolves
 *    conflicts by lowest id, and determinism depends on it.
 */
export interface SpatialIndex {
  readonly size: number;
  clear(): void;
  insert(id: number, x: number, y: number): void;
  remove(id: number): void;
  queryRect(x0: number, y0: number, x1: number, y1: number, out: number[]): number[];
}

/** Checks every point on every query. Simple, and the correctness oracle. */
export class BruteForceIndex implements SpatialIndex {
  private readonly points = new Map<number, { x: number; y: number }>();

  get size(): number {
    return this.points.size;
  }

  clear(): void {
    this.points.clear();
  }

  insert(id: number, x: number, y: number): void {
    this.points.set(id, { x, y });
  }

  remove(id: number): void {
    this.points.delete(id);
  }

  queryRect(x0: number, y0: number, x1: number, y1: number, out: number[]): number[] {
    out.length = 0;
    for (const [id, p] of this.points) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) out.push(id);
    }
    return out.sort((a, b) => a - b);
  }
}
