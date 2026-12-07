// The Breakthrough (SPEC_DRILL.md D2). Pure simulation: never import Phaser here.
//
// At the geode floor the player chooses when to break into the next geode. The factory, coins and cards reset; the
// Drill keeps every part (built, equipped, hopper counts) and its Frame grows. The placed smelters are saved as a
// blueprint that "Rebuild last layout" re-places at normal prices. Replaces Smelt Down, whose code is removed here.
import type { BlueprintEntry, SimState } from './sim';
import { createState, placeSmelter, canPlaceSmelter, compactorAt, isRock, scheduleNugget, smelterTiers, defaultSmelterTier } from './sim';
import { buy, isMaxed } from './shop';
import { copyDrill, currentGeode, geodeFloor, layerFloor } from './drill';

/** True at the floor of the current geode, when a next geode exists in settings. */
export function canBreakthrough(s: SimState): boolean {
  return geodeFloor(s) && s.drill.geode + 1 < s.settings.drill.geodes.length;
}

/** The geode a Breakthrough leads to (for the confirm dialog), or null past the last one. */
export function nextGeode(s: SimState) {
  return s.settings.drill.geodes[s.drill.geode + 1] ?? null;
}

/**
 * Breakthrough: a fresh factory (coins, upgrades, smelters, belt, cards and card milestones, tier unlocks), with the
 * Drill kept whole and moved into the next geode at 0 m. Keeps the RNG streams, game speed, Factory Level, the guide
 * and the offline pile. Returns false (and changes nothing) unless canBreakthrough.
 */
export function breakthrough(s: SimState): boolean {
  if (!canBreakthrough(s)) return false;
  const fresh = createState(s.settings, s.rngState);
  fresh.rngState = s.rngState;
  fresh.popRngState = s.popRngState;
  fresh.gameSpeed = s.gameSpeed;
  fresh.diamondsSold = s.diamondsSold;
  fresh.tierMerges = [...s.tierMerges];
  fresh.pendingOffline = s.pendingOffline;
  fresh.sessionDiamond = s.sessionDiamond;
  fresh.factoryLevelKept = s.factoryLevelKept + s.cardsPicked.length;
  fresh.guideStep = s.guideStep;
  fresh.nuggetStats = s.nuggetStats;
  fresh.nuggetRngState = s.nuggetRngState;
  fresh.orderRngState = s.orderRngState;
  fresh.blueprint = s.smelters.filter((m) => m.slot !== null).map((m) => ({ slot: m.slot!, tier: m.tier }))
    .sort((a, b) => a.slot - b.slot);
  // The Drill: every part kept; the floor's metres move into pastDepth; the next geode starts at 0 m.
  const d = copyDrill(s.drill);
  d.pastDepth += layerFloor(s);
  d.geode += 1;
  d.depth = 0;
  d.layer = 0;
  d.burnTimer = 0;
  fresh.drill = d;
  // The new geode's ore: miners drop it, the free smelter smelts it, and its next tier can be merged into.
  fresh.tierCap = Math.max(fresh.tierCap, currentGeode(fresh).oreTier + 1);
  for (const m of fresh.smelters) m.tier = defaultSmelterTier(fresh);
  scheduleNugget(fresh);
  Object.assign(s, fresh);
  return true;
}

/** A blueprint slot is blocked when a rock or another machine (a Compactor) sits there now. */
export function blueprintBlocked(s: SimState, slot: number): boolean {
  return isRock(s, slot) || compactorAt(s, slot) !== undefined;
}

/** Blueprint entries without a smelter on their slot yet. Rock slots are left out. */
export function blueprintMissing(s: SimState): BlueprintEntry[] {
  if (!s.blueprint || s.veinPending) return [];
  return s.blueprint.filter((e) => !isRock(s, e.slot) && !s.smelters.some((m) => m.slot === e.slot));
}

/**
 * "Rebuild last layout": re-places smelters on the blueprint's slots with their recipes (when the tier can be
 * smelted now), bottom slot first. Uses smelters in the tray, then buys more at the normal price. Skips blocked
 * slots. Stops when it can't afford a smelter or owns the most. Returns the slots it placed.
 */
export function restoreBlueprint(s: SimState): number[] {
  const placed: number[] = [];
  const want = [...blueprintMissing(s)].sort((a, b) => b.slot - a.slot);
  for (const e of want) {
    if (blueprintBlocked(s, e.slot)) continue;
    let i = s.smelters.findIndex((m) => m.slot === null);
    if (i < 0) {
      if (isMaxed(s, 'smelters') || buy(s, 'smelters', 1) === 0) break;
      i = s.smelters.length - 1;
    }
    if (!canPlaceSmelter(s, i, e.slot)) continue;
    placeSmelter(s, i, e.slot);
    const m = s.smelters[i];
    if (smelterTiers(s).includes(e.tier) && m.tier !== e.tier) {
      m.tier = e.tier;
      m.bin = 0;
      m.busy = false;
      m.progress = 0;
    }
    placed.push(e.slot);
  }
  return placed;
}
