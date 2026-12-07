// Save files (CLAUDE.md §6). Pure simulation: never import Phaser here.
import type { Settings } from './settings';
import type { BlueprintEntry, CharmId, OfflineReward, Order, SealLevels, SimState, Tier, Vein } from './sim';
import { CARD_IDS, createState, checkMilestones, firstRockSeed, scheduleNugget } from './sim';
import { GUIDE_STEPS } from './guide';
import { goOffline } from './offline';
import { DrillState, copyDrill, createDrill, emptyHopper } from './drill';

export const SAVE_VERSION = 14;

/** Player preferences stored with the save. */
export interface Prefs {
  volume: number;
  muted: boolean;
  /** Reduce motion (M11): Diamond Moments play only their sound; the return heap sweeps in at once. */
  reduceMotion: boolean;
}

export interface SaveData {
  version: number;
  /** Wall-clock ms when written. */
  savedAt: number;
  coins: number;
  lifetimeCoins: number;
  diamondsSold: number;
  diamondsSoldRun: number;
  levels: { minerSpeed: number; beltSpeed: number; smeltSpeed: number; deepDrill: number };
  tierCap: Tier;
  slots: (Tier | null)[];
  machines: (
    | {
      type: 'smelter'; slot: number | null; tier: Tier; bin: number; busy: boolean; progress: number;
      ready: Tier[]; charge: number; boosts: number;
    }
    | { type: 'compactor'; slot: number | null; tier: Tier; count: number }
  )[];
  miners: { slot: number; progress: number }[];
  cardsPicked: string[];
  factoryLevelKept: number;
  blueprint: BlueprintEntry[] | null;
  /** M13: this run's rock seed, its rocks, its vein, and whether a vein choice is waiting. */
  rockSeed: number;
  rocks: number[];
  vein: Vein;
  veinPending: boolean;
  /** M15: charm slots, Geode Nugget timers (game seconds) and the guide step. */
  charms: (CharmId | null)[];
  charmSlotsOpen: number;
  nugget: { landedAt: number; expiresAt: number } | null;
  nuggetNextAt: number | null;
  nuggetBoostUntil: number;
  nuggetRngState: number;
  guideStep: number;
  /** M16: order cards, their RNG, Seals, Seal upgrades, the Foreman and its switch, and the arrival rates. */
  orders: Order[];
  orderRngState: number;
  orderCursor: number;
  seals: number;
  sealLevels: SealLevels;
  foreman: boolean;
  autoReroll: boolean;
  arrivalRates: number[];
  arrivalBucket: number[];
  rngState: number;
  popRngState: number;
  pendingOverlays: number;
  milestonesReached: number;
  cardOffer: string[] | null;
  pendingOffline: OfflineReward | null;
  depth: number;
  cores: number;
  smelts: number;
  /** Merges per tier, lifetime (M12 tier mastery). */
  tierMerges: number[];
  /** D1: the Great Drill: depth, layer, built and equipped parts, the part being built, hopper counts, burn timer. */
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
    diamondHistory: number[];
    diamondBucket: number;
    offlineCoinHistory: number[];
    offlineDiamondHistory: number[];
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
    diamondsSold: s.diamondsSold,
    diamondsSoldRun: s.diamondsSoldRun,
    levels: { ...s.levels },
    tierCap: s.tierCap,
    slots: [...s.slots],
    machines: [
      ...s.smelters.map((m) => ({ type: 'smelter' as const, ...m, ready: [...m.ready] })),
      ...s.compactors.map((c) => ({ type: 'compactor' as const, slot: c.slot, tier: c.tier, count: c.count })),
    ],
    miners: s.miners.map((m) => ({ slot: m.slot, progress: m.progress })),
    cardsPicked: [...s.cardsPicked],
    factoryLevelKept: s.factoryLevelKept,
    blueprint: s.blueprint ? s.blueprint.map((e) => ({ ...e })) : null,
    rockSeed: s.rockSeed,
    rocks: [...s.rocks],
    vein: s.vein,
    veinPending: s.veinPending,
    charms: [...s.charms],
    charmSlotsOpen: s.charmSlotsOpen,
    nugget: s.nugget ? { ...s.nugget } : null,
    nuggetNextAt: s.nuggetNextAt,
    nuggetBoostUntil: s.nuggetBoostUntil,
    nuggetRngState: s.nuggetRngState,
    guideStep: s.guideStep,
    orders: copyOrders(s.orders),
    orderRngState: s.orderRngState,
    orderCursor: s.orderCursor,
    seals: s.seals,
    sealLevels: { ...s.sealLevels },
    foreman: s.foreman,
    autoReroll: s.autoReroll,
    arrivalRates: [...s.arrivalRates],
    arrivalBucket: [...s.arrivalBucket],
    rngState: s.rngState,
    popRngState: s.popRngState,
    pendingOverlays: s.pendingOverlays,
    milestonesReached: s.milestonesReached,
    cardOffer: s.cardOffer ? [...s.cardOffer] : null,
    pendingOffline: s.pendingOffline ? { ...s.pendingOffline } : null,
    depth: s.depth,
    cores: s.cores,
    smelts: s.smelts,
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
      diamondHistory: [...s.diamondHistory],
      diamondBucket: s.diamondBucket,
      offlineCoinHistory: [...s.offlineCoinHistory],
      offlineDiamondHistory: [...s.offlineDiamondHistory],
      metresHistory: [...s.drillStats.metresHistory],
      metresBucket: s.drillStats.metresBucket,
    },
    volume: prefs.volume,
    muted: prefs.muted,
    reduceMotion: prefs.reduceMotion,
  };
}

function copyOrders(orders: Order[]): Order[] {
  return orders.map((o) => ({ parts: o.parts.map((p) => ({ ...p })), lastFillAt: o.lastFillAt }));
}

export function saveJson(s: SimState, prefs: Prefs, now: number): string {
  return JSON.stringify(toSave(s, prefs, now));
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
  s.diamondsSold = d.diamondsSold;
  s.diamondsSoldRun = d.diamondsSoldRun;
  s.levels = { ...d.levels };
  s.tierCap = d.tierCap;
  s.slots = [...d.slots];
  s.moved = new Array(s.slots.length).fill(false);
  s.smelters = [];
  s.compactors = [];
  for (const m of d.machines) {
    if (m.type === 'smelter') {
      const { type: _type, ...rest } = m;
      s.smelters.push({ ...rest, ready: [...rest.ready] });
    } else s.compactors.push({ slot: m.slot, tier: m.tier, count: m.count });
  }
  s.miners = d.miners.map((m) => ({ slot: m.slot, progress: m.progress }));
  s.cardsPicked = [...d.cardsPicked];
  s.factoryLevelKept = d.factoryLevelKept;
  s.blueprint = d.blueprint ? d.blueprint.map((e) => ({ ...e })) : null;
  s.rockSeed = d.rockSeed;
  s.rocks = [...d.rocks];
  s.vein = d.vein;
  s.veinPending = d.veinPending;
  s.popRngState = d.popRngState;
  s.charms = [...d.charms];
  s.charmSlotsOpen = d.charmSlotsOpen;
  s.nugget = d.nugget ? { ...d.nugget } : null;
  s.nuggetBoostUntil = d.nuggetBoostUntil;
  s.nuggetRngState = d.nuggetRngState;
  s.guideStep = d.guideStep;
  s.orders = copyOrders(d.orders);
  s.orderRngState = d.orderRngState;
  s.orderCursor = d.orderCursor;
  s.seals = d.seals;
  s.sealLevels = { ...d.sealLevels };
  s.foreman = d.foreman;
  s.autoReroll = d.autoReroll;
  s.arrivalRates = s.arrivalRates.map((_, i) => d.arrivalRates[i] ?? 0);
  s.arrivalBucket = s.arrivalBucket.map((_, i) => d.arrivalBucket[i] ?? 0);
  s.pendingOverlays = d.pendingOverlays;
  s.milestonesReached = d.milestonesReached;
  s.cardOffer = d.cardOffer ? [...d.cardOffer] : null;
  s.pendingOffline = d.pendingOffline ? { ...d.pendingOffline } : null;
  s.depth = d.depth;
  s.cores = d.cores;
  s.smelts = d.smelts;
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
  s.diamondHistory = [...st.diamondHistory];
  s.diamondBucket = st.diamondBucket;
  s.offlineCoinHistory = [...st.offlineCoinHistory];
  s.offlineDiamondHistory = [...st.offlineDiamondHistory];
  s.drill = copyDrill(d.drill);
  s.drillStats.metresHistory = [...st.metresHistory];
  s.drillStats.metresBucket = st.metresBucket;
  if (d.nuggetNextAt === null) scheduleNugget(s); // a migrated v9 save: the first nugget, from its clock
  else s.nuggetNextAt = d.nuggetNextAt;
  checkMilestones(s); // no-op for a v2 save; queues the cards a migrated v1 save had earned (and opens charm slots)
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
