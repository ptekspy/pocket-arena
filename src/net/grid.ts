import { NotImplementedError } from '../core/errors';
import type { SpatialIndex } from '../game/spatial';

/**
 * NOT IMPLEMENTED. A uniform-grid spatial index.
 *
 * Contract (in addition to everything `SpatialIndex` documents):
 *  - Covers the rectangle [0, width) x [0, height) with square cells of
 *    `cellSize` units. Points outside that rectangle must still be stored
 *    and found (treat them as belonging to the nearest edge cell).
 *  - `queryRect` may be given bounds that extend beyond the arena.
 *  - `queryRect` must return exactly what `BruteForceIndex` returns for
 *    the same contents, in ascending id order.
 *  - Cost of a query must scale with the number of points near the query
 *    rectangle, not with the total number stored. On a large
 *    point set it must be at least 8x faster than `BruteForceIndex`.
 *  - `insert` of an id already present moves it; `remove` of an absent id
 *    is a no-op.
 */
export class GridIndex implements SpatialIndex {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly cellSize = 32,
  ) {
    throw new NotImplementedError('GridIndex');
  }

  get size(): number {
    throw new NotImplementedError('GridIndex.size');
  }

  clear(): void {
    throw new NotImplementedError('GridIndex.clear');
  }

  insert(_id: number, _x: number, _y: number): void {
    throw new NotImplementedError('GridIndex.insert');
  }

  remove(_id: number): void {
    throw new NotImplementedError('GridIndex.remove');
  }

  queryRect(_x0: number, _y0: number, _x1: number, _y1: number, _out: number[]): number[] {
    throw new NotImplementedError('GridIndex.queryRect');
  }
}
