import type { Device } from '../core/device';
import { NotImplementedError } from '../core/errors';
import type { ChannelEndpoint } from './lossy';

export interface DeviceLinkStats {
  /** Datagrams and bytes sent toward the server. */
  datagramsSent: number;
  bytesSent: number;
  /** Datagrams received from the server, duplicates included. */
  datagramsReceived: number;
  /** Link-protocol bytes handed to the console's link port. */
  bytesDelivered: number;
}

/**
 * NOT IMPLEMENTED. The console-side end of the arena transport: the
 * "modem" plugged into a console's link port. It speaks datagrams to an
 * `ArenaServer` through an unreliable `ChannelEndpoint` on one side and
 * the fixed byte-stream protocol to the client ROM on the other.
 *
 * The datagram format is yours to design; the server and this class are
 * the only two parties that read it. What is fixed:
 *
 *  - Uplink. The ROM writes one input byte per frame to its link port.
 *    `pump()` drains them with `device.link.hostRead()` and must get the
 *    most recent one to the server despite loss, duplication and
 *    reordering. A stale input must never replace a newer one.
 *  - Downlink. The server's link-protocol bytes must reach
 *    `device.link.hostWrite()` complete, in order and exactly once.
 *  - The link port loses bytes when overfilled. Never write more than
 *    `device.link.hostFree()` bytes; hold the rest for the next `pump()`.
 *    `device.link.overruns` must stay 0.
 *  - Everything sent on the endpoint within one tick, acknowledgements
 *    and retransmissions included, must total at most
 *    `VIEW_PROFILES[device.kind].upBytesPerTick` bytes.
 *  - Constructing a new DeviceLink starts a new session. It is used after
 *    a console power cycle (its RAM is blank again); the server must
 *    notice and bring the console up to date from scratch. Datagrams of
 *    an older session that are still in flight must be ignored.
 *  - A link that hears nothing (blackout) keeps trying; when datagrams
 *    flow again the console must converge without outside help.
 */
export class DeviceLink {
  constructor(
    readonly device: Device,
    readonly endpoint: ChannelEndpoint,
  ) {
    throw new NotImplementedError('DeviceLink');
  }

  /**
   * Run once per tick, before the console's frame: take datagrams from
   * the endpoint, feed the link port, collect the console's input and
   * send whatever must go to the server.
   */
  pump(): void {
    throw new NotImplementedError('DeviceLink.pump');
  }

  get stats(): Readonly<DeviceLinkStats> {
    throw new NotImplementedError('DeviceLink.stats');
  }
}
