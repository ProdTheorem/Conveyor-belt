// Save files (D1 check, kept for D3 with lanes and the new machines), and the v14 → v15 migration (D3).
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { advance, createState, place, placeSmelter } from '../src/sim/sim';
import { defaultPrefs, fromSave, migrate, saveJson } from '../src/sim/save';
import { startBuild } from '../src/sim/drill';
import { buy } from '../src/sim/shop';

const strip = (json: string) => {
  const d = JSON.parse(json);
  delete d.savedAt;
  return d;
};

describe('save', () => {
  it('save → load → save gives identical JSON, apart from savedAt (lanes, arms and Assemblers included)', () => {
    const st = drillSettings();
    const s = createState(st, 7);
    s.coins = 1e6;
    s.tierCap = 2;
    buy(s, 'lanes', 1);
    buy(s, 'lanes', 1);
    buy(s, 'arms', 1);
    buy(s, 'assemblers', 1);
    s.coins = 0;
    placeSmelter(s, 0, 16);
    place(s, 'arm', 0, 1, 20);
    place(s, 'assembler', 0, 0, 10);
    for (let i = 0; i < 60 * 90; i++) advance(s, 1 / 60);
    s.drill.layer = 1;
    s.drill.depth = 123.4;
    startBuild(s, 'crusher');
    for (let i = 0; i < 60 * 20; i++) advance(s, 1 / 60);
    const prefs = defaultPrefs(st);
    const a = saveJson(s, prefs, 1000);
    const { state, prefs: p2 } = fromSave(st, migrate(JSON.parse(a)));
    const b = saveJson(state, p2, 2000);
    expect(strip(b)).toEqual(strip(a));
    expect(JSON.parse(a).drill.building).toBe('crusher');
    expect(JSON.parse(a).lanes.length).toBe(3);
  });

  it('a v14 save (one belt, legacy fields) loads as lane 0 with its smelters, and the legacy fields go', () => {
    const st = drillSettings();
    const v14: any = {
      version: 14, savedAt: 0, coins: 500, lifetimeCoins: 900, diamondsSold: 3, diamondsSoldRun: 3,
      levels: { minerSpeed: 1, beltSpeed: 2, smeltSpeed: 0, deepDrill: 0 }, tierCap: 6,
      slots: [...new Array(22).fill(null), 5, 0],
      machines: [
        { type: 'smelter', slot: 16, tier: 5, bin: 1, busy: false, progress: 0, ready: [6], charge: 0, boosts: 0 },
        { type: 'compactor', slot: 10, tier: 0, count: 2 },
      ],
      miners: [{ slot: 0, progress: 0.5 }, { slot: 3, progress: 0 }],
      cardsPicked: [], factoryLevelKept: 0, blueprint: [{ slot: 16, tier: 0 }],
      rockSeed: 1, rocks: [], vein: 'normal', veinPending: false, charms: [null, null, null], charmSlotsOpen: 0,
      nugget: null, nuggetNextAt: 10, nuggetBoostUntil: 0, nuggetRngState: 1, guideStep: 5,
      orders: [], orderRngState: 1, orderCursor: 0, seals: 0, sealLevels: { smelterMax: 0, smeltSpeed: 0, orderSlot: 0, minerRate: 0 },
      foreman: false, autoReroll: false, arrivalRates: [0, 0, 0, 0, 0, 0, 0], arrivalBucket: [0, 0, 0, 0, 0, 0, 0],
      rngState: 3, popRngState: 4, pendingOverlays: 0, milestonesReached: 2, cardOffer: null,
      pendingOffline: { coins: 10, diamonds: 0, metres: 1, awaySeconds: 100, paidSeconds: 100 },
      depth: 0, cores: 0, smelts: 0, tierMerges: [1, 2, 3, 4, 5, 6, 7],
      drill: {
        geode: 0, pastDepth: 0, depth: 12, layer: 0, built: ['spiral'], bit: 'spiral', thrusters: null, booster: null,
        building: null, hopper: { spiral: 0, crusher: 3, ember: 0, scoop: 0, piledriver: 0 }, burnTimer: 0,
      },
      stats: {
        itemsSold: 1, ticks: 2, time: 1, acc: 0, rateHistory: [], rateBucket: 0, rateBucketTime: 0, blockedHistory: [],
        blockedBucket: 0, minerTickBucket: 0, diamondHistory: [], diamondBucket: 0, offlineCoinHistory: [],
        offlineDiamondHistory: [], metresHistory: [], metresBucket: 0,
      },
      volume: 1, muted: false, reduceMotion: false,
    };
    const d = migrate(v14);
    const { state } = fromSave(st, d);
    expect(state.coins).toBe(500);
    expect(state.lanes.length).toBe(1);
    expect(state.lanes[0].slots[22]).toBe(4); // a Prism on the belt became a diamond
    expect(state.lanes[0].miners.length).toBe(2);
    expect(state.smelters.map((m) => [m.lane, m.slot, m.tier, m.ready])).toEqual([[0, 16, 3, [4]]]);
    expect(state.tierCap).toBe(4);
    expect(state.drill.intake).toBe(null);
    expect(state.drill.hopper.crusher).toBe(3);
    expect(state.blueprint).toEqual([{ kind: 'smelter', lane: 0, slot: 16, tier: 0 }]);
    for (const k of ['slots', 'miners', 'rocks', 'charms', 'orders', 'seals', 'diamondsSold', 'cores']) expect(d).not.toHaveProperty(k);
    // A second save of the migrated state loads back the same.
    expect(strip(saveJson(fromSave(st, migrate(JSON.parse(saveJson(state, defaultPrefs(st), 0)))).state, defaultPrefs(st), 0)))
      .toEqual(strip(saveJson(state, defaultPrefs(st), 0)));
  });
});
