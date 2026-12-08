// Shop upgrades. Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import {
  TIER_NAMES, addLane, addMiner, beltCap, beltSpeed, beltSpeedAt, beltLevel, cardLevel, minerRate, minerRateRaw,
  minerRateCap, minersPerLane, newArm, newAssembler, newSmelter, smeltSeconds, supplyCap, minerRateBonus,
} from './sim';

export type UpgradeId =
  | 'miners' | 'minerSpeed' | 'deepDrill' | 'beltSpeed' | 'tierUnlock' | 'lanes' | 'smelters' | 'smeltSpeed' | 'arms' | 'assemblers';
export type ShopTab = 'Miners' | 'Belt' | 'Machines';
export type BuyMode = 1 | 'bulk' | 'max';

export const TABS: ShopTab[] = ['Miners', 'Belt', 'Machines'];

export const UPGRADES: { id: UpgradeId; tab: ShopTab; name: string }[] = [
  { id: 'miners', tab: 'Miners', name: 'Miners' },
  { id: 'minerSpeed', tab: 'Miners', name: 'Miner speed' },
  // D1: renamed on screen so it isn't mistaken for the Great Drill (same upgrade, same id and numbers).
  { id: 'deepDrill', tab: 'Miners', name: 'Sharper Picks' },
  { id: 'beltSpeed', tab: 'Belt', name: 'Belt speed' },
  { id: 'tierUnlock', tab: 'Belt', name: 'Unlock tier' },
  // D3: another belt with its own quarry.
  { id: 'lanes', tab: 'Belt', name: 'New lane' },
  { id: 'smelters', tab: 'Machines', name: 'Smelters' },
  { id: 'smeltSpeed', tab: 'Machines', name: 'Smelter speed' },
  { id: 'arms', tab: 'Machines', name: 'Transfer arms' },
  { id: 'assemblers', tab: 'Machines', name: 'Assemblers' },
];

/** Miner levels the free miner card gave: they don't count as bought, so they never raise the miner price. */
function cardMiners(s: SimState): number {
  const given = cardLevel(s, 'freeMiner') * s.settings.cards.freeMiner.bonus;
  return Math.min(given, minersPerLane(s) - s.settings.minerCountStart);
}

/** True when each lane's miners already drop the most the belt allows, so another miner adds no drops. */
export function supplyFull(s: SimState): boolean {
  return minerRateRaw(s) * minersPerLane(s) >= supplyCap(s) - 1e-9;
}

/** Current level of an upgrade (0 = nothing bought). */
export function level(s: SimState, id: UpgradeId): number {
  const st = s.settings;
  switch (id) {
    case 'miners': return minersPerLane(s) - st.minerCountStart - cardMiners(s);
    case 'smelters': return s.smelters.length - st.smelter.start;
    case 'arms': return s.arms.length;
    case 'assemblers': return s.assemblers.length;
    case 'lanes': return s.lanes.length - 1;
    case 'tierUnlock': return s.tierCap - st.tierCapStart;
    default: return s.levels[id];
  }
}

/** Highest level an upgrade can reach. */
export function maxLevel(s: SimState, id: UpgradeId): number {
  const st = s.settings;
  switch (id) {
    case 'miners': return st.minerCountMax - st.minerCountStart - cardMiners(s);
    case 'smelters': return st.smelter.max - st.smelter.start;
    case 'arms': return st.transferArm.max;
    case 'assemblers': return st.assembler.max;
    case 'lanes': return st.lanes.max - 1;
    case 'tierUnlock': return st.cost.tierUnlock.length;
    case 'deepDrill': return Infinity;
    case 'smeltSpeed': return st.smelter.speedLevels;
    case 'beltSpeed': {
      // First level whose speed reaches the cap, less the levels that belt cards gave.
      let n = 0;
      while (st.beltSpeed * Math.pow(st.beltSpeedGrowth, n) < beltCap(s) && n < 1000) n++;
      const free = cardLevel(s, 'beltLevel') * st.cards.beltLevel.bonus;
      return Math.max(n - free, s.levels.beltSpeed);
    }
    case 'minerSpeed': {
      // Capped by supply: levels past the first one that reaches the cap do nothing until the belt is faster.
      let n = 0;
      const base = st.minerRate * minerRateBonus(s);
      while (base * Math.pow(st.minerRateGrowth, n) < minerRateCap(s) && n < 1000) n++;
      return Math.max(n, s.levels.minerSpeed);
    }
  }
}

const COST_KEY = {
  miners: 'miner', minerSpeed: 'minerSpeed', deepDrill: 'deepDrill', beltSpeed: 'beltSpeed', smelters: 'smelter',
  smeltSpeed: 'smeltSpeed', lanes: 'lane', arms: 'transferArm', assemblers: 'assembler',
} as const;

/** Price of going from level n to n+1. Growth upgrades cost base × growth^n; tier unlocks use their price list. */
export function costAt(s: SimState, id: UpgradeId, n: number): number {
  if (id === 'tierUnlock') return s.settings.cost.tierUnlock[n] ?? Infinity;
  const c = s.settings.cost[COST_KEY[id]];
  return c.base * Math.pow(c.growth, n);
}

/** How many levels a buy would get, and their total cost. count 0 means the buy is refused. */
export function quote(s: SimState, id: UpgradeId, mode: BuyMode): { count: number; cost: number } {
  const lv = level(s, id);
  const left = maxLevel(s, id) - lv;
  if (left <= 0) return { count: 0, cost: 0 };
  if (mode === 'max') {
    let count = 0;
    let cost = 0;
    while (count < left) {
      const next = costAt(s, id, lv + count);
      if (cost + next > s.coins) break;
      cost += next;
      count++;
    }
    // Nothing affordable: show the price of one level.
    return count > 0 ? { count, cost } : { count: 0, cost: costAt(s, id, lv) };
  }
  const want = Math.min(mode === 'bulk' ? s.settings.shop.bulkAmount : 1, left);
  let cost = 0;
  for (let k = 0; k < want; k++) cost += costAt(s, id, lv + k);
  return { count: cost <= s.coins ? want : 0, cost };
}

export function isMaxed(s: SimState, id: UpgradeId): boolean {
  return level(s, id) >= maxLevel(s, id);
}

export function canBuy(s: SimState, id: UpgradeId, mode: BuyMode): boolean {
  return quote(s, id, mode).count > 0;
}

function applyLevel(s: SimState, id: UpgradeId): void {
  switch (id) {
    case 'miners': addMiner(s); break;
    case 'smelters': s.smelters.push(newSmelter(s)); break;
    case 'arms': s.arms.push(newArm()); break;
    case 'assemblers': s.assemblers.push(newAssembler(s)); break;
    case 'lanes': addLane(s); break;
    case 'tierUnlock': s.tierCap++; break;
    default: s.levels[id]++;
  }
}

/** Buys levels. All-or-nothing for x1 and x10; Max buys as many as you can afford. Returns levels bought. */
export function buy(s: SimState, id: UpgradeId, mode: BuyMode = 1): number {
  const q = quote(s, id, mode);
  if (q.count === 0) return 0;
  s.coins = Math.max(0, s.coins - q.cost);
  for (let k = 0; k < q.count; k++) applyLevel(s, id);
  return q.count;
}

export const buyMiner = (s: SimState) => buy(s, 'miners') > 0;
export const buySmelter = (s: SimState) => buy(s, 'smelters') > 0;

/** One-line value now and after the next level, for the shop row. */
export function describe(s: SimState, id: UpgradeId): string {
  const st = s.settings;
  const fmt = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2));
  const maxed = isMaxed(s, id);
  const lanes = s.lanes.length;
  switch (id) {
    case 'miners': {
      const per = minersPerLane(s);
      const supply = minerRate(s) * per;
      const where = lanes > 1 ? ` per lane (×${lanes})` : '';
      // Supply full: another miner adds no drops until the belt is faster.
      if (!maxed && supplyFull(s)) return `${per}/${st.minerCountMax}${where}, supply full: buy belt speed`;
      return `${per}/${st.minerCountMax}${where}, ${fmt(supply)} of ${fmt(supplyCap(s))} drops/s`;
    }
    case 'lanes':
      return maxed ? `${lanes} lanes` : `${lanes} → ${lanes + 1} lanes, each with ${minersPerLane(s)} miner${minersPerLane(s) > 1 ? 's' : ''}`;
    case 'smelters': return `${s.smelters.length}/${st.smelter.max}: ${st.smelter.batch} of a tier → 1 of the next`;
    case 'arms': return `${s.arms.length}/${st.transferArm.max}: swing items toward the main lane`;
    case 'assemblers': return `${s.assemblers.length}/${st.assembler.max}: 2 gems from 2 lanes → 1 part`;
    case 'tierUnlock':
      return maxed ? `Up to ${TIER_NAMES[s.tierCap]}` : `Up to ${TIER_NAMES[s.tierCap]} → ${TIER_NAMES[s.tierCap + 1]}`;
    case 'minerSpeed': {
      const now = minerRate(s);
      if (maxed) return `${fmt(now)} drops/s (capped: buy belt speed)`;
      return `${fmt(now)} → ${fmt(Math.min(minerRateRaw(s) * st.minerRateGrowth, minerRateCap(s)))} drops/s`;
    }
    case 'deepDrill': {
      const pct = (lv: number) => Math.round(st.deepDrillRate * lv * 100);
      const capped = minerRateRaw(s) >= minerRateCap(s) - 1e-9 ? ' (capped: belt)' : '';
      return `Miners +${pct(s.levels.deepDrill)}% → +${pct(s.levels.deepDrill + 1)}%${capped}`;
    }
    case 'beltSpeed': {
      const now = beltSpeed(s);
      const next = beltSpeedAt(s, beltLevel(s) + 1);
      return maxed ? `${fmt(now)} slots/s (cap)` : `${fmt(now)} → ${fmt(next)} slots/s`;
    }
    case 'smeltSpeed': {
      const now = smeltSeconds(s);
      return maxed ? `${fmt(now)} s per batch` : `${fmt(now)} → ${fmt(now * st.smelter.timePerLevel)} s per batch`;
    }
  }
}

/** FPS test worst case: every lane with a full set of miners, every tier unlocked and at top mastery. */
export function fpsTestSetup(s: SimState): void {
  s.coins = Number.MAX_SAFE_INTEGER;
  while (buy(s, 'lanes', 1) > 0);
  while (buyMiner(s));
  s.coins = 0;
  s.tierCap = s.settings.tierValues.length - 1;
  const top = s.settings.look.masteryThresholds;
  s.tierMerges.fill(top[top.length - 1]);
}
