import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import {
  createState, generateRocks, tick, placeSmelter, placeCompactor, canPlaceSmelter, itemValue, SimState,
} from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { smeltDown } from '../src/sim/smelt';
import { pickVein, veinRocks } from '../src/sim/veins';
import { factoryLevel } from '../src/sim/cards';
import { saveJson, loadGame, defaultPrefs, migrate } from '../src/sim/save';
import { runBot, botSmelterLayout } from '../src/sim/bot';

const st = defaultSettings();
const inBottom = (rocks: number[]) => rocks.filter((i) => i >= st.rocks.bottomFrom && i <= st.rocks.bottomTo).length;

function smelted(seed: number): SimState {
  const s = createState(defaultSettings(), seed);
  s.diamondsSoldRun = 1e12;
  expect(smeltDown(s)).toBe(true);
  return s;
}

describe('M13: rocks', () => {
  it('(T) same seed, same rocks; at least 1 rock in slots 16 to 22', () => {
    for (let seed = 0; seed < 2000; seed++) {
      const a = createState(defaultSettings(), seed);
      const b = createState(defaultSettings(), seed);
      expect(a.rocks).toEqual(b.rocks);
      expect(a.rocks).toHaveLength(st.rocks.count);
      expect(inBottom(a.rocks)).toBeGreaterThanOrEqual(1);
      expect(a.rocks.some((r) => st.minerSlots.includes(r))).toBe(false);
      expect(Math.max(...a.rocks)).toBeLessThanOrEqual(st.slotCount - 2);
      for (const n of [st.veins.rich.rocks, st.veins.strange.rocks]) {
        const r = generateRocks(st, a.rockSeed, n);
        expect(r).toEqual(generateRocks(st, a.rockSeed, n));
        expect(new Set(r).size).toBe(n);
        expect(inBottom(r)).toBeGreaterThanOrEqual(1);
      }
    }
    // Different seeds give different rocks.
    const layouts = new Set(Array.from({ length: 50 }, (_, k) => createState(defaultSettings(), k).rocks.join(',')));
    expect(layouts.size).toBeGreaterThan(40);
  });

  it('the rock seed is saved: save → load keeps the rocks, and the next run draws new ones', () => {
    const s = createState(defaultSettings(), 9);
    const { state } = loadGame(s.settings, saveJson(s, defaultPrefs(s.settings), 0), 0);
    expect(state.rocks).toEqual(s.rocks);
    expect(state.rockSeed).toBe(s.rockSeed);
    const a = smelted(9);
    const b = smelted(9);
    expect(a.rockSeed).toBe(b.rockSeed);
    expect(a.rockSeed).not.toBe(s.rockSeed);
  });

  it('rocks block smelters and Compactors, but items pass over them', () => {
    const s = createState(defaultSettings(), 3);
    const rock = s.rocks.find((r) => r >= 16)!;
    expect(canPlaceSmelter(s, 0, rock)).toBe(false);
    expect(placeSmelter(s, 0, rock)).toBe(false);
    s.coins = 1e9;
    buy(s, 'compactors');
    expect(placeCompactor(s, 0, rock)).toBe(false);
    // An item on the slot above the rock moves onto it and on down.
    s.miners.length = 0;
    s.slots[rock - 1] = 0;
    tick(s);
    expect(s.slots[rock]).toBe(0);
    tick(s);
    expect(s.slots[rock + 1]).toBe(0);
  });
});

describe('M13: veins', () => {
  it('after a Smelt Down a vein waits to be picked; Rich has 7 rocks and +25% item value', () => {
    const s = smelted(4);
    expect(s.veinPending).toBe(true);
    const before = itemValue(s, 2);
    const preview = veinRocks(s, 'rich');
    expect(pickVein(s, 'rich')).toEqual([]);
    expect(s.veinPending).toBe(false);
    expect(s.rocks).toEqual(preview);
    expect(s.rocks).toHaveLength(st.veins.rich.rocks);
    expect(itemValue(s, 2)).toBeCloseTo(before * (1 + st.veins.rich.value), 9);
    expect(pickVein(s, 'wide')).toBeNull(); // only once per run
  });

  it('Wide has no rocks', () => {
    const s = smelted(4);
    pickVein(s, 'wide');
    expect(s.rocks).toEqual([]);
  });

  it('Strange: 5 rocks and 2 random cards, the same for the same seed', () => {
    const a = smelted(4);
    const b = smelted(4);
    const fl = factoryLevel(a);
    const ca = pickVein(a, 'strange')!;
    expect(pickVein(b, 'strange')).toEqual(ca);
    expect(ca).toHaveLength(st.veins.strange.cards);
    expect(a.cardsPicked).toEqual(ca);
    expect(factoryLevel(a)).toBe(fl + 2);
    expect(a.rocks).toHaveLength(st.veins.strange.rocks);
  });
});

// M17: pad tier filters left with the pads; a smelter's recipe does their job (tests/m17.test.ts).
describe('M13: save', () => {
  it('a v7 save loads with no rocks, and its pads come through as smelters', () => {
    const s = createState(defaultSettings(), 2);
    const slot = [22, 21, 20, 19, 18].find((x) => !s.rocks.includes(x))!;
    placeSmelter(s, 0, slot);
    const v7 = JSON.parse(saveJson(s, defaultPrefs(s.settings), 0));
    v7.version = 7;
    for (const k of ['rockSeed', 'rocks', 'vein', 'veinPending']) delete v7[k];
    v7.machines = [{ type: 'pad', slot, timer: 0 }];
    v7.levels = { minerSpeed: 0, beltSpeed: 0, padHold: 2, deepDrill: 0 };
    const m = migrate(v7);
    expect(m.rocks).toEqual([]);
    expect(m.vein).toBe('normal');
    expect(m.machines[0]).toMatchObject({ type: 'smelter', slot, tier: 0, bin: 0 });
    expect(m.levels.smeltSpeed).toBe(2);
  });
});

describe('M13: bot layouts', () => {
  it('(T) in 3 seeded runs, the bot\'s best smelter layout is different each time', () => {
    const layouts = [1, 2, 3].map((seed) => {
      const r = runBot(defaultSettings(), { seed, maxDays: 0.1 });
      const placed = r.state.smelters.filter((p) => p.slot !== null).map((p) => p.slot!).sort((a, b) => b - a);
      const best = botSmelterLayout(r.state);
      console.log(`seed ${seed}: rocks ${r.state.rocks.join(',')} → best layout ${best.join(',')} (placed ${placed.join(',')})`);
      for (const slot of placed) expect(best).toContain(slot);
      expect(best.some((x) => r.state.rocks.includes(x))).toBe(false);
      return best.join(',');
    });
    expect(new Set(layouts).size).toBe(3);
  });
});
