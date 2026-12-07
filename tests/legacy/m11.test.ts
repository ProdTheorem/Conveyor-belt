import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, tick, SimState, DiamondMoment } from '../src/sim/sim';
import { smeltDown } from '../src/sim/smelt';
import { goOffline, collectOffline, heapNuggets } from '../src/sim/offline';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';

const DIAMOND = 4;

/** Sells one diamond on the belt: put it in the bottom slot and tick. */
function sellDiamond(s: SimState): void {
  s.slots[s.slots.length - 1] = DIAMOND;
  tick(s);
}

/** Drains the moments the scene would play. */
function drain(s: SimState): DiamondMoment[] {
  const out = [...s.diamondMoments];
  s.diamondMoments.length = 0;
  return out;
}

describe('M11: Diamond Moment', () => {
  it('(T) triggers exactly at the session\'s first diamond and at 1K, 10K, 100K and 1M, never twice', () => {
    const s = createState(openSettings(), 1);
    const fired: DiamondMoment[] = [];
    while (s.diamondsSold < 1_000_050) {
      sellDiamond(s);
      fired.push(...drain(s));
    }
    expect(fired).toEqual([
      { diamondsSold: 1, threshold: null, first: true },
      { diamondsSold: 1000, threshold: 1000, first: false },
      { diamondsSold: 10_000, threshold: 10_000, first: false },
      { diamondsSold: 100_000, threshold: 100_000, first: false },
      { diamondsSold: 1_000_000, threshold: 1_000_000, first: false },
    ]);
  }, 60_000);

  it('(T) a new session fires its first diamond once; a threshold already passed never fires again', () => {
    const st = openSettings();
    const s = createState(st, 2);
    s.diamondsSold = 1000; // passed 1K in an earlier session
    const { state } = loadGame(st, saveJson(s, defaultPrefs(st), 0), 1000);
    sellDiamond(state);
    expect(drain(state)).toEqual([{ diamondsSold: 1001, threshold: null, first: true }]);
    for (let i = 0; i < 500; i++) sellDiamond(state);
    expect(drain(state)).toEqual([]);
  });

  it('(T) the session\'s first diamond landing on a threshold is one moment', () => {
    const s = createState(openSettings(), 3);
    s.diamondsSold = 9999;
    sellDiamond(s);
    expect(drain(s)).toEqual([{ diamondsSold: 10_000, threshold: 10_000, first: true }]);
  });

  it('(T) Smelt Down is not a new session and never re-fires a threshold', () => {
    const s = createState(openSettings(), 4);
    s.diamondsSold = 999;
    sellDiamond(s);
    expect(drain(s)).toHaveLength(1);
    s.diamondsSoldRun = 1e12;
    expect(smeltDown(s)).toBe(true);
    for (let i = 0; i < 100; i++) sellDiamond(s);
    expect(drain(s)).toEqual([]);
  });

  it('(T) offline pile diamonds never trigger a moment (they are not belt-sold)', () => {
    const s = createState(openSettings(), 5);
    s.offlineDiamondHistory = new Array(60).fill(1);
    s.offlineCoinHistory = new Array(60).fill(10);
    goOffline(s, 3600);
    collectOffline(s);
    expect(s.diamondsSoldRun).toBeGreaterThan(1000);
    expect(drain(s)).toEqual([]);
  });
});

describe('M11: return heap', () => {
  it('(T) the heap grows with hours away, between minNuggets and maxNuggets', () => {
    const s = createState(openSettings(), 6);
    const h = s.settings.heap;
    expect(heapNuggets(s, 60)).toBe(h.minNuggets);
    expect(heapNuggets(s, 3 * 3600)).toBe(3 * h.nuggetsPerHour);
    expect(heapNuggets(s, 8 * 3600)).toBeGreaterThan(heapNuggets(s, 3 * 3600));
    expect(heapNuggets(s, 30 * 86400)).toBe(h.maxNuggets);
  });
});

describe('M11: save v6 (reduce motion)', () => {
  it('(T) a v5 save migrates with reduce motion off; the setting round-trips', () => {
    const st = openSettings();
    const s = createState(st, 7);
    const d = JSON.parse(saveJson(s, defaultPrefs(st), 0));
    delete d.reduceMotion;
    d.version = 5;
    const m = migrate(d);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.reduceMotion).toBe(false);
    const json = saveJson(s, { ...defaultPrefs(st), reduceMotion: true }, 0);
    expect(loadGame(st, json, 1000).prefs.reduceMotion).toBe(true);
  });
});
