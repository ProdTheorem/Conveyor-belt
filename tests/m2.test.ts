import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, advance, tick, pop, placePad, removePad, SimState } from '../src/sim/sim';
import { buyPad } from '../src/sim/shop';

const FRAME = 1 / 60;
function run(s: SimState, seconds: number): void {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) advance(s, FRAME);
}
const I = 0;
const C = 1;

describe('M2 pops + pads', () => {
  it('free pad on slot 22, 1 miner: first copper within 15 s', () => {
    const s = createState(openSettings());
    expect(placePad(s, 0, 22)).toBe(true);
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

  it('a pad releases its item when the slot behind holds a different tier', () => {
    const s = createState(openSettings());
    s.miners = [];
    placePad(s, 0, 10);
    s.slots[10] = I;
    s.pads[0].timer = s.settings.padHoldTicks;
    tick(s);
    expect(s.slots[10]).toBe(I); // held: slot behind is empty
    s.slots[9] = I;
    tick(s);
    expect(s.slots[10]).toBe(I); // held: same tier behind
    s.slots[9] = C;
    tick(s);
    expect(s.slots[10]).toBe(C); // released: iron moved on, copper followed
    expect(s.slots[11]).toBe(I);
  });

  it('a pad releases when its timer runs out, and right-click removal releases it', () => {
    const s = createState(openSettings());
    s.miners = [];
    placePad(s, 0, 10);
    s.slots[10] = I;
    s.pads[0].timer = 3;
    for (let k = 0; k < 3; k++) tick(s);
    expect(s.slots[10]).toBe(I);
    tick(s);
    expect(s.slots[11]).toBe(I);

    s.slots.fill(null);
    s.slots[10] = I;
    placePad(s, 0, 10);
    tick(s);
    expect(s.slots[10]).toBe(I);
    removePad(s, 0);
    expect(s.pads[0].slot).toBeNull();
    tick(s);
    expect(s.slots[11]).toBe(I);
  });

  it('pad purchase: 25 ×3, max 8, one machine per slot, slots 0–22 only', () => {
    const s = createState(openSettings());
    s.coins = 25;
    expect(buyPad(s)).toBe(true);
    expect(s.coins).toBe(0);
    s.coins = 1e12;
    while (buyPad(s));
    expect(s.pads.length).toBe(8);
    expect(placePad(s, 0, 23)).toBe(false);
    expect(placePad(s, 0, 5)).toBe(true);
    expect(placePad(s, 1, 5)).toBe(false);
    expect(placePad(s, 0, 0)).toBe(true); // move
    expect(placePad(s, 1, 5)).toBe(true);
  });

  it('coins/s with 1 pad is at least 1.2x coins/s with 0 pads', () => {
    const earned = (pads: boolean) => {
      const s = createState(openSettings());
      if (pads) placePad(s, 0, 22);
      run(s, 15);
      const before = s.coins;
      run(s, 60);
      return (s.coins - before) / 60;
    };
    const without = earned(false);
    const withPad = earned(true);
    console.log(`coins/s: 0 pads ${without.toFixed(3)}, 1 pad ${withPad.toFixed(3)}`);
    expect(withPad).toBeGreaterThanOrEqual(1.2 * without);
  });
});
