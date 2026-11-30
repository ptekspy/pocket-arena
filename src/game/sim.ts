import { ByteReader, ByteWriter } from '../core/binary';
import { FormatError } from '../core/errors';
import { stateHashHex } from '../core/hash';
import { Rng } from '../core/rng';
import { BruteForceIndex, type SpatialIndex } from './spatial';
import {
  AUX_DOWNED,
  AUX_STUNNED,
  DIR_DOWN,
  DIR_LEFT,
  DIR_RIGHT,
  DIR_UP,
  IN_DOWN,
  IN_FIRE,
  IN_LEFT,
  IN_RIGHT,
  IN_TAG,
  IN_UP,
  KIND_PICKUP,
  KIND_PLAYER,
  KIND_SHOT,
  PICKUP_GEM,
  PICKUP_HEAL,
  type EntityView,
  type SelfState,
} from './types';

export interface ArenaConfig {
  /** Arena size in world units; one unit is one pixel on either console. */
  width: number;
  height: number;
  /** Number of player seats. Player ids are 1..players. */
  players: number;
  /** Number of pickups. Pickup ids follow the player ids. */
  pickups: number;
  seed: number;
  /** Side of the centred square players spawn in; 0 means the whole arena. */
  spawnBox: number;
}

/** Fixed game rules. Changing any of these changes every state hash. */
export const RULES = {
  moveSpeed: 2,
  maxHp: 3,
  shotSpeed: 5,
  shotLife: 40,
  shotRadius: 4,
  fireCooldown: 12,
  tagRadius: 8,
  tagCooldown: 15,
  stunTicks: 20,
  respawnTicks: 30,
  pickupRadius: 5,
  pickupRespawnTicks: 60,
  killScore: 5,
  tagScore: 1,
  gemScore: 3,
  maxScore: 0xffff,
} as const;

/** Upper bound on ticks the world keeps changing once all inputs are zero. */
export const QUIESCE_TICKS = RULES.shotLife + RULES.respawnTicks + 2 * RULES.pickupRespawnTicks + 8;

export interface PlayerState {
  id: number;
  x: number;
  y: number;
  facing: number;
  hp: number;
  score: number;
  stun: number;
  fireCooldown: number;
  tagCooldown: number;
  /** Ticks until respawn; greater than zero means knocked out. */
  respawn: number;
}

export interface PickupState {
  id: number;
  x: number;
  y: number;
  type: number;
  active: boolean;
  respawn: number;
}

export interface ShotState {
  id: number;
  x: number;
  y: number;
  dir: number;
  life: number;
  active: boolean;
}

/** The small arena used by the two-player local link. */
export function duelConfig(seed: number): ArenaConfig {
  return { width: 160, height: 160, players: 2, pickups: 3, seed, spawnBox: 48 };
}

/** The arena used for large matches: everyone starts in a crowded centre. */
export function matchConfig(players: number, seed: number): ArenaConfig {
  return { width: 640, height: 640, players, pickups: Math.ceil(players * 0.4), seed, spawnBox: 140 };
}

const DIR_DX = [0, 0, -1, 1];
const DIR_DY = [-1, 1, 0, 0];
const STATE_TAG = 'ARENA1';

/**
 * The authoritative arena. Advances in fixed ticks from one input byte per
 * player; identical configs and input sequences give identical states.
 *
 * Entity ids are fixed for the life of a match:
 *   players  1 .. P
 *   pickups  P+1 .. P+K
 *   shots    P+K+1 .. P+K+P   (one shot slot per player)
 */
export class ArenaSim {
  tick = 0;
  readonly players: PlayerState[] = [];
  readonly pickups: PickupState[] = [];
  readonly shots: ShotState[] = [];
  private readonly rng: Rng;
  private readonly scratch: number[] = [];

  constructor(
    readonly config: ArenaConfig,
    private readonly index: SpatialIndex = new BruteForceIndex(),
  ) {
    const { players, pickups, width, height } = config;
    if (players < 1 || players * 2 + pickups > 255) {
      throw new RangeError('arena needs 1+ players and at most 255 entity ids');
    }
    if (width < 32 || height < 32 || width > 0x8000 || height > 0x8000) {
      throw new RangeError('arena dimensions out of range');
    }
    this.rng = new Rng(config.seed);
    for (let i = 0; i < players; i++) {
      const [x, y] = this.spawnPoint();
      this.players.push({
        id: i + 1,
        x,
        y,
        facing: DIR_DOWN,
        hp: RULES.maxHp,
        score: 0,
        stun: 0,
        fireCooldown: 0,
        tagCooldown: 0,
        respawn: 0,
      });
    }
    for (let i = 0; i < pickups; i++) {
      this.pickups.push({
        id: players + 1 + i,
        x: this.rng.int(width),
        y: this.rng.int(height),
        type: i % 2 === 0 ? PICKUP_GEM : PICKUP_HEAL,
        active: true,
        respawn: 0,
      });
    }
    for (let i = 0; i < players; i++) {
      this.shots.push({ id: players + pickups + 1 + i, x: 0, y: 0, dir: 0, life: 0, active: false });
    }
  }

  private spawnPoint(): [number, number] {
    const { width, height, spawnBox } = this.config;
    const bw = spawnBox > 0 ? Math.min(spawnBox, width) : width;
    const bh = spawnBox > 0 ? Math.min(spawnBox, height) : height;
    const x = ((width - bw) >> 1) + this.rng.int(bw);
    const y = ((height - bh) >> 1) + this.rng.int(bh);
    return [x, y];
  }

  private addScore(p: PlayerState, points: number): void {
    p.score = Math.min(RULES.maxScore, p.score + points);
  }

  /** Advance one tick. `inputs[i]` is the input byte of player id i+1. */
  step(inputs: ArrayLike<number>): void {
    const { width, height } = this.config;
    const players = this.players;
    const index = this.index;
    const near = this.scratch;

    for (const p of players) {
      if (p.respawn > 0) {
        if (--p.respawn === 0) {
          [p.x, p.y] = this.spawnPoint();
          p.hp = RULES.maxHp;
          p.stun = 0;
        }
      } else if (p.stun > 0) {
        p.stun--;
      }
      if (p.fireCooldown > 0) p.fireCooldown--;
      if (p.tagCooldown > 0) p.tagCooldown--;
    }

    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      const input = inputs[i] ?? 0;
      if (p.respawn > 0 || p.stun > 0) continue;
      const dx = (input & IN_RIGHT ? 1 : 0) - (input & IN_LEFT ? 1 : 0);
      const dy = (input & IN_DOWN ? 1 : 0) - (input & IN_UP ? 1 : 0);
      p.x = Math.max(0, Math.min(width - 1, p.x + dx * RULES.moveSpeed));
      p.y = Math.max(0, Math.min(height - 1, p.y + dy * RULES.moveSpeed));
      if (dx !== 0) p.facing = dx < 0 ? DIR_LEFT : DIR_RIGHT;
      else if (dy !== 0) p.facing = dy < 0 ? DIR_UP : DIR_DOWN;
    }

    index.clear();
    for (const p of players) if (p.respawn === 0) index.insert(p.id, p.x, p.y);

    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      if (!((inputs[i] ?? 0) & IN_TAG) || p.respawn > 0 || p.stun > 0 || p.tagCooldown > 0) continue;
      p.tagCooldown = RULES.tagCooldown;
      const r = RULES.tagRadius;
      for (const id of index.queryRect(p.x - r, p.y - r, p.x + r, p.y + r, near)) {
        const target = players[id - 1]!;
        if (target === p || target.stun > 0) continue;
        target.stun = RULES.stunTicks;
        this.addScore(p, RULES.tagScore);
      }
    }

    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      const shot = this.shots[i]!;
      if (!((inputs[i] ?? 0) & IN_FIRE) || p.respawn > 0 || p.stun > 0) continue;
      if (p.fireCooldown > 0 || shot.active) continue;
      p.fireCooldown = RULES.fireCooldown;
      shot.active = true;
      shot.x = p.x;
      shot.y = p.y;
      shot.dir = p.facing;
      shot.life = RULES.shotLife;
    }

    for (let i = 0; i < players.length; i++) {
      const shot = this.shots[i]!;
      if (!shot.active) continue;
      shot.x += DIR_DX[shot.dir]! * RULES.shotSpeed;
      shot.y += DIR_DY[shot.dir]! * RULES.shotSpeed;
      if (shot.x < 0 || shot.y < 0 || shot.x >= width || shot.y >= height) {
        shot.active = false;
        continue;
      }
      const owner = players[i]!;
      const r = RULES.shotRadius;
      for (const id of index.queryRect(shot.x - r, shot.y - r, shot.x + r, shot.y + r, near)) {
        const target = players[id - 1]!;
        if (target === owner) continue;
        shot.active = false;
        if (--target.hp <= 0) {
          target.hp = 0;
          target.stun = 0;
          target.respawn = RULES.respawnTicks;
          index.remove(target.id);
          this.addScore(owner, RULES.killScore);
        }
        break;
      }
      if (shot.active && --shot.life <= 0) shot.active = false;
    }

    const pr = RULES.pickupRadius;
    for (const k of this.pickups) {
      if (!k.active) {
        if (--k.respawn > 0) continue;
        k.respawn = 1;
        for (let attempt = 0; attempt < 8; attempt++) {
          const x = this.rng.int(width);
          const y = this.rng.int(height);
          if (index.queryRect(x - pr, y - pr, x + pr, y + pr, near).length === 0) {
            k.x = x;
            k.y = y;
            k.active = true;
            k.respawn = 0;
            break;
          }
        }
        continue;
      }
      const taker = index.queryRect(k.x - pr, k.y - pr, k.x + pr, k.y + pr, near)[0];
      if (taker === undefined) continue;
      const p = players[taker - 1]!;
      if (k.type === PICKUP_HEAL) p.hp = Math.min(RULES.maxHp, p.hp + 1);
      else this.addScore(p, RULES.gemScore);
      k.active = false;
      k.respawn = RULES.pickupRespawnTicks;
    }

    this.tick++;
  }

  /** Every entity currently present in the world, in ascending id order. */
  entities(): EntityView[] {
    const out: EntityView[] = [];
    for (const p of this.players) {
      if (p.respawn === 0) out.push(this.playerView(p));
    }
    for (const k of this.pickups) {
      if (k.active) out.push({ id: k.id, kind: KIND_PICKUP, x: k.x, y: k.y, aux: k.type });
    }
    for (const s of this.shots) {
      if (s.active) out.push({ id: s.id, kind: KIND_SHOT, x: s.x, y: s.y, aux: s.dir });
    }
    return out;
  }

  private playerView(p: PlayerState): EntityView {
    return { id: p.id, kind: KIND_PLAYER, x: p.x, y: p.y, aux: p.facing | (p.stun > 0 ? AUX_STUNNED : 0) };
  }

  /** The state a player's own console mirrors in its self block. */
  selfState(playerId: number): SelfState {
    const p = this.players[playerId - 1];
    if (!p) throw new RangeError(`no player ${playerId}`);
    const aux = p.facing | (p.stun > 0 ? AUX_STUNNED : 0) | (p.respawn > 0 ? AUX_DOWNED : 0);
    return { x: p.x, y: p.y, hp: p.hp, score: p.score, aux };
  }

  /** True when no timers are running: with zero input the world is static. */
  isQuiet(): boolean {
    return (
      this.players.every((p) => p.respawn === 0 && p.stun === 0) &&
      this.pickups.every((k) => k.active) &&
      this.shots.every((s) => !s.active)
    );
  }

  serialize(): Uint8Array {
    const w = new ByteWriter(64 + this.players.length * 24);
    const c = this.config;
    w.tag(STATE_TAG);
    w.u16(c.width).u16(c.height).u8(c.players).u8(c.pickups).u32(c.seed).u16(c.spawnBox);
    w.u32(this.tick).u32(this.rng.state);
    for (const p of this.players) {
      w.u16(p.x).u16(p.y).u8(p.facing).u8(p.hp).u16(p.score);
      w.u8(p.stun).u8(p.fireCooldown).u8(p.tagCooldown).u8(p.respawn);
    }
    for (const k of this.pickups) w.u16(k.x).u16(k.y).u8(k.type).bool(k.active).u8(k.respawn);
    for (const s of this.shots) w.u16(s.x).u16(s.y).u8(s.dir).u8(s.life).bool(s.active);
    return w.finish();
  }

  /** Rebuild a simulation from `serialize()` output. */
  static restore(data: Uint8Array, index?: SpatialIndex): ArenaSim {
    const r = new ByteReader(data);
    r.expectTag(STATE_TAG);
    const config: ArenaConfig = {
      width: r.u16(),
      height: r.u16(),
      players: r.u8(),
      pickups: r.u8(),
      seed: r.u32(),
      spawnBox: r.u16(),
    };
    const sim = new ArenaSim(config, index);
    sim.tick = r.u32();
    sim.rng.state = r.u32();
    for (const p of sim.players) {
      p.x = r.u16();
      p.y = r.u16();
      p.facing = r.u8();
      p.hp = r.u8();
      p.score = r.u16();
      p.stun = r.u8();
      p.fireCooldown = r.u8();
      p.tagCooldown = r.u8();
      p.respawn = r.u8();
    }
    for (const k of sim.pickups) {
      k.x = r.u16();
      k.y = r.u16();
      k.type = r.u8();
      k.active = r.bool();
      k.respawn = r.u8();
    }
    for (const s of sim.shots) {
      s.x = r.u16();
      s.y = r.u16();
      s.dir = r.u8();
      s.life = r.u8();
      s.active = r.bool();
    }
    r.expectEnd();
    if (sim.players.some((p) => p.x >= config.width || p.y >= config.height)) {
      throw new FormatError('player outside the arena');
    }
    return sim;
  }

  /** 16 hex digit digest of the complete simulation state. */
  hash(): string {
    return stateHashHex(this.serialize());
  }
}
