import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, tick, placeSmelter, beltCap, beltSpeed, minerTier, SimState } from '../src/sim/sim';
import { buy, maxLevel } from '../src/sim/shop';
import { smeltDown, smeltThreshold, canSmelt, smeltPreview } from '../src/sim/smelt';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

/** A built-up run: every upgrade bought, a pad placed, cards picked, diamonds sold. */
function builtUp(): SimState {
  const s = createState(openSettings(), 11);
  s.coins = 1e12;
  for (const id of ['miners', 'minerSpeed', 'beltSpeed', 'tierUnlock', 'smelters', 'smeltSpeed', 'compactors'] as const) {
    buy(s, id, 'max');
  }
  placeSmelter(s, 0, 20);
  s.cardsPicked.push('vault', 'minerRate');
  run(s, 30);
  s.coins = 5e6;
  s.lifetimeCoins = 9e9;
  s.diamondsSold = 1500;
  s.diamondsSoldRun = 1200;
  return s;
}

describe('M8: Smelt Down', () => {
  it('(T) coins and upgrades reset; diamonds sold, Depth, Cores and belt cap are kept', () => {
    const s = builtUp();
    const st = s.settings;
    expect(s.tierCap).toBe(st.tierValues.length - 1);
    expect(beltCap(s)).toBe(st.beltSpeedCap);
    expect(smeltDown(s)).toBe(true);
    // M10: +beltCapStep per Smelt Down and +coreBeltCap per Core.
    const cap1 = st.beltSpeedCap + st.smeltDown.beltCapStep + st.coreBeltCap;

    // Reset
    expect(s.coins).toBe(0);
    expect(s.lifetimeCoins).toBe(0);
    expect(s.levels).toEqual({ minerSpeed: 0, beltSpeed: 0, smeltSpeed: 0, deepDrill: 0 });
    expect(s.miners.length).toBe(1);
    expect(s.smelters).toEqual([{ slot: null, tier: 1, bin: 0, busy: false, progress: 0, ready: [], charge: 0, boosts: 0 }]);
    expect(s.compactors).toEqual([]);
    expect(s.cardsPicked).toEqual([]);
    expect(s.milestonesReached).toBe(0);
    expect(s.pendingOverlays).toBe(0);
    expect(s.slots.every((x) => x === null)).toBe(true);
    expect(s.diamondsSoldRun).toBe(0);
    // Kept / granted
    expect(s.diamondsSold).toBe(1500);
    expect(s.cores).toBe(1);
    expect(s.depth).toBe(1);
    expect(beltCap(s)).toBe(cap1);
    expect(s.tierCap).toBe(2); // unlocks kept up to Depth 1: copper + gold

    // The belt can now be bought past the old cap, up to the new one.
    s.coins = 1e15;
    buy(s, 'beltSpeed', 'max');
    expect(beltSpeed(s)).toBe(cap1);

    // Kept through a save and load.
    const { state } = loadGame(s.settings, saveJson(s, defaultPrefs(s.settings), 1000), 1000);
    expect([state.diamondsSold, state.depth, state.cores, state.smelts, beltCap(state)]).toEqual([1500, 1, 1, 1, cap1]);
  });

  it('thresholds are the listed ones, then the last × growth^n; refused below; Depth caps at 3; belt cap at most 40', () => {
    const s = createState(openSettings(), 3);
    const st = s.settings;
    const seen: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t = smeltThreshold(s);
      seen.push(t);
      s.diamondsSoldRun = t - 1;
      expect(canSmelt(s)).toBe(false);
      expect(smeltDown(s)).toBe(false);
      s.diamondsSoldRun = t;
      expect(smeltDown(s)).toBe(true);
    }
    const [a, b, c] = st.smeltDown.thresholds;
    const g = st.smeltDown.growth;
    expect(seen.slice(0, 3)).toEqual([a, b, c]);
    expect(seen[3]).toBeCloseTo(c * g, 6);
    expect(seen[4]).toBeCloseTo(c * g * g, 6);
    expect(s.cores).toBe(5);
    expect(s.depth).toBe(3);
    expect(beltCap(s)).toBe(Math.min(st.beltSpeedCap + 5 * (st.smeltDown.beltCapStep + st.coreBeltCap), 40));
    // Enough Smelt Downs reach the 40 ceiling and stop there.
    s.smelts = 100;
    s.cores = 100;
    expect(beltCap(s)).toBe(40);
    expect(maxLevel(s, 'beltSpeed')).toBeGreaterThan(0);
  });

  it('Vault pays (1 + 0.25 × Cores)', () => {
    const s = createState(openSettings(), 1);
    s.miners = [];
    s.slots[23] = 0;
    tick(s);
    const base = s.coins;
    s.cores = 2;
    s.slots[23] = 0;
    tick(s);
    expect(s.coins - base).toBeCloseTo(base * 1.5);
  });

  it('(T) at Depth 2, miners drop gold (Depth 1: copper)', () => {
    for (const [depth, tier] of [[0, 0], [1, 1], [2, 2]]) {
      const s = createState(openSettings(), 5);
      s.depth = depth;
      expect(minerTier(s)).toBe(tier);
      run(s, 3);
      const items = s.slots.filter((x) => x !== null);
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((x) => x === tier)).toBe(true);
    }
    // Reached through play: two Smelt Downs.
    const s = createState(openSettings(), 9);
    s.diamondsSoldRun = 1000;
    smeltDown(s);
    s.diamondsSoldRun = 20000;
    smeltDown(s);
    expect(s.depth).toBe(2);
    run(s, 3);
    expect(s.slots.filter((x) => x !== null).every((x) => x === 2)).toBe(true);
  });

  it('the preview matches what a Smelt Down does', () => {
    const s = builtUp();
    const p = smeltPreview(s);
    smeltDown(s);
    expect([p.cores[1], p.beltCap[1], p.depth[1], p.minerTier[1], p.tierCap[1]])
      .toEqual([s.cores, beltCap(s), s.depth, minerTier(s), s.tierCap]);
  });

  it('a v3 save migrates to v4 with smelts = 0', () => {
    const s = createState(openSettings(), 2);
    const d = JSON.parse(saveJson(s, defaultPrefs(s.settings), 0));
    delete d.smelts;
    d.version = 3;
    const m = migrate(d);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.smelts).toBe(0);
  });
});
