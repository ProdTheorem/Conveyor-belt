// Onboarding guide (SPEC_PHASE2 M15): 5 steps on a new save, skippable. Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import { canPlacePad, placePad } from './sim';
import type { ShopTab } from './shop';
import { TABS } from './shop';

export const GUIDE_STEPS = ['pop', 'pad', 'miner', 'belt', 'tabs'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

export const GUIDE_TEXT: Record<GuideStep, string> = {
  pop: 'Three irons in a row pop into copper. Your free pad holds an iron until two more arrive. Watch it pop!',
  pad: 'Buy a pad in the Machines tab, then drag it from the tray onto the belt, just above your first pad.',
  miner: 'Buy a second miner in the Miners tab. More ore, more pops.',
  belt: 'Buy Belt speed in the Belt tab. A faster belt moves more items to the Vault.',
  tabs: 'Last one: open each shop tab (Miners, Belt, Machines) to see what you can buy.',
};

/** The step showing now, or null once the guide is done or skipped. */
export function guideStep(s: SimState): GuideStep | null {
  return GUIDE_STEPS[s.guideStep] ?? null;
}

/** Pads placed on the belt. */
const placedPads = (s: SimState) => s.pads.filter((p) => p.slot !== null).length;

/** True once the step's task is done. `tabsSeen`: shop tabs opened while the "tabs" step showed. */
function stepDone(s: SimState, step: GuideStep, tabsSeen: ReadonlySet<ShopTab>): boolean {
  switch (step) {
    case 'pop': return s.tierMerges.some((n) => n > 0);
    case 'pad': return placedPads(s) >= 2;
    case 'miner': return s.miners.length >= 2;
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
 * A new save: the free pad starts on the belt, on the lowest free slot from guide.padSlot up to guide.padSlotMin
 * (a rock may sit on slot 22), so the first pop comes without help. Returns the slot, or null if none was free.
 */
export function startNewGame(s: SimState): number | null {
  const g = s.settings.guide;
  if (s.pads.length === 0) return null;
  for (let slot = g.padSlot; slot >= g.padSlotMin; slot--) {
    if (canPlacePad(s, 0, slot)) {
      placePad(s, 0, slot);
      return slot;
    }
  }
  return null;
}
