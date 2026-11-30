import { NotImplementedError } from '../core/errors';
import type { EntityView } from '../game/types';
import type { ViewProfile } from '../game/view';

/**
 * NOT IMPLEMENTED. Decides, for one console, which entities it should
 * know about and which entity-table slot each one lives in.
 *
 * The visible set of a console whose player `selfId` stands at (cx, cy):
 *  1. Start from every entity present in the world except the player's
 *     own (the console learns about itself through its self block).
 *  2. Keep those for which `inView(profile, cx, cy, e)` holds.
 *  3. If more than `profile.slots` remain, keep the `profile.slots`
 *     entities with the smallest `viewDistance(cx, cy, e)`, breaking ties
 *     by lower id.
 *
 * Slot assignment, given the table produced by the previous `update`:
 *  4. An entity that was in the table and is still in the visible set
 *     keeps its slot (its x, y and aux are refreshed).
 *  5. Slots of entities that left the visible set become free.
 *  6. Entities new to the visible set are placed, in ascending id order,
 *     into the lowest-numbered free slots.
 *
 * One instance serves one console and remembers its table between calls.
 */
export class InterestManager {
  constructor(readonly profile: ViewProfile) {
    throw new NotImplementedError('InterestManager');
  }

  /**
   * Recompute the table. `candidates` must contain at least every entity
   * in view; it may also contain the player itself and entities out of
   * view (a coarse spatial query is fine), which are filtered out here.
   *
   * Returns the table: an array of `profile.slots` entries, each an
   * entity or null. The returned array stays valid until the next call.
   */
  update(_selfId: number, _cx: number, _cy: number, _candidates: Iterable<EntityView>): ReadonlyArray<EntityView | null> {
    throw new NotImplementedError('InterestManager.update');
  }

  /** The table produced by the last `update` (all null before the first). */
  get slots(): ReadonlyArray<EntityView | null> {
    throw new NotImplementedError('InterestManager.slots');
  }

  /** Forget the table, as after a console power cycle. */
  reset(): void {
    throw new NotImplementedError('InterestManager.reset');
  }
}
