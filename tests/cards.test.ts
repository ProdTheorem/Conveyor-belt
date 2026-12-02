import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { CARD_IDS, CardId, createState, placePad, placeCompactor, tick, addDebugCoins, SimState } from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { applyCard, availableCards, cardMaxed, currentOffer, pickCard } from '../src/sim/cards';
import { offlineReward, goOffline, collectOffline } from '../src/sim/offline';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';

const HOUR = 3600;

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

/** Coins per game second over `secs`, after `warm` seconds of warm-up. */
function coinsPerSec(s: SimState, warm = 30, secs = 300): number {
  run(s, warm);
  const c0 = s.lifetimeCoins;
  const t0 = s.time;
  run(s, secs);
  return (s.lifetimeCoins - c0) / (s.time - t0);
}

function fresh(seed = 7): SimState {
  return createState(openSettings(), seed);
}

/** 1 miner, no pads used: all iron. The belt is a few levels up, so the miner is under the supply cap. */
function plain(): SimState {
  const s = fresh();
  s.levels.beltSpeed = 5;
  return s;
}

/** 6 miners, `pads` pads on the bottom slots, gold unlocked: pads do the merging. */
function padded(pads = 2, beltLevels = 0): SimState {
  const s = fresh();
  s.coins = 1e9;
  buy(s, 'miners', 'max');
  while (s.pads.length < pads) buy(s, 'pads');
  buy(s, 'tierUnlock');
  for (let k = 0; k < beltLevels; k++) buy(s, 'beltSpeed');
  buy(s, 'minerSpeed', 'max');
  for (let i = 0; i < pads; i++) placePad(s, i, 22 - i);
  return s;
}

/**
 * One scenario per card (CLAUDE.md M6): a state builder, and how it measures coins/s.
 * The card is applied to an identical copy, then both run the same way.
 */
const SCENARIOS: Record<CardId, { build: () => SimState; after?: (s: SimState) => void; measure?: (s: SimState) => number }> = {
  // 1 miner at 1 drop/s, under the supply cap: +25% drops.
  minerRate: { build: plain },
  // 2 miners, belt at 10 slots/s (cap raised for the scenario), 3 pads, hold 8: the pads let some items go
  // before a third arrives. +8 ticks catches more of them.
  padHold: {
    build: () => {
      const s = fresh();
      s.settings.beltSpeedCap = 20;
      s.coins = 1e9;
      buy(s, 'miners');
      while (s.pads.length < 3) buy(s, 'pads');
      buy(s, 'tierUnlock');
      for (let k = 0; k < 9; k++) buy(s, 'beltSpeed');
      buy(s, 'minerSpeed', 'max');
      for (let i = 0; i < 3; i++) placePad(s, i, 22 - i);
      s.coins = 0;
      return s;
    },
  },
  // 6 miners flood a slow belt (blocked): +1 belt level lifts throughput.
  beltLevel: { build: () => { const s = padded(0); s.coins = 0; return s; } },
  freeMiner: { build: plain },
  vault: { build: plain },
  ironValue: { build: plain },
  // Offline coins per second away, 12 h away: the cap goes 8 h → 10 h.
  offlineCap: {
    build: () => { const s = plain(); run(s, 75); return s; },
    measure: (s) => offlineReward(s, 12 * HOUR)!.coins / (12 * HOUR),
  },
  // All tiers unlocked, pads merging: a pop that skips a tier is worth far more.
  popSkip: {
    build: () => { const s = padded(2, 9); buy(s, 'tierUnlock', 'max'); buy(s, 'padHold', 'max'); return s; },
    measure: (s) => coinsPerSec(s, 30, 2000),
  },
  // 6 miners, 2 pads, a Compactor on iron at slot 10: 5 iron per gold instead of 6.
  compactorNeed: {
    build: () => {
      const s = padded(2);
      s.coins = 1e9;
      buy(s, 'compactors');
      placeCompactor(s, 0, 10);
      s.coins = 0;
      return s;
    },
  },
  // 2 placed pads vs 3: the free pad goes on the next slot up.
  freePad: { build: () => padded(2, 9), after: (s) => placePad(s, s.pads.length - 1, 20) },
};

describe('M6 cards', () => {
  it('(T) crossing 2 thresholds at once queues 2 overlays', () => {
    const s = fresh();
    s.settings.debug.addCoins = 5000; // 0 → 5,000 crosses 100 and 1,000
    addDebugCoins(s);
    expect(s.pendingOverlays).toBe(2);
    const first = currentOffer(s)!;
    expect(first).toHaveLength(3);
    expect(new Set(first).size).toBe(3); // 3 different cards
    pickCard(s, 0);
    expect(s.pendingOverlays).toBe(1);
    expect(currentOffer(s)).toHaveLength(3);
    pickCard(s, 1);
    expect(s.pendingOverlays).toBe(0);
    expect(currentOffer(s)).toBeNull();
    expect(s.cardsPicked).toHaveLength(2);
    // Next milestone at 10K, then ×3 past 1M (M10: milestoneGrowth 3).
    s.settings.debug.addCoins = 5000;
    addDebugCoins(s);
    expect(s.pendingOverlays).toBe(1);
    s.lifetimeCoins = 9.9e6;
    s.settings.debug.addCoins = 2e5;
    addDebugCoins(s); // crosses 100K, 1M, 3M, 9M
    expect(s.pendingOverlays).toBe(5);
  });

  it('(T) maxed cards are never offered', () => {
    const s = fresh(3);
    s.lifetimeCoins = 1e80; // more overlays than there are card levels
    s.settings.debug.addCoins = 1;
    addDebugCoins(s);
    let picks = 0;
    while (currentOffer(s)) {
      const offer = currentOffer(s)!;
      for (const id of offer) expect(cardMaxed(s, id)).toBe(false);
      pickCard(s, picks++ % offer.length);
    }
    // Everything ended maxed, and no card went past its max.
    expect(availableCards(s)).toEqual([]);
    for (const id of CARD_IDS) {
      expect(s.cardsPicked.filter((c) => c === id).length).toBeLessThanOrEqual(s.settings.cards[id].max);
    }
    expect(s.miners.length).toBeLessThanOrEqual(s.settings.minerCountMax);
    expect(s.pads.length).toBeLessThanOrEqual(s.settings.padsMax);
    // A free pad is not offered at the pad limit.
    const t = fresh();
    t.coins = 1e9;
    buy(t, 'pads', 'max');
    expect(cardMaxed(t, 'freePad')).toBe(true);
  });

  it('(T) the same seed gives the same offers', () => {
    const offers = (seed: number) => {
      const s = fresh(seed);
      s.lifetimeCoins = 1e12;
      s.settings.debug.addCoins = 1;
      addDebugCoins(s);
      const out: string[][] = [];
      for (let k = 0; k < 8; k++) {
        out.push([...currentOffer(s)!]);
        pickCard(s, k % 3);
      }
      return out;
    };
    expect(offers(42)).toEqual(offers(42));
    expect(offers(42)).not.toEqual(offers(43));
  });

  it('an offer survives save and load, and picks continue identically', () => {
    const s = fresh(9);
    s.settings.debug.addCoins = 5000;
    addDebugCoins(s);
    const offer = [...currentOffer(s)!];
    const json = saveJson(s, defaultPrefs(s.settings), 0);
    const { state } = loadGame(openSettings(), json, 1000);
    expect(currentOffer(state)).toEqual(offer);
    pickCard(s, 2);
    pickCard(state, 2);
    expect(currentOffer(state)).toEqual(currentOffer(s));
  });

  it('a v1 save migrates and queues the cards it had already earned', () => {
    const s = fresh(9);
    const v1 = JSON.parse(saveJson(s, defaultPrefs(s.settings), 0));
    v1.version = 1;
    v1.lifetimeCoins = 5000;
    delete v1.popRngState;
    delete v1.milestonesReached;
    delete v1.cardOffer;
    expect(migrate(structuredClone(v1)).version).toBe(SAVE_VERSION);
    const { state } = loadGame(openSettings(), JSON.stringify(v1), 1000);
    expect(state.pendingOverlays).toBe(2);
  });

  it('cards earned offline queue after Collect', () => {
    const s = plain();
    run(s, 75);
    expect(s.pendingOverlays).toBe(0); // ~75 coins
    goOffline(s, HOUR);
    expect(s.pendingOverlays).toBe(0); // still on the welcome-back pile
    collectOffline(s);
    expect(s.pendingOverlays).toBeGreaterThanOrEqual(2); // 100 and 1K crossed
  });

  describe('(T) each card raises coins/s in its scenario', () => {
    for (const id of CARD_IDS) {
      const sc = SCENARIOS[id];
      it(id, () => {
        const measure = sc.measure ?? ((s: SimState) => coinsPerSec(s));
        const without = sc.build();
        const withCard = sc.build();
        expect(cardMaxed(withCard, id)).toBe(false);
        applyCard(withCard, id);
        sc.after?.(withCard);
        const a = measure(without);
        const b = measure(withCard);
        console.log(`card ${id}: ${a.toFixed(3)} → ${b.toFixed(3)} coins/s (${((b / a - 1) * 100).toFixed(1)}%)`);
        expect(b).toBeGreaterThan(a * 1.01);
      });
    }
  });
});
