// Vein choice (SPEC_PHASE2 M13): after each Smelt Down, pick 1 of 3 veins for the new run.
// Pure simulation: never import Phaser here.
import type { CardId, SimState, VeinId } from './sim';
import { VEIN_IDS, generateRocks, rng, veinRockCount } from './sim';
import { applyCard, availableCards } from './cards';

export const VEIN_TEXT: Record<VeinId, { name: string; text: (s: SimState) => string }> = {
  rich: {
    name: 'Rich vein',
    text: (s) => `${s.settings.veins.rich.rocks} rocks, +${Math.round(s.settings.veins.rich.value * 100)}% item value`,
  },
  wide: { name: 'Wide vein', text: () => 'No rocks: every slot is free' },
  strange: {
    name: 'Strange vein',
    text: (s) => `${s.settings.veins.strange.rocks} rocks, ${s.settings.veins.strange.cards} random cards for free`,
  },
};

/** The rocks a vein would bring this run (the run's rock seed is fixed, so the preview is exact). */
export function veinRocks(s: SimState, id: VeinId): number[] {
  return generateRocks(s.settings, s.rockSeed, veinRockCount(s.settings, id));
}

/**
 * Picks the new run's vein: places its rocks, and for Strange applies settings.veins.strange.cards random cards
 * (seeded by the card RNG, never maxed ones; they count toward Factory Level like picked cards).
 * Returns the free cards, or null when no vein choice is waiting.
 */
export function pickVein(s: SimState, id: VeinId): CardId[] | null {
  if (!s.veinPending || !VEIN_IDS.includes(id)) return null;
  s.veinPending = false;
  s.vein = id;
  s.rocks = veinRocks(s, id);
  const cards: CardId[] = [];
  if (id === 'strange') {
    for (let k = 0; k < s.settings.veins.strange.cards; k++) {
      const pool = availableCards(s);
      if (pool.length === 0) break;
      const [r, next] = rng(s.rngState);
      s.rngState = next;
      const card = pool[Math.floor(r * pool.length)];
      applyCard(s, card);
      cards.push(card);
    }
  }
  return cards;
}
