import { describe, it, expect, beforeAll } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import {
  createState, tick, placePad, placeCompactor, beltCap, minerRate, minerRateRaw, minerRateCap, minerTier, minersBlocked,
  itemValue, milestoneAt, padAt, SimState,
} from '../src/sim/sim';
import { buy, costAt, level, maxLevel, isMaxed } from '../src/sim/shop';
import { applyCard, factoryLevel } from '../src/sim/cards';
import { smeltDown, restoreBlueprint, blueprintMissing } from '../src/sim/smelt';
import { goOffline, collectOffline } from '../src/sim/offline';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';
import { runBot, BotResult } from '../src/sim/bot';
import { pickVein } from '../src/sim/veins';

const DAY = 86400;

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

/** Smelts `n` times (thresholds met by fiat). */
function smeltTimes(s: SimState, n: number): void {
  for (let k = 0; k < n; k++) {
    s.diamondsSoldRun = 1e12;
    expect(smeltDown(s)).toBe(true);
    pickVein(s, 'wide'); // M13: an open belt, as these tests were written for
  }
}

describe('M10: bot sim (1M diamonds, 70% offline)', () => {
  let r: BotResult;
  beforeAll(() => {
    r = runBot(defaultSettings(), { seed: 1, offlineShare: 0.7 });
    console.log(r.log.join('\n'));
    console.log(r.events.map((e) => `${(e.t / DAY).toFixed(2)}d ${e.kind}`).join(' | '));
  }, 180_000);

  it('(T) bot sim reaches 1M diamonds in 14 to 21 days of simulated play, with 70% offline', () => {
    console.log(`reached ${r.reached} in ${r.days.toFixed(2)} days, diamonds sold ${Math.floor(r.state.diamondsSold)}`);
    expect(r.reached).toBe(true);
    expect(r.state.diamondsSold).toBeGreaterThanOrEqual(1_000_000);
    expect(r.days).toBeGreaterThanOrEqual(14);
    expect(r.days).toBeLessThanOrEqual(21);
  });

  it('(T) in that run, the bot makes a new kind of purchase or choice at least every 2 days', () => {
    // Kinds: first buy of each upgrade, each tier unlock, first pick of each card, each Smelt Down, first blueprint.
    const times = [0, ...r.events.map((e) => e.t), r.days * DAY];
    let worst = 0;
    for (let k = 1; k < times.length; k++) worst = Math.max(worst, times[k] - times[k - 1]);
    console.log(`${r.events.length} new kinds; longest gap ${(worst / DAY).toFixed(2)} days`);
    expect(worst).toBeLessThanOrEqual(2 * DAY);
  });
});

describe('M10: Deep Drill', () => {
  it('costs 1,000 × 1.18^level × (1 + Depth) and has no max', () => {
    const s = createState(openSettings(), 1);
    for (const depth of [0, 1, 2, 3]) {
      s.depth = depth;
      for (const n of [0, 1, 5, 40]) expect(costAt(s, 'deepDrill', n)).toBeCloseTo(1000 * Math.pow(1.18, n) * (1 + depth), 6);
    }
    expect(maxLevel(s, 'deepDrill')).toBe(Infinity);
    s.depth = 0;
    s.coins = 1e30;
    expect(buy(s, 'deepDrill', 'max')).toBeGreaterThan(300);
    expect(isMaxed(s, 'deepDrill')).toBe(false);
    expect(s.coins).toBeGreaterThanOrEqual(0);
  });

  it('adds +5% miner rate per level', () => {
    const s = createState(openSettings(), 1);
    const base = minerRateRaw(s);
    s.levels.deepDrill = 7;
    expect(minerRateRaw(s)).toBeCloseTo(base * 1.35, 9);
  });

  it('(T) Deep Drill always raises coins/s in a scenario where miners are not blocked', () => {
    // Every Depth, a few miner counts and drill levels: miners under the supply cap, belt mostly empty.
    let checked = 0;
    for (const depth of [0, 1, 2, 3]) {
      for (const miners of [1, 2, 3]) {
        for (const drill of [0, 3, 10]) {
          const make = (lv: number) => {
            const s = createState(openSettings(), 11);
            s.depth = depth;
            s.coins = 1e15;
            buy(s, 'beltSpeed', 'max');
            for (let k = 1; k < miners; k++) buy(s, 'miners');
            s.levels.deepDrill = lv;
            s.coins = 0;
            return s;
          };
          const a = make(drill);
          const b = make(drill + 1);
          if (minerRateRaw(b) > minerRateCap(b)) continue; // capped: not this scenario
          run(a, 20);
          run(b, 20);
          const ca = a.lifetimeCoins;
          const cb = b.lifetimeCoins;
          run(a, 300);
          run(b, 300);
          expect(minersBlocked(a)).toBeLessThan(0.05);
          expect(minersBlocked(b)).toBeLessThan(0.05);
          expect(minerRate(b)).toBeGreaterThan(minerRate(a));
          expect(b.lifetimeCoins - cb).toBeGreaterThan(a.lifetimeCoins - ca);
          checked++;
        }
      }
    }
    console.log(`Deep Drill raised coins/s in all ${checked} unblocked scenarios`);
    expect(checked).toBeGreaterThanOrEqual(24);
  });
});

describe('M10: Cores, Depth 3, cards', () => {
  it('each Core adds +1 belt speed cap (max 40) and +10% miner rate', () => {
    const s = createState(openSettings(), 1);
    const st = s.settings;
    const rate = minerRateRaw(s);
    const cap = beltCap(s);
    s.cores = 3;
    expect(minerRateRaw(s)).toBeCloseTo(rate * 1.3, 9);
    expect(beltCap(s)).toBe(cap + 3 * st.coreBeltCap);
    s.cores = 200;
    s.smelts = 200;
    expect(beltCap(s)).toBe(40);
  });

  it('Depth 3 comes with the 3rd Smelt Down; miners drop emerald', () => {
    const s = createState(openSettings(), 4);
    smeltTimes(s, 2);
    expect(s.depth).toBe(2);
    smeltTimes(s, 1);
    expect(s.depth).toBe(3);
    expect(minerTier(s)).toBe(3);
    expect(s.tierCap).toBe(1); // unlocks are kept only if bought; none were
    run(s, 5);
    const items = s.slots.filter((x) => x !== null);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((x) => x === 3)).toBe(true);
    smeltTimes(s, 2);
    expect(s.depth).toBe(3); // max
  });

  it('card thresholds grow ×3 after 1M', () => {
    const s = createState(openSettings(), 1);
    expect([4, 5, 6, 7].map((n) => milestoneAt(s, n))).toEqual([1e6, 3e6, 9e6, 27e6]);
  });

  it('"base ore value ×2" doubles the tier miners drop, at every Depth', () => {
    for (const depth of [0, 1, 2, 3]) {
      const s = createState(openSettings(), 1);
      s.depth = depth;
      const ore = minerTier(s);
      const other = ore === 4 ? 3 : ore + 1;
      const v = itemValue(s, ore);
      const w = itemValue(s, other);
      applyCard(s, 'ironValue');
      expect(itemValue(s, ore)).toBeCloseTo(v * 2, 9);
      expect(itemValue(s, other)).toBeCloseTo(w, 9);
    }
  });

  it('Factory Level is kept through Smelt Down; card effects reset', () => {
    const s = createState(openSettings(), 1);
    applyCard(s, 'vault');
    applyCard(s, 'minerRate');
    expect(factoryLevel(s)).toBe(2);
    smeltTimes(s, 1);
    expect(s.cardsPicked).toEqual([]);
    expect(factoryLevel(s)).toBe(2);
    applyCard(s, 'padHold');
    smeltTimes(s, 1);
    expect(factoryLevel(s)).toBe(3);
  });

  it('only real diamonds sold count toward 1M (the offline pile counts toward Smelt Down only)', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    for (let k = 0; k < 60; k++) {
      s.slots[23] = 4;
      run(s, 1);
    }
    const real = s.diamondsSold;
    expect(real).toBeGreaterThan(0);
    goOffline(s, 3600);
    const pile = s.pendingOffline!.diamonds;
    expect(pile).toBeGreaterThan(0);
    const runBefore = s.diamondsSoldRun;
    collectOffline(s);
    expect(s.diamondsSold).toBe(real);
    expect(s.diamondsSoldRun).toBe(runBefore + pile);
  });
});

describe('M10: Blueprint', () => {
  /** A run with pads on `slots`, smelted with enough coins kept aside to test restoring. */
  function smeltedWith(slots: number[]): SimState {
    const s = createState(openSettings(), 6);
    s.coins = 1e12;
    buy(s, 'pads', 'max');
    slots.forEach((slot, i) => placePad(s, i, slot));
    smeltTimes(s, 1);
    return s;
  }

  it('(T) Blueprint restores the same pad slots, minus blocked ones', () => {
    const layout = [22, 21, 19, 16, 11, 4];
    const s = smeltedWith(layout);
    expect(s.blueprint).toEqual([...layout].sort((a, b) => a - b));
    expect(s.pads.every((p) => p.slot === null)).toBe(true);
    // Block slot 16 with a Compactor.
    s.coins = 1e9;
    buy(s, 'compactors');
    placeCompactor(s, 0, 16);
    s.coins = 1e9;
    const coins = s.coins;
    const placed = restoreBlueprint(s);
    const want = layout.filter((x) => x !== 16);
    expect([...placed].sort((a, b) => a - b)).toEqual([...want].sort((a, b) => a - b));
    expect(s.pads.filter((p) => p.slot !== null).map((p) => p.slot).sort((a, b) => a! - b!)).toEqual([...want].sort((a, b) => a - b));
    expect(padAt(s, 16)).toBeUndefined();
    // Normal prices: 1 free pad, then 4 bought at 25 × 3^n.
    let paid = 0;
    for (let n = 0; n < want.length - 1; n++) paid += costAt(s, 'pads', n);
    expect(coins - s.coins).toBeCloseTo(paid, 6);
    expect(level(s, 'pads')).toBe(want.length - 1);
    expect(blueprintMissing(s)).toEqual([16]);
  });

  it('places what you can afford, nearest the Vault first, and finishes later', () => {
    const s = smeltedWith([22, 20, 18]);
    s.coins = costAt(s, 'pads', 0); // the free pad plus one bought
    expect(restoreBlueprint(s)).toEqual([22, 20]);
    expect(s.coins).toBe(0);
    expect(blueprintMissing(s)).toEqual([18]);
    s.coins = costAt(s, 'pads', 1);
    expect(restoreBlueprint(s)).toEqual([18]);
    expect(blueprintMissing(s)).toEqual([]);
  });

  it('a pad that sits on a blueprint slot already counts as restored', () => {
    const s = smeltedWith([22, 21]);
    placePad(s, 0, 22);
    s.coins = 1e9;
    expect(restoreBlueprint(s)).toEqual([21]);
  });
});

describe('M10: pads never jam the belt', () => {
  it('a same-tier pair with a higher tier behind it is let go; a lower tier behind it is held', () => {
    const st = openSettings();
    const s = createState(st, 1);
    s.miners.length = 0;
    s.tierCap = 4;
    placePad(s, 0, 21);
    // Emerald, emerald, diamond (slots 21, 20, 19): the pair can never become three.
    s.slots[21] = 3;
    s.slots[20] = 3;
    s.slots[19] = 4;
    s.pads[0].timer = 50;
    tick(s);
    expect(s.slots[22]).toBe(3);
    // Emerald, emerald, gold: three golds behind can still merge into the third emerald, so it holds.
    const t = createState(st, 1);
    t.miners.length = 0;
    t.tierCap = 4;
    placePad(t, 0, 21);
    t.slots[21] = 3;
    t.slots[20] = 3;
    t.slots[19] = 2;
    t.pads[0].timer = 50;
    tick(t);
    expect(t.slots[21]).toBe(3);
    expect(t.slots[22]).toBeNull();
  });

  it('a full Depth 3 belt keeps flowing: no long blocked spells', () => {
    const s = createState(openSettings(), 1);
    s.coins = 1e15;
    smeltTimes(s, 6);
    s.coins = 1e15;
    for (const id of ['miners', 'beltSpeed', 'tierUnlock', 'pads', 'padHold', 'minerSpeed'] as const) buy(s, id, 'max');
    for (let i = 0; i < 6; i++) placePad(s, i, 22 - i);
    let worst = 0;
    for (let k = 0; k < 60; k++) {
      run(s, 10);
      worst = Math.max(worst, minersBlocked(s));
    }
    console.log(`worst 10 s miners blocked: ${(worst * 100).toFixed(0)}%`);
    expect(worst).toBeLessThan(0.5);
  });
});

describe('M10: save v5', () => {
  it('Deep Drill, Factory Level kept and the blueprint survive save and load', () => {
    const s = createState(openSettings(), 8);
    s.coins = 1e9;
    buy(s, 'pads', 'max');
    placePad(s, 0, 22);
    placePad(s, 1, 19);
    applyCard(s, 'vault');
    smeltTimes(s, 1);
    s.coins = 1e7;
    buy(s, 'deepDrill', 1);
    const json = saveJson(s, defaultPrefs(s.settings), 1000);
    const { state } = loadGame(openSettings(), json, 1000);
    expect(state.levels.deepDrill).toBe(1);
    expect(factoryLevel(state)).toBe(1);
    expect(state.blueprint).toEqual([19, 22]);
    expect(saveJson(state, defaultPrefs(state.settings), 1000)).toBe(json);
  });

  it('a v4 save migrates to v5', () => {
    const s = createState(openSettings(), 2);
    const d = JSON.parse(saveJson(s, defaultPrefs(s.settings), 0));
    d.version = 4;
    delete d.levels.deepDrill;
    delete d.factoryLevelKept;
    delete d.blueprint;
    const m = migrate(d);
    expect(m.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(5);
    expect(m.levels.deepDrill).toBe(0);
    expect(m.factoryLevelKept).toBe(0);
    expect(m.blueprint).toBeNull();
  });
});
