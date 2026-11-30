import { NotImplementedError } from '../core/errors';
import type { EntityView, SelfState } from '../game/types';
import type { ViewProfile } from '../game/view';

/**
 * NOT IMPLEMENTED. Turns "what this console should hold" into the
 * shortest stream of link-protocol packets (src/game/protocol.ts), a
 * limited number of bytes at a time.
 *
 * The encoder keeps a mirror of the console: the self block and slot
 * table the console will hold once every byte emitted so far has been
 * applied in order (the semantics are those of `ClientModel`). Each
 * `encode` call compares the mirror with the target and emits packets
 * that move the mirror toward it.
 *
 * Rules:
 *  - Output is a whole number of packets and never longer than `budget`.
 *    If nothing fits, the result is empty.
 *  - A new encoder, or one that was `reset()`, knows nothing about the
 *    console: its first packet is CLR, and the self block is sent in full
 *    (SELF) before anything else.
 *  - Use the smallest packet that does the job:
 *      self position changed by -128..127 on each axis, rest equal -> SMOV
 *      self hp / score / aux changed, position equal               -> SSTAT
 *      slot holds the same id and kind, aux equal, position
 *        changed by -128..127 on each axis                         -> MOV
 *      slot holds the same id and kind, only aux changed            -> AUX
 *      slot emptied                                                 -> DEL
 *      anything else                                                -> SELF / SET
 *  - When the budget cannot cover everything, spend it in this order:
 *      1. CLR after a reset
 *      2. the self block
 *      3. DEL for emptied slots, lowest slot first
 *      4. changed occupied slots, nearest to the target self position
 *         first (`viewDistance`), ties by lower slot
 *    The order is strict: stop at the first packet that does not fit,
 *    even if a later, smaller one would. What is left stays pending and
 *    is reconsidered, against the then-current target, on the next call.
 *  - A slot whose position and aux both changed (same id and kind, small
 *    move) is updated with MOV followed by AUX, emitted together or not
 *    at all.
 *  - Calling `encode` repeatedly with an unchanged target and a budget of
 *    at least 9 bytes must reach `synced` in a finite number of calls.
 */
export class DeltaEncoder {
  constructor(readonly profile: ViewProfile) {
    throw new NotImplementedError('DeltaEncoder');
  }

  /**
   * Emit up to `budget` bytes moving the console toward `self` and
   * `slots` (an array of `profile.slots` entries as produced by
   * `InterestManager.update`).
   */
  encode(_self: SelfState, _slots: ReadonlyArray<EntityView | null>, _budget: number): Uint8Array {
    throw new NotImplementedError('DeltaEncoder.encode');
  }

  /** True when the mirror equals the target of the most recent `encode`. */
  get synced(): boolean {
    throw new NotImplementedError('DeltaEncoder.synced');
  }

  /** Forget the mirror, as after a console power cycle. */
  reset(): void {
    throw new NotImplementedError('DeltaEncoder.reset');
  }
}
