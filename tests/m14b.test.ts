import { describe, it, expect } from 'vitest';
import { openSettings } from './helpers';
import { createState, tick, placeSmelter, removeSmelter, itemValue, SimState } from '../src/sim/sim';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';

const DIAMOND = 4;
const PRISM = 5;
const SLOT = 20;

// M17: Prism Charge moved from pads to smelters. A smelter charges while it smelts diamonds or better, a Prism or
// better it makes charges it at once, and items that pass its slot (not grabbed) use the boosts.

/** No miners, Prism unlocked, a slow furnace, one smelter on slot 20 busy smelting diamonds. */
function smeltingDiamonds(): SimState {
  const s = createState(openSettings(), 1);
  s.miners.length = 0;
  s.tierCap = PRISM;
  s.settings.smelter.smeltSeconds = 1000; // smelts far longer than chargeTicks
  placeSmelter(s, 0, SLOT);
  Object.assign(s.smelters[0], { tier: DIAMOND, busy: true, progress: 0 });
  return s;
}

/** A smelter on slot 20 that is already charged, set to copper so the iron passing by is not grabbed. */
function chargedSmelter(): SimState {
  const s = createState(openSettings(), 1);
  s.miners.length = 0;
  s.tierCap = 2;
  placeSmelter(s, 0, SLOT);
  s.smelters[0].tier = 1;
  s.smelters[0].boosts = s.settings.prismCharge.boosts;
  return s;
}

/** Puts an iron just above the smelter and ticks once: it moves onto its slot. Returns the coins it earned. */
function passOne(s: SimState): number {
  s.slots.fill(null);
  s.slots[SLOT - 1] = 0;
  const before = s.lifetimeCoins;
  tick(s);
  expect(s.slots[SLOT]).toBe(0);
  return s.lifetimeCoins - before;
}

describe('M14b: Prism Charge (on smelters since M17)', () => {
  it('(T) smelting diamonds for chargeTicks ticks charges the smelter', () => {
    const s = smeltingDiamonds();
    const pc = s.settings.prismCharge;
    for (let k = 0; k < pc.chargeTicks - 1; k++) tick(s);
    expect(s.smelters[0].busy).toBe(true);
    expect(s.smelters[0].boosts).toBe(0);
    expect(s.smelters[0].charge).toBe(pc.chargeTicks - 1);
    tick(s);
    expect(s.smelters[0].boosts).toBe(pc.boosts);
    expect(s.smelters[0].charge).toBe(0);
  });

  it('a smelter on a recipe below diamond never charges', () => {
    const s = smeltingDiamonds();
    s.smelters[0].tier = 3;
    for (let k = 0; k < 100; k++) tick(s);
    expect(s.smelters[0].boosts).toBe(0);
    expect(s.smelters[0].charge).toBe(0);
  });

  it('(T) a Prism made by a smelter charges it at once', () => {
    const s = smeltingDiamonds();
    s.smelters[0].progress = 0.99999;
    tick(s);
    expect(s.smelters[0].ready).toEqual([PRISM]);
    expect(s.smelters[0].boosts).toBe(s.settings.prismCharge.boosts);
  });

  it('(T) an item passing a charged smelter pays exactly +50%; the 6th after charging pays nothing extra', () => {
    const s = chargedSmelter();
    const bonus = s.settings.prismCharge.bonus * itemValue(s, 0);
    expect(s.settings.prismCharge.bonus).toBe(0.5);
    for (let k = 0; k < s.settings.prismCharge.boosts; k++) expect(passOne(s)).toBeCloseTo(bonus, 9);
    expect(s.smelters[0].boosts).toBe(0);
    expect(passOne(s)).toBe(0);
    expect(s.chargeEvents).toHaveLength(5);
  });

  it('an item the arm grabs uses no boost', () => {
    const s = chargedSmelter();
    s.smelters[0].tier = 0;
    s.slots[SLOT - 1] = 0;
    const before = s.lifetimeCoins;
    tick(s);
    expect(s.slots[SLOT]).toBeNull();
    expect(s.smelters[0].bin).toBe(1);
    expect(s.smelters[0].boosts).toBe(s.settings.prismCharge.boosts);
    expect(s.lifetimeCoins).toBe(before);
  });

  it('sending a smelter to the tray clears its charge', () => {
    const s = chargedSmelter();
    s.smelters[0].charge = 3;
    removeSmelter(s, 0);
    expect(s.smelters[0]).toMatchObject({ charge: 0, boosts: 0 });
  });

  it('(T) charges and boosts survive save and load; a v8 save migrates with none', () => {
    const s = chargedSmelter();
    s.smelters[0].boosts = 3;
    s.smelters[0].charge = 7;
    const json = saveJson(s, defaultPrefs(s.settings), 1000);
    const { state } = loadGame(s.settings, json, 1000);
    expect(state.smelters[0]).toEqual(s.smelters[0]);
    expect(saveJson(state, defaultPrefs(s.settings), 1000)).toBe(json);
    const old = JSON.parse(json);
    old.version = 8;
    old.machines = [{ type: 'pad', slot: SLOT, timer: 0, filter: null }];
    const m = migrate(old);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.machines[0]).toMatchObject({ type: 'smelter', charge: 0, boosts: 0 });
  });

  it('sales are reported to the game for the coin fountain', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    s.slots[23] = PRISM;
    tick(s);
    expect(s.saleEvents).toEqual([PRISM]);
  });
});
