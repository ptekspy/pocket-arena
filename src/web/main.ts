import hearthSource from '../../roms/hearth/arena.asm?raw';
import moteSource from '../../roms/mote/arena.asm?raw';
import { BTN_A, BTN_B, BTN_DOWN, BTN_LEFT, BTN_RIGHT, BTN_UP, type Device, type DeviceKind } from '../core/device';
import { NotImplementedError } from '../core/errors';
import { readEntities, readSelf } from '../game/abi';
import { createBots, type BotScript } from '../game/bots';
import { assembleFor, createDevice } from '../game/factory';
import { LocalHub } from '../game/localhub';
import { ArenaSim, duelConfig } from '../game/sim';
import { sameEntity, sameSelf, type EntityView, type SelfState } from '../game/types';
import { NETWORK_PROFILES, networkProfile } from '../net/lossy';
import { MatchRig, spreadDevices } from '../net/rig';
import './style.css';

const ROMS: Record<DeviceKind, Uint8Array> = {
  mote: assembleFor('mote', moteSource).image,
  hearth: assembleFor('hearth', hearthSource).image,
};

const TICK_MS = 1000 / 30;
const KEYS: Record<string, number> = {
  ArrowUp: BTN_UP,
  ArrowDown: BTN_DOWN,
  ArrowLeft: BTN_LEFT,
  ArrowRight: BTN_RIGHT,
  z: BTN_A,
  x: BTN_B,
};

/** What the wall needs from a running match of either kind. */
interface Session {
  readonly devices: Device[];
  readonly names: string[];
  readonly tick: number;
  /** Advance one tick; `held` replaces seat 1's script when not null. */
  step(held: number | null): void;
  /** What the server believes a seat should currently hold. */
  truth(seat: number): { self: SelfState; entities: EntityView[] };
  summary(): string;
}

class DuelSession implements Session {
  readonly devices: Device[] = [];
  readonly names: string[] = [];
  tick = 0;
  private readonly hubs: LocalHub[] = [];
  private readonly bots: BotScript[] = [];

  constructor(count: number, seed: number) {
    for (let pair = 0; pair * 2 < count; pair++) {
      const kinds: [DeviceKind, DeviceKind] = pair % 2 === 0 ? ['mote', 'hearth'] : ['hearth', 'mote'];
      const devices: [Device, Device] = [createDevice(kinds[0], ROMS[kinds[0]]), createDevice(kinds[1], ROMS[kinds[1]])];
      this.hubs.push(new LocalHub(new ArenaSim(duelConfig(seed + pair)), devices));
      const bots = createBots(seed + pair, 2);
      this.bots.push(...bots);
      this.devices.push(...devices);
      this.names.push(...bots.map((bot) => `duel ${pair + 1} ${bot.name}`));
    }
  }

  step(held: number | null): void {
    this.devices.forEach((device, seat) => {
      const scripted = this.bots[seat]!.next();
      device.setPad(seat === 0 && held !== null ? held : scripted);
    });
    for (const hub of this.hubs) hub.tick();
    this.tick++;
  }

  truth(seat: number): { self: SelfState; entities: EntityView[] } {
    const sim = this.hubs[seat >> 1]!.sim;
    const playerId = (seat & 1) + 1;
    return { self: sim.selfState(playerId), entities: sim.entities().filter((e) => e.id !== playerId) };
  }

  summary(): string {
    return `${this.hubs.length} duels on local links, tick ${this.tick}`;
  }
}

class MatchSession implements Session {
  private readonly rig: MatchRig;
  readonly names: string[];

  constructor(count: number, seed: number, network: string) {
    this.rig = new MatchRig({
      seed,
      devices: spreadDevices(count, Math.round(count * 0.6)),
      network: networkProfile(network),
      roms: ROMS,
      activeTicks: Number.MAX_SAFE_INTEGER,
    });
    this.names = this.rig.bots.map((bot) => bot.name);
  }

  get devices(): Device[] {
    return this.rig.devices;
  }

  get tick(): number {
    return this.rig.tick;
  }

  step(held: number | null): void {
    this.rig.step();
    if (held !== null) this.rig.devices[0]!.setPad(held);
  }

  truth(seat: number): { self: SelfState; entities: EntityView[] } {
    return { self: this.rig.server.sim.selfState(seat + 1), entities: this.rig.server.visibleSet(seat + 1) };
  }

  summary(): string {
    const ms = this.rig.serverTickMs;
    const recent = ms.slice(-60);
    const avg = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
    return `${this.devices.length} consoles on one arena server, tick ${this.tick}, server tick ${avg.toFixed(2)} ms`;
  }
}

function element<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}

const wall = element<HTMLElement>('wall');
const status = element<HTMLElement>('status');
const modeSelect = element<HTMLSelectElement>('mode');
const countSelect = element<HTMLSelectElement>('count');
const networkSelect = element<HTMLSelectElement>('network');
const seedInput = element<HTMLInputElement>('seed');
const speedSelect = element<HTMLSelectElement>('speed');
const takeover = element<HTMLInputElement>('takeover');
const pauseButton = element<HTMLButtonElement>('pause');

for (const name of Object.keys(NETWORK_PROFILES)) {
  const option = document.createElement('option');
  option.textContent = name;
  option.selected = name === 'wifi';
  networkSelect.append(option);
}

interface Tile {
  figure: HTMLElement;
  context: CanvasRenderingContext2D;
  image: ImageData;
  score: HTMLElement;
}

let session: Session;
let tiles: Tile[] = [];
let notice = '';
let paused = false;
let heldKeys = 0;
let lastTime = 0;
let owed = 0;

function buildWall(): void {
  wall.replaceChildren();
  tiles = session.devices.map((device, seat) => {
    const figure = document.createElement('figure');
    figure.className = `screen ${device.kind}`;
    const canvas = document.createElement('canvas');
    canvas.width = device.screenWidth;
    canvas.height = device.screenHeight;
    const caption = document.createElement('figcaption');
    const name = document.createElement('b');
    name.textContent = session.names[seat]!;
    const score = document.createElement('span');
    caption.append(name, score);
    figure.append(canvas, caption);
    wall.append(figure);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is not available');
    return { figure, context, image: context.createImageData(device.screenWidth, device.screenHeight), score };
  });
}

function start(): void {
  const count = Number(countSelect.value);
  const seed = Number(seedInput.value) || 0;
  notice = '';
  if (modeSelect.value === 'match') {
    try {
      session = new MatchSession(count, seed, networkSelect.value);
    } catch (e) {
      if (!(e instanceof NotImplementedError)) throw e;
      notice = `The arena server is not built yet (${e.message}). Showing local duels instead. `;
      session = new DuelSession(count, seed);
    }
  } else {
    session = new DuelSession(count, seed);
  }
  buildWall();
  draw();
}

function draw(): void {
  session.devices.forEach((device, seat) => {
    const tile = tiles[seat]!;
    tile.image.data.set(device.renderRGBA());
    tile.context.putImageData(tile.image, 0, 0);
    const truth = session.truth(seat);
    const self = readSelf(device);
    const held = readEntities(device);
    const current = sameSelf(self, truth.self) && held.length === truth.entities.length && held.every((e, i) => sameEntity(e, truth.entities[i]!));
    tile.figure.classList.toggle('behind', !current);
    tile.score.textContent = `${self.score} pts`;
  });
  status.textContent = notice + session.summary();
  status.classList.toggle('warn', notice !== '');
}

function advance(ticks: number): void {
  for (let i = 0; i < ticks; i++) session.step(takeover.checked ? heldKeys : null);
  draw();
}

function frame(time: number): void {
  if (!paused) {
    owed += Math.min(200, time - lastTime) / TICK_MS;
    const whole = Math.floor(owed);
    owed -= whole;
    if (whole > 0) advance(whole * Number(speedSelect.value));
  }
  lastTime = time;
  requestAnimationFrame(frame);
}

element<HTMLFormElement>('controls').addEventListener('submit', (event) => {
  event.preventDefault();
  start();
});
pauseButton.addEventListener('click', () => {
  paused = !paused;
  pauseButton.textContent = paused ? 'Resume' : 'Pause';
});
element<HTMLButtonElement>('step').addEventListener('click', () => {
  if (paused) advance(1);
});
window.addEventListener('keydown', (event) => {
  const bit = KEYS[event.key];
  if (bit === undefined || !takeover.checked) return;
  heldKeys |= bit;
  event.preventDefault();
});
window.addEventListener('keyup', (event) => {
  heldKeys &= ~(KEYS[event.key] ?? 0);
});

start();
requestAnimationFrame(frame);
