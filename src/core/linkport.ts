import type { ByteReader, ByteWriter } from './binary';

export interface LinkConfig {
  /** Receive FIFO size in bytes (host -> console). */
  rxCapacity: number;
  /** Bytes the wire can carry into the console per video frame. */
  rxPerFrame: number;
  /** Transmit FIFO size in bytes (console -> host). */
  txCapacity: number;
  /** Bytes the console may queue for transmission per video frame. */
  txPerFrame: number;
}

export const LINK_STATUS_RX = 0x01;
export const LINK_STATUS_TX = 0x02;
export const LINK_STATUS_OVERRUN = 0x04;

/**
 * Byte-oriented serial link port. The console sees a data register, a
 * status register and a count register; the outside world ("host") pushes
 * bytes in and drains bytes out between frames.
 *
 * The port is deliberately unforgiving: bytes pushed beyond the receive
 * FIFO or beyond the per-frame wire speed are lost and latch the overrun
 * flag. Hosts are expected to ask `hostFree()` first.
 */
export class LinkPort {
  private readonly rx: Uint8Array;
  private rxHead = 0;
  private rxLen = 0;
  private readonly tx: Uint8Array;
  private txLen = 0;
  private rxThisFrame = 0;
  private txThisFrame = 0;
  private overrun = false;

  /** Lifetime count of host bytes lost to overrun. */
  overruns = 0;
  /** Lifetime count of console bytes lost because the transmitter was busy. */
  txDropped = 0;
  /** Lifetime count of bytes accepted from the host. */
  rxTotal = 0;
  /** Lifetime count of bytes queued by the console. */
  txTotal = 0;
  /** Called when host bytes arrive (used to raise the link interrupt). */
  onReceive: (() => void) | null = null;

  constructor(readonly config: LinkConfig) {
    this.rx = new Uint8Array(config.rxCapacity);
    this.tx = new Uint8Array(config.txCapacity);
  }

  reset(): void {
    this.rxHead = 0;
    this.rxLen = 0;
    this.txLen = 0;
    this.rxThisFrame = 0;
    this.txThisFrame = 0;
    this.overrun = false;
    this.overruns = 0;
    this.txDropped = 0;
    this.rxTotal = 0;
    this.txTotal = 0;
  }

  // ---- console side -------------------------------------------------

  /** Data register read: pops the oldest received byte, 0 when empty. */
  readData(): number {
    if (this.rxLen === 0) return 0;
    const v = this.rx[this.rxHead]!;
    this.rxHead = (this.rxHead + 1) % this.rx.length;
    this.rxLen--;
    return v;
  }

  /** Data register write: queues a byte for the host. */
  writeData(v: number): void {
    if (this.txLen >= this.tx.length || this.txThisFrame >= this.config.txPerFrame) {
      this.txDropped++;
      return;
    }
    this.tx[this.txLen++] = v & 0xff;
    this.txThisFrame++;
    this.txTotal++;
  }

  readStatus(): number {
    let s = 0;
    if (this.rxLen > 0) s |= LINK_STATUS_RX;
    if (this.txLen < this.tx.length && this.txThisFrame < this.config.txPerFrame) s |= LINK_STATUS_TX;
    if (this.overrun) s |= LINK_STATUS_OVERRUN;
    return s;
  }

  /** Any write to the status register acknowledges the overrun flag. */
  writeStatus(): void {
    this.overrun = false;
  }

  /** Count register: bytes waiting in the receive FIFO, saturating at 255. */
  readCount(): number {
    return Math.min(this.rxLen, 255);
  }

  /** Exact receive FIFO fill, for hosts and tests. */
  get rxPending(): number {
    return this.rxLen;
  }

  // ---- host side ----------------------------------------------------

  /** How many bytes the host can push right now without losing any. */
  hostFree(): number {
    const space = this.rx.length - this.rxLen;
    const wire = this.config.rxPerFrame - this.rxThisFrame;
    return Math.max(0, Math.min(space, wire));
  }

  /**
   * Push bytes toward the console. Returns the number accepted; the rest
   * are dropped and latch the overrun flag.
   */
  hostWrite(data: ArrayLike<number>): number {
    const accept = Math.min(this.hostFree(), data.length);
    for (let i = 0; i < accept; i++) {
      this.rx[(this.rxHead + this.rxLen) % this.rx.length] = data[i]! & 0xff;
      this.rxLen++;
    }
    this.rxThisFrame += accept;
    this.rxTotal += accept;
    if (accept < data.length) {
      this.overrun = true;
      this.overruns += data.length - accept;
    }
    if (accept > 0 && this.onReceive) this.onReceive();
    return accept;
  }

  /** Drain everything the console has transmitted so far. */
  hostRead(): Uint8Array {
    const out = this.tx.slice(0, this.txLen);
    this.txLen = 0;
    return out;
  }

  /** Called by the machine when a video frame ends: the wire budget renews. */
  endFrame(): void {
    this.rxThisFrame = 0;
    this.txThisFrame = 0;
  }

  // ---- save states --------------------------------------------------

  save(w: ByteWriter): void {
    const pending = new Uint8Array(this.rxLen);
    for (let i = 0; i < this.rxLen; i++) pending[i] = this.rx[(this.rxHead + i) % this.rx.length]!;
    w.block(pending).block(this.tx.subarray(0, this.txLen));
    w.u16(this.rxThisFrame).u16(this.txThisFrame).bool(this.overrun);
    w.u32(this.overruns).u32(this.txDropped).u32(this.rxTotal).u32(this.txTotal);
  }

  load(r: ByteReader): void {
    const pending = r.block();
    this.rxHead = 0;
    this.rxLen = pending.length;
    this.rx.set(pending);
    const out = r.block();
    this.txLen = out.length;
    this.tx.set(out);
    this.rxThisFrame = r.u16();
    this.txThisFrame = r.u16();
    this.overrun = r.bool();
    this.overruns = r.u32();
    this.txDropped = r.u32();
    this.rxTotal = r.u32();
    this.txTotal = r.u32();
  }
}
