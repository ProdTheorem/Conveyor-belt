import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, tick, SimState, TIER_NAMES, diamondWorth, pop } from '../src/sim/sim';
import { buy, costAt } from '../src/sim/shop';
import { runBot } from '../src/sim/bot';
import { TIER_SHAPES } from '../src/game/geode';
import { PALETTE } from '../src/game/palette';

const DIAMOND = 4;
const PRISM = 5;
const STARSTONE = 6;
const DAY = 86400;

/** Sells one item on the belt: put it in the bottom slot and tick. */
function sellOne(s: SimState, tier: number): void {
  s.slots[s.slots.length - 1] = tier;
  tick(s);
}

describe('M14: Above diamond', () => {
  it('two new tiers: Prism 1,024 and Starstone 4,096; unlocks cost 2M and 50M', () => {
    const s = createState(openSettings(), 1);
    expect(TIER_NAMES.slice(PRISM)).toEqual(['Prism', 'Starstone']);
    expect(s.settings.tierValues.slice(PRISM)).toEqual([1024, 4096]);
    expect([3, 4].map((n) => costAt(s, 'tierUnlock', n))).toEqual([2_000_000, 50_000_000]);
    s.coins = 52_054_200;
    expect(buy(s, 'tierUnlock', 'max')).toBe(5);
    expect(s.tierCap).toBe(STARSTONE);
    expect(s.coins).toBe(0);
  });

  it('3 diamonds pop into a Prism, 3 Prisms into a Starstone, only once unlocked', () => {
    const s = createState(openSettings(), 1);
    s.tierCap = DIAMOND;
    s.slots.fill(null);
    s.slots[20] = DIAMOND; s.slots[21] = DIAMOND; s.slots[22] = DIAMOND;
    expect(pop(s)).toBe(0);
    s.tierCap = PRISM;
    expect(pop(s)).toBe(1);
    expect(s.slots[22]).toBe(PRISM);
    s.slots[20] = PRISM; s.slots[21] = PRISM;
    expect(pop(s)).toBe(0); // Starstone not unlocked
    s.tierCap = STARSTONE;
    expect(pop(s)).toBe(1);
    expect(s.slots[22]).toBe(STARSTONE);
  });

  it('(T) selling 1 Prism adds exactly 3 to the diamond counter', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    sellOne(s, PRISM);
    expect(s.diamondsSold).toBe(3);
    expect(s.diamondsSoldRun).toBe(3);
  });

  it('a Starstone adds 9, a diamond 1, lower tiers 0', () => {
    const s = createState(openSettings(), 1);
    expect([0, 1, 2, 3, 4, 5, 6].map((t) => diamondWorth(s, t))).toEqual([0, 0, 0, 0, 1, 3, 9]);
    s.miners.length = 0;
    sellOne(s, STARSTONE);
    expect(s.diamondsSold).toBe(9);
  });

  it('a Prism that jumps past a Diamond Moment threshold still fires it, once', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    s.sessionDiamond = true;
    s.diamondsSold = 998;
    sellOne(s, PRISM); // 998 → 1001 crosses 1,000
    expect(s.diamondMoments.map((m) => m.threshold)).toEqual([1000]);
    s.diamondMoments.length = 0;
    sellOne(s, PRISM);
    expect(s.diamondMoments).toEqual([]);
  });

  it('new shapes and colours: Prism triangle 22 px, Starstone 8-point star 24 px', () => {
    const st = defaultSettings();
    expect(TIER_SHAPES[PRISM]).toHaveLength(3);
    expect(TIER_SHAPES[STARSTONE]).toHaveLength(16);
    expect(st.look.tierSizePx.slice(PRISM)).toEqual([22, 24]);
    expect(PALETTE.tiers).toHaveLength(st.tierValues.length);
    expect(new Set(PALETTE.tiers).size).toBe(st.tierValues.length);
    for (const list of [st.look.glowPx, st.look.tierSizePx, st.juice.sparks]) expect(list).toHaveLength(st.tierValues.length);
  });

  it('(T) bot reaches the first Prism within 3 days of simulated play', () => {
    const r = runBot(defaultSettings(), { seed: 1, offlineShare: 0.7, maxDays: 3 });
    const first = r.events.find((e) => e.kind === 'made:Prism');
    console.log(`first Prism made at day ${first ? (first.t / DAY).toFixed(2) : 'never'}`);
    expect(first).toBeDefined();
    expect(first!.t).toBeLessThanOrEqual(3 * DAY);
  }, 120_000);
});
