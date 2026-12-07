// Save files (CLAUDE.md §6). Pure simulation: never import Phaser here.
import type { Settings } from './settings';
import type { BlueprintEntry, OfflineReward, SimState, Tier } from './sim';
import { CARD_IDS, createState, checkMilestones } from './sim';
import { GUIDE_STEPS } from './guide';
import { goOffline } from './offline';
import { DrillState, copyDrill, createDrill, emptyHopper } from './drill';

export const SAVE_VERSION = 15;

/** Player preferences stored with the save. */
export interface Prefs {
  volume: number;
  muted: boolean;
  /** Reduce motion (M11): fewer shakes and flashes; the return heap sweeps in at once. */
  reduceMotion: boolean;
}

export type SavedMachine =
  | { type: 'smelter'; lane: number; slot: number | null; tier: Tier; bin: number; busy: boolean; progress: number; ready: Tier[] }
  | { type: 'arm'; lane: number; slot: number | null; filter: Tier | null }
  | {
    type: 'assembler'; lane: number; slot: number | null; recipe: number; have: [number, number]; busy: boolean;
    progress: number; ready: Tier[];
  };

export interface SaveData {
  version: number;
  /** Wall-clock ms when written. */
  savedAt: number;
  coins: number;
  lifetimeCoins: number;
  levels: { minerSpeed: number; beltSpeed: number; smeltSpeed: number; deepDrill: number };
  tierCap: Tier;
  /** D3: each lane's slots and its quarry's miners, lane 0 (the main lane) first. */
  lanes: { slots: (Tier | null)[]; miners: { slot: number; progress: number }[] }[];
  machines: SavedMachine[];
  cardsPicked: string[];
  factoryLevelKept: number;
  blueprint: BlueprintEntry[] | null;
  guideStep: number;
  rngState: number;
  pendingOverlays: number;
  milestonesReached: number;
  cardOffer: string[] | null;
  pendingOffline: OfflineReward | null;
  /** Merges per tier, lifetime (M12 tier mastery). */
  tierMerges: number[];
  /** D1: the Great Drill: depth, layer, built and equipped parts, the part being built, hopper counts, burn timers. */
  drill: DrillState;
  /** 60 s averages for offline pay, plus the shorter readout windows and clock, so a load plays on exactly. */
  stats: {
    itemsSold: number;
    ticks: number;
    time: number;
    acc: number;
    rateHistory: number[];
    rateBucket: number;
    rateBucketTime: number;
    blockedHistory: [number, number][];
    blockedBucket: number;
    minerTickBucket: number;
    offlineCoinHistory: number[];
    /** D1: metres dug per game second (offline digging uses the last 60 s) and the current second's metres. */
    metresHistory: number[];
    metresBucket: number;
  };
  volume: number;
  muted: boolean;
  reduceMotion: boolean;
}

export function defaultPrefs(settings: Settings): Prefs {
  return { volume: settings.save.volumeStart, muted: false, reduceMotion: false };
}

export function toSave(s: SimState, prefs: Prefs, now: number): SaveData {
  return {
    version: SAVE_VERSION,
    savedAt: now,
    coins: s.coins,
    lifetimeCoins: s.lifetimeCoins,
    levels: { ...s.levels },
    tierCap: s.tierCap,
    lanes: s.lanes.map((l) => ({ slots: [...l.slots], miners: l.miners.map((m) => ({ slot: m.slot, progress: m.progress })) })),
    machines: [
      ...s.smelters.map((m): SavedMachine => ({
        type: 'smelter', lane: m.lane, slot: m.slot, tier: m.tier, bin: m.bin, busy: m.busy, progress: m.progress, ready: [...m.ready],
      })),
      ...s.arms.map((a): SavedMachine => ({ type: 'arm', lane: a.lane, slot: a.slot, filter: a.filter })),
      ...s.assemblers.map((a): SavedMachine => ({
        type: 'assembler', lane: a.lane, slot: a.slot, recipe: a.recipe, have: [a.have[0], a.have[1]], busy: a.busy,
        progress: a.progress, ready: [...a.ready],
      })),
    ],
    cardsPicked: [...s.cardsPicked],
    factoryLevelKept: s.factoryLevelKept,
    blueprint: s.blueprint ? s.blueprint.map((e) => ({ ...e })) : null,
    guideStep: s.guideStep,
    rngState: s.rngState,
    pendingOverlays: s.pendingOverlays,
    milestonesReached: s.milestonesReached,
    cardOffer: s.cardOffer ? [...s.cardOffer] : null,
    pendingOffline: s.pendingOffline ? { ...s.pendingOffline } : null,
    tierMerges: [...s.tierMerges],
    drill: copyDrill(s.drill),
    stats: {
      itemsSold: s.itemsSold,
      ticks: s.ticks,
      time: s.time,
      acc: s.acc,
      rateHistory: [...s.rateHistory],
      rateBucket: s.rateBucket,
      rateBucketTime: s.rateBucketTime,
      blockedHistory: s.blockedHistory.map(([a, b]) => [a, b] as [number, number]),
      blockedBucket: s.blockedBucket,
      minerTickBucket: s.minerTickBucket,
      offlineCoinHistory: [...s.offlineCoinHistory],
      metresHistory: [...s.drillStats.metresHistory],
      metresBucket: s.drillStats.metresBucket,
    },
    volume: prefs.volume,
    muted: prefs.muted,
    reduceMotion: prefs.reduceMotion,
  };
}

export function saveJson(s: SimState, prefs: Prefs, now: number): string {
  return JSON.stringify(toSave(s, prefs, now));
}

/** The M13 rock seed of a v7 save (kept here so the old migration steps stay as they were). */
function firstRockSeed(seed: number): number {
  return (Math.imul((seed ^ 0x85ebca6b) >>> 0, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
}

/** Upgrades a save from version n to n+1. Add one entry per new version; never edit old ones. */
const MIGRATIONS: Record<number, (d: any) => any> = {
  // v2 (M6 cards): milestone count, the offer on screen, and the pop-skip RNG. Milestones a v1 save already
  // passed are queued as cards on load (fromSave runs checkMilestones).
  1: (d) => ({ ...d, popRngState: (d.rngState ^ 0x9e3779b9) >>> 0, milestonesReached: 0, cardOffer: null }),
  // v3 (M7 Compactor): machines may now hold Compactors. A v2 save has none, so nothing changes.
  2: (d) => d,
  // v4 (M8 Smelt Down): Smelt Downs done. Before M8 no save could have smelted, so it equals Cores (0).
  3: (d) => ({ ...d, smelts: d.cores ?? 0 }),
  // v5 (M10 economy): Deep Drill level, Factory Level kept through Smelt Down, the pad blueprint.
  // A v4 save that already smelted keeps no earlier cards (they weren't counted) and has no blueprint.
  4: (d) => ({ ...d, levels: { ...d.levels, deepDrill: 0 }, factoryLevelKept: 0, blueprint: null }),
  // v6 (M11 Diamond Moment): the reduce-motion setting, off.
  5: (d) => ({ ...d, reduceMotion: false }),
  // v7 (M12 The look): tier mastery merge counts. Earlier merges weren't counted, so they start at 0.
  6: (d) => ({ ...d, tierMerges: [0, 0, 0, 0, 0] }),
  // v8 (M13 Rocks and pad filters): pads hold any tier. The run in progress has no rocks (its pads may sit
  // anywhere); the next run's rocks follow from a seed drawn from the save's RNG.
  7: (d) => ({
    ...d,
    machines: d.machines.map((m: any) => (m.type === 'pad' ? { ...m, filter: null } : m)),
    rockSeed: firstRockSeed(d.rngState),
    rocks: [],
    vein: 'normal',
    veinPending: false,
  }),
  // v9 (M14b Prism Charge): pads start uncharged with no boosts.
  8: (d) => ({
    ...d,
    machines: d.machines.map((m: any) => (m.type === 'pad' ? { ...m, charge: 0, boosts: 0 } : m)),
  }),
  // v10 (M15): empty charm slots (fromSave opens those its milestones earned), no nugget yet (fromSave
  // schedules one), the guide done (it is for new saves). Lucky Pop and Tight Press are charms now: picks of
  // them stay in cardsPicked (they count toward Factory Level) but do nothing; an offer showing one is redrawn.
  9: (d) => ({
    ...d,
    charms: [null, null, null],
    charmSlotsOpen: 0,
    nugget: null,
    nuggetNextAt: null,
    nuggetBoostUntil: 0,
    nuggetRngState: (d.rngState ^ 0x6a09e667) >>> 0,
    guideStep: GUIDE_STEPS.length,
    cardOffer: d.cardOffer && d.cardOffer.every((c: string) => (CARD_IDS as readonly string[]).includes(c)) ? d.cardOffer : null,
  }),
  // v11 (M16 Orders): no orders yet (they open on the next tick if the save has earned enough), no Seals, no
  // Foreman, no arrivals measured (the first orders ask for the miners' ore).
  10: (d) => ({
    ...d,
    orders: [],
    orderRngState: (d.rngState ^ 0x3c6ef372) >>> 0,
    orderCursor: 0,
    seals: 0,
    sealLevels: { padMax: 0, padHold: 0, orderSlot: 0, minerRate: 0 },
    foreman: false,
    autoReroll: false,
    arrivalRates: (d.tierMerges as number[]).map(() => 0),
    arrivalBucket: (d.tierMerges as number[]).map(() => 0),
  }),
  // v12 (M17 Arms and Smelters): pads became smelters. Each pad is a smelter on the same slot, empty, smelting the
  // Depth ore (below the cap); Pad hold levels carry over as Smelter speed levels (both max 15); the blueprint keeps
  // its slots with that recipe. Cards, charm and Seal upgrades keep their places under the new names.
  11: (d) => {
    const tier = Math.max(0, Math.min(d.depth ?? 0, (d.tierCap ?? 1) - 1));
    const rename = (c: string) => ({ padHold: 'smeltSpeed', freePad: 'freeSmelter' } as Record<string, string>)[c] ?? c;
    const { padHold, ...levels } = d.levels;
    const { padMax, padHold: sealHold, ...seals } = d.sealLevels;
    return {
      ...d,
      levels: { ...levels, smeltSpeed: Math.min(padHold ?? 0, 15) },
      machines: d.machines.map((m: any) => (m.type === 'pad'
        ? { type: 'smelter', slot: m.slot, tier, bin: 0, busy: false, progress: 0, ready: [], charge: 0, boosts: 0 }
        : m)),
      blueprint: d.blueprint ? d.blueprint.map((slot: number) => ({ slot, tier })) : null,
      cardsPicked: d.cardsPicked.map(rename),
      cardOffer: d.cardOffer ? d.cardOffer.map(rename) : null,
      charms: d.charms.map((c: string | null) => (c === 'padPops' ? 'hotSmelt' : c)),
      sealLevels: { smelterMax: padMax ?? 0, smeltSpeed: sealHold ?? 0, ...seals },
    };
  },
  // v13 (D1 The Drill): the Drill starts at 0 m with the Spiral Bit, nothing dug yet; a pile waiting for Collect
  // dug nothing.
  12: (d) => ({
    ...d,
    drill: createDrill(),
    stats: { ...d.stats, metresHistory: [], metresBucket: 0 },
    pendingOffline: d.pendingOffline ? { ...d.pendingOffline, metres: 0 } : null,
  }),
  // v14 (D2 Breakthrough): every save is in the first geode, with nothing dug before it, no booster, and empty
  // hoppers for the new parts.
  13: (d) => ({
    ...d,
    drill: { ...d.drill, geode: 0, pastDepth: 0, booster: null, hopper: { ...emptyHopper(), ...d.drill.hopper } },
  }),
  // v15 (D3 Lanes): the belt becomes lane 0 with its miners; smelters sit right of lane 0. The hidden legacy systems
  // are deleted, so their fields go: Compactors, rocks and veins, charms, the Geode Nugget, orders, Seals and the
  // Foreman, Smelt Down (Cores, Depth), diamonds sold and Prism/Starstone (any such item or recipe becomes a diamond).
  // The Drill gets an empty intake slot and a second burn timer.
  14: (d) => {
    const top = 4;
    const gem = (t: number | null) => (t === null ? null : Math.min(t, top));
    const st = d.stats;
    const p = d.pendingOffline;
    return {
      version: d.version,
      savedAt: d.savedAt,
      coins: d.coins,
      lifetimeCoins: d.lifetimeCoins,
      levels: { ...d.levels },
      tierCap: Math.min(d.tierCap, top),
      lanes: [{ slots: d.slots.map(gem), miners: d.miners }],
      machines: d.machines.filter((m: any) => m.type === 'smelter').map((m: any) => ({
        type: 'smelter', lane: 0, slot: m.slot, tier: Math.min(m.tier, top - 1), bin: m.bin, busy: m.busy, progress: m.progress,
        ready: m.ready.map(gem),
      })),
      cardsPicked: d.cardsPicked,
      factoryLevelKept: d.factoryLevelKept,
      blueprint: d.blueprint ? d.blueprint.map((e: any) => ({ kind: 'smelter', lane: 0, slot: e.slot, tier: Math.min(e.tier, top - 1) })) : null,
      guideStep: d.guideStep,
      rngState: d.rngState,
      pendingOverlays: d.pendingOverlays,
      milestonesReached: d.milestonesReached,
      cardOffer: d.cardOffer,
      pendingOffline: p ? { coins: p.coins, metres: p.metres, awaySeconds: p.awaySeconds, paidSeconds: p.paidSeconds } : null,
      tierMerges: d.tierMerges.slice(0, top + 1),
      drill: { ...d.drill, intake: null, burnTimer2: 0, hopper: { ...emptyHopper(), ...d.drill.hopper } },
      stats: {
        itemsSold: st.itemsSold, ticks: st.ticks, time: st.time, acc: st.acc, rateHistory: st.rateHistory,
        rateBucket: st.rateBucket, rateBucketTime: st.rateBucketTime, blockedHistory: st.blockedHistory,
        blockedBucket: st.blockedBucket, minerTickBucket: st.minerTickBucket, offlineCoinHistory: st.offlineCoinHistory,
        metresHistory: st.metresHistory, metresBucket: st.metresBucket,
      },
      volume: d.volume,
      muted: d.muted,
      reduceMotion: d.reduceMotion,
    };
  },
};

/** Migrates an old save step by step to SAVE_VERSION. Throws on a newer or unknown version. */
export function migrate(raw: any): SaveData {
  let d = raw;
  if (typeof d?.version !== 'number' || d.version < 1) throw new Error('not a save file');
  if (d.version > SAVE_VERSION) throw new Error(`save version ${d.version} is newer than this game`);
  while (d.version < SAVE_VERSION) {
    const step = MIGRATIONS[d.version];
    if (!step) throw new Error(`no migration from version ${d.version}`);
    d = { ...step(d), version: d.version + 1 };
  }
  return d as SaveData;
}

/** Restores the exact state a save was written from (no offline pay). */
export function fromSave(settings: Settings, d: SaveData): { state: SimState; prefs: Prefs } {
  const s = createState(settings, d.rngState);
  s.coins = d.coins;
  s.lifetimeCoins = d.lifetimeCoins;
  s.levels = { ...d.levels };
  s.tierCap = d.tierCap;
  s.lanes = d.lanes.map((l) => ({
    slots: [...l.slots],
    moved: new Array(l.slots.length).fill(false),
    miners: l.miners.map((m) => ({ slot: m.slot, progress: m.progress })),
  }));
  s.smelters = [];
  s.arms = [];
  s.assemblers = [];
  for (const m of d.machines) {
    if (m.type === 'smelter') {
      s.smelters.push({ lane: m.lane, slot: m.slot, tier: m.tier, bin: m.bin, busy: m.busy, progress: m.progress, ready: [...m.ready] });
    } else if (m.type === 'arm') {
      s.arms.push({ lane: m.lane, slot: m.slot, filter: m.filter });
    } else {
      s.assemblers.push({
        lane: m.lane, slot: m.slot, recipe: m.recipe, have: [m.have[0], m.have[1]], busy: m.busy, progress: m.progress, ready: [...m.ready],
      });
    }
  }
  s.cardsPicked = [...d.cardsPicked];
  s.factoryLevelKept = d.factoryLevelKept;
  s.blueprint = d.blueprint ? d.blueprint.map((e) => ({ ...e })) : null;
  s.guideStep = d.guideStep;
  s.pendingOverlays = d.pendingOverlays;
  s.milestonesReached = d.milestonesReached;
  s.cardOffer = d.cardOffer ? [...d.cardOffer] : null;
  s.pendingOffline = d.pendingOffline ? { ...d.pendingOffline } : null;
  s.tierMerges = s.tierMerges.map((_, i) => d.tierMerges[i] ?? 0);
  const st = d.stats;
  s.itemsSold = st.itemsSold;
  s.ticks = st.ticks;
  s.time = st.time;
  s.acc = st.acc;
  s.rateHistory = [...st.rateHistory];
  s.rateBucket = st.rateBucket;
  s.rateBucketTime = st.rateBucketTime;
  s.blockedHistory = st.blockedHistory.map(([a, b]) => [a, b]);
  s.blockedBucket = st.blockedBucket;
  s.minerTickBucket = st.minerTickBucket;
  s.offlineCoinHistory = [...st.offlineCoinHistory];
  s.drill = copyDrill(d.drill);
  s.drillStats.metresHistory = [...st.metresHistory];
  s.drillStats.metresBucket = st.metresBucket;
  checkMilestones(s); // no-op for a v2 save; queues the cards a migrated v1 save had earned
  return { state: s, prefs: { volume: d.volume, muted: d.muted, reduceMotion: d.reduceMotion } };
}

/**
 * Load (§6): migrate, apply the offline rule for the time since savedAt, then hand back the state.
 * A reward goes on the welcome-back pile (state.pendingOffline); null if away under 60 s or the clock went back.
 */
export function loadGame(settings: Settings, json: string, now: number) {
  const data = migrate(JSON.parse(json));
  const { state, prefs } = fromSave(settings, data);
  const reward = goOffline(state, (now - data.savedAt) / 1000);
  return { state, prefs, reward, savedAt: data.savedAt };
}
