// Pure simulation. Never import Phaser here.
import type { Settings } from './settings';

/** Tier index: 0 iron, 1 copper, 2 gold, 3 emerald, 4 diamond. */
export type Tier = number;

export const TIER_NAMES = ['Iron', 'Copper', 'Gold', 'Emerald', 'Diamond'];

/** The 10 cards (CLAUDE.md §3). Their numbers live in settings.cards. */
export const CARD_IDS = [
  'minerRate', 'padHold', 'beltLevel', 'freeMiner', 'vault',
  'ironValue', 'offlineCap', 'popSkip', 'compactorNeed', 'freePad',
] as const;
export type CardId = (typeof CARD_IDS)[number];

export interface Miner {
  slot: number;
  /** 0..1. At 1 the miner holds an item and waits for an empty slot. */
  progress: number;
}

export interface Pad {
  /** Belt slot, or null while it sits in the tray. */
  slot: number | null;
  /** Ticks left to hold. Reset to padHoldTicks when an item enters or a merge lands. */
  timer: number;
}

/** A merge that happened this tick, for drawing and sound only. */
export interface PopEvent {
  slot: number;
  tier: Tier;
}

/** Upgrade levels that change a rate (miner count, pads and tier cap live in their own fields). */
export interface Levels {
  minerSpeed: number;
  beltSpeed: number;
  padHold: number;
}

/** Coins and diamonds earned while away, waiting on the welcome-back screen for Collect. */
export interface OfflineReward {
  coins: number;
  diamonds: number;
  /** Seconds away, and the part that paid (capped). */
  awaySeconds: number;
  paidSeconds: number;
}

export interface SimState {
  settings: Settings;
  levels: Levels;
  slots: (Tier | null)[];
  /** True for slots whose item moved in during the last tick (for drawing only). */
  moved: boolean[];
  miners: Miner[];
  /** Every pad owned: placed ones have a slot, tray ones have slot null. */
  pads: Pad[];
  /** Highest tier that merges can make (1 = copper). */
  tierCap: Tier;
  /** Merges since the game last drained them (capped at maxPopEvents). */
  popEvents: PopEvent[];
  coins: number;
  lifetimeCoins: number;
  itemsSold: number;
  /** Diamonds sold in total (the goal) and since the last Smelt Down. */
  diamondsSold: number;
  diamondsSoldRun: number;
  cores: number;
  depth: number;
  /** Card ids picked, in order (Factory Level = count). */
  cardsPicked: string[];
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
    levels: { minerSpeed: 0, beltSpeed: 0, padHold: 0 },
    slots: new Array(n).fill(null),
    moved: new Array(n).fill(false),
    miners: [],
    pads: [],
    tierCap: settings.tierCapStart,
    popEvents: [],
    coins: 0,
    lifetimeCoins: 0,
    itemsSold: 0,
    diamondsSold: 0,
    diamondsSoldRun: 0,
    cores: 0,
    depth: 0,
    cardsPicked: [],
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
  for (let i = 0; i < settings.padsStart; i++) s.pads.push({ slot: null, timer: 0 });
  return s;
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

/** Belt slots per second at a level: base × growth^level, capped. */
export function beltSpeedAt(s: SimState, lv: number): number {
  const st = s.settings;
  return Math.min(st.beltSpeed * Math.pow(st.beltSpeedGrowth, lv), st.beltSpeedCap);
}

export function beltSpeed(s: SimState): number {
  return beltSpeedAt(s, beltLevel(s));
}

/** Drops per second per miner from upgrades and cards, before the supply cap. */
export function minerRateRaw(s: SimState): number {
  const card = 1 + s.settings.cards.minerRate.bonus * cardLevel(s, 'minerRate');
  return s.settings.minerRate * Math.pow(s.settings.minerRateGrowth, s.levels.minerSpeed) * card;
}

/** Most drops per second all miners together may make: minerSupplyCap × belt speed. */
export function supplyCap(s: SimState): number {
  return s.settings.minerSupplyCap * beltSpeed(s);
}

/** Most drops per second one miner may make: the supply cap shared by the miners you own. */
export function minerRateCap(s: SimState): number {
  return supplyCap(s) / Math.max(1, s.miners.length);
}

/** Drops per second per miner: the upgraded rate, capped so full supply stays near belt capacity. */
export function minerRate(s: SimState): number {
  return Math.min(minerRateRaw(s), minerRateCap(s));
}

/** Shop pad hold (capped at padHoldMax) plus the pad hold cards on top. */
export function padHoldTicks(s: SimState): number {
  const st = s.settings;
  const shop = Math.min(st.padHoldTicks + st.padHoldStep * s.levels.padHold, st.padHoldMax);
  return shop + st.cards.padHold.bonus * cardLevel(s, 'padHold');
}

export function addMiner(s: SimState): void {
  s.miners.push({ slot: s.settings.minerSlots[s.miners.length], progress: 0 });
}

export function itemValue(s: SimState, tier: Tier): number {
  const st = s.settings;
  const c = st.cards;
  const vault = st.vaultMultiplier * Math.pow(c.vault.bonus, cardLevel(s, 'vault'));
  const iron = tier === 0 ? Math.pow(c.ironValue.bonus, cardLevel(s, 'ironValue')) : 1;
  return st.tierValues[tier] * iron * vault * (1 + st.coreBonus * s.cores);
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

function sell(s: SimState, tier: Tier): void {
  earn(s, itemValue(s, tier));
  s.itemsSold++;
  if (tier === s.settings.tierValues.length - 1) {
    s.diamondsSold++;
    s.diamondsSoldRun++;
    s.diamondBucket++;
  }
}

/** The pad placed on a slot, if any. */
export function padAt(s: SimState, slot: number): Pad | undefined {
  for (const p of s.pads) if (p.slot === slot) return p;
  return undefined;
}

/** A pad holds while its timer runs, its item is below the cap, and the slot behind is empty or the same tier. */
function padHolds(s: SimState, pad: Pad, slot: number): boolean {
  const t = s.slots[slot];
  if (pad.timer <= 0 || t === null || t >= s.tierCap) return false;
  const behind = slot > 0 ? s.slots[slot - 1] : null;
  return behind === null || behind === t;
}

function itemEntered(s: SimState, slot: number): void {
  const pad = padAt(s, slot);
  if (pad) pad.timer = padHoldTicks(s);
}

/**
 * Pop: scan i from the bottom slot down to 2. Three of the same tier below the cap
 * become one item of the next tier in slot i. Repeats passes until nothing merges.
 * Returns the number of merges.
 */
export function pop(s: SimState): number {
  const slots = s.slots;
  const skip = s.settings.cards.popSkip.bonus * cardLevel(s, 'popSkip');
  let total = 0;
  let merged = true;
  while (merged) {
    merged = false;
    let i = slots.length - 1;
    while (i >= 2) {
      const t = slots[i];
      if (t !== null && t < s.tierCap && slots[i - 1] === t && slots[i - 2] === t) {
        let out = t + 1;
        // Pop-skip card: a chance to jump one more tier, within the cap.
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

/** One fixed simulation step: Move, Drop, Pop, Timers. */
export function tick(s: SimState): void {
  const slots = s.slots;
  const last = slots.length - 1;
  s.moved.fill(false);

  // 1. Move: bottom slot sells, then each item moves down into an empty slot unless a pad holds it.
  if (slots[last] !== null) {
    sell(s, slots[last]!);
    slots[last] = null;
  }
  for (let i = last - 1; i >= 0; i--) {
    if (slots[i] === null || slots[i + 1] !== null) continue;
    const pad = padAt(s, i);
    if (pad && padHolds(s, pad, i)) continue;
    slots[i + 1] = slots[i];
    slots[i] = null;
    s.moved[i + 1] = true;
    itemEntered(s, i + 1);
  }

  // 2. Drop: progress grows by minerRate / beltSpeed per tick, capped at 1.
  const speed = beltSpeed(s);
  const inc = minerRate(s) / speed;
  for (const m of s.miners) {
    m.progress += inc;
    if (m.progress >= 1) {
      if (slots[m.slot] === null) {
        slots[m.slot] = 0;
        m.progress -= 1;
        itemEntered(s, m.slot);
      } else {
        s.blockedBucket++;
      }
    }
    if (m.progress > 1) m.progress = 1;
  }
  s.minerTickBucket += s.miners.length;

  // 3. Pop.
  pop(s);

  // 4. Timers.
  for (const p of s.pads) if (p.slot !== null && p.timer > 0) p.timer--;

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
    s.diamondBucket = 0;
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

/** Average diamonds sold per game second over the rate window. */
export function diamondsPerSecond(s: SimState): number {
  return average(s.diamondHistory);
}

/** Valid pad slots: 0 to slotCount-2, one machine per slot (a pad may stay on its own slot). */
export function canPlacePad(s: SimState, index: number, slot: number): boolean {
  const pad = s.pads[index];
  if (!pad || !Number.isInteger(slot) || slot < 0 || slot > s.settings.slotCount - 2) return false;
  const other = padAt(s, slot);
  return !other || other === pad;
}

/** Places (or moves) pad `index` onto `slot`. An item already there counts as entering it. */
export function placePad(s: SimState, index: number, slot: number): boolean {
  if (!canPlacePad(s, index, slot)) return false;
  const pad = s.pads[index];
  pad.slot = slot;
  pad.timer = s.slots[slot] !== null ? padHoldTicks(s) : 0;
  return true;
}

/** Sends pad `index` back to the tray (a full refund: the pad stays owned). Releases its item. */
export function removePad(s: SimState, index: number): void {
  const pad = s.pads[index];
  if (!pad) return;
  pad.slot = null;
  pad.timer = 0;
}

/** Test panel: puts a tier-`tier` item in `slot`, replacing what was there. It counts as entering a pad. */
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
