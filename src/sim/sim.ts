// Pure simulation. Never import Phaser here.
import type { Settings } from './settings';
import { buy, costAt, isMaxed, level } from './shop';
import {
  DrillEvent, DrillState, DrillStats, createDrill, createDrillStats, currentGeode, drillSecond, drillTake, drillTick,
} from './drill';

/** Tier index: 0 iron, 1 copper, 2 gold, 3 emerald, 4 diamond, 5 Prism, 6 Starstone. */
export type Tier = number;

export const TIER_NAMES = ['Iron', 'Copper', 'Gold', 'Emerald', 'Diamond', 'Prism', 'Starstone'];

/** Items a pop merges into one (the core rule: 3 identical items). */
export const MERGE_SIZE = 3;

/**
 * The cards (CLAUDE.md §3). Their numbers live in settings.cards. M15: the two rule cards (Lucky Pop and
 * Tight Press) became Crystal Charms, so 8 remain.
 */
export const CARD_IDS = [
  'minerRate', 'smeltSpeed', 'beltLevel', 'freeMiner', 'vault',
  'ironValue', 'offlineCap', 'freeSmelter',
] as const;
export type CardId = (typeof CARD_IDS)[number];

/**
 * Crystal Charms (M15): each changes a rule. All are owned from the start; slots open at card milestones
 * (settings.charms.slotMilestones) and charms can be swapped only while a card overlay is open.
 */
export const CHARM_IDS = ['hotSmelt', 'copperAsIron', 'twinDrop', 'luckyPop', 'tightPress', 'sideChute'] as const;
export type CharmId = (typeof CHARM_IDS)[number];

export interface Miner {
  slot: number;
  /** 0..1. At 1 the miner holds an item and waits for an empty slot. */
  progress: number;
}

/**
 * Smelter (M17, replaces the pad): a furnace beside the belt with an arm over its slot. Its recipe is
 * smelter.batch items of `tier` → 1 item of the next tier. The arm grabs matching items off the belt (they never
 * stop), the furnace smelts a full batch, and the arm sets the result back on the belt at its slot.
 */
export interface Smelter {
  /** Belt slot its arm reaches, or null while it sits in the tray. */
  slot: number | null;
  /** Recipe input tier (iron up to the tier below the cap). */
  tier: Tier;
  /** Items the arm has loaded, waiting for the furnace (0..smelter.bin). */
  bin: number;
  /** True while a batch smelts; `progress` runs 0..1 over smeltSeconds of game time. */
  busy: boolean;
  progress: number;
  /**
   * Finished items waiting for the arm to set them on the belt (oldest first, at most smelter.ready). The furnace
   * keeps working while they wait, so a busy belt slows a smelter only once this is full.
   */
  ready: Tier[];
  /** Prism Charge (M14b): ticks charged so far while smelting diamonds or better, toward prismCharge.chargeTicks. */
  charge: number;
  /** Prism Charge boosts left: each item that passes its slot (not grabbed) uses one and pays a bonus. */
  boosts: number;
}

/** An arm moved an item this tick: into its smelter ('in') or back onto the belt ('out'). For drawing only. */
export interface ArmEvent {
  slot: number;
  tier: Tier;
  kind: 'in' | 'out';
}

/** A smelter finished a batch this tick (`tier` is what it made). For drawing and sound only. */
export interface SmeltEvent {
  slot: number;
  tier: Tier;
}

/** A charged smelter paid a bonus this tick, for drawing only. */
export interface ChargeEvent {
  slot: number;
  tier: Tier;
  coins: number;
}

/**
 * Vein (M13): picked after each Smelt Down. "normal" is the first run (and saves from before M13):
 * settings.rocks.count rocks. Rich: more rocks, +value. Wide: no rocks. Strange: free random cards.
 */
export const VEIN_IDS = ['rich', 'wide', 'strange'] as const;
export type VeinId = (typeof VEIN_IDS)[number];
export type Vein = 'normal' | VeinId;

/**
 * Compactor (CLAUDE.md §3): items of its tier are absorbed on entering its slot and don't take it up.
 * Every `need` absorbed, it emits one item tierJump tiers higher into its slot once the slot is empty.
 */
export interface Compactor {
  /** Belt slot, or null while it sits in the tray. */
  slot: number | null;
  /** Tier it absorbs (iron, copper or gold). */
  tier: Tier;
  /** Items absorbed and not yet paid out. */
  count: number;
}

/** A merge that happened this tick, for drawing and sound only. */
export interface PopEvent {
  slot: number;
  tier: Tier;
}

/**
 * Diamond Moment (M11): the session's first diamond sold, or diamonds sold reaching a threshold.
 * For drawing and sound only; the scene drains them like pop events.
 */
export interface DiamondMoment {
  /** Diamonds sold (the goal counter) when it fired. */
  diamondsSold: number;
  /** The threshold reached, or null for the session's first diamond. */
  threshold: number | null;
  /** True when it is (also) the session's first diamond. */
  first: boolean;
}

/** Upgrade levels that change a rate (miner count, smelters and tier cap live in their own fields). */
export interface Levels {
  minerSpeed: number;
  beltSpeed: number;
  /** Smelter speed (M17): each level multiplies smelt time by smelter.timePerLevel. */
  smeltSpeed: number;
  /** Deep Drill: +deepDrillRate miner rate per level, no max. */
  deepDrill: number;
}

/** One tier an order wants (M16): `need` items, `have` delivered so far. */
export interface OrderPart {
  tier: Tier;
  need: number;
  have: number;
}

/**
 * An order card beside the Vault (M16): a tier mix. Items arriving at the Vault fill open orders first (instead
 * of selling); a filled order pays orders.payout × those items' value plus seals.perOrder Seals.
 */
export interface Order {
  parts: OrderPart[];
  /** Game time an item last went into it (or it was made): auto-reroll waits orders.staleSeconds from here. */
  lastFillAt: number;
}

/** An item went into order `index`; `done` when it filled the order (which then paid `coins`). For drawing only. */
export interface OrderEvent {
  index: number;
  tier: Tier;
  done: boolean;
  coins: number;
}

/** Seal upgrade levels (M16). Kept through Smelt Down, like the Seals. */
export interface SealLevels {
  smelterMax: number;
  smeltSpeed: number;
  orderSlot: number;
  minerRate: number;
}

/** Coins and diamonds earned while away, waiting on the welcome-back screen for Collect. */
export interface OfflineReward {
  coins: number;
  diamonds: number;
  /** Metres the Drill dug while away (D1), never past the layer's floor. */
  metres: number;
  /** Seconds away, and the part that paid (capped). */
  awaySeconds: number;
  paidSeconds: number;
}

export interface SimState {
  settings: Settings;
  /** The Great Drill (D1): depth, layer, parts and burn timer. Its readouts and drawing events beside it. */
  drill: DrillState;
  drillStats: DrillStats;
  drillEvents: DrillEvent[];
  levels: Levels;
  slots: (Tier | null)[];
  /** True for slots whose item moved in during the last tick (for drawing only). */
  moved: boolean[];
  miners: Miner[];
  /** Every smelter owned (M17): placed ones have a slot, tray ones have slot null. */
  smelters: Smelter[];
  /** Every Compactor owned: placed ones have a slot, tray ones have slot null. */
  compactors: Compactor[];
  /** Highest tier that merges can make (1 = copper). */
  tierCap: Tier;
  /** Merges since the game last drained them (capped at maxPopEvents). */
  popEvents: PopEvent[];
  /** Diamond Moments since the game last drained them. Not saved. */
  diamondMoments: DiamondMoment[];
  /** Prism Charge and Hot Smelt bonuses since the game last drained them (capped at maxPopEvents). Not saved. */
  chargeEvents: ChargeEvent[];
  /** Arm moves and finished smelts since the game last drained them (capped at maxPopEvents). Not saved. */
  armEvents: ArmEvent[];
  smeltEvents: SmeltEvent[];
  /** Tiers sold to the Vault since the game last drained them (capped at maxPopEvents). Not saved. */
  saleEvents: Tier[];
  /** A diamond has been sold on the belt since the game was opened. Not saved: each session starts false. */
  sessionDiamond: boolean;
  coins: number;
  lifetimeCoins: number;
  itemsSold: number;
  /**
   * Diamonds sold on the belt in total (the goal: offline pile diamonds never count) and since the last
   * Smelt Down (offline diamonds do count here, toward the next Smelt Down).
   */
  diamondsSold: number;
  diamondsSoldRun: number;
  cores: number;
  depth: number;
  /** Smelt Downs done (each raises the belt cap and sets the next threshold). */
  smelts: number;
  /** Tier mastery (M12): merges (pops and smelts) of each tier's items, lifetime (kept through Smelt Down). */
  tierMerges: number[];
  /** Card ids picked this run, in order. */
  cardsPicked: string[];
  /** Cards picked in earlier runs: Factory Level = this + cardsPicked.length, kept through Smelt Down. */
  factoryLevelKept: number;
  /** Smelters placed at the last Smelt Down (slot and recipe), for "Restore last layout". Null before the first one. */
  blueprint: BlueprintEntry[] | null;
  /** Rocks (M13): sorted belt slots that block machines (items pass over them). Derived from rockSeed. */
  rocks: number[];
  /** This run's rock seed (saved). The next run's seed follows from it. */
  rockSeed: number;
  /** This run's vein. */
  vein: Vein;
  /** True from a Smelt Down until a vein is picked (the game pauses on the vein overlay). */
  veinPending: boolean;
  /** Crystal Charms (M15): what each of the 3 slots holds (null = empty). Kept through Smelt Down. */
  charms: (CharmId | null)[];
  /** Charm slots opened so far (0..3). They open at card milestones and stay open through Smelt Down. */
  charmSlotsOpen: number;
  /** Geode Nugget (M15) waiting over the Vault: clickable while time < expiresAt (game seconds). */
  nugget: { landedAt: number; expiresAt: number } | null;
  /** Game time the next nugget lands (time resets with each run, so this does too). */
  nuggetNextAt: number;
  /** Game time the nugget's double miner rate ends. */
  nuggetBoostUntil: number;
  /** Seeded RNG for nugget intervals (apart from the card RNG, so nuggets never change the offers). */
  nuggetRngState: number;
  /** Nuggets landed, clicked and sold since the game was opened, for tests and the readout. Not saved. */
  nuggetStats: { landed: number; clicked: number; sold: number };
  /** Orders (M16): the open order cards, in slot order. Empty until orders open. */
  orders: Order[];
  /** Seeded RNG for orders (apart from the card RNG, so orders never change the offers). */
  orderRngState: number;
  /** Order the next arriving item tries first: items go round the orders, so none starves behind another. */
  orderCursor: number;
  /** Seals (M16): earned per filled order, kept through Smelt Down. */
  seals: number;
  sealLevels: SealLevels;
  /** Foreman (M16 Seal upgrade): auto-buys smelter speed; `autoReroll` is its switch for stale orders (off by default). */
  foreman: boolean;
  autoReroll: boolean;
  /** Items per second arriving at the Vault, per tier (smoothed over orders.rateSeconds): sizes new orders. */
  arrivalRates: number[];
  /** Items per tier arrived in the current game second. */
  arrivalBucket: number[];
  /** Orders filled and rerolled (and the coins rerolls cost) since the game was opened. Not saved. */
  orderStats: { filled: number; rerolled: number; rerollCoins: number; paid: number };
  /** Items into orders since the game last drained them (capped at maxPopEvents). Not saved. */
  orderEvents: OrderEvent[];
  /** Onboarding guide step (M15): 0..GUIDE_STEPS-1 while it shows, GUIDE_STEPS once done or skipped. */
  guideStep: number;
  /** Seeded RNG state for card offers. */
  rngState: number;
  /** Seeded RNG state for the pop-skip card (kept apart so play never changes the offers). */
  popRngState: number;
  /** Card overlays waiting to be shown (the current one included). */
  pendingOverlays: number;
  /** Lifetime-coin milestones crossed so far. */
  milestonesReached: number;
  /** The cards on the overlay now showing, or null until it is drawn. */
  cardOffer: string[] | null;
  /** Offline reward waiting for Collect, or null. */
  pendingOffline: OfflineReward | null;
  gameSpeed: number;
  /** Fractional ticks waiting to run. */
  acc: number;
  ticks: number;
  /** Game seconds elapsed (ticks / beltSpeed). */
  time: number;
  /** Coins earned per whole game second, newest last, at most rateWindowSeconds long. */
  rateHistory: number[];
  rateBucket: number;
  rateBucketTime: number;
  /** Per game second: [miner-ticks spent ready but blocked, miner-ticks], newest last. */
  blockedHistory: [number, number][];
  blockedBucket: number;
  minerTickBucket: number;
  /** Diamonds sold per whole game second, newest last, at most rateWindowSeconds long. */
  diamondHistory: number[];
  diamondBucket: number;
  /** Coins and diamonds per game second over the offline window (offline.averageSeconds), newest last. */
  offlineCoinHistory: number[];
  offlineDiamondHistory: number[];
}

export function createState(settings: Settings, seed = Math.floor(Math.random() * 0x100000000)): SimState {
  const n = settings.slotCount;
  const s: SimState = {
    settings,
    drill: createDrill(),
    drillStats: createDrillStats(),
    drillEvents: [],
    levels: { minerSpeed: 0, beltSpeed: 0, smeltSpeed: 0, deepDrill: 0 },
    slots: new Array(n).fill(null),
    moved: new Array(n).fill(false),
    miners: [],
    smelters: [],
    compactors: [],
    tierCap: settings.tierCapStart,
    popEvents: [],
    diamondMoments: [],
    chargeEvents: [],
    armEvents: [],
    smeltEvents: [],
    saleEvents: [],
    sessionDiamond: false,
    coins: 0,
    lifetimeCoins: 0,
    itemsSold: 0,
    diamondsSold: 0,
    diamondsSoldRun: 0,
    cores: 0,
    depth: 0,
    smelts: 0,
    tierMerges: new Array(settings.tierValues.length).fill(0),
    cardsPicked: [],
    factoryLevelKept: 0,
    blueprint: null,
    rocks: [],
    rockSeed: firstRockSeed(seed),
    vein: 'normal',
    veinPending: false,
    charms: [null, null, null],
    charmSlotsOpen: 0,
    nugget: null,
    nuggetNextAt: 0,
    nuggetBoostUntil: 0,
    nuggetRngState: (seed ^ 0x6a09e667) >>> 0,
    nuggetStats: { landed: 0, clicked: 0, sold: 0 },
    guideStep: 0,
    orders: [],
    orderRngState: (seed ^ 0x3c6ef372) >>> 0,
    orderCursor: 0,
    seals: 0,
    sealLevels: { smelterMax: 0, smeltSpeed: 0, orderSlot: 0, minerRate: 0 },
    foreman: false,
    autoReroll: false,
    arrivalRates: new Array(settings.tierValues.length).fill(0),
    arrivalBucket: new Array(settings.tierValues.length).fill(0),
    orderEvents: [],
    orderStats: { filled: 0, rerolled: 0, rerollCoins: 0, paid: 0 },
    rngState: seed >>> 0,
    popRngState: (seed ^ 0x9e3779b9) >>> 0,
    pendingOverlays: 0,
    milestonesReached: 0,
    cardOffer: null,
    pendingOffline: null,
    gameSpeed: 1,
    acc: 0,
    ticks: 0,
    time: 0,
    rateHistory: [],
    rateBucket: 0,
    rateBucketTime: 0,
    blockedHistory: [],
    blockedBucket: 0,
    minerTickBucket: 0,
    diamondHistory: [],
    diamondBucket: 0,
    offlineCoinHistory: [],
    offlineDiamondHistory: [],
  };
  for (let i = 0; i < settings.minerCountStart; i++) addMiner(s);
  for (let i = 0; i < settings.smelter.start; i++) s.smelters.push(newSmelter(s));
  s.rocks = generateRocks(settings, s.rockSeed, veinRockCount(settings, 'normal'));
  scheduleNugget(s);
  return s;
}

/** A blueprint entry (M17): a smelter's slot and recipe. */
export interface BlueprintEntry {
  slot: number;
  tier: Tier;
}

/** A new smelter in the tray, set to the ore miners drop at this Depth (or the highest recipe the cap allows). */
export function newSmelter(s: SimState, tier: Tier = defaultSmelterTier(s)): Smelter {
  return { slot: null, tier, bin: 0, busy: false, progress: 0, ready: [], charge: 0, boosts: 0 };
}

/** The recipe a new smelter gets: the Depth ore, kept below the cap. */
export function defaultSmelterTier(s: SimState): Tier {
  return Math.max(0, Math.min(minerTier(s), s.tierCap - 1));
}

/** The first run's rock seed: a hash of the game seed, so rocks never shift the card offers. */
export function firstRockSeed(seed: number): number {
  return (Math.imul((seed ^ 0x85ebca6b) >>> 0, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
}

/** The next run's rock seed, drawn from this run's. */
export function nextRockSeed(seed: number): number {
  const [r] = rng(seed);
  return Math.floor(r * 4294967296) >>> 0;
}

/** Rocks a vein brings. */
export function veinRockCount(settings: Settings, vein: Vein): number {
  return vein === 'normal' ? settings.rocks.count : settings.veins[vein].rocks;
}

/**
 * Rock slots for a seed (M13): `count` machine slots (0 to slotCount-2) off the miner slots, at least
 * rocks.minInBottom of them in slots bottomFrom..bottomTo. The same seed and count always give the same rocks.
 */
export function generateRocks(settings: Settings, seed: number, count: number): number[] {
  const r = settings.rocks;
  const miners = new Set(settings.minerSlots);
  const free: number[] = [];
  for (let i = 0; i <= settings.slotCount - 2; i++) if (!miners.has(i)) free.push(i);
  const n = Math.min(Math.max(0, Math.floor(count)), free.length);
  const out: number[] = [];
  let state = seed >>> 0;
  const take = (pool: number[]) => {
    const [x, next] = rng(state);
    state = next;
    const slot = pool[Math.floor(x * pool.length)];
    out.push(slot);
    free.splice(free.indexOf(slot), 1);
  };
  for (let k = 0; k < Math.min(r.minInBottom, n); k++) {
    const bottom = free.filter((i) => i >= r.bottomFrom && i <= r.bottomTo);
    if (bottom.length === 0) break;
    take(bottom);
  }
  while (out.length < n) take(free);
  return out.sort((a, b) => a - b);
}

/** True when a rock sits on this slot. */
export function isRock(s: SimState, slot: number): boolean {
  return s.rocks.includes(slot);
}

/** Times card `id` has been picked. */
export function cardLevel(s: SimState, id: CardId): number {
  let n = 0;
  for (const c of s.cardsPicked) if (c === id) n++;
  return n;
}

/** Mulberry32: a 32-bit seeded RNG. Returns a number in [0, 1) and the next state. */
export function rng(state: number): [number, number] {
  const next = (state + 0x6d2b79f5) >>> 0;
  let x = next;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return [((x ^ (x >>> 14)) >>> 0) / 4294967296, next];
}

/** Belt speed level: shop levels plus "belt +1 level" cards. */
export function beltLevel(s: SimState): number {
  return s.levels.beltSpeed + cardLevel(s, 'beltLevel') * s.settings.cards.beltLevel.bonus;
}

/** Belt speed cap: beltSpeedCap, +beltCapStep per Smelt Down and +coreBeltCap per Core, at most beltCapMax. */
export function beltCap(s: SimState): number {
  const st = s.settings;
  const d = st.smeltDown;
  const raw = st.beltSpeedCap + d.beltCapStep * s.smelts + st.coreBeltCap * s.cores;
  return Math.min(raw, Math.max(st.beltSpeedCap, d.beltCapMax));
}

/** Belt slots per second at a level: base × growth^level, capped. */
export function beltSpeedAt(s: SimState, lv: number): number {
  const st = s.settings;
  return Math.min(st.beltSpeed * Math.pow(st.beltSpeedGrowth, lv), beltCap(s));
}

/** Tier miners drop: iron at Depth 0, copper at Depth 1, gold at Depth 2, emerald at Depth 3. */
export function minerTier(s: SimState): Tier {
  // D2: each geode sets its ore (drill.geodes[g].oreTier); the old Smelt Down Depth is always 0 now.
  return Math.min(Math.max(s.depth, currentGeode(s).oreTier), s.settings.tierValues.length - 1);
}

export function beltSpeed(s: SimState): number {
  return beltSpeedAt(s, beltLevel(s));
}

/** Miner rate multiplier from everything but Miner speed levels: cards, Cores (+10% each) and Deep Drill (+5% per level). */
export function minerRateBonus(s: SimState): number {
  const st = s.settings;
  const card = 1 + st.cards.minerRate.bonus * cardLevel(s, 'minerRate');
  const cores = 1 + st.coreMinerRate * s.cores;
  const drill = 1 + st.deepDrillRate * s.levels.deepDrill;
  const seal = 1 + (st.legacy.seals ? st.seals.minerRate.bonus * s.sealLevels.minerRate : 0);
  return card * cores * drill * seal;
}

/** Drops per second per miner from upgrades, cards and Cores, before the supply cap. */
export function minerRateRaw(s: SimState): number {
  return s.settings.minerRate * Math.pow(s.settings.minerRateGrowth, s.levels.minerSpeed) * minerRateBonus(s);
}

/** Most drops per second all miners together may make: minerSupplyCap × belt speed. */
export function supplyCap(s: SimState): number {
  return s.settings.minerSupplyCap * beltSpeed(s);
}

/** Most drops per second one miner may make: the supply cap shared by the miners you own. */
export function minerRateCap(s: SimState): number {
  return supplyCap(s) / Math.max(1, s.miners.length);
}

/**
 * Drops per second per miner: the upgraded rate, capped so full supply stays near belt capacity.
 * After the cap: Twin Drop (M15) halves it (each drop is a pair) and a clicked Geode Nugget doubles it.
 */
export function minerRate(s: SimState): number {
  const twin = hasCharm(s, 'twinDrop') ? s.settings.charms.twinDrop.rate : 1;
  return Math.min(minerRateRaw(s), minerRateCap(s)) * twin * nuggetBoost(s);
}

/** Miner rate multiplier from a clicked Geode Nugget: boostMultiplier while it runs, else 1. */
export function nuggetBoost(s: SimState): number {
  return s.time < s.nuggetBoostUntil ? s.settings.nugget.boostMultiplier : 1;
}

/** True when charm `id` sits in an open slot. */
export function hasCharm(s: SimState, id: CharmId): boolean {
  if (!s.settings.legacy.charms) return false; // hidden in D1
  for (let k = 0; k < s.charmSlotsOpen && k < s.charms.length; k++) if (s.charms[k] === id) return true;
  return false;
}

/**
 * Seconds a smelter takes per batch (M17): smelter.smeltSeconds × timePerLevel^level (shop, capped at speedLevels),
 * less cards.smeltSpeed.bonus per card and seals.smeltSpeed.bonus per Seal level (each multiplies).
 */
export function smeltSeconds(s: SimState): number {
  const st = s.settings;
  const lv = Math.min(s.levels.smeltSpeed, st.smelter.speedLevels);
  const card = Math.pow(1 - st.cards.smeltSpeed.bonus, cardLevel(s, 'smeltSpeed'));
  const seal = st.legacy.seals ? Math.pow(1 - st.seals.smeltSpeed.bonus, s.sealLevels.smeltSpeed) : 1;
  return st.smelter.smeltSeconds * Math.pow(st.smelter.timePerLevel, lv) * card * seal;
}

/** Items per second one busy smelter turns into the next tier: batch / smeltSeconds. */
export function smelterInputRate(s: SimState): number {
  return s.settings.smelter.batch / smeltSeconds(s);
}

export function addMiner(s: SimState): void {
  s.miners.push({ slot: s.settings.minerSlots[s.miners.length], progress: 0 });
}

export function itemValue(s: SimState, tier: Tier): number {
  const st = s.settings;
  const c = st.cards;
  const vault = st.vaultMultiplier * Math.pow(c.vault.bonus, cardLevel(s, 'vault'));
  // "Base ore value" card: the tier miners drop at this Depth.
  const ore = tier === minerTier(s) ? Math.pow(c.ironValue.bonus, cardLevel(s, 'ironValue')) : 1;
  return st.tierValues[tier] * ore * vault * (1 + st.coreBonus * s.cores) * veinValue(s);
}

/** Item value multiplier from the vein: Rich adds veins.rich.value. */
export function veinValue(s: SimState): number {
  return s.vein === 'rich' ? 1 + s.settings.veins.rich.value : 1;
}

/** Lifetime coins needed for milestone n (0-based): the listed ones, then ×milestoneGrowth each. */
export function milestoneAt(s: SimState, n: number): number {
  const m = s.settings.cards.milestones;
  if (n < m.length) return m[n];
  return m[m.length - 1] * Math.pow(s.settings.cards.milestoneGrowth, n - m.length + 1);
}

/** Queues one card overlay per milestone that lifetime coins have crossed. Returns how many were added. */
export function checkMilestones(s: SimState): number {
  let n = 0;
  while (s.lifetimeCoins >= milestoneAt(s, s.milestonesReached)) {
    s.milestonesReached++;
    s.pendingOverlays++;
    n++;
  }
  // Charm slots (M15) open at their milestones and stay open (milestones restart after a Smelt Down).
  const open = s.settings.charms.slotMilestones.filter((m) => s.milestonesReached > m).length;
  s.charmSlotsOpen = Math.max(s.charmSlotsOpen, Math.min(open, s.charms.length));
  return n;
}

function earn(s: SimState, amount: number): void {
  s.coins += amount;
  s.lifetimeCoins += amount;
  s.rateBucket += amount;
  checkMilestones(s);
}

function sell(s: SimState, tier: Tier): void {
  s.itemsSold++;
  s.arrivalBucket[tier]++;
  // Orders (M16): an arriving item fills the first open order that still wants its tier, instead of selling.
  if (!fillOrder(s, tier)) {
    earn(s, itemValue(s, tier));
    if (s.saleEvents.length < s.settings.maxPopEvents) s.saleEvents.push(tier);
  }
  const n = diamondWorth(s, tier);
  if (n > 0) {
    const before = s.diamondsSold;
    s.diamondsSold += n;
    s.diamondsSoldRun += n;
    s.diamondBucket += n;
    checkDiamondMoment(s, before);
  }
}

/**
 * Real diamonds an item holds (M14): 1 per diamond, 3 per Prism (3 diamonds merged), 9 per Starstone;
 * 0 below diamond. Selling it adds this to the goal counter.
 */
export function diamondWorth(s: SimState, tier: Tier): number {
  const d = s.settings.diamondTier;
  return tier >= d ? Math.pow(MERGE_SIZE, tier - d) : 0;
}

/**
 * Diamond Moment (M11): fires on the session's first diamond and when diamonds sold reaches each threshold.
 * Diamonds sold only ever rises, so each threshold is crossed exactly once (never twice). A Prism or Starstone
 * adds 3 or 9 at once, so a threshold counts as reached when the sale crosses it (before < threshold ≤ after).
 * Both on the same sale fire one moment.
 */
function checkDiamondMoment(s: SimState, before: number): void {
  if (!s.settings.legacy.diamondMoment) return; // hidden in D1
  const first = !s.sessionDiamond;
  s.sessionDiamond = true;
  const crossed = s.settings.diamondMoment.thresholds.filter((t) => before < t && t <= s.diamondsSold);
  const threshold = crossed.length > 0 ? crossed[crossed.length - 1] : null;
  if (!first && threshold === null) return;
  s.diamondMoments.push({ diamondsSold: s.diamondsSold, threshold, first });
}

/** The smelter whose arm reaches a slot, if any. */
export function smelterAt(s: SimState, slot: number): Smelter | undefined {
  for (const m of s.smelters) if (m.slot === slot) return m;
  return undefined;
}

/** Tier a smelter of `tier` makes: the next one up. */
export function smelterOutput(tier: Tier): Tier {
  return tier + 1;
}

/** Recipes a smelter can be set to: iron up to the tier below the unlocked cap. */
export function smelterTiers(s: SimState): Tier[] {
  const out: Tier[] = [];
  for (let t = 0; t < s.tierCap; t++) out.push(t);
  return out;
}

/** True when the smelter's arm takes this item: its recipe tier, a free place in its bin, output unlocked. */
export function smelterWants(s: SimState, m: Smelter, tier: Tier | null): boolean {
  return tier === m.tier && m.bin < s.settings.smelter.bin && smelterOutput(m.tier) <= s.tierCap;
}

/**
 * What a tier counts as when pops look for three of a kind. Copper as Iron (M15): iron and copper count alike,
 * so a mixed iron/copper triple pops (into the next tier above its highest item).
 */
export function popKey(s: SimState, t: Tier): number {
  return t === 1 && hasCharm(s, 'copperAsIron') ? 0 : t;
}

/** The Compactor placed on a slot, if any. */
export function compactorAt(s: SimState, slot: number): Compactor | undefined {
  for (const c of s.compactors) if (c.slot === slot) return c;
  return undefined;
}

/** Items a Compactor needs per emit: settings.compactor.need, less the Tight Press charm (M15). */
export function compactorNeed(s: SimState): number {
  const less = hasCharm(s, 'tightPress') ? s.settings.charms.tightPress.less : 0;
  return Math.max(1, s.settings.compactor.need - less);
}

/** Tier a Compactor of `tier` emits: tierJump higher, never past the top tier. */
export function compactorOutput(s: SimState, tier: Tier): Tier {
  return Math.min(tier + s.settings.compactor.tierJump, s.settings.tierValues.length - 1);
}

/** Tiers a Compactor can be set to: iron up to maxInputTier, and only where its output tier is unlocked. */
export function compactorTiers(s: SimState): Tier[] {
  const out: Tier[] = [];
  for (let t = 0; t <= s.settings.compactor.maxInputTier; t++) if (compactorOutput(s, t) <= s.tierCap) out.push(t);
  return out;
}

/** An item just landed in `slot`: a Compactor of its tier absorbs it. */
function itemEntered(s: SimState, slot: number): void {
  const comp = compactorAt(s, slot);
  // A Compactor whose output tier isn't unlocked yet stays idle.
  if (comp && s.slots[slot] === comp.tier && compactorOutput(s, comp.tier) <= s.tierCap) {
    s.slots[slot] = null;
    s.moved[slot] = false;
    comp.count++;
  }
}

/**
 * Grab (M17): each placed smelter's arm takes the item in its slot when it is the recipe tier and the bin has room.
 * An item that moved onto a charged smelter's slot and stays on the belt uses one boost and pays
 * prismCharge.bonus × its value on the spot (Prism Charge, M14b).
 */
function grab(s: SimState): void {
  const max = s.settings.maxPopEvents;
  for (const m of s.smelters) {
    if (m.slot === null) continue;
    const t = s.slots[m.slot];
    if (t === null) continue;
    if (smelterWants(s, m, t)) {
      s.slots[m.slot] = null;
      s.moved[m.slot] = false;
      m.bin++;
      if (s.armEvents.length < max) s.armEvents.push({ slot: m.slot, tier: t, kind: 'in' });
      continue;
    }
    if (m.boosts > 0 && s.moved[m.slot] && s.settings.legacy.prismCharge) {
      m.boosts--;
      const coins = s.settings.prismCharge.bonus * itemValue(s, t);
      earn(s, coins);
      if (s.chargeEvents.length < max) s.chargeEvents.push({ slot: m.slot, tier: t, coins });
    }
  }
}

/**
 * Each placed smelter with a finished item sets the oldest on the belt at its slot, if the slot is empty (a slot
 * its arm just emptied counts: the arm swaps an ore for a finished item).
 */
function emitSmelters(s: SimState): void {
  for (const m of s.smelters) {
    if (m.slot === null || m.ready.length === 0 || s.slots[m.slot] !== null) continue;
    const t = m.ready.shift()!;
    s.slots[m.slot] = t;
    if (s.armEvents.length < s.settings.maxPopEvents) s.armEvents.push({ slot: m.slot, tier: t, kind: 'out' });
    itemEntered(s, m.slot);
  }
}

/**
 * Smelt (M17): a busy furnace advances by one tick of game time; at the end its result joins the ready queue (Lucky
 * Pop may skip a tier, Hot Smelt pays the result's value at once, a Prism or better charges it). An idle furnace
 * starts the next batch once the bin is full, unless the ready queue is full. Prism Charge: a smelter with no boosts charges 1 per
 * tick while it smelts diamonds or better; after prismCharge.chargeTicks it gets prismCharge.boosts boosts.
 */
function smelt(s: SimState, dtSeconds: number): void {
  const st = s.settings;
  const step = dtSeconds / smeltSeconds(s);
  const skip = hasCharm(s, 'luckyPop') ? st.charms.luckyPop.chance : 0;
  const hot = hasCharm(s, 'hotSmelt') ? st.charms.hotSmelt.bonus : 0;
  for (const m of s.smelters) {
    if (m.slot === null) continue;
    if (m.busy) {
      if (st.legacy.prismCharge && m.tier >= st.diamondTier && m.boosts <= 0 && ++m.charge >= st.prismCharge.chargeTicks) {
        m.charge = 0;
        m.boosts = st.prismCharge.boosts;
      }
      m.progress += step;
      if (m.progress < 1) continue;
      let out = smelterOutput(m.tier);
      if (skip > 0 && out + 1 <= s.tierCap) {
        const [r, next] = rng(s.popRngState);
        s.popRngState = next;
        if (r < skip) out++;
      }
      m.busy = false;
      m.progress = 0;
      m.ready.push(out);
      s.tierMerges[m.tier]++;
      if (out > st.diamondTier && st.legacy.prismCharge) { m.boosts = st.prismCharge.boosts; m.charge = 0; }
      if (hot > 0) {
        const coins = hot * itemValue(s, out);
        earn(s, coins);
        if (s.chargeEvents.length < st.maxPopEvents) s.chargeEvents.push({ slot: m.slot, tier: out, coins });
      }
      if (s.smeltEvents.length < st.maxPopEvents) s.smeltEvents.push({ slot: m.slot, tier: out });
    }
    if (!m.busy && m.ready.length < st.smelter.ready && m.bin >= st.smelter.batch && smelterOutput(m.tier) <= s.tierCap) {
      m.bin -= st.smelter.batch;
      m.busy = true;
      m.progress = 0;
    }
  }
}

/** Each placed Compactor with a full count emits into its slot if the slot is empty. */
function emitCompactors(s: SimState): void {
  const need = compactorNeed(s);
  for (const c of s.compactors) {
    if (c.slot === null || c.count < need || s.slots[c.slot] !== null) continue;
    c.count -= need;
    s.slots[c.slot] = compactorOutput(s, c.tier);
    if (s.popEvents.length < s.settings.maxPopEvents) s.popEvents.push({ slot: c.slot, tier: s.slots[c.slot]! });
  }
}

/**
 * Pop: scan i from the bottom slot down to 2. Three of the same tier below the cap
 * become one item of the next tier in slot i. Repeats passes until nothing merges.
 * Returns the number of merges.
 */
export function pop(s: SimState): number {
  const slots = s.slots;
  const skip = hasCharm(s, 'luckyPop') ? s.settings.charms.luckyPop.chance : 0;
  let total = 0;
  let merged = true;
  while (merged) {
    merged = false;
    let i = slots.length - 1;
    while (i >= 2) {
      const a = slots[i];
      const b = slots[i - 1];
      const c = slots[i - 2];
      // Three of a kind (Copper as Iron lets iron and copper mix); the result is one above the highest.
      const t = a !== null && b !== null && c !== null && popKey(s, a) === popKey(s, b) && popKey(s, a) === popKey(s, c)
        ? Math.max(a, b, c) : null;
      if (t !== null && t < s.tierCap) {
        let out = t + 1;
        // Lucky Pop charm (M15): a chance to jump one more tier, within the cap.
        if (skip > 0 && t + 2 <= s.tierCap) {
          const [r, next] = rng(s.popRngState);
          s.popRngState = next;
          if (r < skip) out = t + 2;
        }
        slots[i] = out;
        slots[i - 1] = null;
        slots[i - 2] = null;
        s.moved[i - 1] = false;
        s.moved[i - 2] = false;
        itemEntered(s, i);
        s.tierMerges[t]++;
        if (s.popEvents.length < s.settings.maxPopEvents) s.popEvents.push({ slot: i, tier: out });
        total++;
        merged = true;
        i -= 3;
      } else {
        i--;
      }
    }
  }
  return total;
}

/** One fixed simulation step: Move, Grab, Drop, Pop, Smelt. */
export function tick(s: SimState): void {
  const slots = s.slots;
  const last = slots.length - 1;
  s.moved.fill(false);

  // 1. Move: the bottom slot reaches the Drill (D1: part hopper, then eat, else it sells as the Vault did), then
  // each item moves down into an empty slot. Nothing ever stops an item.
  if (slots[last] !== null) {
    if (drillTake(s, slots[last]!) === null) sell(s, slots[last]!);
    slots[last] = null;
  }
  for (let i = last - 1; i >= 0; i--) {
    if (slots[i] === null || slots[i + 1] !== null) continue;
    slots[i + 1] = slots[i];
    slots[i] = null;
    s.moved[i + 1] = true;
    itemEntered(s, i + 1);
  }

  // 2. Grab (M17): smelter arms take recipe items off the belt.
  grab(s);

  // 3. Drop: Compactors emit first, then smelters, then miners. Miner progress grows by minerRate / beltSpeed per
  // tick, capped at 1.
  emitCompactors(s);
  emitSmelters(s);
  const speed = beltSpeed(s);
  const inc = minerRate(s) / speed;
  const twin = hasCharm(s, 'twinDrop');
  const chute = hasCharm(s, 'sideChute');
  for (const m of s.miners) {
    m.progress += inc;
    if (m.progress >= 1) {
      // Twin Drop (M15): a drop is a pair, into the miner's slot and the one below, so both must be empty.
      // Side Chute (M15): a single drop that finds its slot full goes into the slot below if that is empty.
      const below = m.slot + 1;
      const free = (i: number) => i < slots.length && slots[i] === null;
      const into = twin
        ? (free(m.slot) && free(below) ? [below, m.slot] : [])
        : free(m.slot) ? [m.slot] : chute && free(below) ? [below] : [];
      if (into.length > 0) {
        for (const i of into) {
          slots[i] = minerTier(s);
          itemEntered(s, i);
        }
        m.progress -= 1;
      } else {
        s.blockedBucket++;
      }
    }
    if (m.progress > 1) m.progress = 1;
  }
  s.minerTickBucket += s.miners.length;

  // 4. Pop.
  pop(s);

  // 5. Smelt: furnaces run on game time (one tick is 1 / belt speed seconds).
  smelt(s, 1 / speed);

  // 6. The Drill's burn timer runs on game time.
  drillTick(s, 1 / speed);

  s.ticks++;
  s.time += 1 / speed;
  const win = s.settings.rateWindowSeconds;
  const offWin = s.settings.offline.averageSeconds;
  while (s.time - s.rateBucketTime >= 1) {
    s.offlineCoinHistory.push(s.rateBucket);
    while (s.offlineCoinHistory.length > offWin) s.offlineCoinHistory.shift();
    s.offlineDiamondHistory.push(s.diamondBucket);
    while (s.offlineDiamondHistory.length > offWin) s.offlineDiamondHistory.shift();
    s.rateHistory.push(s.rateBucket);
    if (s.rateHistory.length > win) s.rateHistory.shift();
    s.blockedHistory.push([s.blockedBucket, s.minerTickBucket]);
    if (s.blockedHistory.length > win) s.blockedHistory.shift();
    s.diamondHistory.push(s.diamondBucket);
    if (s.diamondHistory.length > win) s.diamondHistory.shift();
    updateArrivals(s);
    drillSecond(s);
    s.diamondBucket = 0;
    s.rateBucket = 0;
    s.blockedBucket = 0;
    s.minerTickBucket = 0;
    s.rateBucketTime += 1;
  }

  // 5. Geode Nugget (M15): runs on game time, after the clock, so a nugget is never seen past its 10 s. Hidden in D1.
  if (s.settings.legacy.nugget) updateNugget(s);

  // 6. Orders and the Foreman (M16).
  updateOrders(s);
}

// ---- Orders and Seals (M16) ----

/**
 * Orders open once this run (or any earlier one) has earned orders.unlockCoins lifetime coins, and the run has
 * gone orders.rateSeconds, so new orders are sized from measured arrivals (not raw ore the smelters will turn into the next tier).
 */
export function ordersOpen(s: SimState): boolean {
  const o = s.settings.orders;
  return o.enabled && s.settings.legacy.orders && s.time >= o.rateSeconds && (s.smelts > 0 || s.lifetimeCoins >= o.unlockCoins);
}

/** Order cards: orders.slots plus the Seal upgrade. */
export function orderSlots(s: SimState): number {
  return s.settings.orders.slots + s.settings.seals.orderSlot.bonus * s.sealLevels.orderSlot;
}

/** Most smelters you can own: smelter.max plus the Seal upgrade. */
export function smeltersMax(s: SimState): number {
  const seals = s.settings.legacy.seals ? s.sealLevels.smelterMax : 0;
  return s.settings.smelter.max + s.settings.seals.smelterMax.bonus * seals;
}

/** Coins a filled order pays: orders.payout × the value of every item it wants (at today's values). */
export function orderPayout(s: SimState, o: Order): number {
  let v = 0;
  for (const p of o.parts) v += p.need * itemValue(s, p.tier);
  return s.settings.orders.payout * v;
}

/** True when every part of the order is delivered. */
export function orderDone(o: Order): boolean {
  return o.parts.every((p) => p.have >= p.need);
}

/** Smooths last second's arrivals per tier into arrivalRates (an average over about orders.rateSeconds). */
function updateArrivals(s: SimState): void {
  const a = 1 / Math.max(1, s.settings.orders.rateSeconds);
  for (let t = 0; t < s.arrivalRates.length; t++) {
    s.arrivalRates[t] += (s.arrivalBucket[t] - s.arrivalRates[t]) * a;
    s.arrivalBucket[t] = 0;
  }
}

/**
 * A new order (seeded): 1 or 2 tiers (twoTierChance) from the Depth ore tier up to the unlocked cap, out of the
 * tiers that arrive often enough: at least orders.minArrivals per orders.staleSeconds per open order, so an order
 * that wants them is never left stale by chance; if none does, the one that arrives most. Each part asks for its
 * tier's arrival rate × a duration between minSeconds and maxSeconds × share (at least 1); before anything
 * arrives, the miners' ore at their drop rate.
 */
export function makeOrder(s: SimState): Order {
  const o = s.settings.orders;
  const draw = () => {
    const [r, next] = rng(s.orderRngState);
    s.orderRngState = next;
    return r;
  };
  const tiers = orderTiers(s);
  // Nothing arrives yet (a new run): the miners' ore at their drop rate.
  const rate = (t: Tier) => (s.arrivalRates[t] > 0 ? s.arrivalRates[t] : minerRate(s) * Math.max(1, s.miners.length));
  const k = tiers.length >= 2 && draw() < o.twoTierChance ? 2 : 1;
  const picked: Tier[] = [];
  for (let n = 0; n < k; n++) {
    const pool = tiers.filter((t) => !picked.includes(t));
    picked.push(pool[Math.floor(draw() * pool.length)]);
  }
  picked.sort((a, b) => a - b);
  const seconds = o.minSeconds + draw() * (o.maxSeconds - o.minSeconds);
  return {
    parts: picked.map((tier) => ({ tier, need: Math.max(1, Math.round(rate(tier) * seconds * o.share)), have: 0 })),
    lastFillAt: s.time,
  };
}

/** Arrivals per second a tier needs to go in an order: minArrivals per staleSeconds for each open order. */
function enoughArrivals(s: SimState): number {
  const o = s.settings.orders;
  return (o.minArrivals * orderSlots(s)) / o.staleSeconds;
}

/**
 * Tiers a new order may ask for: those from the Depth ore tier up to the cap arriving at least enoughArrivals,
 * plus the tier that brings the most value (arrival rate × item value), however slowly it arrives: a smelter
 * chain turns most ore into a few top-tier items, and orders should ask for what the factory makes. If nothing
 * arrives yet, the ore tier.
 */
export function orderTiers(s: SimState): Tier[] {
  const out: Tier[] = [];
  const lo = minerTier(s);
  const hi = Math.min(s.tierCap, s.arrivalRates.length - 1);
  let best = lo;
  let bestFlow = 0;
  for (let t = lo; t <= hi; t++) {
    if (s.arrivalRates[t] >= enoughArrivals(s)) out.push(t);
    const flow = s.arrivalRates[t] * itemValue(s, t);
    if (flow > bestFlow) {
      best = t;
      bestFlow = flow;
    }
  }
  if (!out.includes(best)) out.push(best);
  return out.sort((a, b) => a - b);
}

/**
 * A stale order the Foreman would reroll: nothing went in for orders.staleSeconds and a tier it still wants has
 * stopped arriving: under orders.deadShare of what a new order needs, and not one a new order would ask for.
 * An order whose tiers still arrive is only unlucky (a new order would be no better), so it waits; the margin
 * keeps a tier near the line from rerolling orders back and forth.
 */
export function orderStale(s: SimState, i: number): boolean {
  const o = s.orders[i];
  if (!o || s.time - o.lastFillAt < s.settings.orders.staleSeconds) return false;
  const tiers = orderTiers(s);
  const dead = enoughArrivals(s) * s.settings.orders.deadShare;
  return o.parts.some((p) => p.have < p.need && !tiers.includes(p.tier) && s.arrivalRates[p.tier] < dead);
}

/** Fills the order cards up to orderSlots once orders are open. */
export function ensureOrders(s: SimState): void {
  if (!ordersOpen(s)) return;
  while (s.orders.length < orderSlots(s)) s.orders.push(makeOrder(s));
}

/**
 * An arriving item goes into an open order that still wants its tier: the first such order from orderCursor on,
 * and the cursor moves past it. So items take turns between orders and each wanted order keeps filling (a
 * stale order is one whose tiers stopped arriving, not one starved by the orders before it).
 * Returns false if no order wants it.
 */
function fillOrder(s: SimState, tier: Tier): boolean {
  if (!ordersOpen(s)) return false;
  const n = s.orders.length;
  for (let k = 0; k < n; k++) {
    const i = (s.orderCursor + k) % n;
    const o = s.orders[i];
    const part = o.parts.find((p) => p.tier === tier && p.have < p.need);
    if (!part) continue;
    part.have++;
    o.lastFillAt = s.time;
    let coins = 0;
    const done = orderDone(o);
    if (done) {
      coins = orderPayout(s, o);
      earn(s, coins);
      s.seals += s.settings.seals.perOrder;
      s.orderStats.filled++;
      s.orderStats.paid += coins;
      s.orders[i] = makeOrder(s);
    }
    s.orderCursor = (i + 1) % n;
    if (s.orderEvents.length < s.settings.maxPopEvents) s.orderEvents.push({ index: i, tier, done, coins });
    return true;
  }
  return false;
}

/** Coins a reroll costs now: orders.rerollCost × current coins. */
export function rerollCost(s: SimState): number {
  return s.settings.orders.rerollCost * s.coins;
}

/** Swaps order `i` for a new one, paying rerollCost. Items already in it are lost. */
export function rerollOrder(s: SimState, i: number): boolean {
  if (i < 0 || i >= s.orders.length) return false;
  const cost = rerollCost(s);
  s.coins = Math.max(0, s.coins - cost);
  s.orderStats.rerolled++;
  s.orderStats.rerollCoins += cost;
  s.orders[i] = makeOrder(s);
  return true;
}

/** Each tick: open order cards, the Foreman's auto-reroll of stale orders, and its smelter speed buying. */
function updateOrders(s: SimState): void {
  ensureOrders(s);
  if (!s.foreman || !s.settings.legacy.foreman) return;
  if (s.autoReroll) for (let i = 0; i < s.orders.length; i++) if (orderStale(s, i)) rerollOrder(s, i);
  // Auto-buys the next smelter speed level whenever it can afford it.
  if (!isMaxed(s, 'smeltSpeed') && costAt(s, 'smeltSpeed', level(s, 'smeltSpeed')) <= s.coins) buy(s, 'smeltSpeed', 1);
}

/** Next nugget: intervalSeconds ± intervalJitter (seeded) from now. */
export function scheduleNugget(s: SimState): void {
  const n = s.settings.nugget;
  const [r, next] = rng(s.nuggetRngState);
  s.nuggetRngState = next;
  s.nuggetNextAt = s.time + n.intervalSeconds + (r * 2 - 1) * n.intervalJitter;
}

/** Sells a nugget nobody clicked: sellOres × the value of the ore miners drop at this Depth. */
function sellNugget(s: SimState): void {
  const tier = minerTier(s);
  earn(s, s.settings.nugget.sellOres * itemValue(s, tier));
  if (s.saleEvents.length < s.settings.maxPopEvents) s.saleEvents.push(tier);
  s.nuggetStats.sold++;
}

/** A nugget past its wait sells; when none waits and its time has come, the next one lands. */
export function updateNugget(s: SimState): void {
  if (s.nugget && s.time >= s.nugget.expiresAt) {
    sellNugget(s);
    s.nugget = null;
    scheduleNugget(s);
  }
  if (!s.nugget && s.time >= s.nuggetNextAt) {
    s.nugget = { landedAt: s.time, expiresAt: s.time + s.settings.nugget.waitSeconds };
    s.nuggetStats.landed++;
  }
}

/** True while a nugget waits and can be clicked. */
export function nuggetClickable(s: SimState): boolean {
  return s.nugget !== null && s.time < s.nugget.expiresAt;
}

/** Click the nugget: boostSeconds of double miner rate (a new click restarts it). False when none waits. */
export function clickNugget(s: SimState): boolean {
  if (!nuggetClickable(s)) return false;
  s.nugget = null;
  s.nuggetBoostUntil = s.time + s.settings.nugget.boostSeconds;
  s.nuggetStats.clicked++;
  scheduleNugget(s);
  return true;
}

/** Charm slots and what each may hold. Swaps only while a card overlay is open (a milestone). */
export function canSwapCharms(s: SimState): boolean {
  return s.pendingOverlays > 0;
}

/** Puts charm `id` (or null: empty) in slot `k`. Refused outside a milestone, on a closed slot, or a charm in another slot. */
export function setCharm(s: SimState, k: number, id: CharmId | null): boolean {
  if (!canSwapCharms(s) || !Number.isInteger(k) || k < 0 || k >= s.charmSlotsOpen) return false;
  if (id !== null && (!CHARM_IDS.includes(id) || s.charms.some((c, j) => c === id && j !== k))) return false;
  s.charms[k] = id;
  return true;
}

/** Click to cycle slot `k`: empty, then each charm not in another slot, then empty again. */
export function cycleCharm(s: SimState, k: number): boolean {
  const all: (CharmId | null)[] = [null, ...CHARM_IDS];
  const free = all.filter((c) => c === null || c === s.charms[k] || !s.charms.includes(c));
  const at = free.indexOf(s.charms[k] ?? null);
  return setCharm(s, k, free[(at + 1) % free.length]);
}

/**
 * Runs the ticks that fit in `realDt` seconds of wall time.
 * Ticks per second = beltSpeed x gameSpeed, at most maxTicksPerFrame per call.
 * Returns the number of ticks run.
 */
export function advance(s: SimState, realDt: number): number {
  s.acc += realDt * beltSpeed(s) * s.gameSpeed;
  let n = 0;
  while (s.acc >= 1 && n < s.settings.maxTicksPerFrame) {
    tick(s);
    s.acc -= 1;
    n++;
  }
  if (s.acc >= 1) s.acc %= 1; // drop the backlog past the per-frame cap
  return n;
}

/** Share of miner time (0..1) spent holding an item that could not drop, over the rate window. */
export function minersBlocked(s: SimState): number {
  let blocked = 0;
  let total = 0;
  for (const [b, t] of s.blockedHistory) {
    blocked += b;
    total += t;
  }
  return total > 0 ? blocked / total : 0;
}

function average(h: number[]): number {
  if (h.length === 0) return 0;
  let sum = 0;
  for (const v of h) sum += v;
  return sum / h.length;
}

/** Average coins per game second over the rate window. Multiply by gameSpeed for coins per real second. */
export function coinsPerSecond(s: SimState): number {
  return average(s.rateHistory);
}

/** Average diamonds sold per game second over the rate window. */
export function diamondsPerSecond(s: SimState): number {
  return average(s.diamondHistory);
}

/**
 * Machine slots: 0 to slotCount-2, one machine (smelter or Compactor) per slot, never on a rock (M13).
 * `self` may stay on its own slot.
 */
function slotFree(s: SimState, slot: number, self: Smelter | Compactor): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot > s.settings.slotCount - 2) return false;
  if (isRock(s, slot)) return false;
  const sm = smelterAt(s, slot);
  const comp = compactorAt(s, slot);
  return (!sm || sm === self) && (!comp || comp === self);
}

export function canPlaceSmelter(s: SimState, index: number, slot: number): boolean {
  const m = s.smelters[index];
  return !!m && slotFree(s, slot, m);
}

/** Places (or moves) smelter `index` beside `slot`. Its bin, furnace and result go with it. */
export function placeSmelter(s: SimState, index: number, slot: number): boolean {
  if (!canPlaceSmelter(s, index, slot)) return false;
  s.smelters[index].slot = slot;
  return true;
}

/** Sends smelter `index` back to the tray (a full refund: it stays owned, with what it holds). */
export function removeSmelter(s: SimState, index: number): void {
  const m = s.smelters[index];
  if (!m) return;
  m.slot = null;
  m.charge = 0;
  m.boosts = 0;
}

/**
 * Sets smelter `index`'s recipe to `tier`. Items in its bin and furnace were the old tier, so they are dropped
 * (finished items waiting stay). Refused for a tier whose output isn't unlocked.
 */
export function setSmelterTier(s: SimState, index: number, tier: Tier): boolean {
  const m = s.smelters[index];
  if (!m || !smelterTiers(s).includes(tier)) return false;
  if (m.tier !== tier) {
    m.bin = 0;
    m.busy = false;
    m.progress = 0;
    m.charge = 0;
  }
  m.tier = tier;
  return true;
}

/** Click to cycle the recipe: iron, copper, ... up to the tier below the cap, then iron again. */
export function cycleSmelterTier(s: SimState, index: number): boolean {
  const m = s.smelters[index];
  const tiers = smelterTiers(s);
  if (!m || tiers.length === 0) return false;
  const k = tiers.indexOf(m.tier);
  return setSmelterTier(s, index, tiers[(k + 1) % tiers.length]);
}

export function canPlaceCompactor(s: SimState, index: number, slot: number): boolean {
  const c = s.compactors[index];
  return !!c && slotFree(s, slot, c);
}

/** Places (or moves) Compactor `index` onto `slot`. An item of its tier already there is absorbed. */
export function placeCompactor(s: SimState, index: number, slot: number): boolean {
  if (!canPlaceCompactor(s, index, slot)) return false;
  const c = s.compactors[index];
  c.slot = slot;
  if (s.slots[slot] !== null) itemEntered(s, slot);
  return true;
}

/** Sends Compactor `index` back to the tray (a full refund: it stays owned, with its count). */
export function removeCompactor(s: SimState, index: number): void {
  const c = s.compactors[index];
  if (c) c.slot = null;
}

/**
 * Sets Compactor `index` to absorb `tier`. Its count restarts, since the items it held were another tier.
 * Refused for a tier whose output isn't unlocked.
 */
export function setCompactorTier(s: SimState, index: number, tier: Tier): boolean {
  const c = s.compactors[index];
  if (!c || !compactorTiers(s).includes(tier)) return false;
  if (c.tier !== tier) c.count = 0;
  c.tier = tier;
  if (c.slot !== null && s.slots[c.slot] !== null) itemEntered(s, c.slot);
  return true;
}

/** The next tier in compactorTiers after the current one (click to cycle). */
export function cycleCompactorTier(s: SimState, index: number): boolean {
  const c = s.compactors[index];
  const tiers = compactorTiers(s);
  if (!c || tiers.length === 0) return false;
  const k = tiers.indexOf(c.tier);
  return setCompactorTier(s, index, tiers[(k + 1) % tiers.length]);
}

/** Test panel: puts a tier-`tier` item in `slot`, replacing what was there. A Compactor of its tier absorbs it. */
export function spawnItem(s: SimState, tier: Tier, slot: number): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot >= s.slots.length) return false;
  if (!Number.isInteger(tier) || tier < 0 || tier >= s.settings.tierValues.length) return false;
  s.slots[slot] = tier;
  s.moved[slot] = false;
  itemEntered(s, slot);
  return true;
}

/** Test panel stress fill: puts an iron in every empty slot. */
export function fillEmpty(s: SimState): void {
  for (let i = 0; i < s.slots.length; i++) if (s.slots[i] === null) s.slots[i] = 0;
}

export function addDebugCoins(s: SimState): void {
  earn(s, s.settings.debug.addCoins);
}

/** Tier mastery level (M12): 0, then 1, 2, 3 at 1K, 10K, 100K merges of that tier. */
export function masteryLevel(s: SimState, tier: number): number {
  const n = s.tierMerges[tier] ?? 0;
  return s.settings.look.masteryThresholds.filter((t) => n >= t).length;
}
