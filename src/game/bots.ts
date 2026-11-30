import { Rng } from '../core/rng';
import { IN_DOWN, IN_FIRE, IN_LEFT, IN_RIGHT, IN_TAG, IN_UP } from './types';

const HEADINGS = [
  IN_UP,
  IN_DOWN,
  IN_LEFT,
  IN_RIGHT,
  IN_UP | IN_LEFT,
  IN_UP | IN_RIGHT,
  IN_DOWN | IN_LEFT,
  IN_DOWN | IN_RIGHT,
];

export interface BotStyle {
  /** Chance per phase of standing still instead of walking. */
  idle: number;
  /** Chance per tick of holding the fire button. */
  fire: number;
  /** Chance per tick of holding the tag button. */
  tag: number;
  /** Shortest and longest phase, in ticks. */
  minPhase: number;
  maxPhase: number;
}

export const DEFAULT_BOT_STYLE: BotStyle = { idle: 0.2, fire: 0.18, tag: 0.12, minPhase: 4, maxPhase: 28 };

/**
 * A scripted player: a seeded stream of button bytes, one per tick. The
 * script never looks at the game, so the same (seed, seat) always presses
 * the same buttons on the same ticks.
 */
export class BotScript {
  readonly name: string;
  private readonly rng: Rng;
  private heading = 0;
  private left = 0;

  constructor(
    seed: number,
    readonly seat: number,
    private readonly style: BotStyle = DEFAULT_BOT_STYLE,
  ) {
    this.rng = new Rng(seed).fork(seat);
    this.name = `Bot-${String(seat + 1).padStart(2, '0')}`;
  }

  /** Buttons held on the next tick. */
  next(): number {
    const { rng, style } = this;
    if (this.left === 0) {
      this.heading = rng.chance(style.idle) ? 0 : HEADINGS[rng.int(HEADINGS.length)]!;
      this.left = rng.range(style.minPhase, style.maxPhase);
    }
    this.left--;
    let buttons = this.heading;
    if (rng.chance(style.fire)) buttons |= IN_FIRE;
    if (rng.chance(style.tag)) buttons |= IN_TAG;
    return buttons;
  }

  /** The first `ticks` button bytes of a fresh script with these parameters. */
  static record(seed: number, seat: number, ticks: number, style?: BotStyle): Uint8Array {
    const bot = new BotScript(seed, seat, style);
    return Uint8Array.from({ length: ticks }, () => bot.next());
  }
}

/** One script per seat. */
export function createBots(seed: number, seats: number, style?: BotStyle): BotScript[] {
  return Array.from({ length: seats }, (_, seat) => new BotScript(seed, seat, style));
}
