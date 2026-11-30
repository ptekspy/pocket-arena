import type { DeviceKind } from '../core/device';
import { NotImplementedError } from '../core/errors';
import type { ArenaConfig } from '../game/sim';
import type { NetworkProfile } from './lossy';
import type { LinkEvent } from './rig';

export interface MatchOptions {
  seed: number;
  /** Console type of each seat; seat i is player id i + 1. */
  devices: readonly DeviceKind[];
  network: NetworkProfile;
  /** Ticks during which the bots play. */
  activeTicks: number;
  /** Ticks run afterwards with every pad released. */
  settleTicks: number;
  /** Defaults to `matchConfig(devices.length, seed)`. */
  config?: ArenaConfig;
  events?: readonly LinkEvent[];
}

export interface DeviceReport {
  /** Player id (seat + 1). */
  player: number;
  kind: DeviceKind;
  /** Name of the bot script driving the seat, e.g. "Bot-07". */
  name: string;
  score: number;
  /** Server's view at the end of the match. */
  connected: boolean;
  /**
   * At the end of the match: the console's entity table (read from its
   * RAM) equals the server's visible set for it, and its self block
   * equals the server's state of its player.
   */
  converged: boolean;
  /** Bytes sent to the console: total, and the most within one tick. */
  downBytesTotal: number;
  downBytesMaxPerTick: number;
  /** Bytes sent by the console: total, and the most within one tick. */
  upBytesTotal: number;
  upBytesMaxPerTick: number;
  /** Link-port bytes lost to overrun (must be 0). */
  overruns: number;
}

export interface MatchReport {
  seed: number;
  players: number;
  /** Total ticks run (active + settle). */
  ticks: number;
  /** `ArenaServer.stateHash()` after the last tick. */
  stateHash: string;
  /** Every device converged. */
  converged: boolean;
  /** Wall-clock cost of `ArenaServer.tick()`. */
  serverTickMs: { average: number; worst: number };
  /** One entry per seat, in seat order. */
  devices: DeviceReport[];
}

/**
 * NOT IMPLEMENTED. Run a complete scripted match on a `MatchRig` and
 * report on it.
 *
 * Build the rig with the arena client ROMs (`arenaRom(kind).image`), run
 * `activeTicks + settleTicks` ticks through `MatchRig.step()` and fill in
 * the report from the rig: channel statistics (`channels[seat].stats`,
 * where a -> b is the downlink), link-port overrun counters, console RAM
 * (`readEntities`, `readSelf`) and the server.
 *
 * Two runs with equal options must produce equal reports apart from
 * `serverTickMs`.
 */
export function runMatch(_options: MatchOptions): MatchReport {
  throw new NotImplementedError('runMatch');
}

/**
 * NOT IMPLEMENTED. Render a report as plain text for a terminal: a
 * summary (seed, players, ticks, state hash, convergence, tick times)
 * followed by one line per device with every `DeviceReport` field.
 */
export function formatReport(_report: MatchReport): string {
  throw new NotImplementedError('formatReport');
}

/**
 * NOT IMPLEMENTED. The `npm run match` command line (src/tools/match.ts
 * is a thin wrapper around this function).
 *
 * Flags, all optional:
 *   --players N     seats, 1..100 (default 100)
 *   --motes M       how many of them are Motes (default 60% of players,
 *                   rounded); seats are assigned with `spreadDevices`
 *   --seed S        match seed (default 1)
 *   --network NAME  a key of NETWORK_PROFILES (default cellular)
 *   --ticks T       ticks with bot input (default 420)
 *   --settle T      ticks afterwards with pads released (default 400)
 *   --json          print the MatchReport as JSON instead of text
 *   --png DIR       write every console's final screen to
 *                   DIR/seat-NNN-<kind>.png (NNN = player id, 3 digits),
 *                   upscaled by 2
 *   --watch P       every 30 ticks, print "tick <n>" and the screen of
 *                   player P as half-block text (renderHalfBlocks)
 *
 * All output goes through `write`, one call per block of text. Returns
 * the process exit code: 0 when the match ran and converged, 1 when it
 * ran but did not converge, 2 for bad arguments (after writing a message
 * that names the offending flag).
 */
export function matchCli(_argv: readonly string[], _write: (text: string) => void): number {
  throw new NotImplementedError('matchCli');
}
