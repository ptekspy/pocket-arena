import { Rng } from '../core/rng';

/** How one direction of a link misbehaves. Times are in ticks. */
export interface NetworkProfile {
  /** Fixed delay added to every datagram. */
  latency: number;
  /** Extra random delay, uniform in 0..jitter. */
  jitter: number;
  /** Probability a datagram is lost. */
  loss: number;
  /** Probability a datagram is delivered twice. */
  duplicate: number;
  /** Probability a datagram is held back and overtaken by later ones. */
  reorder: number;
}

export const NETWORK_PROFILES = {
  perfect: { latency: 0, jitter: 0, loss: 0, duplicate: 0, reorder: 0 },
  lan: { latency: 1, jitter: 0, loss: 0.002, duplicate: 0, reorder: 0 },
  wifi: { latency: 2, jitter: 2, loss: 0.03, duplicate: 0.01, reorder: 0.02 },
  cellular: { latency: 4, jitter: 4, loss: 0.08, duplicate: 0.02, reorder: 0.05 },
  awful: { latency: 6, jitter: 8, loss: 0.2, duplicate: 0.05, reorder: 0.1 },
} as const satisfies Record<string, NetworkProfile>;

export type NetworkProfileName = keyof typeof NETWORK_PROFILES;

export function networkProfile(name: string): NetworkProfile {
  const p = (NETWORK_PROFILES as Record<string, NetworkProfile>)[name];
  if (!p) throw new Error(`unknown network profile "${name}" (${Object.keys(NETWORK_PROFILES).join(', ')})`);
  return p;
}

export const DEFAULT_MTU = 256;
/** A reordered datagram is held back by 1..REORDER_SPAN extra ticks. */
export const REORDER_SPAN = 4;

export interface DirectionStats {
  /** Datagrams handed to `send`. */
  sent: number;
  bytesSent: number;
  /** Datagrams handed out by `receive` (duplicates included). */
  delivered: number;
  dropped: number;
  duplicated: number;
  reordered: number;
  /** Bytes sent during the current tick. */
  bytesThisTick: number;
  /** Largest number of bytes sent within any single tick. */
  maxBytesPerTick: number;
}

/** One end of a channel: an unreliable datagram socket. */
export interface ChannelEndpoint {
  /** Largest datagram `send` accepts, in bytes. */
  readonly mtu: number;
  /** Queue a datagram for the other end. It may never arrive. */
  send(data: Uint8Array): void;
  /** Take every datagram that has arrived, in arrival order. */
  receive(): Uint8Array[];
}

interface InFlight {
  due: number;
  order: number;
  data: Uint8Array;
}

class Direction implements ChannelEndpoint {
  readonly stats: DirectionStats = {
    sent: 0,
    bytesSent: 0,
    delivered: 0,
    dropped: 0,
    duplicated: 0,
    reordered: 0,
    bytesThisTick: 0,
    maxBytesPerTick: 0,
  };
  private queue: InFlight[] = [];
  private lastDue = 0;
  private order = 0;
  /** The opposite direction: `receive` on this endpoint reads from it. */
  incoming!: Direction;

  constructor(
    private readonly channel: LossyChannel,
    private readonly profile: NetworkProfile,
    private readonly rng: Rng,
    readonly mtu: number,
  ) {}

  send(data: Uint8Array): void {
    if (data.length === 0 || data.length > this.mtu) {
      throw new RangeError(`datagram of ${data.length} bytes (allowed 1..${this.mtu})`);
    }
    const { stats, profile, rng } = this;
    stats.sent++;
    stats.bytesSent += data.length;
    stats.bytesThisTick += data.length;
    stats.maxBytesPerTick = Math.max(stats.maxBytesPerTick, stats.bytesThisTick);
    // The random draws happen in a fixed order so that a blackout does not
    // shift the fate of later datagrams.
    const lost = rng.chance(profile.loss);
    const jitter = profile.jitter > 0 ? rng.int(profile.jitter + 1) : 0;
    const reordered = rng.chance(profile.reorder);
    const hold = 1 + rng.int(REORDER_SPAN);
    const duplicated = rng.chance(profile.duplicate);
    const dupDelay = rng.int(3);
    if (lost || this.channel.blackout) {
      stats.dropped++;
      return;
    }
    let due = this.channel.now + profile.latency + jitter;
    if (reordered) {
      due += hold;
      stats.reordered++;
    } else {
      due = Math.max(due, this.lastDue);
      this.lastDue = due;
    }
    const copy = data.slice();
    this.queue.push({ due, order: this.order++, data: copy });
    if (duplicated) {
      stats.duplicated++;
      this.queue.push({ due: due + dupDelay, order: this.order++, data: copy.slice() });
    }
  }

  receive(): Uint8Array[] {
    return this.incoming.deliver();
  }

  private deliver(): Uint8Array[] {
    const now = this.channel.now;
    const ready = this.queue.filter((p) => p.due <= now).sort((x, y) => x.due - y.due || x.order - y.order);
    if (ready.length === 0) return [];
    this.queue = this.queue.filter((p) => p.due > now);
    this.stats.delivered += ready.length;
    return ready.map((p) => p.data);
  }

  endTick(): void {
    this.stats.bytesThisTick = 0;
  }

  /** Discard everything in flight (used when a blackout starts). */
  flush(): void {
    this.stats.dropped += this.queue.length;
    this.queue = [];
  }

  get inFlight(): number {
    return this.queue.length;
  }
}

export interface ChannelOptions {
  /** Profile for b -> a traffic when it differs from a -> b. */
  reverse?: NetworkProfile;
  mtu?: number;
}

/**
 * A seeded simulation of an unreliable datagram link between two
 * endpoints, `a` and `b`. Time only moves when `step()` is called, once
 * per tick. A datagram sent at time t arrives when the clock reaches
 * t + latency + jitter, so on a zero-latency link the receiver sees it
 * as soon as it next calls `receive()`.
 *
 * The same seed, profile and sequence of calls always produce the same
 * losses, delays, duplicates and reorderings.
 */
export class LossyChannel {
  now = 0;
  blackout = false;
  private readonly ab: Direction;
  private readonly ba: Direction;

  constructor(seed: number, profile: NetworkProfile, options: ChannelOptions = {}) {
    const rng = new Rng(seed);
    const mtu = options.mtu ?? DEFAULT_MTU;
    this.ab = new Direction(this, profile, rng.fork(1), mtu);
    this.ba = new Direction(this, options.reverse ?? profile, rng.fork(2), mtu);
    this.ab.incoming = this.ba;
    this.ba.incoming = this.ab;
  }

  /** Endpoint whose `send` travels a -> b. */
  get a(): ChannelEndpoint {
    return this.ab;
  }

  /** Endpoint whose `send` travels b -> a. */
  get b(): ChannelEndpoint {
    return this.ba;
  }

  /** Advance the clock by one tick. */
  step(): void {
    this.now++;
    this.ab.endTick();
    this.ba.endTick();
  }

  /**
   * Cut or restore the link. While cut, every datagram sent is dropped;
   * datagrams already in flight when the cut starts are dropped too.
   */
  setBlackout(on: boolean): void {
    if (on && !this.blackout) {
      this.ab.flush();
      this.ba.flush();
    }
    this.blackout = on;
  }

  get stats(): { aToB: Readonly<DirectionStats>; bToA: Readonly<DirectionStats> } {
    return { aToB: this.ab.stats, bToA: this.ba.stats };
  }

  /** Datagrams currently in flight in both directions. */
  get inFlight(): number {
    return this.ab.inFlight + this.ba.inFlight;
  }
}
