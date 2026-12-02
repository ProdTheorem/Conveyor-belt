# Motherlode Express (working title)

Idle factory game: one conveyor belt, miners, merges, a Vault. See `CLAUDE.md` for the build spec.

## Run
- `npm install`
- `npm run dev`: runs the game in Electron (Vite dev server + Electron window)
- `npm run web`: runs the game in the browser only
- `npm test`: runs the headless sim tests (vitest)
- `npm run fps-test`: dev check. Opens Electron, fills the belt (24 items), and prints the 10 s average FPS
- **F1** (dev builds): test panel. Game speed 1/10/100x and pause, +1K coins, stress fill, spawn tier X at slot Y, 3 snapshots (`snapshots/snapshot-N.json`, loading pauses the game), a live slider for every `settings.json` key (wheel to scroll, right-click resets one), export to `settings.export.json`, and a readout with FPS, coins/s and diamonds/s. Files are written by the Vite dev server, so the panel needs `npm run dev` or `npm run web`

## Reference machine
MacBook Air (M2, 2022), model identifier `Mac14,2`.
