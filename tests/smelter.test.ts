// The smelter tests, copied unchanged from tests/legacy/m2.test.ts (core suite, SPEC_DRILL.md). They measure the belt
// alone: openSettings switches the Drill off, so every item sells as it did at the Vault.
import { describe, it, expect } from 'vitest';
import { openSettings } from './helpers';
import { createState, advance, tick, placeSmelter, SimState } from '../src/sim/sim';
import { buySmelter } from '../src/sim/shop';

const FRAME = 1 / 60;
function run(s: SimState, seconds: number): void {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) advance(s, FRAME);
}
const C = 1;

describe('smelters', () => {
  it('free smelter on its new-game slot, 1 miner: first copper within 15 s', () => {
    const s = createState(openSettings());
    expect(placeSmelter(s, 0, s.settings.guide.smelterSlot)).toBe(true);
    let firstCopper = -1;
    while (s.time < 30 && firstCopper < 0) {
      tick(s);
      if (s.lanes[0].slots.includes(C)) firstCopper = s.time;
    }
    console.log(`first copper at ${firstCopper.toFixed(1)} s`);
    expect(firstCopper).toBeGreaterThan(0);
    expect(firstCopper).toBeLessThanOrEqual(15);
  });

  it('smelter purchase: 25 ×3, max 8, one machine per slot, slots 0–22 only', () => {
    const s = createState(openSettings());
    s.coins = 25;
    expect(buySmelter(s)).toBe(true);
    expect(s.coins).toBe(0);
    s.coins = 1e12;
    while (buySmelter(s));
    expect(s.smelters.length).toBe(8);
    expect(placeSmelter(s, 0, 23)).toBe(false);
    expect(placeSmelter(s, 0, 5)).toBe(true);
    expect(placeSmelter(s, 1, 5)).toBe(false);
    expect(placeSmelter(s, 0, 0)).toBe(true); // move
    expect(placeSmelter(s, 1, 5)).toBe(true);
  });

  it('coins/s with 1 smelter is at least 1.2x coins/s with 0 smelters', () => {
    const earned = (smelter: boolean) => {
      const s = createState(openSettings());
      if (smelter) placeSmelter(s, 0, 22);
      run(s, 15);
      const before = s.coins;
      run(s, 60);
      return (s.coins - before) / 60;
    };
    const without = earned(false);
    const withSmelter = earned(true);
    console.log(`coins/s: 0 smelters ${without.toFixed(3)}, 1 smelter ${withSmelter.toFixed(3)}`);
    expect(withSmelter).toBeGreaterThanOrEqual(1.2 * without);
  });
});
