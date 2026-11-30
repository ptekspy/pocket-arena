import type { LinkPort } from './linkport';

export type DeviceKind = 'mote' | 'hearth';

/** Pad bits shared by both consoles (the Hearth pads add two more). */
export const BTN_UP = 0x01;
export const BTN_DOWN = 0x02;
export const BTN_LEFT = 0x04;
export const BTN_RIGHT = 0x08;
export const BTN_A = 0x10;
export const BTN_B = 0x20;
export const BTN_C = 0x40;
export const BTN_START = 0x80;

export interface Disassembled {
  text: string;
  length: number;
}

/** What the debugger and the tools need from a machine. */
export interface Device {
  readonly kind: DeviceKind;
  readonly link: LinkPort;
  readonly screenWidth: number;
  readonly screenHeight: number;
  /** Frames completed since reset. */
  readonly frame: number;
  /** True once the CPU executed its stop instruction. */
  readonly halted: boolean;
  readonly pc: number;

  /** Power-cycle: RAM, registers and ports cleared; the ROM stays inserted. */
  reset(): void;
  /** Insert a ROM image (as produced by the assembler) and reset. */
  loadRom(image: Uint8Array): void;
  /** Run one video frame worth of CPU time. */
  runFrame(): void;
  /** Execute a single instruction; returns the cycles it took. */
  step(): number;
  /** Set the held buttons of a pad (pad 0 unless stated). */
  setPad(bits: number, pad?: number): void;
  /** Read a byte without side effects (I/O registers read as their latch). */
  peek(addr: number): number;
  /** Write a byte through the bus exactly as the CPU would. */
  poke(addr: number, value: number): void;
  /** Current screen as RGBA8888, row-major. */
  renderRGBA(): Uint8Array;
  registers(): Record<string, number>;
  disassembleAt(addr: number): Disassembled;
  saveState(): Uint8Array;
  loadState(data: Uint8Array): void;
  stateHash(): string;
}
