import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import {
  createState, generateRocks, tick, placePad, placeCompactor, canPlacePad, padHolds, setPadFilter, cyclePadFilter,
  itemValue, rng, SimState,
} from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { smeltDown } from '../src/sim/smelt';
import { pickVein, veinRocks } from '../src/sim/veins';
import { factoryLevel } from '../src/sim/cards';
import { saveJson, loadGame, defaultPrefs, migrate } from '../src/sim/save';
import { runBot, botPadLayout } from '../src/sim/bot';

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

  it('rocks block pads and Compactors, but items pass over them', () => {
    const s = createState(defaultSettings(), 3);
    const rock = s.rocks.find((r) => r >= 16)!;
    expect(canPlacePad(s, 0, rock)).toBe(false);
    expect(placePad(s, 0, rock)).toBe(false);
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

describe('M13: pad tier filter', () => {
  it('a filter cycles any → iron → … → the tier below the cap → any', () => {
    const s = createState(defaultSettings(), 1);
    s.tierCap = 3;
    const seen = [];
    for (let k = 0; k < 5; k++) { cyclePadFilter(s, 0); seen.push(s.pads[0].filter); }
    expect(seen).toEqual([0, 1, 2, null, 0]);
    expect(setPadFilter(s, 0, 3)).toBe(false); // the cap tier never merges, so a pad can't hold it
  });

  it('a copper pad lets iron through and holds copper', () => {
    const s = createState(defaultSettings(), 1);
    s.rocks = [];
    s.miners.length = 0;
    s.tierCap = 2;
    placePad(s, 0, 21);
    setPadFilter(s, 0, 1);
    s.slots[21] = 0;
    s.pads[0].timer = 50;
    tick(s);
    expect(s.slots[21]).toBeNull();
    s.slots[21] = 1;
    s.pads[0].timer = 50;
    tick(s);
    expect(s.slots[21]).toBe(1);
  });

  it('(T) a filtered pad never holds an item of another tier', () => {
    const s = createState(defaultSettings(), 7);
    s.rocks = [];
    s.tierCap = 4;
    s.coins = 1e12;
    buy(s, 'miners', 'max');
    buy(s, 'pads', 'max');
    buy(s, 'padHold', 'max');
    // Pads off the miner slots, filters iron, copper, gold, emerald and any.
    const slots = [22, 21, 20, 19, 17, 16, 14, 13];
    slots.forEach((slot, i) => {
      placePad(s, i, slot);
      setPadFilter(s, i, i < 7 ? i % 4 : null);
    });
    let r = 12345;
    let held = 0;
    let checked = 0;
    for (let n = 0; n < 50_000; n++) {
      // Random items of every tier so off-tier items keep reaching filtered pads.
      const [x, next] = rng(r);
      r = next;
      const slot = Math.floor(x * 12);
      if (s.slots[slot] === null) s.slots[slot] = Math.floor((x * 997) % 1 * 4);
      const before = s.pads.map((p) => (p.slot === null ? null : { slot: p.slot, item: s.slots[p.slot], below: s.slots[p.slot + 1] }));
      for (const p of s.pads) {
        if (p.slot === null || p.filter === null) continue;
        if (padHolds(s, p, p.slot)) {
          held++;
          expect(s.slots[p.slot]).toBe(p.filter);
        }
      }
      tick(s);
      // Seen from outside: an off-tier item on a filtered pad with an empty slot below has always moved on.
      s.pads.forEach((p, i) => {
        const b = before[i];
        if (!b || p.filter === null || b.item === null || b.item === p.filter || b.below !== null) return;
        checked++;
        const now = s.slots[b.slot];
        expect(now === null || s.moved[b.slot] || s.popEvents.some((e) => e.slot === b.slot)).toBe(true);
      });
      s.popEvents.length = 0;
    }
    console.log(`filtered pads held ${held} times (always their tier); ${checked} off-tier items checked`);
    expect(held).toBeGreaterThan(1000);
    expect(checked).toBeGreaterThan(1000);
  });

  it('filters survive save and load; a v7 save loads with no filters and no rocks', () => {
    const s = createState(defaultSettings(), 2);
    const slot = [22, 21, 20, 19, 18].find((x) => !s.rocks.includes(x))!;
    placePad(s, 0, slot);
    setPadFilter(s, 0, 0);
    const json = saveJson(s, defaultPrefs(s.settings), 0);
    const { state } = loadGame(s.settings, json, 0);
    expect(state.pads[0]).toEqual(s.pads[0]);
    expect(saveJson(state, defaultPrefs(s.settings), 0)).toBe(json);
    const v7 = JSON.parse(json);
    v7.version = 7;
    for (const k of ['rockSeed', 'rocks', 'vein', 'veinPending']) delete v7[k];
    for (const m of v7.machines) delete m.filter;
    const m = migrate(v7);
    expect(m.rocks).toEqual([]);
    expect(m.vein).toBe('normal');
    expect(m.machines[0]).toMatchObject({ type: 'pad', filter: null });
  });
});

describe('M13: bot layouts', () => {
  it('(T) in 3 seeded runs, the bot\'s best pad layout is different each time', () => {
    const layouts = [1, 2, 3].map((seed) => {
      const r = runBot(defaultSettings(), { seed, maxDays: 0.1 });
      const placed = r.state.pads.filter((p) => p.slot !== null).map((p) => p.slot!).sort((a, b) => b - a);
      const best = botPadLayout(r.state);
      console.log(`seed ${seed}: rocks ${r.state.rocks.join(',')} → best layout ${best.join(',')} (placed ${placed.join(',')})`);
      for (const slot of placed) expect(best).toContain(slot);
      expect(best.some((x) => r.state.rocks.includes(x))).toBe(false);
      return best.join(',');
    });
    expect(new Set(layouts).size).toBe(3);
  });
});
