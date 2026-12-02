import { describe, it, expect } from 'vitest';
import { openSettings } from './helpers';
import { createState, tick, pop, placePad, itemValue, padHoldTicks, SimState } from '../src/sim/sim';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';

const DIAMOND = 4;
const PRISM = 5;
const PAD_SLOT = 20;

/** No miners, Prism unlocked, a long hold, one pad on slot 20 holding a diamond with an empty belt behind it. */
function holdingDiamond(): SimState {
  const s = createState(openSettings(), 1);
  s.miners.length = 0;
  s.tierCap = PRISM;
  s.levels.padHold = 20; // hold far longer than chargeTicks
  s.slots[PAD_SLOT] = DIAMOND;
  placePad(s, 0, PAD_SLOT);
  return s;
}

/** A pad on slot 20 that is already charged, and an empty belt. */
function chargedPad(): SimState {
  const s = createState(openSettings(), 1);
  s.miners.length = 0;
  placePad(s, 0, PAD_SLOT);
  s.pads[0].boosts = s.settings.prismCharge.boosts;
  return s;
}

/** Puts an iron just above the pad and ticks once: it moves onto the pad. Returns the coins it earned. */
function passOne(s: SimState): number {
  s.slots.fill(null);
  s.slots[PAD_SLOT - 1] = 0;
  const before = s.lifetimeCoins;
  tick(s);
  expect(s.slots[PAD_SLOT]).toBe(0);
  return s.lifetimeCoins - before;
}

describe('M14b: Prism Charge', () => {
  it('(T) holding a diamond for chargeTicks ticks charges the pad', () => {
    const s = holdingDiamond();
    const pc = s.settings.prismCharge;
    expect(padHoldTicks(s)).toBeGreaterThan(pc.chargeTicks);
    for (let k = 0; k < pc.chargeTicks - 1; k++) tick(s);
    expect(s.slots[PAD_SLOT]).toBe(DIAMOND); // still held
    expect(s.pads[0].boosts).toBe(0);
    expect(s.pads[0].charge).toBe(pc.chargeTicks - 1);
    tick(s);
    expect(s.pads[0].boosts).toBe(pc.boosts);
    expect(s.pads[0].charge).toBe(0);
  });

  it('a diamond that is not held (Prism locked) never charges a pad', () => {
    const s = holdingDiamond();
    s.tierCap = DIAMOND;
    for (let k = 0; k < 100; k++) { s.slots[PAD_SLOT] = DIAMOND; s.slots[23] = null; tick(s); }
    expect(s.pads[0].boosts).toBe(0);
    expect(s.pads[0].charge).toBe(0);
  });

  it('(T) a Prism made on a pad charges it at once', () => {
    const s = createState(openSettings(), 1);
    s.tierCap = PRISM;
    placePad(s, 0, PAD_SLOT);
    s.slots[PAD_SLOT - 2] = DIAMOND; s.slots[PAD_SLOT - 1] = DIAMOND; s.slots[PAD_SLOT] = DIAMOND;
    expect(pop(s)).toBe(1);
    expect(s.slots[PAD_SLOT]).toBe(PRISM);
    expect(s.pads[0].boosts).toBe(s.settings.prismCharge.boosts);
  });

  it('(T) an item moving onto a charged pad pays exactly +50%; the 6th after charging pays nothing extra', () => {
    const s = chargedPad();
    const bonus = s.settings.prismCharge.bonus * itemValue(s, 0);
    expect(s.settings.prismCharge.bonus).toBe(0.5);
    for (let k = 0; k < s.settings.prismCharge.boosts; k++) expect(passOne(s)).toBeCloseTo(bonus, 9);
    expect(s.pads[0].boosts).toBe(0);
    expect(passOne(s)).toBe(0);
    expect(s.chargeEvents).toHaveLength(5);
  });

  it('sending a pad to the tray clears its charge', async () => {
    const { removePad } = await import('../src/sim/sim');
    const s = chargedPad();
    s.pads[0].charge = 3;
    removePad(s, 0);
    expect(s.pads[0]).toMatchObject({ charge: 0, boosts: 0 });
  });

  it('(T) charges and boosts survive save and load; a v8 save migrates with none', () => {
    const s = chargedPad();
    s.pads[0].boosts = 3;
    s.pads[0].charge = 7;
    const json = saveJson(s, defaultPrefs(s.settings), 1000);
    const { state } = loadGame(s.settings, json, 1000);
    expect(state.pads[0]).toEqual(s.pads[0]);
    expect(saveJson(state, defaultPrefs(s.settings), 1000)).toBe(json);
    const old = JSON.parse(json);
    old.version = 8;
    for (const m of old.machines) if (m.type === 'pad') { delete m.charge; delete m.boosts; }
    const m = migrate(old);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.machines.find((x: { type: string }) => x.type === 'pad')).toMatchObject({ charge: 0, boosts: 0 });
  });

  it('sales are reported to the game for the coin fountain', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    s.slots[23] = PRISM;
    tick(s);
    expect(s.saleEvents).toEqual([PRISM]);
  });
});
