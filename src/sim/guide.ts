// Onboarding guide (SPEC_PHASE2 M15): 5 steps on a new save, skippable. Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import { canPlaceSmelter, minersPerLane, placeSmelter } from './sim';
import type { ShopTab } from './shop';
import { TABS } from './shop';

export const GUIDE_STEPS = ['smelt', 'smelter', 'miner', 'belt', 'tabs'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

export const GUIDE_TEXT: Record<GuideStep, string> = {
  smelt: 'Your free smelter\'s arm grabs irons off the belt. Three irons smelt into one copper, and the arm puts it back. Watch!',
  smelter: 'Buy a smelter in the Machines tab and drag it beside the belt. Click a smelter to change what it smelts.',
  miner: 'Buy a second miner in Upgrades, Miners tab. More ore, more pops.',
  belt: 'Buy Belt speed in Upgrades, Belt tab. A faster belt carries more gems down to your Drill; what it can\'t eat sells for coins.',
  tabs: 'Last one: open Machines, then Miners and Belt under Upgrades, to see what you can buy.',
};

/** The step showing now, or null once the guide is done or skipped. */
export function guideStep(s: SimState): GuideStep | null {
  return GUIDE_STEPS[s.guideStep] ?? null;
}

/** Smelters placed beside the belt. */
const placedSmelters = (s: SimState) => s.smelters.filter((m) => m.slot !== null).length;

/** True once the step's task is done. `tabsSeen`: shop tabs opened while the "tabs" step showed. */
function stepDone(s: SimState, step: GuideStep, tabsSeen: ReadonlySet<ShopTab>): boolean {
  switch (step) {
    case 'smelt': return s.tierMerges.some((n) => n > 0);
    case 'smelter': return placedSmelters(s) >= 2;
    case 'miner': return minersPerLane(s) >= 2;
    case 'belt': return s.levels.beltSpeed >= 1;
    case 'tabs': return TABS.every((t) => tabsSeen.has(t));
  }
}

/** Moves past every step whose task is done (a step done early passes at once). Returns true if it moved. */
export function updateGuide(s: SimState, tabsSeen: ReadonlySet<ShopTab> = new Set()): boolean {
  let moved = false;
  for (let step = guideStep(s); step && stepDone(s, step, tabsSeen); step = guideStep(s)) {
    s.guideStep++;
    moved = true;
  }
  return moved;
}

export function skipGuide(s: SimState): void {
  s.guideStep = GUIDE_STEPS.length;
}

/**
 * A new save: the free smelter starts beside the belt, on the lowest free slot from guide.smelterSlot up to
 * guide.smelterSlotMin, so the first smelt comes without help. Returns the slot, or null
 * if none was free.
 */
export function startNewGame(s: SimState): number | null {
  const g = s.settings.guide;
  if (s.smelters.length === 0) return null;
  for (let slot = g.smelterSlot; slot >= g.smelterSlotMin; slot--) {
    if (canPlaceSmelter(s, 0, slot)) {
      placeSmelter(s, 0, slot);
      return slot;
    }
  }
  return null;
}
