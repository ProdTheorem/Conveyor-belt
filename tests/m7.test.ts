import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import {
  createState, tick, placeSmelter, placeCompactor, canPlaceSmelter, canPlaceCompactor, setCompactorTier, cycleCompactorTier,
  removeCompactor, spawnItem, compactorTiers, pop, SimState,
} from '../src/sim/sim';
import { buy, costAt, maxLevel } from '../src/sim/shop';
import { compactorNeed } from '../src/sim/sim';
import { saveJson, loadGame, defaultPrefs } from '../src/sim/save';
import { goalText } from '../src/sim/format';

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

function coinsPerSec(s: SimState, warm = 60, secs = 600): number {
  run(s, warm);
  const c0 = s.lifetimeCoins;
  const t0 = s.time;
  run(s, secs);
  return (s.lifetimeCoins - c0) / (s.time - t0);
}

/** No miners, gold unlocked, one Compactor bought (iron) and placed on `slot`. */
function bench(slot = 10): SimState {
  const s = createState(openSettings(), 7);
  s.miners = [];
  s.coins = 1e9;
  buy(s, 'tierUnlock');
  buy(s, 'compactors');
  placeCompactor(s, 0, slot);
  return s;
}

/**
 * Saturated: 6 miners at full speed supply the most the belt may take (0.8 × belt speed),
 * 2 pads near the Vault, gold unlocked. Optionally a Compactor set to iron on slot 10.
 */
export function saturated(withCompactor: boolean): SimState {
  const s = createState(openSettings(), 7);
  s.coins = 1e12;
  buy(s, 'miners', 'max');
  buy(s, 'tierUnlock');
  buy(s, 'minerSpeed', 'max');
  buy(s, 'smelters');
  placeSmelter(s, 0, 22);
  placeSmelter(s, 1, 21);
  if (withCompactor) {
    buy(s, 'compactors');
    placeCompactor(s, 0, 10);
  }
  s.coins = 0;
  return s;
}

describe('M7 Compactor + goal', () => {
  it('(T) a Compactor set to iron absorbs 6 iron and emits 1 gold', () => {
    const s = bench(10);
    const c = s.compactors[0];
    expect(c.tier).toBe(0);
    for (let k = 1; k <= 6; k++) {
      spawnItem(s, 0, 5);
      for (let t = 0; t < 5; t++) {
        tick(s);
        expect(s.slots[10]).not.toBe(0); // absorbed items never take up the slot
      }
      if (k < 6) {
        expect(c.count).toBe(k);
        expect(s.slots.every((x) => x === null)).toBe(true);
      }
    }
    // The 6th iron is absorbed in Move; Drop emits the gold into the empty slot in the same tick.
    expect(c.count).toBe(0);
    expect(s.slots.filter((x) => x !== null)).toEqual([2]);
    run(s, 10);
    expect(s.itemsSold).toBe(1);
    expect(s.lifetimeCoins).toBe(s.settings.tierValues[2]);
  });

  it('(T) in a saturated scenario, coins/s rises by at least 10%', () => {
    const a = coinsPerSec(saturated(false));
    const b = coinsPerSec(saturated(true));
    console.log(`saturated: ${a.toFixed(2)} → ${b.toFixed(2)} coins/s (+${((b / a - 1) * 100).toFixed(0)}%)`);
    expect(b).toBeGreaterThanOrEqual(a * 1.1);
  });

  it('emits only once its slot is empty', () => {
    const s = bench(10);
    s.compactors[0].count = 6;
    s.slots[9] = 1; // a copper moves into the Compactor slot this tick
    tick(s);
    expect(s.slots[10]).toBe(1);
    expect(s.compactors[0].count).toBe(6);
    tick(s); // the copper moves on, the gold comes out
    expect(s.slots[11]).toBe(1);
    expect(s.slots[10]).toBe(2);
    expect(s.compactors[0].count).toBe(0);
  });

  it('absorbs items arriving by miner drop and by merge', () => {
    const s = bench(3);
    s.miners = [{ slot: 3, progress: 1 }];
    tick(s); // the miner drops iron straight into the Compactor
    expect(s.compactors[0].count).toBe(1);
    expect(s.slots[3]).toBeNull();
    // A copper Compactor on slot 15: three iron merge, and the copper lands on it.
    const t = bench(15);
    buy(t, 'tierUnlock'); // emerald, so copper → emerald is allowed
    expect(setCompactorTier(t, 0, 1)).toBe(true);
    t.slots[13] = 0; t.slots[14] = 0; t.slots[15] = 0;
    expect(pop(t)).toBe(1);
    expect(t.slots[15]).toBeNull();
    expect(t.compactors[0].count).toBe(1);
  });

  it('one machine per slot; slots 0–22 only', () => {
    const s = bench(10);
    expect(canPlaceSmelter(s, 0, 10)).toBe(false);
    placeSmelter(s, 0, 11);
    expect(canPlaceCompactor(s, 0, 11)).toBe(false);
    expect(canPlaceCompactor(s, 0, 23)).toBe(false);
    expect(canPlaceCompactor(s, 0, 0)).toBe(true);
    removeCompactor(s, 0);
    expect(canPlaceSmelter(s, 0, 10)).toBe(true);
  });

  it('tiers: only ones whose output is unlocked; changing tier restarts the count', () => {
    const s = createState(openSettings(), 1);
    s.coins = 1e9;
    buy(s, 'compactors');
    expect(compactorTiers(s)).toEqual([]); // copper cap: gold not unlocked
    buy(s, 'tierUnlock', 'max');
    expect(compactorTiers(s)).toEqual([0, 1, 2]); // iron → gold, copper → emerald, gold → diamond
    s.compactors[0].count = 4;
    expect(setCompactorTier(s, 0, 2)).toBe(true);
    expect(s.compactors[0].count).toBe(0);
    cycleCompactorTier(s, 0);
    expect(s.compactors[0].tier).toBe(0);
    expect(setCompactorTier(s, 0, 3)).toBe(false); // emerald is not a Compactor tier
  });

  it('a Compactor whose output is locked stays idle', () => {
    const s = createState(openSettings(), 1);
    s.coins = 1e9;
    buy(s, 'compactors');
    placeCompactor(s, 0, 5);
    s.miners = [];
    spawnItem(s, 0, 5);
    expect(s.slots[5]).toBe(0);
    expect(s.compactors[0].count).toBe(0);
  });

  it('shop: 20,000 × 3^n, max 2', () => {
    const s = createState(openSettings(), 1);
    expect(costAt(s, 'compactors', 0)).toBe(20000);
    expect(costAt(s, 'compactors', 1)).toBe(60000);
    expect(maxLevel(s, 'compactors')).toBe(2);
    s.coins = 1e9;
    buy(s, 'compactors', 'max');
    expect(s.compactors.length).toBe(2);
  });

  it('the Tight Press charm (M15, was a card) makes a Compactor need 5', () => {
    const s = createState(openSettings(), 1);
    expect(compactorNeed(s)).toBe(6);
    s.charmSlotsOpen = 1;
    s.charms[0] = 'tightPress';
    expect(compactorNeed(s)).toBe(5);
  });

  it('save → load keeps placed Compactors, their tier and count', () => {
    const s = saturated(true);
    run(s, 30);
    s.compactors[0].count = 4;
    const a = saveJson(s, defaultPrefs(s.settings), 0);
    const { state } = loadGame(openSettings(), a, 1000);
    expect(state.compactors).toEqual(s.compactors);
    expect(saveJson(state, defaultPrefs(s.settings), 0)).toBe(a);
  });

  it('goal counter text', () => {
    expect(goalText(0, 1e6)).toBe('Diamonds 0 / 1,000,000');
    expect(goalText(12345, 1e6)).toBe('Diamonds 12,345 / 1,000,000');
  });
});
