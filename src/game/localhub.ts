import type { Device } from '../core/device';
import { CLIENT_ABI } from './abi';
import { encodeDelete, encodeSelf, encodeSet } from './protocol';
import type { ArenaSim } from './sim';
import { IN_MASK, type EntityView } from './types';

interface Seat {
  device: Device;
  playerId: number;
  input: number;
  /** entity id -> table slot on this console */
  slotOf: Map<number, number>;
  freeSlots: number[];
}

/**
 * Connects exactly two consoles to an arena over a perfect, instant link.
 *
 * Every tick each console is sent its self state and a full SET for every
 * other entity in the world, whether it can see it or not. That is only
 * viable because a duel arena is tiny: the whole snapshot fits the link's
 * per-frame speed and the smallest entity table. Anything bigger needs
 * the arena server in src/net.
 */
export class LocalHub {
  private readonly seats: Seat[];

  constructor(
    readonly sim: ArenaSim,
    devices: readonly [Device, Device],
  ) {
    if (sim.config.players !== 2) throw new RangeError('LocalHub connects exactly two players');
    this.seats = devices.map((device, i) => {
      const slots = CLIENT_ABI[device.kind].slots;
      const world = sim.config.players * 2 + sim.config.pickups - 1;
      if (world > slots) throw new RangeError(`arena has more entities than a ${device.kind} table holds`);
      return {
        device,
        playerId: i + 1,
        input: 0,
        slotOf: new Map<number, number>(),
        freeSlots: Array.from({ length: slots }, (_, s) => slots - 1 - s),
      };
    });
  }

  get devices(): readonly Device[] {
    return this.seats.map((s) => s.device);
  }

  /** The last input byte received from a seat (0 or 1). */
  inputOf(seat: number): number {
    return this.seats[seat]!.input;
  }

  private snapshotFor(seat: Seat, world: EntityView[]): number[] {
    const out = encodeSelf(this.sim.selfState(seat.playerId));
    const present = new Set<number>();
    for (const e of world) {
      if (e.id === seat.playerId) continue;
      present.add(e.id);
      let slot = seat.slotOf.get(e.id);
      if (slot === undefined) {
        slot = seat.freeSlots.pop()!;
        seat.slotOf.set(e.id, slot);
      }
      out.push(...encodeSet(slot, e));
    }
    for (const [id, slot] of seat.slotOf) {
      if (present.has(id)) continue;
      out.push(...encodeDelete(slot));
      seat.slotOf.delete(id);
      seat.freeSlots.push(slot);
    }
    return out;
  }

  /**
   * One tick: collect each console's latest input byte, advance the
   * arena, send both snapshots, then run both consoles for one frame.
   */
  tick(): void {
    for (const seat of this.seats) {
      const sent = seat.device.link.hostRead();
      if (sent.length > 0) seat.input = sent[sent.length - 1]! & IN_MASK;
    }
    this.sim.step(this.seats.map((s) => s.input));
    const world = this.sim.entities();
    for (const seat of this.seats) {
      const bytes = this.snapshotFor(seat, world);
      if (bytes.length > seat.device.link.hostFree()) {
        throw new RangeError(`snapshot of ${bytes.length} bytes exceeds the ${seat.device.kind} link`);
      }
      seat.device.link.hostWrite(bytes);
    }
    for (const seat of this.seats) seat.device.runFrame();
  }

  /** Run `ticks` ticks, pressing `pads(tick, seat)` on each console first. */
  run(ticks: number, pads: (tick: number, seat: number) => number): void {
    for (let t = 0; t < ticks; t++) {
      this.seats.forEach((seat, i) => seat.device.setPad(pads(t, i)));
      this.tick();
    }
  }
}
