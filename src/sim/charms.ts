// Crystal Charms (SPEC_PHASE2 M15): 3 slots, each holding a charm that changes a rule. All charms are owned
// from the start; slots open at card milestones and charms swap only while a card overlay is open.
// Pure simulation: never import Phaser here.
import type { CharmId, SimState } from './sim';
import { milestoneAt } from './sim';

const pct = (x: number) => `${Math.round(x * 100)}%`;

export const CHARM_TEXT: Record<CharmId, { name: string; text: (s: SimState) => string }> = {
  hotSmelt: {
    name: 'Hot Smelt',
    text: (s) => `Smelts pay ×${1 + s.settings.charms.hotSmelt.bonus} (the new item's value, paid at once)`,
  },
  copperAsIron: {
    name: 'Copper as Iron',
    text: () => 'Copper counts as iron: any 3 iron or copper pop one tier above the best',
  },
  twinDrop: {
    name: 'Twin Drop',
    text: (s) => `Miners drop pairs (their slot and the one below) at ${pct(s.settings.charms.twinDrop.rate)} rate`,
  },
  luckyPop: {
    name: 'Lucky Pop',
    text: (s) => `${pct(s.settings.charms.luckyPop.chance)} chance a pop or smelt skips a tier (within the cap)`,
  },
  tightPress: {
    name: 'Tight Press',
    text: (s) => `Compactors need ${Math.max(1, s.settings.compactor.need - s.settings.charms.tightPress.less)} items instead of ${s.settings.compactor.need}`,
  },
  sideChute: {
    name: 'Side Chute',
    text: () => 'A blocked miner drops into the slot below, if it is empty',
  },
};

/** Lifetime coins (this run) at which charm slot `k` opens. */
export function charmSlotOpensAt(s: SimState, k: number): number {
  return milestoneAt(s, s.settings.charms.slotMilestones[k]);
}
