// Pure simulation. Never import Phaser here.
import type { Settings } from './settings';

/** Tier index: 0 iron, 1 copper, 2 gold, 3 emerald, 4 diamond. */
export type Tier = number;

export interface Miner {
  slot: number;
  /** 0..1. At 1 the miner holds an item and waits for an empty slot. */
  progress: number;
}

export interface SimState {
  settings: Settings;
  slots: (Tier | null)[];
  /** True for slots whose item moved in during the last tick (for drawing only). */
  moved: boolean[];
  miners: Miner[];
  coins: number;
  lifetimeCoins: number;
  itemsSold: number;
  diamondsSold: number;
  cores: number;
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
}

export function createState(settings: Settings): SimState {
  const n = settings.slotCount;
  const s: SimState = {
    settings,
    slots: new Array(n).fill(null),
    moved: new Array(n).fill(false),
    miners: [],
    coins: 0,
    lifetimeCoins: 0,
    itemsSold: 0,
    diamondsSold: 0,
    cores: 0,
    gameSpeed: 1,
    acc: 0,
    ticks: 0,
    time: 0,
    rateHistory: [],
    rateBucket: 0,
    rateBucketTime: 0,
  };
  for (let i = 0; i < settings.minerCountStart; i++) addMiner(s);
  return s;
}

function addMiner(s: SimState): void {
  s.miners.push({ slot: s.settings.minerSlots[s.miners.length], progress: 0 });
}

export function itemValue(s: SimState, tier: Tier): number {
  const st = s.settings;
  return st.tierValues[tier] * st.vaultMultiplier * (1 + st.coreBonus * s.cores);
}

function earn(s: SimState, amount: number): void {
  s.coins += amount;
  s.lifetimeCoins += amount;
  s.rateBucket += amount;
}

function sell(s: SimState, tier: Tier): void {
  earn(s, itemValue(s, tier));
  s.itemsSold++;
  if (tier === s.settings.tierValues.length - 1) s.diamondsSold++;
}

/** One fixed simulation step: Move, Drop, (Pop: M2), (Timers: M2). */
export function tick(s: SimState): void {
  const slots = s.slots;
  const last = slots.length - 1;
  s.moved.fill(false);

  // 1. Move: bottom slot sells, then each item moves down into an empty slot.
  if (slots[last] !== null) {
    sell(s, slots[last]!);
    slots[last] = null;
  }
  for (let i = last - 1; i >= 0; i--) {
    if (slots[i] !== null && slots[i + 1] === null) {
      slots[i + 1] = slots[i];
      slots[i] = null;
      s.moved[i + 1] = true;
    }
  }

  // 2. Drop: progress grows by minerRate / beltSpeed per tick, capped at 1.
  const inc = s.settings.minerRate / s.settings.beltSpeed;
  for (const m of s.miners) {
    m.progress += inc;
    if (m.progress >= 1 && slots[m.slot] === null) {
      slots[m.slot] = 0;
      m.progress -= 1;
    }
    if (m.progress > 1) m.progress = 1;
  }

  s.ticks++;
  s.time += 1 / s.settings.beltSpeed;
  while (s.time - s.rateBucketTime >= 1) {
    s.rateHistory.push(s.rateBucket);
    if (s.rateHistory.length > s.settings.rateWindowSeconds) s.rateHistory.shift();
    s.rateBucket = 0;
    s.rateBucketTime += 1;
  }
}

/**
 * Runs the ticks that fit in `realDt` seconds of wall time.
 * Ticks per second = beltSpeed x gameSpeed, at most maxTicksPerFrame per call.
 * Returns the number of ticks run.
 */
export function advance(s: SimState, realDt: number): number {
  s.acc += realDt * s.settings.beltSpeed * s.gameSpeed;
  let n = 0;
  while (s.acc >= 1 && n < s.settings.maxTicksPerFrame) {
    tick(s);
    s.acc -= 1;
    n++;
  }
  if (s.acc >= 1) s.acc %= 1; // drop the backlog past the per-frame cap
  return n;
}

/** Average coins per game second over the rate window. Multiply by gameSpeed for coins per real second. */
export function coinsPerSecond(s: SimState): number {
  const h = s.rateHistory;
  if (h.length === 0) return 0;
  let sum = 0;
  for (const v of h) sum += v;
  return sum / h.length;
}

export function minerCost(s: SimState): number {
  const c = s.settings.cost.miner;
  return c.base * Math.pow(c.growth, s.miners.length - s.settings.minerCountStart);
}

export function canBuyMiner(s: SimState): boolean {
  return s.miners.length < s.settings.minerCountMax && s.coins >= minerCost(s);
}

/** Buys one miner into the next miner slot. Returns false (and changes nothing) if refused. */
export function buyMiner(s: SimState): boolean {
  if (!canBuyMiner(s)) return false;
  s.coins -= minerCost(s);
  addMiner(s);
  return true;
}

export function addDebugCoins(s: SimState): void {
  earn(s, s.settings.debug.addCoins);
}
