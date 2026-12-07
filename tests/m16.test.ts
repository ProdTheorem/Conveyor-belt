import { describe, it, expect, beforeAll } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import {
  SimState, createState, tick, spawnItem, itemValue, orderPayout, orderSlots, smeltersMax, smeltSeconds, minerRateRaw,
  rerollOrder, rerollCost, ordersOpen, orderStale, ensureOrders, checkMilestones, Order,
} from '../src/sim/sim';
import { buySeal, sealCost, setAutoReroll } from '../src/sim/seals';
import { level, maxLevel } from '../src/sim/shop';
import { smeltDown } from '../src/sim/smelt';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';
import { runBot } from '../src/sim/bot';

/** Open belt (no rocks, no nuggets) with orders on, no miners, orders open (time and coins past the gate). */
function orderState(): SimState {
  const st = openSettings();
  st.orders.enabled = true;
  const s = createState(st, 1);
  s.miners = [];
  s.lifetimeCoins = st.orders.unlockCoins;
  checkMilestones(s); // as a load would
  s.time = st.orders.rateSeconds;
  s.rateBucketTime = s.time;
  return s;
}

/** Sets the open orders by hand. */
function setOrders(s: SimState, orders: { tier: number; need: number }[][]): void {
  s.orders = orders.map((parts): Order => ({ parts: parts.map((p) => ({ ...p, have: 0 })), lastFillAt: s.time }));
  s.orderCursor = 0;
}

/** One item of `tier` arrives at the Vault (slot 23 sells in the next tick's Move). */
function deliver(s: SimState, tier: number): void {
  spawnItem(s, tier, s.slots.length - 1);
  tick(s);
}

describe('M16 Orders', () => {
  it('orders open only past unlockCoins lifetime coins and rateSeconds of run time', () => {
    const st = openSettings();
    st.orders.enabled = true;
    const s = createState(st, 1);
    expect(ordersOpen(s)).toBe(false);
    s.lifetimeCoins = st.orders.unlockCoins;
    expect(ordersOpen(s)).toBe(false);
    s.time = st.orders.rateSeconds;
    expect(ordersOpen(s)).toBe(true);
    ensureOrders(s);
    expect(s.orders.length).toBe(st.orders.slots);
  });

  it('arriving items fill orders first (taking turns) and do not pay until the order fills', () => {
    const s = orderState();
    setOrders(s, [[{ tier: 1, need: 2 }], [{ tier: 1, need: 5 }], [{ tier: 2, need: 9 }]]);
    const coins = s.coins;
    deliver(s, 1);
    deliver(s, 1);
    expect(s.orders[0].parts[0].have).toBe(1);
    expect(s.orders[1].parts[0].have).toBe(1);
    expect(s.coins).toBe(coins);
    // A tier no order wants sells as usual.
    deliver(s, 0);
    expect(s.coins).toBeCloseTo(coins + itemValue(s, 0), 9);
  });

  it('a filled order pays 3x its items\' coin value plus 1 Seal, and a new order takes its place', () => {
    const s = orderState();
    setOrders(s, [[{ tier: 1, need: 3 }, { tier: 3, need: 1 }]]);
    const want = 3 * (3 * itemValue(s, 1) + 1 * itemValue(s, 3));
    expect(orderPayout(s, s.orders[0])).toBeCloseTo(want, 9);
    const coins = s.coins;
    for (const t of [1, 1, 3, 1]) deliver(s, t);
    expect(s.coins - coins).toBeCloseTo(want, 9);
    expect(s.seals).toBe(1);
    expect(s.orders.length).toBe(orderSlots(s)); // the free order cards fill up too
    expect(s.orders[0].parts.every((p) => p.have === 0)).toBe(true);
  });

  it('diamonds that go into an order still count toward the 1M goal', () => {
    const s = orderState();
    setOrders(s, [[{ tier: 4, need: 5 }, { tier: 5, need: 5 }]]);
    deliver(s, 4);
    deliver(s, 5);
    expect(s.diamondsSold).toBe(1 + 3);
    expect(s.coins).toBe(0);
  });

  it('reroll costs 5% of current coins and swaps the order', () => {
    const s = orderState();
    setOrders(s, [[{ tier: 1, need: 50 }]]);
    s.coins = 1000;
    expect(rerollCost(s)).toBeCloseTo(50, 9);
    expect(rerollOrder(s, 0)).toBe(true);
    expect(s.coins).toBeCloseTo(950, 9);
    expect(s.orders[0].parts[0].need === 50 && s.orders[0].parts[0].have === 0 && s.orders[0].parts.length === 1).toBe(false);
  });

  it('new orders ask for 1-2 tiers between the Depth ore tier and the cap, sized to arrivals (seeded)', () => {
    const a = orderState();
    const b = orderState();
    for (const s of [a, b]) {
      s.tierCap = 4;
      s.arrivalRates = [0, 2, 1, 0.5, 0.01, 0, 0];
      s.orders = [];
      ensureOrders(s);
    }
    expect(JSON.stringify(a.orders)).toBe(JSON.stringify(b.orders));
    for (const o of a.orders) {
      expect(o.parts.length).toBeGreaterThanOrEqual(1);
      expect(o.parts.length).toBeLessThanOrEqual(2);
      for (const p of o.parts) {
        expect([1, 2, 3]).toContain(p.tier); // iron never arrives; diamonds too rarely
        const st = a.settings.orders;
        const r = a.arrivalRates[p.tier];
        expect(p.need).toBeGreaterThanOrEqual(Math.round(r * st.minSeconds * st.share));
        expect(p.need).toBeLessThanOrEqual(Math.round(r * st.maxSeconds * st.share));
      }
    }
  });
});

describe('M16 Seals and the Foreman', () => {
  it('Seal upgrades cost ceil(1.5^level) Seals and do what they say', () => {
    const s = orderState();
    s.seals = 100;
    expect(sealCost(s, 'smelterMax')).toBe(1);
    const max = smeltersMax(s);
    const maxLv = maxLevel(s, 'smelters');
    buySeal(s, 'smelterMax');
    expect(smeltersMax(s)).toBe(max + 1);
    expect(maxLevel(s, 'smelters')).toBe(maxLv + 1);
    expect(sealCost(s, 'smelterMax')).toBe(2);
    buySeal(s, 'smelterMax');
    expect(sealCost(s, 'smelterMax')).toBe(3); // ceil(2.25)

    const time = smeltSeconds(s);
    buySeal(s, 'smeltSpeed');
    expect(smeltSeconds(s)).toBeCloseTo(time * 0.95, 9);

    const rate = minerRateRaw(s);
    buySeal(s, 'minerRate');
    expect(minerRateRaw(s)).toBeCloseTo(rate * 1.1, 9);

    const slots = orderSlots(s);
    buySeal(s, 'orderSlot');
    expect(orderSlots(s)).toBe(slots + 1);
    expect(s.orders.length).toBe(slots + 1);
    buySeal(s, 'orderSlot');
    expect(buySeal(s, 'orderSlot')).toBe(false); // max 2 levels: 5 orders
    expect(orderSlots(s)).toBe(5);
  });

  it('Seals and Seal upgrades survive Smelt Down; orders start fresh', () => {
    const s = orderState();
    s.seals = 50;
    buySeal(s, 'orderSlot');
    buySeal(s, 'foreman');
    setAutoReroll(s, true);
    const seals = s.seals;
    s.diamondsSoldRun = 1e9;
    expect(smeltDown(s)).toBe(true);
    expect(s.seals).toBe(seals);
    expect(s.sealLevels.orderSlot).toBe(1);
    expect(s.foreman).toBe(true);
    expect(s.autoReroll).toBe(true);
    expect(s.orders).toEqual([]);
    expect(s.coins).toBe(0);
  });

  it('the Foreman auto-buys the next smelter speed level; its auto-reroll switch is off by default', () => {
    const s = orderState();
    s.coins = 1e6;
    expect(setAutoReroll(s, true)).toBe(false); // no Foreman yet
    tick(s);
    expect(level(s, 'smeltSpeed')).toBe(0);
    s.seals = 3;
    expect(buySeal(s, 'foreman')).toBe(true);
    expect(s.autoReroll).toBe(false);
    tick(s);
    expect(level(s, 'smeltSpeed')).toBe(1);
  });

  it('auto-reroll rerolls an order with no item added for 60 s once its tier stopped arriving', () => {
    const s = orderState();
    s.seals = 3;
    buySeal(s, 'foreman');
    s.arrivalRates = [0, 2, 0, 0, 0, 0, 0];
    setOrders(s, [[{ tier: 2, need: 4 }], [{ tier: 1, need: 99 }]]);
    s.coins = 1000;
    // A run of copper keeps arrival rates where they are (no ticks pass a whole second here).
    const t0 = s.time;
    s.time = t0 + 59;
    expect(orderStale(s, 0)).toBe(false);
    s.time = t0 + 60;
    expect(orderStale(s, 0)).toBe(true); // gold stopped arriving
    expect(orderStale(s, 1)).toBe(false); // copper still arrives: only unlucky
    s.time = t0 + 60 - 1 / 9;
    tick(s); // switch off: nothing happens
    expect(s.orders[0].parts[0].tier).toBe(2);
    setAutoReroll(s, true);
    tick(s);
    expect(s.orders[0].parts[0].tier).toBe(1);
    expect(s.coins).toBeLessThan(1000);
  });
});

describe('M16 save', () => {
  it('orders, Seals and the Foreman survive save and load (save → load → save identical)', () => {
    const s = orderState();
    s.seals = 20;
    buySeal(s, 'orderSlot');
    buySeal(s, 'foreman');
    setAutoReroll(s, true);
    ensureOrders(s);
    deliver(s, 0);
    const a = saveJson(s, defaultPrefs(s.settings), 1000);
    const st = openSettings();
    st.orders.enabled = true;
    const b = loadGame(st, a, 1000).state;
    const c = saveJson(b, defaultPrefs(b.settings), 1000);
    expect(c).toBe(a);
    expect(b.orders).toEqual(s.orders);
    expect(b.seals).toBe(s.seals);
  });

  it('a v10 save migrates with no orders, no Seals and no Foreman', () => {
    const s = orderState();
    const d = JSON.parse(saveJson(s, defaultPrefs(s.settings), 0));
    for (const k of ['orders', 'orderRngState', 'orderCursor', 'seals', 'sealLevels', 'foreman', 'autoReroll', 'arrivalRates', 'arrivalBucket']) delete d[k];
    d.version = 10;
    const m = migrate(d);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.orders).toEqual([]);
    expect(m.seals).toBe(0);
    expect(m.foreman).toBe(false);
    expect(m.autoReroll).toBe(false);
  });
});

describe('M16: bot that fills orders vs one that only ships', () => {
  const SEEDS = [1, 2, 3, 4, 5];
  const HOURS = 4;
  let ratio = 0;
  beforeAll(() => {
    let on = 0;
    let off = 0;
    for (const seed of SEEDS) {
      const o = { seed, maxDays: HOURS / 24, offlineShare: 0, sessionsPerDay: 1 };
      const a = runBot(defaultSettings(), { ...o, orders: false }).coinsEarned;
      const b = runBot(defaultSettings(), { ...o, orders: true }).coinsEarned;
      console.log(`seed ${seed}: ships only ${a.toExponential(3)}, fills orders ${b.toExponential(3)} (x${(b / a).toFixed(2)})`);
      off += a;
      on += b;
    }
    ratio = on / off;
    console.log(`${HOURS} h of play, seeds ${SEEDS.join(',')}: orders earn x${ratio.toFixed(2)}`);
  }, 300_000);

  it('(T) a bot that fills orders earns at least 25% more than one that only ships diamonds', () => {
    expect(ratio).toBeGreaterThanOrEqual(1.25);
  });
});
