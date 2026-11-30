import type { DeviceKind } from '../core/device';
import { NotImplementedError } from '../core/errors';
import type { ArenaConfig, ArenaSim } from '../game/sim';
import type { EntityView } from '../game/types';
import type { ChannelEndpoint } from './lossy';

export interface ArenaServerOptions {
  config: ArenaConfig;
  /**
   * Ticks without a valid datagram after which a seat counts as
   * disconnected. Default 90.
   */
  timeoutTicks?: number;
}

export const DEFAULT_TIMEOUT_TICKS = 90;

export interface SeatStats {
  playerId: number;
  kind: DeviceKind;
  connected: boolean;
  /** Tick at which the last valid datagram from this seat arrived, or -1. */
  lastHeardTick: number;
  datagramsSent: number;
  bytesSent: number;
  /** Datagrams sent again because they were not acknowledged in time. */
  retransmissions: number;
  /** Sessions seen from this seat (1 after the first contact, +1 per power cycle). */
  sessions: number;
}

/**
 * NOT IMPLEMENTED. The authoritative arena server for up to 100 consoles
 * on unreliable links.
 *
 * It owns an `ArenaSim` built from `options.config` (use a `GridIndex` so
 * proximity tests stay cheap) and, per attached seat, the server half of
 * a reliable transport whose other half is `DeviceLink`.
 *
 * `tick()` must, in this order:
 *  1. Drain every attached endpoint. Record the newest input byte of each
 *     seat, process acknowledgements, detect new sessions.
 *  2. Advance the simulation one tick. A seat that is not attached, or is
 *     disconnected, plays input 0.
 *  3. For every attached seat: work out its visible set and slot table
 *     (`InterestManager`), encode what changed (`DeltaEncoder`) and send
 *     it, together with any retransmissions.
 *
 * Fixed requirements:
 *  - Byte budget. All datagrams sent to one seat within one tick,
 *    headers and retransmissions included, total at most
 *    `VIEW_PROFILES[kind].downBytesPerTick` bytes. No datagram exceeds
 *    the endpoint's `mtu`.
 *  - Convergence. Once the world stops changing, every connected console
 *    ends up with its entity table equal to its visible set and its self
 *    block equal to `sim.selfState(playerId)`, whatever was lost,
 *    duplicated or reordered on the way.
 *  - Reconnection. A seat is connected while valid datagrams keep
 *    arriving; after `timeoutTicks` of silence it is disconnected and
 *    plays input 0. When datagrams arrive again it is connected again and
 *    must converge. A new session on a seat (console power cycle) means
 *    the console knows nothing: resynchronise it from CLR.
 *  - Determinism. No wall-clock time and no unseeded randomness may
 *    influence anything that is sent or simulated: the same config,
 *    attachments and datagram arrivals give the same `stateHash()`.
 *  - Speed. A 100-console tick must average under 4 ms and never exceed 60 ms.
 */
export class ArenaServer {
  constructor(readonly options: ArenaServerOptions) {
    throw new NotImplementedError('ArenaServer');
  }

  /** The simulation, for inspection. Callers must not mutate it. */
  get sim(): ArenaSim {
    throw new NotImplementedError('ArenaServer.sim');
  }

  /**
   * Bind a seat to a console type and the server end of its channel.
   * Attaching an already attached seat replaces the endpoint and starts
   * from a blank transport state.
   */
  attach(_playerId: number, _kind: DeviceKind, _endpoint: ChannelEndpoint): void {
    throw new NotImplementedError('ArenaServer.attach');
  }

  /** Advance the match by one tick (see the class comment for the order). */
  tick(): void {
    throw new NotImplementedError('ArenaServer.tick');
  }

  /**
   * The visible set of a seat as of the last tick, sorted by id: exactly
   * the entities its slot table holds (see `InterestManager`).
   */
  visibleSet(_playerId: number): EntityView[] {
    throw new NotImplementedError('ArenaServer.visibleSet');
  }

  isConnected(_playerId: number): boolean {
    throw new NotImplementedError('ArenaServer.isConnected');
  }

  seatStats(_playerId: number): SeatStats {
    throw new NotImplementedError('ArenaServer.seatStats');
  }

  /** `sim.hash()`: the digest of the complete simulation state. */
  stateHash(): string {
    throw new NotImplementedError('ArenaServer.stateHash');
  }
}
