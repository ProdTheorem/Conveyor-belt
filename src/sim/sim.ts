// Pure simulation. Never import Phaser here.
//
// D3 (Lanes): the factory is 1 to 6 parallel lanes, each a belt of slotCount slots with its own quarry of miners.
// Lane 0 is the main lane: its foot feeds the Great Drill. Every other lane sells at its foot, unless the Twin
// Intake lets the two lanes beside the main one feed the Drill too. Machines sit in the gap right of a lane:
// smelters work their own lane; transfer arms and Assemblers work the lane on each side of their gap.
import type { Settings } from './settings';
import {
  DrillEvent, DrillState, DrillStats, createDrill, createDrillStats, currentGeode, drillSecond, drillTake, drillTick, sideIntakeOn,
} from './drill';

/** Tier index: 0 iron, 1 copper, 2 gold, 3 emerald, 4 diamond; 5 and up are crafted parts (GEMS + recipe). */
export type Tier = number;

/** Gem tiers: iron to diamond. Anything from GEMS up is a crafted part an Assembler made. */
export const GEMS = 5;
/** Crafted parts (D3): recipe k joins gem k and gem k + 1. */
export const CRAFT_NAMES = ['Gear', 'Piston', 'Lens', 'Core'];
export const TIER_NAMES = ['Iron', 'Copper', 'Gold', 'Emerald', 'Diamond', ...CRAFT_NAMES];

export const isGem = (t: Tier) => t < GEMS;
export const craftedTier = (recipe: number): Tier => GEMS + recipe;
/** The two gem tiers a recipe takes (one of each, at most one tier apart). */
export const recipeInputs = (recipe: number): [Tier, Tier] => [recipe, recipe + 1];

/** Items a pop merges into one (the core rule: 3 identical items). */
export const MERGE_SIZE = 3;

/** The cards (CLAUDE.md §3). Their numbers live in settings.cards. */
export const CARD_IDS = [
  'minerRate', 'smeltSpeed', 'beltLevel', 'freeMiner', 'vault',
  'ironValue', 'offlineCap', 'freeSmelter',
] as const;
export type CardId = (typeof CARD_IDS)[number];

export interface Miner {
  slot: number;
  /** 0..1. At 1 the miner holds an item and waits for an empty slot. */
  progress: number;
}

/** One belt (D3). Its quarry is the miners beside it; every lane has the same number of miners. */
export interface Lane {
  slots: (Tier | null)[];
  /** True for slots whose item moved in during the last tick (for drawing only). */
  moved: boolean[];
  miners: Miner[];
}

/**
 * Where a machine sits: the gap right of `lane`, beside belt slot `slot` (null while it sits in the tray).
 * One machine per gap spot, whatever its kind.
 */
export interface Placed {
  lane: number;
  slot: number | null;
}

/**
 * Smelter (M17): a furnace in the gap right of its lane with an arm over its slot. Its recipe is smelter.batch items
 * of `tier` → 1 item of the next tier. The arm grabs matching items off the belt, the furnace smelts a full batch,
 * and the arm sets the result back on the belt at its slot.
 */
export interface Smelter extends Placed {
  /** Recipe input tier (iron up to the tier below the cap). */
  tier: Tier;
  /** Items the arm has loaded, waiting for the furnace (0..smelter.bin). */
  bin: number;
  /** True while a batch smelts; `progress` runs 0..1 over smeltSeconds of game time. */
  busy: boolean;
  progress: number;
  /** Finished items waiting for the arm to set them on the belt (oldest first, at most smelter.ready). */
  ready: Tier[];
}

/**
 * Transfer arm (D3): sits in the gap between two lanes and swings items across, always toward the main lane (and so
 * toward the Drill). Each tick it moves the item on its slot of the outer lane to the same slot of the inner lane,
 * when the item passes its filter and that slot is empty.
 */
export interface TransferArm extends Placed {
  /** Tier it moves, or null for anything. */
  filter: Tier | null;
}

/**
 * Assembler (D3): sits in the gap between two lanes and grabs from both. Recipe k takes one gem of tier k and one of
 * tier k + 1 (from either lane) and makes one crafted part, which it sets on the inner lane (toward the main lane).
 */
export interface Assembler extends Placed {
  recipe: number;
  /** Inputs loaded: [lower tier, higher tier], each up to assembler.bin. */
  have: [number, number];
  busy: boolean;
  progress: number;
  ready: Tier[];
}

export type MachineKind = 'smelter' | 'arm' | 'assembler';

/** An arm moved an item this tick (machine at lane/slot): into its machine, out of it, or across lanes. Drawing only. */
export interface ArmEvent {
  lane: number;
  slot: number;
  tier: Tier;
  kind: 'in' | 'out' | 'across';
}

/** A smelter or Assembler finished this tick (`tier` is what it made). For drawing and sound only. */
export interface SmeltEvent {
  lane: number;
  slot: number;
  tier: Tier;
}

/** A merge that happened this tick, for drawing and sound only. */
export interface PopEvent {
  lane: number;
  slot: number;
  tier: Tier;
}

/** An item sold at the foot of a lane, for drawing only. */
export interface SaleEvent {
  lane: number;
  tier: Tier;
}

/** Upgrade levels that change a rate (miner count, machines, lanes and tier cap live in their own fields). */
export interface Levels {
  minerSpeed: number;
  beltSpeed: number;
  /** Smelter speed (M17): each level multiplies smelt time by smelter.timePerLevel. */
  smeltSpeed: number;
  /** Deep Drill ("Sharper Picks"): +deepDrillRate miner rate per level, no max. */
  deepDrill: number;
}

/** Coins earned and metres dug while away, waiting on the welcome-back pile for Collect. */
export interface OfflineReward {
  coins: number;
  /** Metres the Drill dug while away (D1), never past the layer's floor. */
  metres: number;
  /** Seconds away, and the part that paid (capped). */
  awaySeconds: number;
  paidSeconds: number;
}

/** A blueprint entry (D3): a placed machine's kind, spot and setting (recipe tier, filter or recipe; -1 = any). */
export interface BlueprintEntry {
  kind: MachineKind;
  lane: number;
  slot: number;
  tier: number;
}

export interface SimState {
  settings: Settings;
  /** The Great Drill (D1): depth, layer, parts and burn timers. Its readouts and drawing events beside it. */
  drill: DrillState;
  drillStats: DrillStats;
  drillEvents: DrillEvent[];
  levels: Levels;
  /** The belts (D3), lane 0 first (the main lane, over the Drill). */
  lanes: Lane[];
  /** Every machine owned: placed ones have a slot, tray ones have slot null. */
  smelters: Smelter[];
  arms: TransferArm[];
  assemblers: Assembler[];
  /** Highest gem tier that merges can make (1 = copper). */
  tierCap: Tier;
  /** Drawing events since the game last drained them (each capped at maxPopEvents). Not saved. */
  popEvents: PopEvent[];
  armEvents: ArmEvent[];
  smeltEvents: SmeltEvent[];
  saleEvents: SaleEvent[];
  coins: number;
  lifetimeCoins: number;
  itemsSold: number;
  /** Tier mastery (M12): merges (pops and smelts) of each gem tier, lifetime. */
  tierMerges: number[];
  /** Card ids picked this run, in order. */
  cardsPicked: string[];
  /** Cards picked in earlier runs: Factory Level = this + cardsPicked.length, kept through a Breakthrough. */
  factoryLevelKept: number;
  /** Machines placed at the last Breakthrough, for "Rebuild last layout". Null before the first one. */
  blueprint: BlueprintEntry[] | null;
  /** Onboarding guide step (M15): 0..GUIDE_STEPS-1 while it shows, GUIDE_STEPS once done or skipped. */
  guideStep: number;
  /** Seeded RNG state for card offers. */
  rngState: number;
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
  /** Coins per game second over the offline window (offline.averageSeconds), newest last. */
  offlineCoinHistory: number[];
}

export function newLane(s: SimState): Lane {
  const n = s.settings.slotCount;
  return { slots: new Array(n).fill(null), moved: new Array(n).fill(false), miners: [] };
}

export function createState(settings: Settings, seed = Math.floor(Math.random() * 0x100000000)): SimState {
  const s: SimState = {
    settings,
    drill: createDrill(),
    drillStats: createDrillStats(),
    drillEvents: [],
    levels: { minerSpeed: 0, beltSpeed: 0, smeltSpeed: 0, deepDrill: 0 },
    lanes: [],
    smelters: [],
    arms: [],
    assemblers: [],
    tierCap: settings.tierCapStart,
    popEvents: [],
    armEvents: [],
    smeltEvents: [],
    saleEvents: [],
    coins: 0,
    lifetimeCoins: 0,
    itemsSold: 0,
    tierMerges: new Array(GEMS).fill(0),
    cardsPicked: [],
    factoryLevelKept: 0,
    blueprint: null,
    guideStep: 0,
    rngState: seed >>> 0,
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
    offlineCoinHistory: [],
  };
  s.lanes.push(newLane(s));
  for (let i = 0; i < settings.minerCountStart; i++) addMiner(s);
  for (let i = 0; i < settings.smelter.start; i++) s.smelters.push(newSmelter(s));
  return s;
}

// ---- Lanes (D3) ----

/** A lane's place across the screen, in lane pitches from the main lane (settings.lanes.offsets). */
export const laneOffset = (s: SimState, lane: number) => s.settings.lanes.offsets[lane] ?? lane;

/** The lane owned just right of `lane` (offset + 1), or null. */
export function laneRightOf(s: SimState, lane: number): number | null {
  const want = laneOffset(s, lane) + 1;
  for (let k = 0; k < s.lanes.length; k++) if (laneOffset(s, k) === want) return k;
  return null;
}

/** The two lanes either side of the gap right of `lane`: [outer, inner], inner being the one nearer the main lane. */
export function gapLanes(s: SimState, lane: number): [number, number] | null {
  const right = laneRightOf(s, lane);
  if (right === null) return null;
  return Math.abs(laneOffset(s, lane)) > Math.abs(laneOffset(s, right)) ? [lane, right] : [right, lane];
}

/** Adds a lane with a quarry as big as the others (the miner level), until lanes.max. */
export function addLane(s: SimState): boolean {
  if (s.lanes.length >= s.settings.lanes.max) return false;
  const lane = newLane(s);
  for (let k = 0; k < minersPerLane(s); k++) lane.miners.push({ slot: s.settings.minerSlots[k], progress: 0 });
  s.lanes.push(lane);
  return true;
}

/** Miners per lane: every lane's quarry has the same number (D3). */
export const minersPerLane = (s: SimState) => s.lanes[0]?.miners.length ?? 0;
/** Miners on every lane together. */
export const minerTotal = (s: SimState) => s.lanes.reduce((n, l) => n + l.miners.length, 0);

/** One more miner in every lane's quarry, up to minerCountMax per lane. */
export function addMiner(s: SimState): void {
  const k = minersPerLane(s);
  if (k >= s.settings.minerCountMax) return;
  for (const lane of s.lanes) lane.miners.push({ slot: s.settings.minerSlots[k], progress: 0 });
}

// ---- Machines ----

/** A new smelter in the tray, set to the ore miners drop (or the highest recipe the cap allows). */
export function newSmelter(s: SimState, tier: Tier = defaultSmelterTier(s)): Smelter {
  return { lane: 0, slot: null, tier, bin: 0, busy: false, progress: 0, ready: [] };
}

export const newArm = (): TransferArm => ({ lane: 0, slot: null, filter: null });

export const newAssembler = (s: SimState): Assembler => ({
  lane: 0, slot: null, recipe: Math.max(0, Math.min(minerTier(s), s.tierCap - 1)), have: [0, 0], busy: false, progress: 0, ready: [],
});

/** The recipe a new smelter gets: the ore, kept below the cap. */
export function defaultSmelterTier(s: SimState): Tier {
  return Math.max(0, Math.min(minerTier(s), s.tierCap - 1));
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

/** Belt speed cap. */
export const beltCap = (s: SimState) => s.settings.beltSpeedCap;

/** Belt slots per second at a level: base × growth^level, capped. Every lane runs at this speed. */
export function beltSpeedAt(s: SimState, lv: number): number {
  const st = s.settings;
  return Math.min(st.beltSpeed * Math.pow(st.beltSpeedGrowth, lv), beltCap(s));
}

/** Tier miners drop: the geode's ore (D2: iron in the first geode, copper in the second). */
export function minerTier(s: SimState): Tier {
  return Math.min(currentGeode(s).oreTier, GEMS - 1);
}

export function beltSpeed(s: SimState): number {
  return beltSpeedAt(s, beltLevel(s));
}

/** Miner rate multiplier from everything but Miner speed levels: cards and Sharper Picks (+5% per level). */
export function minerRateBonus(s: SimState): number {
  const st = s.settings;
  const card = 1 + st.cards.minerRate.bonus * cardLevel(s, 'minerRate');
  const drill = 1 + st.deepDrillRate * s.levels.deepDrill;
  return card * drill;
}

/** Drops per second per miner from upgrades and cards, before the supply cap. */
export function minerRateRaw(s: SimState): number {
  return s.settings.minerRate * Math.pow(s.settings.minerRateGrowth, s.levels.minerSpeed) * minerRateBonus(s);
}

/** Most drops per second one lane's miners together may make: minerSupplyCap × belt speed. */
export function supplyCap(s: SimState): number {
  return s.settings.minerSupplyCap * beltSpeed(s);
}

/** Most drops per second one miner may make: its lane's supply cap shared by the lane's miners. */
export function minerRateCap(s: SimState): number {
  return supplyCap(s) / Math.max(1, minersPerLane(s));
}

/** Drops per second per miner: the upgraded rate, capped so a lane's supply stays near belt capacity. */
export function minerRate(s: SimState): number {
  return Math.min(minerRateRaw(s), minerRateCap(s));
}

/** Seconds a smelter takes per batch (M17): smelter.smeltSeconds × timePerLevel^level, less the Hot Furnace cards. */
export function smeltSeconds(s: SimState): number {
  const st = s.settings;
  const lv = Math.min(s.levels.smeltSpeed, st.smelter.speedLevels);
  const card = Math.pow(1 - st.cards.smeltSpeed.bonus, cardLevel(s, 'smeltSpeed'));
  return st.smelter.smeltSeconds * Math.pow(st.smelter.timePerLevel, lv) * card;
}

/** Items per second one busy smelter turns into the next tier: batch / smeltSeconds. */
export function smelterInputRate(s: SimState): number {
  return s.settings.smelter.batch / smeltSeconds(s);
}

/** Coins an item sells for. A crafted part sells for assembler.valueMul × its two gems. */
export function itemValue(s: SimState, tier: Tier): number {
  const st = s.settings;
  const c = st.cards;
  const vault = st.vaultMultiplier * Math.pow(c.vault.bonus, cardLevel(s, 'vault'));
  if (!isGem(tier)) {
    const [a, b] = recipeInputs(tier - GEMS);
    return st.assembler.valueMul * (itemValue(s, a) + itemValue(s, b));
  }
  // "Base ore value" card: the tier miners drop in this geode.
  const ore = tier === minerTier(s) ? Math.pow(c.ironValue.bonus, cardLevel(s, 'ironValue')) : 1;
  return st.tierValues[tier] * ore * vault;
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
  return n;
}

function earn(s: SimState, amount: number): void {
  s.coins += amount;
  s.lifetimeCoins += amount;
  s.rateBucket += amount;
  checkMilestones(s);
}

function sell(s: SimState, lane: number, tier: Tier): void {
  s.itemsSold++;
  earn(s, itemValue(s, tier));
  if (s.saleEvents.length < s.settings.maxPopEvents) s.saleEvents.push({ lane, tier });
}

/** The machine in the gap right of `lane` beside `slot`, if any. */
export function machineAt(s: SimState, lane: number, slot: number): { kind: MachineKind; index: number } | null {
  const hit = (m: Placed) => m.slot === slot && m.lane === lane;
  let i = s.smelters.findIndex(hit);
  if (i >= 0) return { kind: 'smelter', index: i };
  i = s.arms.findIndex(hit);
  if (i >= 0) return { kind: 'arm', index: i };
  i = s.assemblers.findIndex(hit);
  if (i >= 0) return { kind: 'assembler', index: i };
  return null;
}

/** The smelter whose arm reaches lane `lane`, slot `slot`, if any. */
export function smelterAt(s: SimState, slot: number, lane = 0): Smelter | undefined {
  return s.smelters.find((m) => m.slot === slot && m.lane === lane);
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

/** Assembler recipes open now: both gems unlocked (the higher one at most the cap). */
export function assemblerRecipes(s: SimState): number[] {
  const out: number[] = [];
  for (let k = 0; k < CRAFT_NAMES.length; k++) if (recipeInputs(k)[1] <= s.tierCap) out.push(k);
  return out;
}

/** Transfer arm filters: any (null), then each gem tier up to the cap, then each crafted part. */
export function armFilters(s: SimState): (Tier | null)[] {
  const out: (Tier | null)[] = [null];
  for (let t = 0; t <= s.tierCap; t++) out.push(t);
  for (const k of assemblerRecipes(s)) out.push(craftedTier(k));
  return out;
}

/** True when the smelter's arm takes this item: its recipe tier, a free place in its bin, output unlocked. */
export function smelterWants(s: SimState, m: Smelter, tier: Tier | null): boolean {
  return tier === m.tier && m.bin < s.settings.smelter.bin && smelterOutput(m.tier) <= s.tierCap;
}

/** Which input of its recipe an Assembler takes this item as (0 lower, 1 higher), or -1. */
export function assemblerWants(s: SimState, a: Assembler, tier: Tier | null): number {
  if (tier === null || !assemblerRecipes(s).includes(a.recipe)) return -1;
  const [lo, hi] = recipeInputs(a.recipe);
  const bin = s.settings.assembler.bin;
  if (tier === lo && a.have[0] < bin) return 0;
  if (tier === hi && a.have[1] < bin) return 1;
  return -1;
}

function pushCapped<T>(s: SimState, list: T[], e: T): void {
  if (list.length < s.settings.maxPopEvents) list.push(e);
}

/**
 * Transfer (D3): each placed arm swings the item on its slot of the outer lane across to the inner lane, when it
 * passes the filter and that slot is empty.
 */
function transfer(s: SimState): void {
  for (const a of s.arms) {
    if (a.slot === null) continue;
    const pair = gapLanes(s, a.lane);
    if (!pair) continue;
    const from = s.lanes[pair[0]];
    const to = s.lanes[pair[1]];
    const t = from.slots[a.slot];
    if (t === null || to.slots[a.slot] !== null || (a.filter !== null && t !== a.filter)) continue;
    from.slots[a.slot] = null;
    from.moved[a.slot] = false;
    to.slots[a.slot] = t;
    to.moved[a.slot] = false;
    pushCapped(s, s.armEvents, { lane: a.lane, slot: a.slot, tier: t, kind: 'across' });
  }
}

/** Grab (M17, D3): smelter arms take recipe items off their lane; Assemblers take recipe gems off either lane. */
function grab(s: SimState): void {
  for (const m of s.smelters) {
    if (m.slot === null) continue;
    const lane = s.lanes[m.lane];
    if (!lane) continue;
    const t = lane.slots[m.slot];
    if (t === null || !smelterWants(s, m, t)) continue;
    lane.slots[m.slot] = null;
    lane.moved[m.slot] = false;
    m.bin++;
    pushCapped(s, s.armEvents, { lane: m.lane, slot: m.slot, tier: t, kind: 'in' });
  }
  for (const a of s.assemblers) {
    if (a.slot === null) continue;
    const pair = gapLanes(s, a.lane);
    if (!pair) continue;
    for (const k of pair) {
      const lane = s.lanes[k];
      const t = lane.slots[a.slot];
      const which = assemblerWants(s, a, t);
      if (which < 0) continue;
      lane.slots[a.slot] = null;
      lane.moved[a.slot] = false;
      a.have[which]++;
      pushCapped(s, s.armEvents, { lane: a.lane, slot: a.slot, tier: t!, kind: 'in' });
    }
  }
}

/** Smelters and Assemblers with a finished item set the oldest on the belt (own lane / inner lane) if empty. */
function emitMachines(s: SimState): void {
  for (const m of s.smelters) {
    if (m.slot === null || m.ready.length === 0) continue;
    const lane = s.lanes[m.lane];
    if (!lane || lane.slots[m.slot] !== null) continue;
    const t = m.ready.shift()!;
    lane.slots[m.slot] = t;
    pushCapped(s, s.armEvents, { lane: m.lane, slot: m.slot, tier: t, kind: 'out' });
  }
  for (const a of s.assemblers) {
    if (a.slot === null || a.ready.length === 0) continue;
    const pair = gapLanes(s, a.lane);
    if (!pair) continue;
    const lane = s.lanes[pair[1]];
    if (lane.slots[a.slot] !== null) continue;
    const t = a.ready.shift()!;
    lane.slots[a.slot] = t;
    pushCapped(s, s.armEvents, { lane: a.lane, slot: a.slot, tier: t, kind: 'out' });
  }
}

/**
 * Smelt (M17): a busy furnace advances by one tick of game time; at the end its result joins the ready queue. An idle
 * furnace starts the next batch once the bin is full, unless the ready queue is full. Assemblers (D3) work the same
 * way: one of each input makes one crafted part in assembler.seconds.
 */
function smelt(s: SimState, dtSeconds: number): void {
  const st = s.settings;
  const step = dtSeconds / smeltSeconds(s);
  for (const m of s.smelters) {
    if (m.slot === null) continue;
    if (m.busy) {
      m.progress += step;
      if (m.progress < 1) continue;
      const out = smelterOutput(m.tier);
      m.busy = false;
      m.progress = 0;
      m.ready.push(out);
      s.tierMerges[m.tier]++;
      pushCapped(s, s.smeltEvents, { lane: m.lane, slot: m.slot, tier: out });
    }
    if (!m.busy && m.ready.length < st.smelter.ready && m.bin >= st.smelter.batch && smelterOutput(m.tier) <= s.tierCap) {
      m.bin -= st.smelter.batch;
      m.busy = true;
      m.progress = 0;
    }
  }
  const astep = dtSeconds / st.assembler.seconds;
  for (const a of s.assemblers) {
    if (a.slot === null) continue;
    if (a.busy) {
      a.progress += astep;
      if (a.progress < 1) continue;
      a.busy = false;
      a.progress = 0;
      a.ready.push(craftedTier(a.recipe));
      pushCapped(s, s.smeltEvents, { lane: a.lane, slot: a.slot, tier: craftedTier(a.recipe) });
    }
    if (!a.busy && a.ready.length < st.assembler.ready && a.have[0] >= 1 && a.have[1] >= 1) {
      a.have[0]--;
      a.have[1]--;
      a.busy = true;
      a.progress = 0;
    }
  }
}

/**
 * Pop on one lane: scan i from the bottom slot down to 2. Three gems of the same tier below the cap become one item
 * of the next tier in slot i. Repeats passes until nothing merges. Returns the number of merges.
 */
export function popLane(s: SimState, li: number): number {
  const lane = s.lanes[li];
  const slots = lane.slots;
  let total = 0;
  let merged = true;
  while (merged) {
    merged = false;
    let i = slots.length - 1;
    while (i >= 2) {
      const a = slots[i];
      if (a !== null && isGem(a) && a < s.tierCap && slots[i - 1] === a && slots[i - 2] === a) {
        const out = a + 1;
        slots[i] = out;
        slots[i - 1] = null;
        slots[i - 2] = null;
        lane.moved[i - 1] = false;
        lane.moved[i - 2] = false;
        s.tierMerges[a]++;
        pushCapped(s, s.popEvents, { lane: li, slot: i, tier: out });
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

/** Pop on every lane. */
export function pop(s: SimState): number {
  let n = 0;
  for (let k = 0; k < s.lanes.length; k++) n += popLane(s, k);
  return n;
}

/**
 * The Drill's hatch under lane `k` (U2): the Drill spans every lane, with one hatch per lane. The main lane's hatch is
 * always open; the Twin Intake opens the two beside it. Returns the intake an open hatch feeds, or null when closed.
 */
export function hatchIntake(s: SimState, k: number): 0 | 1 | null {
  if (k === 0) return 0;
  return Math.abs(laneOffset(s, k)) === 1 && sideIntakeOn(s) ? 1 : null;
}

/** The foot of lane `k`: an open hatch feeds the Drill; a closed hatch, or a gem the Drill won't take, sells. */
function laneFoot(s: SimState, k: number, tier: Tier): void {
  const intake = hatchIntake(s, k);
  if (intake !== null && drillTake(s, tier, intake) !== null) return;
  sell(s, k, tier);
}

/** One fixed simulation step: Move, Transfer, Grab, Drop, Pop, Smelt. Every lane ticks together. */
export function tick(s: SimState): void {
  const last = s.settings.slotCount - 1;
  const speed = beltSpeed(s);
  const inc = minerRate(s) / speed;
  const ore = minerTier(s);

  // 1. Move: the bottom slot of each lane reaches its foot, then each item moves down into an empty slot.
  s.lanes.forEach((lane, k) => {
    const slots = lane.slots;
    lane.moved.fill(false);
    if (slots[last] !== null) {
      laneFoot(s, k, slots[last]!);
      slots[last] = null;
    }
    for (let i = last - 1; i >= 0; i--) {
      if (slots[i] === null || slots[i + 1] !== null) continue;
      slots[i + 1] = slots[i];
      slots[i] = null;
      lane.moved[i + 1] = true;
    }
  });

  // 2. Transfer (D3): arms swing items toward the main lane.
  transfer(s);

  // 3. Grab: smelter and Assembler arms take recipe items off the belt.
  grab(s);

  // 4. Drop: machines set finished items down, then miners drop ore. Miner progress grows by minerRate / beltSpeed
  // per tick, capped at 1.
  emitMachines(s);
  for (const lane of s.lanes) {
    for (const m of lane.miners) {
      m.progress += inc;
      if (m.progress >= 1) {
        if (lane.slots[m.slot] === null) {
          lane.slots[m.slot] = ore;
          m.progress -= 1;
        } else {
          s.blockedBucket++;
        }
      }
      if (m.progress > 1) m.progress = 1;
    }
    s.minerTickBucket += lane.miners.length;
  }

  // 5. Pop.
  pop(s);

  // 6. Smelt: furnaces and Assemblers run on game time (one tick is 1 / belt speed seconds).
  smelt(s, 1 / speed);

  // 7. The Drill's burn timers run on game time.
  drillTick(s, 1 / speed);

  s.ticks++;
  s.time += 1 / speed;
  const win = s.settings.rateWindowSeconds;
  const offWin = s.settings.offline.averageSeconds;
  while (s.time - s.rateBucketTime >= 1) {
    s.offlineCoinHistory.push(s.rateBucket);
    while (s.offlineCoinHistory.length > offWin) s.offlineCoinHistory.shift();
    s.rateHistory.push(s.rateBucket);
    if (s.rateHistory.length > win) s.rateHistory.shift();
    s.blockedHistory.push([s.blockedBucket, s.minerTickBucket]);
    if (s.blockedHistory.length > win) s.blockedHistory.shift();
    drillSecond(s);
    s.rateBucket = 0;
    s.blockedBucket = 0;
    s.minerTickBucket = 0;
    s.rateBucketTime += 1;
  }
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

// ---- Placing machines ----

/** The machine list for a kind. */
export function machines(s: SimState, kind: MachineKind): Placed[] {
  return kind === 'smelter' ? s.smelters : kind === 'arm' ? s.arms : s.assemblers;
}

/**
 * Machine spots: the gap right of an owned lane, beside slots 0 to slotCount-2, one machine per spot. Arms and
 * Assemblers need a lane on both sides of their gap. `self` may stay on its own spot.
 */
export function canPlace(s: SimState, kind: MachineKind, index: number, lane: number, slot: number): boolean {
  const m = machines(s, kind)[index];
  if (!m || !Number.isInteger(slot) || slot < 0 || slot > s.settings.slotCount - 2) return false;
  if (!Number.isInteger(lane) || lane < 0 || lane >= s.lanes.length) return false;
  if (kind !== 'smelter' && laneRightOf(s, lane) === null) return false;
  const at = machineAt(s, lane, slot);
  return !at || (at.kind === kind && at.index === index);
}

/** Places (or moves) a machine into the gap right of `lane` beside `slot`. What it holds goes with it. */
export function place(s: SimState, kind: MachineKind, index: number, lane: number, slot: number): boolean {
  if (!canPlace(s, kind, index, lane, slot)) return false;
  const m = machines(s, kind)[index];
  m.lane = lane;
  m.slot = slot;
  return true;
}

/** Sends a machine back to the tray (a full refund: it stays owned, with what it holds). */
export function removeMachine(s: SimState, kind: MachineKind, index: number): void {
  const m = machines(s, kind)[index];
  if (m) m.slot = null;
}

export const canPlaceSmelter = (s: SimState, index: number, slot: number, lane = 0) => canPlace(s, 'smelter', index, lane, slot);
export const placeSmelter = (s: SimState, index: number, slot: number, lane = 0) => place(s, 'smelter', index, lane, slot);
export const removeSmelter = (s: SimState, index: number) => removeMachine(s, 'smelter', index);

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

/** Click to cycle an arm's filter: any, iron, copper, ..., then each crafted part. */
export function cycleArmFilter(s: SimState, index: number): boolean {
  const a = s.arms[index];
  if (!a) return false;
  const all = armFilters(s);
  a.filter = all[(all.indexOf(a.filter) + 1) % all.length];
  return true;
}

/** Sets an Assembler's recipe; inputs loaded and a craft in progress are dropped (finished parts stay). */
export function setAssemblerRecipe(s: SimState, index: number, recipe: number): boolean {
  const a = s.assemblers[index];
  if (!a || !assemblerRecipes(s).includes(recipe)) return false;
  if (a.recipe !== recipe) {
    a.have = [0, 0];
    a.busy = false;
    a.progress = 0;
  }
  a.recipe = recipe;
  return true;
}

export function cycleAssemblerRecipe(s: SimState, index: number): boolean {
  const a = s.assemblers[index];
  const all = assemblerRecipes(s);
  if (!a || all.length === 0) return false;
  return setAssemblerRecipe(s, index, all[(all.indexOf(a.recipe) + 1) % all.length]);
}

/** Test panel: puts a tier-`tier` item in `slot` of `lane`, replacing what was there. */
export function spawnItem(s: SimState, tier: Tier, slot: number, lane = 0): boolean {
  const l = s.lanes[lane];
  if (!l || !Number.isInteger(slot) || slot < 0 || slot >= l.slots.length) return false;
  if (!Number.isInteger(tier) || tier < 0 || tier >= TIER_NAMES.length) return false;
  l.slots[slot] = tier;
  l.moved[slot] = false;
  return true;
}

/** Test panel stress fill: puts an item in every empty slot of every lane: iron, or every tier in turn for the FPS test. */
export function fillEmpty(s: SimState, everyTier = false): void {
  for (const lane of s.lanes) {
    for (let i = 0; i < lane.slots.length; i++) if (lane.slots[i] === null) lane.slots[i] = everyTier ? i % TIER_NAMES.length : 0;
  }
}

export function addDebugCoins(s: SimState): void {
  earn(s, s.settings.debug.addCoins);
}

/** Tier mastery level (M12): 0, then 1, 2, 3 at 1K, 10K, 100K merges of that tier. */
export function masteryLevel(s: SimState, tier: number): number {
  const n = s.tierMerges[tier] ?? 0;
  return s.settings.look.masteryThresholds.filter((t) => n >= t).length;
}
