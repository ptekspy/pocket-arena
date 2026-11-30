# Pocket Arena

Emulators for two invented game consoles, written in TypeScript, plus a shared
multiplayer arena game that both consoles can play together.

- **Mote**: a handheld. 8-bit "M8" CPU, 3 KB RAM, 64x64 one-bit screen, six
  buttons, a timer and a slow link port (64 bytes per frame).
- **Hearth**: a home console. 16-bit "H16" CPU, 16 KB RAM, 160x120 screen with
  a 16-colour palette, a tile layer and 80 sprites, two pads, a timer and a
  faster link port (256 bytes per frame).

The arena game is server-authoritative. A deterministic simulation owns the
world; each console runs a thin client ROM, written in its own assembly
language, that sends its pad over the link port and draws the entities it is
told about.

Two consoles can play today over an in-process link. Scaling to 100 consoles
over an unreliable network is specified and stubbed, not built: see
[Known gaps](#known-gaps).

## Running it

Needs Node 20 or newer.

```
npm ci
npm run build        # typecheck (tsc --noEmit)

npm run match:local -- --p1 mote --p2 hearth --seed 7 --term
npm run match:local -- --seed 7 --png out          # out/p1-mote.png, out/p2-hearth.png
npm run rom -- arena --device hearth --frames 10 --png out/hearth.png
npm run rom -- roms/mote/arena.asm --listing
npm run debug -- arena --device mote --script "break draw; cont; regs; dis"
npm run dev                                        # browser wall of screens
```

Each tool documents its flags in a comment at the top of its file in
`src/tools/`.

## Architecture

```
roms/<console>/arena.asm   client ROM sources
src/core/     shared parts: link port, timer, save-state I/O, hashing, seeded RNG
src/asm/      two-pass assembler driver and expression evaluator
src/mote/     M8 CPU, machine and bus, video, assembler target, disassembler
src/hearth/   H16 CPU, machine and bus, video, assembler target, disassembler
src/game/     arena simulation, spatial index interface, bots, link protocol,
              console RAM layout, view profiles, LocalHub
src/net/      LossyChannel and MatchRig (working); arena server, device link,
              interest, delta encoding, grid index, match runner (stubs)
src/debug/    debugger core
src/tools/    command-line tools
src/web/      Vite page: a wall of console screens on 2D canvases
```

Per tick, `LocalHub` reads each console's input byte from its link port, steps
the simulation, writes a full snapshot into each link port and runs each
console for a frame. The client ROM parses packets (`src/game/protocol.ts`)
into a self block and an entity table at fixed RAM addresses
(`src/game/abi.ts`); the match tools read those back and compare them with the server.

`MatchRig` is the bench for large matches: N consoles, N `LossyChannel`s, N
device links, N bots and one server, stepped in a fixed order documented in
`src/net/rig.ts`. It is complete but cannot be constructed until the stubs it
wires together exist.

Save states cover the whole machine except the inserted ROM, and round-trip
byte for byte. `stateHash()` on a machine or on the simulation is a 64-bit
digest of that image.

## Known gaps

Not implemented; each is a typed stub with its contract in a doc comment, and
throws `NotImplementedError`:

- `ArenaServer` (`src/net/server.ts`): up to 100 consoles over lossy links,
  with sequencing, acknowledgement, resend and reconnection.
- `DeviceLink` (`src/net/devicelink.ts`): the console-side end of that
  transport.
- `InterestManager` (`src/net/interest.ts`): per-console visible sets and slot
  assignment.
- `DeltaEncoder` (`src/net/delta.ts`): delta encoding under a byte budget, with
  prioritisation.
- `GridIndex` (`src/net/grid.ts`): spatial partitioning. The simulation runs on
  `BruteForceIndex` until it exists.
- `runMatch`, `formatReport`, `matchCli` (`src/net/runner.ts`): the match
  runner and its report. `npm run match` exits with an error today.

Consequently no large match can run, and the browser wall's "Arena match"
mode falls back to local duels.

Other limits:

- There are no written console specifications under `docs/` yet. The
  instruction sets, memory maps, video, input and link ports are described
  only in source comments (`src/mote/opcodes.ts`, `src/hearth/opcodes.ts`, the
  two `machine.ts` files, `src/hearth/video.ts`, `src/core/linkport.ts`).
- There is no automated test suite.
- Neither console has sound. The Hearth client ROM reads pad 1 only.
- The client ROMs do not draw the arena boundary.
- `LocalHub` handles exactly two players in a small arena.
- The browser page has only been built, not exercised in a browser.

## Licence

MIT, see `LICENSE`.
