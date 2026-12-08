# Motherlode Express (working title)

An idle factory game inside a giant geode: belts carry ore, smelters turn 3 gems into 1 of the next tier, and every gem feeds the Great Drill on its way to the Motherlode. See `CLAUDE.md` and `SPEC_DRILL.md` for the build spec.

## Features
- Parallel conveyor lanes with miners, smelter arms, transfer arms and Assemblers that craft parts
- The Great Drill: spans every lane with a hatch per lane, digs through geode layers with delivered gems, upgraded with swappable parts
- One tabbed side panel (Drill, Machines, Upgrades); the factory view zooms out smoothly as lanes are added while the UI keeps its size
- Breakthrough prestige, milestone cards, offline earnings and autosave
- F1 test panel with live sliders for every tuning number

## Tech stack
TypeScript, Phaser 3, Electron and Vite, with Vitest for the headless sim tests.

## Architecture
The game is split in two so the rules can be tested, tuned and reused without a screen:
- `src/sim/`: the rules as pure TypeScript (belts, lanes, machines, Drill, economy, cards, offline pay, saves). All state lives in one plain-data `SimState`, advanced on a fixed tick by `advance()`. No Phaser and no browser globals: `tests/commands.test.ts` fails if either sneaks in
- `src/sim/commands.ts`: the only way player input changes the state. A click becomes a plain command object (`{ type: 'buy', id: 'miners', mode: 1 }`) passed to `run()`. Commands can be replayed in a test: the same seed and commands give the same state
- `src/game/`: Phaser scenes that read `SimState` each frame and draw it, and turn mouse input into commands. Two cameras: the world camera (lanes and Drill, zoomed to fit) and the UI camera (top bar and side panel, always 1:1). Storage (Electron file or localStorage) also lives here
- Every number lives in `settings.json`

## Run
- `npm install`
- `npm run dev`: runs the game in Electron (Vite dev server + Electron window)
- `npm run web`: runs the game in the browser only
- `npm test`: runs the core sim tests (vitest). The old milestone tests are kept in `tests/legacy/` and not run (SPEC_DRILL.md testing policy)
- `npm run fps-test`: dev check. Opens Electron, fills the belt (24 items), and prints the 10 s average FPS
- **F1** (dev builds): test panel. Game speed 1/10/100x and pause, +1K coins, stress fill, spawn tier X at slot Y, 3 snapshots (`snapshots/snapshot-N.json`, loading pauses the game), a live slider for every `settings.json` key (wheel to scroll, right-click resets one), export to `settings.export.json`, and a readout with FPS, coins/s and diamonds/s. Files are written by the Vite dev server, so the panel needs `npm run dev` or `npm run web`
- **Time skip** (F1 panel): +1h / +8h / +3d act as if the game was closed that long and show the welcome-back pile. **Reset** (click twice) starts a new game and saves over the old one

## Look (M12)
- All colours come from the palette tokens in `src/game/palette.ts` (a test fails on any other colour literal). Gem sizes, bloom, ring layout, Depth zoom and mastery thresholds are under `look` in `settings.json`
- Fonts: Rubik (text) and JetBrains Mono (numbers), bundled from `@fontsource`; both SIL OFL 1.1, see `OFL.txt` (also copied into `dist/` by the build)
- `npm run fps-test` now fills the belt with every tier and the top mastery outline, bloom on

## Saves
- Electron: `save.json` in the app data folder (`~/Library/Application Support/motherlode-express/`), written as `save.tmp` then renamed. Browser (`npm run web`): localStorage
- Autosaves every 30 s, after any purchase or Collect, and on quit. On load: migrate, apply offline pay (away 60 s or more), restore

## Reference machine
MacBook Air (M2, 2022), model identifier `Mac14,2`.
