// Shop upgrades. Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import { newSmelter,
  TIER_NAMES, addMiner, beltCap, beltSpeed, beltSpeedAt, beltLevel, cardLevel, minerRate, minerRateRaw, minerRateCap, supplyCap,
  smeltSeconds, compactorNeed, minerRateBonus, smeltersMax,
} from './sim';

export type UpgradeId = 'miners' | 'minerSpeed' | 'deepDrill' | 'beltSpeed' | 'tierUnlock' | 'smelters' | 'smeltSpeed' | 'compactors';
export type ShopTab = 'Miners' | 'Belt' | 'Machines';
export type BuyMode = 1 | 'bulk' | 'max';

export const TABS: ShopTab[] = ['Miners', 'Belt', 'Machines'];
/** Upgrades the shop shows: D1 hides the Compactor (legacy.compactor). */
export function shownUpgrades(s: SimState) {
  return UPGRADES.filter((u) => u.id !== 'compactors' || s.settings.legacy.compactor);
}

export const UPGRADES: { id: UpgradeId; tab: ShopTab; name: string }[] = [
  { id: 'miners', tab: 'Miners', name: 'Miners' },
  { id: 'minerSpeed', tab: 'Miners', name: 'Miner speed' },
  // D1: renamed on screen so it isn't mistaken for the Great Drill (same upgrade, same id and numbers).
  { id: 'deepDrill', tab: 'Miners', name: 'Sharper Picks' },
  { id: 'beltSpeed', tab: 'Belt', name: 'Belt speed' },
  { id: 'tierUnlock', tab: 'Belt', name: 'Unlock tier' },
  { id: 'smelters', tab: 'Machines', name: 'Smelters' },
  { id: 'smeltSpeed', tab: 'Machines', name: 'Smelter speed' },
  { id: 'compactors', tab: 'Machines', name: 'Compactor' },
];

/** Miners the free miner card gave: they don't count as bought, so they never raise the miner price. */
function cardMiners(s: SimState): number {
  const given = cardLevel(s, 'freeMiner') * s.settings.cards.freeMiner.bonus;
  return Math.min(given, s.miners.length - s.settings.minerCountStart);
}

/** True when the miners you own already drop the most the belt allows, so another miner adds no drops. */
export function supplyFull(s: SimState): boolean {
  return minerRateRaw(s) * s.miners.length >= supplyCap(s) - 1e-9;
}

/** Current level of an upgrade (0 = nothing bought). */
export function level(s: SimState, id: UpgradeId): number {
  const st = s.settings;
  switch (id) {
    case 'miners': return s.miners.length - st.minerCountStart - cardMiners(s);
    case 'smelters': return s.smelters.length - st.smelter.start;
    case 'tierUnlock': return s.tierCap - st.tierCapStart;
    case 'compactors': return s.compactors.length;
    default: return s.levels[id];
  }
}

/** Highest level an upgrade can reach. */
export function maxLevel(s: SimState, id: UpgradeId): number {
  const st = s.settings;
  switch (id) {
    case 'miners': return st.minerCountMax - st.minerCountStart - cardMiners(s);
    case 'smelters': return smeltersMax(s) - st.smelter.start;
    // D1 hides Prism and Starstone (legacy.aboveDiamond): unlocks stop at diamond.
    case 'tierUnlock': return st.legacy.aboveDiamond ? st.cost.tierUnlock.length
      : Math.min(st.cost.tierUnlock.length, st.diamondTier - st.tierCapStart);
    case 'compactors': return st.legacy.compactor ? st.compactor.max : 0;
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

const COST_KEY = { miners: 'miner', minerSpeed: 'minerSpeed', deepDrill: 'deepDrill', beltSpeed: 'beltSpeed', smelters: 'smelter', smeltSpeed: 'smeltSpeed', compactors: 'compactor' } as const;

/** Price of going from level n to n+1. Growth upgrades cost base × growth^n; tier unlocks use their price list. */
export function costAt(s: SimState, id: UpgradeId, n: number): number {
  if (id === 'tierUnlock') return s.settings.cost.tierUnlock[n] ?? Infinity;
  const c = s.settings.cost[COST_KEY[id]];
  // Deep Drill costs more the deeper you are: × (1 + Depth).
  const depth = id === 'deepDrill' ? 1 + s.depth : 1;
  return c.base * Math.pow(c.growth, n) * depth;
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
    case 'tierUnlock': s.tierCap++; break;
    case 'compactors': s.compactors.push({ slot: null, tier: 0, count: 0 }); break;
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
  switch (id) {
    case 'miners': {
      const supply = minerRate(s) * s.miners.length;
      // Supply full: another miner adds no drops until the belt is faster.
      if (!maxed && supplyFull(s)) return `${s.miners.length}/${st.minerCountMax}, supply full: buy belt speed`;
      return `${s.miners.length}/${st.minerCountMax} miners, ${fmt(supply)} of ${fmt(supplyCap(s))} drops/s`;
    }
    case 'smelters': return `${s.smelters.length}/${smeltersMax(s)}: ${st.smelter.batch} of a tier → 1 of the next`;
    case 'compactors': {
      const n = compactorNeed(s);
      return `${s.compactors.length}/${st.compactor.max}: ${n} of a tier → 1 item ${st.compactor.tierJump} tiers up`;
    }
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
