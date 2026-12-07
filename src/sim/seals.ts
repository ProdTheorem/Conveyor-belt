// Seal shop (M16): Seals come from filled orders and survive Smelt Down. Pure simulation: never import Phaser here.
import type { SealLevels, SimState } from './sim';
import { ensureOrders, orderSlots, smeltSeconds, smeltersMax } from './sim';

export type SealUpgradeId = keyof SealLevels | 'foreman';

export const SEAL_UPGRADES: { id: SealUpgradeId; name: string }[] = [
  { id: 'smelterMax', name: '+1 smelter max' },
  { id: 'smeltSpeed', name: 'Smelters 5% faster' },
  { id: 'orderSlot', name: '+1 order slot' },
  { id: 'minerRate', name: '+10% miner rate' },
  { id: 'foreman', name: 'Foreman' },
];

export function sealLevel(s: SimState, id: SealUpgradeId): number {
  return id === 'foreman' ? (s.foreman ? 1 : 0) : s.sealLevels[id];
}

/** Highest level: seals.<id>.max (−1 = no max); the Foreman is bought once. */
export function sealMaxLevel(s: SimState, id: SealUpgradeId): number {
  if (id === 'foreman') return 1;
  const max = s.settings.seals[id].max;
  return max < 0 ? Infinity : max;
}

export function sealMaxed(s: SimState, id: SealUpgradeId): boolean {
  return sealLevel(s, id) >= sealMaxLevel(s, id);
}

/** Seals for the next level: ceil(base × growth^level); the Foreman costs seals.foremanCost. */
export function sealCost(s: SimState, id: SealUpgradeId): number {
  const st = s.settings.seals;
  if (id === 'foreman') return st.foremanCost;
  return Math.ceil(st.cost.base * Math.pow(st.cost.growth, s.sealLevels[id]) - 1e-9);
}

export function canBuySeal(s: SimState, id: SealUpgradeId): boolean {
  return !sealMaxed(s, id) && s.seals >= sealCost(s, id);
}

/** Buys one level with Seals. Returns false if maxed or unaffordable. */
export function buySeal(s: SimState, id: SealUpgradeId): boolean {
  if (!canBuySeal(s, id)) return false;
  s.seals -= sealCost(s, id);
  if (id === 'foreman') s.foreman = true;
  else s.sealLevels[id]++;
  if (id === 'orderSlot') ensureOrders(s);
  return true;
}

/** The Foreman's auto-reroll switch (off by default). Refused before the Foreman is bought. */
export function setAutoReroll(s: SimState, on: boolean): boolean {
  if (!s.foreman) return false;
  s.autoReroll = on;
  return true;
}

/** One-line value now and after the next level, for the Seals tab. */
export function describeSeal(s: SimState, id: SealUpgradeId): string {
  const st = s.settings.seals;
  const maxed = sealMaxed(s, id);
  switch (id) {
    case 'smelterMax': return maxed ? `${smeltersMax(s)} smelters max` : `${smeltersMax(s)} → ${smeltersMax(s) + st.smelterMax.bonus} smelters max`;
    case 'smeltSpeed': {
      const now = smeltSeconds(s);
      return maxed ? `${now.toFixed(2)} s per batch` : `${now.toFixed(2)} → ${(now * (1 - st.smeltSpeed.bonus)).toFixed(2)} s per batch`;
    }
    case 'orderSlot': return maxed ? `${orderSlots(s)} orders` : `${orderSlots(s)} → ${orderSlots(s) + st.orderSlot.bonus} orders`;
    case 'minerRate': {
      const pct = (lv: number) => Math.round(st.minerRate.bonus * lv * 100);
      return `Miners +${pct(s.sealLevels.minerRate)}% → +${pct(s.sealLevels.minerRate + 1)}%`;
    }
    case 'foreman': return s.foreman ? 'Buys smelter speed for you' : 'Auto-buys smelter speed; auto-reroll switch';
  }
}
