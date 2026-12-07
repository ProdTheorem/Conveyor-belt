# Motherlode Express (working title)

Idle factory game: one conveyor belt, miners, merges, a Vault. See `CLAUDE.md` for the build spec.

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
