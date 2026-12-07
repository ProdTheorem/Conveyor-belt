import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, advance, tick, pop, placeSmelter, SimState } from '../src/sim/sim';
import { buySmelter } from '../src/sim/shop';

const FRAME = 1 / 60;
function run(s: SimState, seconds: number): void {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) advance(s, FRAME);
}
const I = 0;
const C = 1;

// M17: pads became smelters. The pad hold and release rules left with them; the pop rules stay, and the free
// machine, its price and its payoff are checked for the smelter.
describe('M2 pops (+ the smelter that replaced the pad in M17)', () => {
  // M17: the free smelter starts on guide.smelterSlot (16): the pad waited at 22 for items to bunch up, but a
  // smelter only needs them to arrive, and the copper it makes still rides 7 slots down to the Vault.
  it('free smelter on its new-game slot, 1 miner: first copper within 15 s', () => {
    const s = createState(openSettings());
    expect(placeSmelter(s, 0, s.settings.guide.smelterSlot)).toBe(true);
    let firstCopper = -1;
    while (s.time < 30 && firstCopper < 0) {
      tick(s);
      if (s.slots.includes(C)) firstCopper = s.time;
    }
    console.log(`first copper at ${firstCopper.toFixed(1)} s`);
    expect(firstCopper).toBeGreaterThan(0);
    expect(firstCopper).toBeLessThanOrEqual(15);
  });

  it('pop() on I,I,I,I in slots 20–23 gives copper in 23 and iron in 20', () => {
    const s = createState(openSettings());
    s.slots[20] = s.slots[21] = s.slots[22] = s.slots[23] = I;
    expect(pop(s)).toBe(1);
    expect(s.slots.slice(20)).toEqual([I, null, null, C]);
  });

  it('six irons give 2 coppers', () => {
    const s = createState(openSettings());
    for (let i = 18; i <= 23; i++) s.slots[i] = I;
    expect(pop(s)).toBe(2);
    expect(s.slots.slice(18)).toEqual([null, null, C, null, null, C]);
  });

  it('nothing merges at or above the cap', () => {
    const s = createState(openSettings());
    s.slots[21] = s.slots[22] = s.slots[23] = C;
    expect(pop(s)).toBe(0);
    s.tierCap = 2;
    expect(pop(s)).toBe(1);
    expect(s.slots[23]).toBe(2);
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
