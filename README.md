# Motherlode Express (working title)

Idle factory game: one conveyor belt, miners, merges, a Vault. See `CLAUDE.md` for the build spec.

## Run
- `npm install`
- `npm run dev`: runs the game in Electron (Vite dev server + Electron window)
- `npm run web`: runs the game in the browser only
- `npm test`: runs the headless sim tests (vitest)
- `npm run fps-test`: dev check. Opens Electron, fills the belt (24 items), and prints the 10 s average FPS
- **F1** (dev builds): test panel with game speed 1/10/100x, +1K coins, and FPS

## Reference machine
MacBook Air (M2, 2022), model identifier `Mac14,2`.
