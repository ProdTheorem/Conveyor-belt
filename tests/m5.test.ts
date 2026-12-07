import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, tick, placeSmelter, spawnItem, SimState } from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { saveJson, loadGame, migrate, defaultPrefs, SAVE_VERSION } from '../src/sim/save';
import { offlineCapSeconds, offlineCoinRate, collectOffline, goOffline } from '../src/sim/offline';
import { snapshot } from '../src/sim/snapshot';

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
const HOUR = 3600;

/** A busy mid-game state: every machine, levels, items in flight. */
function busy(): SimState {
  const s = createState(openSettings(), 12345);
  s.coins = 1e9;
  buy(s, 'miners', 'max');
  buy(s, 'smelters', 'max');
  buy(s, 'tierUnlock', 'max');
  for (let k = 0; k < 4; k++) buy(s, 'beltSpeed');
  buy(s, 'smeltSpeed', 'max');
  buy(s, 'minerSpeed', 'max');
  [14, 16, 18, 20, 22].forEach((slot, i) => placeSmelter(s, i, slot));
  run(s, 83.7);
  spawnItem(s, 4, 9);
  return s;
}

/** 1 miner, 75 s in: returns the state and the coins/s it measured over the last 60 s. */
function oneMiner(): { s: SimState; measured: number } {
  const s = createState(openSettings(), 1);
  run(s, 15);
  // Measure lifetime coins over exactly the 60 whole game seconds the average sees.
  const c0 = s.lifetimeCoins - s.rateBucket;
  const t0 = s.rateBucketTime;
  while (s.rateBucketTime < t0 + 60) tick(s);
  return { s, measured: (s.lifetimeCoins - s.rateBucket - c0) / 60 };
}

describe('M5 save + offline', () => {
  it('(T) save → load → save gives identical JSON, apart from savedAt', () => {
    const s = busy();
    const prefs = { volume: 0.6, muted: true, reduceMotion: true };
    const a = saveJson(s, prefs, T0);
    const { state, prefs: p2, reward } = loadGame(openSettings(), a, T0 + 30_000);
    expect(reward).toBeNull(); // 30 s away: no offline pay
    const b = saveJson(state, p2, T0 + 30_000);
    const strip = (j: string) => ({ ...JSON.parse(j), savedAt: 0 });
    expect(strip(b)).toEqual(strip(a));
    expect(JSON.parse(a).version).toBe(SAVE_VERSION);
    // Restored exactly: the loaded game plays on tick for tick like the original.
    run(s, 20);
    run(state, 20);
    expect(snapshot(state)).toBe(snapshot(s));
  });

  it('(T) +1h pays 0.70 × the 60 s average × 3600 (±1%)', () => {
    const { s, measured } = oneMiner();
    expect(measured).toBeGreaterThan(0.9);
    const json = saveJson(s, defaultPrefs(s.settings), T0);
    const { state, reward } = loadGame(openSettings(), json, T0 + HOUR * 1000);
    const want = 0.7 * measured * HOUR;
    expect(reward).not.toBeNull();
    expect(Math.abs(reward!.coins - want) / want).toBeLessThan(0.01);
    expect(reward!.paidSeconds).toBe(HOUR);
    // It waits on the welcome-back pile until Collect.
    const c = state.coins;
    const life = state.lifetimeCoins;
    expect(state.pendingOffline).toEqual(reward);
    collectOffline(state);
    expect(state.coins - c).toBeCloseTo(reward!.coins, 6);
    expect(state.lifetimeCoins - life).toBeCloseTo(reward!.coins, 6);
    expect(state.pendingOffline).toBeNull();
  });

  it('(T) +3d pays the capped amount (8 h)', () => {
    const { s } = oneMiner();
    expect(offlineCapSeconds(s)).toBe(8 * HOUR);
    const json = saveJson(s, defaultPrefs(s.settings), T0);
    const { reward } = loadGame(openSettings(), json, T0 + 72 * HOUR * 1000);
    expect(reward!.awaySeconds).toBe(72 * HOUR);
    expect(reward!.paidSeconds).toBe(8 * HOUR);
    expect(reward!.coins).toBeCloseTo(0.7 * offlineCoinRate(s) * 8 * HOUR, 6);
    // Factory Level raises the cap by 1 h each, up to 24 h.
    s.cardsPicked = new Array(3).fill('x');
    expect(offlineCapSeconds(s)).toBe(11 * HOUR);
    s.cardsPicked = new Array(40).fill('x');
    expect(offlineCapSeconds(s)).toBe(24 * HOUR);
  });

  it('(T) away for 59 s: no screen, no reward. A clock that went backwards: nothing', () => {
    const { s } = oneMiner();
    const json = saveJson(s, defaultPrefs(s.settings), T0);
    const a = loadGame(openSettings(), json, T0 + 59_000);
    expect(a.reward).toBeNull();
    expect(a.state.pendingOffline).toBeNull();
    expect(a.state.coins).toBe(s.coins);
    const b = loadGame(openSettings(), json, T0 - HOUR * 1000);
    expect(b.reward).toBeNull();
    expect(b.state.pendingOffline).toBeNull();
    expect(loadGame(openSettings(), json, T0 + 60_000).reward).not.toBeNull();
  });

  it('collect adds the coins and diamonds (toward Smelt Down, not the 1M goal); diamonds use the same formula', () => {
    const s = createState(openSettings(), 1);
    s.miners.length = 0;
    for (let k = 0; k < 60; k++) {
      spawnItem(s, 4, 23);
      run(s, 1);
    }
    const r = goOffline(s, HOUR)!;
    expect(r.diamonds).toBe(Math.floor(0.7 * 1 * HOUR));
    const d = s.diamondsSold;
    const thisRun = s.diamondsSoldRun;
    collectOffline(s);
    expect(s.diamondsSoldRun - thisRun).toBe(r.diamonds);
    expect(s.diamondsSold).toBe(d); // M10: only real diamonds sold count toward 1M
    expect(collectOffline(s)).toBeNull(); // nothing twice
  });

  it('a save from a newer version is refused; an unknown file is refused', () => {
    expect(() => migrate({ version: SAVE_VERSION + 1 })).toThrow();
    expect(() => migrate({ hello: 1 })).toThrow();
  });
});
