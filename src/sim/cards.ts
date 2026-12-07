// Cards (CLAUDE.md §3): milestone overlays, seeded pick-1-of-3 offers. Pure simulation: never import Phaser here.
import type { CardId, SimState } from './sim';
import { CARD_IDS, addMiner, newSmelter, beltCap, beltSpeed, cardLevel, milestoneAt, minersPerLane, rng } from './sim';
import { offlineCapHours, factoryLevel } from './offline';

export { factoryLevel };

export const CARD_TEXT: Record<CardId, { name: string; text: (s: SimState) => string }> = {
  minerRate: { name: 'Overclock', text: (s) => `Miners +${pct(s.settings.cards.minerRate.bonus)} rate` },
  smeltSpeed: { name: 'Hot Furnace', text: (s) => `Smelters ${pct(s.settings.cards.smeltSpeed.bonus)} faster` },
  beltLevel: { name: 'Greased Belt', text: (s) => `Belt speed +${s.settings.cards.beltLevel.bonus} level` },
  freeMiner: { name: 'New Hire', text: () => 'A free miner on every lane' },
  vault: { name: 'Fat Coffers', text: (s) => `Gems you sell ×${s.settings.cards.vault.bonus} coins` },
  ironValue: { name: 'Rich Ore', text: (s) => `Base ore value ×${s.settings.cards.ironValue.bonus} (what miners drop)` },
  offlineCap: { name: 'Night Shift', text: (s) => `Offline cap +${s.settings.cards.offlineCap.bonus} h` },
  freeSmelter: { name: 'Spare Smelter', text: () => '+1 free smelter' },
};

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

/** True when picking card `id` again would do nothing, so it is never offered. */
export function cardMaxed(s: SimState, id: CardId): boolean {
  const st = s.settings;
  if (cardLevel(s, id) >= st.cards[id].max) return true;
  switch (id) {
    case 'beltLevel': return beltSpeed(s) >= beltCap(s);
    case 'freeMiner': return minersPerLane(s) >= st.minerCountMax;
    case 'freeSmelter': return s.smelters.length >= st.smelter.max;
    case 'offlineCap': return offlineCapHours(s) >= st.offline.capHoursMax;
    default: return false;
  }
}

/** Cards that can be offered now, in CARD_IDS order. */
export function availableCards(s: SimState): CardId[] {
  return CARD_IDS.filter((id) => !cardMaxed(s, id));
}

/**
 * The offer on the overlay now showing: up to offerCount different cards drawn with the saved RNG.
 * Drawn once per overlay and kept in the state, so a reload shows the same cards.
 * Null when no overlay is waiting. If every card is maxed, the overlays are dropped.
 */
export function currentOffer(s: SimState): CardId[] | null {
  if (s.pendingOverlays <= 0) return null;
  if (s.cardOffer) return s.cardOffer as CardId[];
  const pool = availableCards(s);
  if (pool.length === 0) {
    s.pendingOverlays = 0;
    return null;
  }
  const offer: CardId[] = [];
  const n = Math.min(s.settings.cards.offerCount, pool.length);
  while (offer.length < n) {
    const [r, next] = rng(s.rngState);
    s.rngState = next;
    offer.push(pool.splice(Math.floor(r * pool.length), 1)[0]);
  }
  s.cardOffer = offer;
  return offer;
}

/** Applies a card's effect (most cards are read live from cardsPicked; these two add things). */
export function applyCard(s: SimState, id: CardId): void {
  s.cardsPicked.push(id);
  const c = s.settings.cards;
  if (id === 'freeMiner') {
    for (let k = 0; k < c.freeMiner.bonus && minersPerLane(s) < s.settings.minerCountMax; k++) addMiner(s);
  } else if (id === 'freeSmelter') {
    for (let k = 0; k < c.freeSmelter.bonus && s.smelters.length < s.settings.smelter.max; k++) s.smelters.push(newSmelter(s));
  }
}

/** Picks card `index` of the current offer. Returns the card, or null if there is no such card. */
export function pickCard(s: SimState, index: number): CardId | null {
  const offer = currentOffer(s);
  const id = offer?.[index];
  if (!id) return null;
  applyCard(s, id);
  s.cardOffer = null;
  s.pendingOverlays--;
  return id;
}

/** Progress bar: lifetime coins from the last milestone to the next, 0..1, plus the next target. */
export function milestoneProgress(s: SimState): { from: number; to: number; frac: number } {
  const n = s.milestonesReached;
  const from = n > 0 ? milestoneAt(s, n - 1) : 0;
  const to = milestoneAt(s, n);
  return { from, to, frac: Math.min(1, Math.max(0, (s.lifetimeCoins - from) / (to - from))) };
}
