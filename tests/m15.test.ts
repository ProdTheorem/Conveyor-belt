import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import {
  CARD_IDS, CHARM_IDS, CharmId, SimState, advance, checkMilestones, clickNugget, compactorNeed, createState, cycleCharm,
  hasCharm, itemValue, minerRate, minerTier, nuggetClickable, placeSmelter, pop, setCharm, spawnItem, tick,
} from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { smeltDown } from '../src/sim/smelt';
import { currentOffer, pickCard } from '../src/sim/cards';
import { saveJson, loadGame, defaultPrefs, migrate } from '../src/sim/save';
import { GUIDE_STEPS, guideStep, skipGuide, startNewGame, updateGuide } from '../src/sim/guide';

/** Real settings (rocks and nuggets on). */
function real(seed = 1): SimState {
  return createState(defaultSettings(), seed);
}

/** No rocks, no nuggets (helpers.openSettings), for rule checks on fixed slots. */
function open(seed = 1): SimState {
  return createState(openSettings(), seed);
}

/** Puts a charm in slot 0, opening it. */
function withCharm(s: SimState, id: CharmId): SimState {
  s.charmSlotsOpen = Math.max(1, s.charmSlotsOpen);
  s.charms[0] = id;
  return s;
}

/** Sets the belt to `speed` slots/s exactly (the cap is lifted for the test). */
function setBeltSpeed(s: SimState, speed: number): void {
  s.settings.beltSpeed = speed;
  s.settings.beltSpeedCap = 1000;
  s.settings.smeltDown.beltCapMax = 1000;
  s.levels.beltSpeed = 0;
}

describe('M15 Geode Nugget', () => {
  it('(T) the nugget is clickable for exactly 10 s and never lost at any belt speed', () => {
    for (const speed of [1, 2, 3.3, 9, 17.28, 40]) {
      const s = real(5);
      setBeltSpeed(s, speed);
      const n = s.settings.nugget;
      const step = 1 / speed;
      let waiting: { landedAt: number; expiresAt: number } | null = null;
      let k = 0;
      while (s.time < 3000) {
        const coins = s.lifetimeCoins;
        const was: { landedAt: number; expiresAt: number } | null = waiting;
        tick(s);
        if (s.nugget && s.nugget !== was) {
          // Landed this tick: it waits exactly waitSeconds of game time.
          expect(s.nugget.expiresAt - s.nugget.landedAt).toBeCloseTo(n.waitSeconds, 9);
          expect(nuggetClickable(s)).toBe(true);
          waiting = s.nugget;
          // Click every other nugget, halfway through its wait.
          if (k++ % 2 === 1) {
            while (s.time < waiting.landedAt + n.waitSeconds / 2) {
              tick(s);
              expect(nuggetClickable(s)).toBe(true);
            }
            expect(clickNugget(s)).toBe(true);
            expect(nuggetClickable(s)).toBe(false);
            waiting = null;
          }
        } else if (was && !s.nugget) {
          // Ignored: it sold on the first tick at or past its 10 s, for sellOres × the Depth ore value.
          expect(s.time).toBeGreaterThanOrEqual(was.expiresAt);
          expect(s.time - step).toBeLessThan(was.expiresAt + 1e-9);
          expect(s.lifetimeCoins - coins).toBeGreaterThanOrEqual(n.sellOres * itemValue(s, minerTier(s)) - 1e-9);
          waiting = null;
        } else if (was) {
          // Still waiting: clickable, and only while under 10 s old.
          expect(s.time).toBeLessThan(was.expiresAt);
          expect(nuggetClickable(s)).toBe(true);
        }
      }
      const st = s.nuggetStats;
      expect(st.landed).toBeGreaterThanOrEqual(10);
      // Never lost: every nugget that landed was clicked, sold, or is still waiting.
      expect(st.clicked + st.sold + (s.nugget ? 1 : 0)).toBe(st.landed);
    }
  });

  it('(T) a belt speed change while a nugget waits keeps the 10 s; game speed 100x loses none', () => {
    const s = real(6);
    setBeltSpeed(s, 2);
    while (!s.nugget) tick(s);
    const { expiresAt } = s.nugget!;
    s.settings.beltSpeed = 37;
    while (s.nugget) {
      expect(s.time).toBeLessThan(expiresAt);
      tick(s);
    }
    expect(s.nuggetStats.sold).toBe(1);

    const f = real(7);
    f.gameSpeed = 100;
    for (let k = 0; k < 60 * 40; k++) advance(f, 1 / 60); // 40 real s = 4,000 game s
    expect(f.nuggetStats.landed).toBeGreaterThanOrEqual(14);
    expect(f.nuggetStats.sold + (f.nugget ? 1 : 0)).toBe(f.nuggetStats.landed);
  });

  it('lands about every 4 minutes, seeded', () => {
    const times = (seed: number) => {
      const s = real(seed);
      const out: number[] = [];
      while (out.length < 5) {
        tick(s);
        if (s.nugget && out[out.length - 1] !== s.nugget.landedAt) out.push(s.nugget.landedAt);
      }
      return out;
    };
    const a = times(3);
    expect(times(3)).toEqual(a);
    const n = defaultSettings().nugget;
    for (let i = 1; i < a.length; i++) {
      const gap = a[i] - a[i - 1] - n.waitSeconds;
      expect(gap).toBeGreaterThanOrEqual(n.intervalSeconds - n.intervalJitter - 1);
      expect(gap).toBeLessThanOrEqual(n.intervalSeconds + n.intervalJitter + 1);
    }
  });

  it('a click gives 60 s of double miner rate, past the supply cap', () => {
    const s = real(8);
    const base = minerRate(s);
    while (!s.nugget) tick(s);
    clickNugget(s);
    expect(minerRate(s)).toBeCloseTo(base * 2, 9);
    const end = s.time + s.settings.nugget.boostSeconds;
    while (s.time < end - 0.6) tick(s);
    expect(minerRate(s)).toBeCloseTo(base * 2, 9);
    while (s.time < end) tick(s);
    expect(minerRate(s)).toBeCloseTo(base, 9);
    expect(clickNugget(s)).toBe(false); // nothing waiting
  });
});

describe('M15 Crystal Charms', () => {
  it('Lucky Pop and Tight Press are charms now, not cards', () => {
    expect(CARD_IDS).not.toContain('popSkip');
    expect(CARD_IDS).not.toContain('compactorNeed');
    expect(CARD_IDS).toHaveLength(8);
    expect(CHARM_IDS).toContain('luckyPop');
    expect(CHARM_IDS).toContain('tightPress');
  });

  it('slots open at the 1K, 100K and 9M milestones and stay open through Smelt Down', () => {
    const s = open();
    const at = [999, 1000, 99_999, 100_000, 8_999_999, 9_000_000];
    const want = [0, 1, 1, 2, 2, 3];
    at.forEach((coins, i) => {
      s.lifetimeCoins = coins;
      checkMilestones(s);
      expect(s.charmSlotsOpen).toBe(want[i]);
    });
    s.diamondsSoldRun = 1e9;
    s.charms = ['hotSmelt', 'luckyPop', 'sideChute'];
    smeltDown(s);
    expect(s.charmSlotsOpen).toBe(3);
    expect(s.charms).toEqual(['hotSmelt', 'luckyPop', 'sideChute']);
  });

  it('swaps only while a card overlay is open, never into a closed slot, never the same charm twice', () => {
    const s = open();
    s.charmSlotsOpen = 2;
    expect(setCharm(s, 0, 'hotSmelt')).toBe(false); // no milestone
    s.pendingOverlays = 1;
    expect(setCharm(s, 0, 'hotSmelt')).toBe(true);
    expect(setCharm(s, 1, 'hotSmelt')).toBe(false); // already in slot 0
    expect(setCharm(s, 2, 'luckyPop')).toBe(false); // slot 3 not open
    expect(cycleCharm(s, 1)).toBe(true);
    expect(s.charms[1]).toBe('copperAsIron'); // cycling skips padPops (in slot 0)
    for (let k = 0; k < CHARM_IDS.length; k++) {
      cycleCharm(s, 1);
      expect(s.charms[1]).not.toBe('hotSmelt');
    }
    // Picking the card closes the overlay: no more swaps.
    while (currentOffer(s)) pickCard(s, 0);
    expect(setCharm(s, 0, null)).toBe(false);
    // A charm in a closed slot does nothing.
    s.charms[2] = 'tightPress';
    expect(hasCharm(s, 'tightPress')).toBe(false);
  });

  // M17: Pad Pops became Hot Smelt.
  it("Hot Smelt: each smelt pays the new item's value on the spot (x2 in all); pops on the belt pay nothing extra", () => {
    const run = (charm: boolean) => {
      const s = open();
      s.miners.length = 0;
      if (charm) withCharm(s, 'hotSmelt');
      placeSmelter(s, 0, 20);
      Object.assign(s.smelters[0], { busy: true, progress: 0.99999 });
      const c = s.lifetimeCoins;
      tick(s);
      expect(s.smelters[0].ready).toEqual([1]);
      return { gain: s.lifetimeCoins - c, value: itemValue(s, 1) };
    };
    expect(run(false).gain).toBe(0);
    const r = run(true);
    expect(r.gain).toBeCloseTo(r.value, 9);
    const s = withCharm(open(), 'hotSmelt');
    spawnItem(s, 0, 10);
    spawnItem(s, 0, 11);
    spawnItem(s, 0, 12);
    const c = s.lifetimeCoins;
    pop(s);
    expect(s.lifetimeCoins).toBe(c);
  });

  it('Copper as Iron: iron and copper mix in a pop, into one tier above the best', () => {
    const s = open();
    s.tierCap = 2;
    spawnItem(s, 0, 10);
    spawnItem(s, 1, 11);
    spawnItem(s, 0, 12);
    expect(pop(s)).toBe(0);
    withCharm(s, 'copperAsIron');
    expect(pop(s)).toBe(1);
    expect(s.slots[12]).toBe(2);
    // Three irons still make copper; never past the cap.
    spawnItem(s, 0, 5);
    spawnItem(s, 0, 6);
    spawnItem(s, 0, 7);
    pop(s);
    expect(s.slots[7]).toBe(1);
    s.tierCap = 1;
    spawnItem(s, 1, 0);
    spawnItem(s, 0, 1);
    spawnItem(s, 0, 2);
    pop(s);
    expect(s.slots.slice(0, 3)).toEqual([1, 0, 0]);
  });

  it('Twin Drop: miners drop pairs at half rate', () => {
    const s = withCharm(open(), 'twinDrop');
    expect(minerRate(s)).toBeCloseTo(minerRate(open()) * s.settings.charms.twinDrop.rate, 9);
    s.miners[0].progress = 1;
    tick(s);
    expect(s.slots[0]).toBe(0);
    expect(s.slots[1]).toBe(0);
    // Both slots must be free: an item moving into the slot below blocks the pair.
    const b = withCharm(open(), 'twinDrop');
    b.miners[0].progress = 1;
    spawnItem(b, 0, 0);
    tick(b);
    expect(b.slots[1]).toBe(0);
    expect(b.slots[0]).toBeNull();
    expect(b.miners[0].progress).toBe(1);
  });

  it('Lucky Pop: a pop can skip a tier, within the cap', () => {
    const s = withCharm(open(), 'luckyPop');
    s.settings.charms.luckyPop.chance = 1;
    s.tierCap = 4;
    spawnItem(s, 0, 10);
    spawnItem(s, 0, 11);
    spawnItem(s, 0, 12);
    pop(s);
    expect(s.slots[12]).toBe(2);
    s.tierCap = 1;
    spawnItem(s, 0, 0);
    spawnItem(s, 0, 1);
    spawnItem(s, 0, 2);
    pop(s);
    expect(s.slots[2]).toBe(1);
  });

  it('Tight Press: Compactors need 5', () => {
    const s = open();
    expect(compactorNeed(s)).toBe(6);
    withCharm(s, 'tightPress');
    expect(compactorNeed(s)).toBe(5);
  });

  it('Side Chute: a miner whose slot is full drops into the slot below', () => {
    const blocked = (charm: boolean) => {
      const s = open();
      if (charm) withCharm(s, 'sideChute');
      s.miners = [{ slot: 3, progress: 1 }];
      spawnItem(s, 1, 2); // a copper moves onto the miner's slot this tick
      tick(s);
      return s;
    };
    const plain = blocked(false);
    expect(plain.slots[3]).toBe(1);
    expect(plain.miners[0].progress).toBe(1); // still holding its item
    expect(plain.slots[4]).toBeNull();
    const chute = blocked(true);
    expect(chute.slots[4]).toBe(0);
    expect(chute.miners[0].progress).toBeLessThan(1);
  });

  // M17: only Hot Smelt here. Copper as Iron works on belt pops, which are rare beside smelters (its rule test
  // above still holds).
  it('Hot Smelt raises coins/s on a belt of smelters', () => {
    const rate = (charm: CharmId | null) => {
      const s = open(3);
      s.coins = 1e12;
      buy(s, 'miners', 'max');
      while (s.smelters.length < 6) buy(s, 'smelters');
      while (s.tierCap < 4) buy(s, 'tierUnlock');
      for (let k = 0; k < 9; k++) buy(s, 'beltSpeed');
      buy(s, 'minerSpeed', 'max');
      for (let k = 0; k < 4; k++) buy(s, 'smeltSpeed');
      // A chain: iron, iron, copper, copper, gold, emerald from the top.
      [0, 0, 1, 1, 2, 3].forEach((tier, i) => {
        placeSmelter(s, i, 17 + i);
        s.smelters[i].tier = tier;
      });
      if (charm) withCharm(s, charm);
      while (s.time < 60) tick(s);
      const c0 = s.lifetimeCoins;
      while (s.time < 360) tick(s);
      return (s.lifetimeCoins - c0) / 300;
    };
    const base = rate(null);
    for (const id of ['hotSmelt'] as const) {
      const r = rate(id);
      console.log(`charm ${id}: ${base.toFixed(1)} → ${r.toFixed(1)} coins/s`);
      expect(r).toBeGreaterThan(base * 1.2);
    }
  });

  it('charms, nugget and guide survive save and load; a v9 save opens the slots it earned', () => {
    const s = real(9);
    while (!s.nugget) tick(s);
    clickNugget(s);
    while (!s.nugget) tick(s);
    s.charmSlotsOpen = 2;
    s.charms = ['twinDrop', 'sideChute', null];
    s.guideStep = 2;
    const a = saveJson(s, defaultPrefs(s.settings), 0);
    const { state } = loadGame(defaultSettings(), a, 1000);
    expect(state.charms).toEqual(s.charms);
    expect(state.nugget).toEqual(s.nugget);
    expect(state.nuggetBoostUntil).toBe(s.nuggetBoostUntil);
    expect(state.guideStep).toBe(2);
    expect(saveJson(state, defaultPrefs(s.settings), 0)).toBe(a);

    const v9 = JSON.parse(a);
    v9.version = 9;
    for (const k of ['charms', 'charmSlotsOpen', 'nugget', 'nuggetNextAt', 'nuggetBoostUntil', 'nuggetRngState', 'guideStep']) {
      delete v9[k];
    }
    v9.milestonesReached = 4; // 100, 1K, 10K, 100K passed
    v9.lifetimeCoins = 150_000;
    v9.cardOffer = ['popSkip', 'vault', 'smeltSpeed'];
    expect(migrate(structuredClone(v9)).guideStep).toBe(GUIDE_STEPS.length);
    const m = loadGame(defaultSettings(), JSON.stringify(v9), 1000).state;
    expect(m.charmSlotsOpen).toBe(2);
    expect(m.charms).toEqual([null, null, null]);
    expect(m.cardOffer).toBeNull(); // redrawn: it showed a card that is now a charm
    expect(m.nuggetNextAt).toBeGreaterThan(m.time);
    expect(guideStep(m)).toBeNull();
  });
});

describe('M15 onboarding guide', () => {
  it('a new save starts with the free smelter beside the belt; first copper within 60 s for 20 seeds (rocks on)', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = real(seed);
      const slot = startNewGame(s);
      expect(slot).not.toBeNull();
      expect(slot!).toBeGreaterThanOrEqual(s.settings.guide.smelterSlotMin);
      while (s.tierMerges[0] === 0 && s.time < 120) tick(s);
      expect(s.time).toBeLessThanOrEqual(60);
    }
  });

  it('5 steps in order: watch a smelt, place a smelter, buy a miner, buy belt speed, open the shop tabs', () => {
    const s = real(2);
    startNewGame(s);
    expect(guideStep(s)).toBe('smelt');
    // Buying ahead doesn't skip the smelt.
    s.coins = 1e6;
    buy(s, 'miners');
    updateGuide(s);
    expect(guideStep(s)).toBe('smelt');
    while (s.tierMerges[0] === 0) tick(s);
    updateGuide(s);
    expect(guideStep(s)).toBe('smelter'); // the miner step waits its turn
    buy(s, 'smelters');
    const free = [21, 20, 19, 18, 17, 16, 15, 14].find((i) => placeSmelter(s, s.smelters.length - 1, i));
    expect(free).toBeDefined();
    updateGuide(s);
    expect(guideStep(s)).toBe('belt'); // the miner was already bought
    buy(s, 'beltSpeed');
    updateGuide(s);
    expect(guideStep(s)).toBe('tabs');
    updateGuide(s, new Set(['Miners', 'Belt']));
    expect(guideStep(s)).toBe('tabs');
    updateGuide(s, new Set(['Miners', 'Belt', 'Machines']));
    expect(guideStep(s)).toBeNull();
  });

  it('skippable', () => {
    const s = real(3);
    startNewGame(s);
    skipGuide(s);
    expect(guideStep(s)).toBeNull();
    expect(updateGuide(s)).toBe(false);
  });

  it('the free smelter goes to the next free slot up when a rock sits on its slot', () => {
    const s = real(4);
    s.rocks = [16, 15];
    expect(startNewGame(s)).toBe(14);
  });
});
