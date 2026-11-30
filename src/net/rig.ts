import type { Device, DeviceKind } from '../core/device';
import { BotScript, createBots } from '../game/bots';
import { createDevice } from '../game/factory';
import { matchConfig, type ArenaConfig } from '../game/sim';
import { DeviceLink } from './devicelink';
import { LossyChannel, type NetworkProfile } from './lossy';
import { ArenaServer } from './server';

/** Something done to one seat's link at the start of a tick. */
export interface LinkEvent {
  tick: number;
  /** Seat index, 0-based (seat i is player id i + 1). */
  seat: number;
  /**
   * cut: the channel blacks out. restore: it carries traffic again.
   * powercycle: the console is reset (blank RAM) and gets a new DeviceLink.
   */
  action: 'cut' | 'restore' | 'powercycle';
}

export interface RigOptions {
  seed: number;
  /** Console type of each seat. */
  devices: readonly DeviceKind[];
  network: NetworkProfile;
  /** Assembled arena client ROM for each console type. */
  roms: Record<DeviceKind, Uint8Array>;
  /** Ticks during which the bots press buttons; afterwards every pad is 0. */
  activeTicks: number;
  /** Defaults to `matchConfig(devices.length, seed)`. */
  config?: ArenaConfig;
  events?: readonly LinkEvent[];
  timeoutTicks?: number;
}

/**
 * Assign consoles to seats so that `motes` Motes are spread evenly among
 * `players` seats; the rest are Hearths.
 */
export function spreadDevices(players: number, motes: number): DeviceKind[] {
  if (!Number.isInteger(players) || players < 1) throw new RangeError('players must be a positive integer');
  if (!Number.isInteger(motes) || motes < 0 || motes > players) throw new RangeError('motes must be between 0 and players');
  return Array.from({ length: players }, (_, i) =>
    Math.floor(((i + 1) * motes) / players) > Math.floor((i * motes) / players) ? 'mote' : 'hearth',
  );
}

/** Seed of the channel serving a seat. */
export function channelSeed(matchSeed: number, seat: number): number {
  return (Math.imul(matchSeed, 1000003) + Math.imul(seat + 1, 7919)) >>> 0;
}

/**
 * The match test bench: N consoles, N lossy channels, N device links, N
 * scripted bots and one arena server, wired together and stepped in a
 * fixed order. Channel endpoint `a` is the server side, `b` the console
 * side.
 *
 * This is plain wiring and ships complete, but it cannot be constructed
 * until `ArenaServer` and `DeviceLink` exist. The
 * match runner and the browser wall both drive matches through it, so
 * the tick order below is part of the contract:
 *
 *   1. apply this tick's link events
 *   2. set every pad (bot script while active, 0 afterwards)
 *   3. pump every device link, in seat order
 *   4. run every console for one frame
 *   5. server.tick()
 *   6. step every channel
 */
export class MatchRig {
  readonly config: ArenaConfig;
  readonly server: ArenaServer;
  readonly devices: Device[];
  readonly channels: LossyChannel[];
  readonly links: DeviceLink[];
  readonly bots: BotScript[];
  /** Ticks completed. */
  tick = 0;
  /** Wall-clock duration of each `server.tick()` call, in milliseconds. */
  readonly serverTickMs: number[] = [];

  constructor(readonly options: RigOptions) {
    const seats = options.devices.length;
    this.config = options.config ?? matchConfig(seats, options.seed);
    if (this.config.players !== seats) throw new RangeError('one console per player seat is required');
    this.server = new ArenaServer({ config: this.config, timeoutTicks: options.timeoutTicks });
    this.devices = options.devices.map((kind) => createDevice(kind, options.roms[kind]));
    this.channels = options.devices.map((_, seat) => new LossyChannel(channelSeed(options.seed, seat), options.network));
    this.links = this.devices.map((device, seat) => new DeviceLink(device, this.channels[seat]!.b));
    this.bots = createBots(options.seed, seats);
    options.devices.forEach((kind, seat) => this.server.attach(seat + 1, kind, this.channels[seat]!.a));
  }

  private apply(event: LinkEvent): void {
    const channel = this.channels[event.seat];
    if (!channel) throw new RangeError(`link event for unknown seat ${event.seat}`);
    if (event.action === 'cut') channel.setBlackout(true);
    else if (event.action === 'restore') channel.setBlackout(false);
    else {
      const device = this.devices[event.seat]!;
      device.reset();
      this.links[event.seat] = new DeviceLink(device, channel.b);
    }
  }

  /** Advance the whole match by one tick. */
  step(): void {
    const { options } = this;
    for (const event of options.events ?? []) {
      if (event.tick === this.tick) this.apply(event);
    }
    const active = this.tick < options.activeTicks;
    for (let seat = 0; seat < this.devices.length; seat++) {
      this.devices[seat]!.setPad(active ? this.bots[seat]!.next() : 0);
    }
    for (const link of this.links) link.pump();
    for (const device of this.devices) device.runFrame();
    const started = performance.now();
    this.server.tick();
    this.serverTickMs.push(performance.now() - started);
    for (const channel of this.channels) channel.step();
    this.tick++;
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }
}
