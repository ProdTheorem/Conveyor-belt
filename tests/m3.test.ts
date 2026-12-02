import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, tick, placePad, beltSpeed, minerRate, padHoldTicks, minersBlocked, SimState } from '../src/sim/sim';
import { buy, quote, costAt, level, maxLevel, isMaxed, UPGRADES, UpgradeId } from '../src/sim/shop';

const GROWTH: { id: UpgradeId; key: 'miner' | 'minerSpeed' | 'beltSpeed' | 'pad' | 'padHold' | 'compactor' }[] = [
  { id: 'miners', key: 'miner' },
  { id: 'minerSpeed', key: 'minerSpeed' },
  { id: 'beltSpeed', key: 'beltSpeed' },
  { id: 'pads', key: 'pad' },
  { id: 'padHold', key: 'padHold' },
  { id: 'compactors', key: 'compactor' },
];

/** Runs whole ticks for `seconds` of game time. */
function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

/** 6 miners, every pad owned, all tiers unlocked, 4 pads spaced every other slot near the Vault. */
function scenario(rate: number, speed: number, hold: number): SimState {
  const st = openSettings();
  st.minerRate = rate;
  st.beltSpeed = speed;
  st.beltSpeedCap = Math.max(st.beltSpeedCap, speed); // the scenario's speed, not the start cap
  st.padHoldTicks = hold;
  st.padHoldMax = Math.max(st.padHoldMax, hold);
  const s = createState(st);
  s.coins = 1e12;
  buy(s, 'miners', 'max');
  buy(s, 'pads', 'max');
  buy(s, 'tierUnlock', 'max');
  s.coins = 0;
  [16, 18, 20, 22].forEach((slot, i) => placePad(s, i, slot));
  return s;
}

/** Coins/s and diamonds/s over 120 s after a 30 s warm-up. */
function measure(s: SimState): { coins: number; diamonds: number } {
  run(s, 30);
  const c = s.coins;
  const d = s.diamondsSold;
  run(s, 120);
  return { coins: (s.coins - c) / 120, diamonds: (s.diamondsSold - d) / 120 };
}

describe('M3 shop', () => {
  it('cost of level n = base × growth^n for every upgrade', () => {
    const s = createState(openSettings());
    for (const { id, key } of GROWTH) {
      const c = s.settings.cost[key];
      for (let n = 0; n < 20; n++) expect(costAt(s, id, n)).toBeCloseTo(c.base * Math.pow(c.growth, n), 9);
    }
    // Buying really charges that price, level by level.
    for (const { id, key } of GROWTH) {
      const t = createState(openSettings());
      const c = t.settings.cost[key];
      for (let n = 0; n < Math.min(5, maxLevel(t, id)); n++) {
        const price = c.base * Math.pow(c.growth, n);
        t.coins = price;
        expect(buy(t, id, 1)).toBe(1);
        expect(t.coins).toBeCloseTo(0, 9);
        expect(level(t, id)).toBe(n + 1);
      }
    }
    // Tier unlocks use their fixed price list (gold 200, emerald 4,000, diamond 50,000).
    expect([0, 1, 2].map((n) => costAt(s, 'tierUnlock', n))).toEqual([200, 4000, 50000]);
  });

  it('upgrades change the sim: miner rate ×1.15, belt ×1.2 up to its cap, pad hold +8 up to its max', () => {
    const s = createState(openSettings());
    s.coins = 1e15;
    buy(s, 'beltSpeed', 1);
    expect(beltSpeed(s)).toBeCloseTo(2.4, 9);
    buy(s, 'minerSpeed', 1); // under the supply cap now that the belt is faster
    expect(minerRate(s)).toBeCloseTo(1.15, 9);
    buy(s, 'beltSpeed', 'max');
    expect(beltSpeed(s)).toBe(s.settings.beltSpeedCap);
    expect(isMaxed(s, 'beltSpeed')).toBe(true);
    buy(s, 'padHold', 'max');
    expect(padHoldTicks(s)).toBe(s.settings.padHoldMax);
    buy(s, 'tierUnlock', 'max');
    expect(s.tierCap).toBe(s.settings.tierValues.length - 1);
    expect(buy(s, 'tierUnlock', 1)).toBe(0);
  });

  it('Max buys the most levels you can afford; x10 is all-or-nothing; coins never go below 0', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let trial = 0; trial < 500; trial++) {
      const s = createState(openSettings());
      const u = UPGRADES[trial % UPGRADES.length].id;
      s.coins = Math.floor(rnd() ** 3 * 2e5);
      const coins = s.coins;
      const lv = level(s, u);
      const got = buy(s, u, 'max');
      expect(s.coins).toBeGreaterThanOrEqual(0);
      // Paid exactly the sum of the levels bought.
      let paid = 0;
      for (let k = 0; k < got; k++) paid += costAt(s, u, lv + k);
      expect(coins - s.coins).toBeCloseTo(paid, 6);
      // Could not afford one more level.
      if (!isMaxed(s, u)) expect(costAt(s, u, lv + got)).toBeGreaterThan(s.coins);

      const t = createState(openSettings());
      t.coins = coins;
      const q = quote(t, u, 'bulk');
      const bought = buy(t, u, 'bulk');
      expect(t.coins).toBeGreaterThanOrEqual(0);
      if (q.cost > coins) expect(bought).toBe(0);
      else expect(bought).toBe(Math.min(10, maxLevel(t, u) - lv));
    }
  });

  it('6 miners at rate 10, 4 pads, hold 64: belt speed 5 → 10 raises coins/s by at least 50%', () => {
    const slow = measure(scenario(10, 5, 64));
    const fast = measure(scenario(10, 10, 64));
    console.log(`coins/s: speed 5 ${slow.coins.toFixed(2)}, speed 10 ${fast.coins.toFixed(2)} (x${(fast.coins / slow.coins).toFixed(2)})`);
    expect(fast.coins).toBeGreaterThanOrEqual(1.5 * slow.coins);
  });

  it('6 miners, rate 3, speed 10, 4 pads: hold 16 → 64 takes diamonds/s from 0 to above 0', () => {
    const short = measure(scenario(3, 10, 16));
    const long = measure(scenario(3, 10, 64));
    console.log(`diamonds/s: hold 16 ${short.diamonds.toFixed(3)}, hold 64 ${long.diamonds.toFixed(3)}`);
    expect(short.diamonds).toBe(0);
    expect(long.diamonds).toBeGreaterThan(0);
  });

  it('miners blocked %: 0 on an idle belt, high when miners outrun the belt (supply cap off)', () => {
    const idle = createState(openSettings());
    run(idle, 20);
    expect(minersBlocked(idle)).toBe(0);
    const st = openSettings();
    st.minerRate = 10;
    st.minerSupplyCap = 99;
    const busy = createState(st);
    busy.coins = 1e9;
    buy(busy, 'miners', 'max');
    run(busy, 20);
    expect(minersBlocked(busy)).toBeGreaterThan(0.5);
  });

  it('supply cap: miners together drop at most minerSupplyCap × belt speed; belt speed reopens miner speed', () => {
    const st = openSettings();
    const s = createState(st);
    s.coins = 1e15;
    for (let k = 0; k < 3; k++) buy(s, 'beltSpeed', 1); // 3.46 slots/s, below the cap; 1 miner may drop 1.73/s
    buy(s, 'minerSpeed', 'max');
    expect(s.levels.minerSpeed).toBeGreaterThan(0);
    expect(isMaxed(s, 'minerSpeed')).toBe(true);
    expect(minerRate(s) * s.miners.length).toBeCloseTo(st.minerSupplyCap * beltSpeed(s), 9);
    const before = s.itemsSold;
    run(s, 60);
    expect((s.itemsSold - before) / 60).toBeLessThanOrEqual(st.minerSupplyCap * beltSpeed(s) * 1.05);
    buy(s, 'beltSpeed', 1);
    expect(isMaxed(s, 'minerSpeed')).toBe(false);
    expect(buy(s, 'minerSpeed', 'max')).toBeGreaterThan(0);
  });
});
