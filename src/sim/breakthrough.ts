// The Breakthrough (SPEC_DRILL.md D2). Pure simulation: never import Phaser here.
//
// At the geode floor the player chooses when to break into the next geode. The factory, coins and cards reset; the
// Drill keeps every part (built, equipped, hopper counts) and its Frame grows. The placed machines are saved as a
// blueprint that "Rebuild last layout" re-places at normal prices (D3: on the lanes owned again).
import type { BlueprintEntry, MachineKind, SimState } from './sim';
import {
  assemblerRecipes, armFilters, canPlace, createState, defaultSmelterTier, machineAt, machines, place, setAssemblerRecipe,
  setSmelterTier,
} from './sim';
import { UpgradeId, buy, isMaxed } from './shop';
import { copyDrill, currentGeode, geodeFloor, layerFloor } from './drill';

/** True at the floor of the current geode, when a next geode exists in settings. */
export function canBreakthrough(s: SimState): boolean {
  return geodeFloor(s) && s.drill.geode + 1 < s.settings.drill.geodes.length;
}

/** The geode a Breakthrough leads to (for the confirm dialog), or null past the last one. */
export function nextGeode(s: SimState) {
  return s.settings.drill.geodes[s.drill.geode + 1] ?? null;
}

/** The placed machines as blueprint entries, bottom slot first. */
export function layoutOf(s: SimState): BlueprintEntry[] {
  const out: BlueprintEntry[] = [];
  for (const m of s.smelters) if (m.slot !== null) out.push({ kind: 'smelter', lane: m.lane, slot: m.slot, tier: m.tier });
  for (const a of s.arms) if (a.slot !== null) out.push({ kind: 'arm', lane: a.lane, slot: a.slot, tier: a.filter ?? -1 });
  for (const a of s.assemblers) if (a.slot !== null) out.push({ kind: 'assembler', lane: a.lane, slot: a.slot, tier: a.recipe });
  return out.sort((a, b) => a.lane - b.lane || a.slot - b.slot);
}

/**
 * Breakthrough: a fresh factory (coins, upgrades, lanes, machines, cards and card milestones, tier unlocks), with the
 * Drill kept whole and moved into the next geode at 0 m. Keeps the card RNG, game speed, Factory Level, the guide,
 * mastery and the offline pile. Returns false (and changes nothing) unless canBreakthrough.
 */
export function breakthrough(s: SimState): boolean {
  if (!canBreakthrough(s)) return false;
  const fresh = createState(s.settings, s.rngState);
  fresh.rngState = s.rngState;
  fresh.gameSpeed = s.gameSpeed;
  fresh.tierMerges = [...s.tierMerges];
  fresh.pendingOffline = s.pendingOffline;
  fresh.factoryLevelKept = s.factoryLevelKept + s.cardsPicked.length;
  fresh.guideStep = s.guideStep;
  fresh.blueprint = layoutOf(s);
  // The Drill: every part kept; the floor's metres move into pastDepth; the next geode starts at 0 m.
  const d = copyDrill(s.drill);
  d.pastDepth += layerFloor(s);
  d.geode += 1;
  d.depth = 0;
  d.layer = 0;
  d.burnTimer = 0;
  d.burnTimer2 = 0;
  fresh.drill = d;
  // The new geode's ore: miners drop it, the free smelter smelts it, and its next tier can be merged into.
  fresh.tierCap = Math.max(fresh.tierCap, currentGeode(fresh).oreTier + 1);
  for (const m of fresh.smelters) m.tier = defaultSmelterTier(fresh);
  Object.assign(s, fresh);
  return true;
}

const SHOP_ID: Record<MachineKind, UpgradeId> = { smelter: 'smelters', arm: 'arms', assembler: 'assemblers' };

/** Blueprint entries on an owned lane with nothing of their kind on their spot yet. */
export function blueprintMissing(s: SimState): BlueprintEntry[] {
  if (!s.blueprint) return [];
  return s.blueprint.filter((e) => {
    if (e.lane >= s.lanes.length) return false;
    const at = machineAt(s, e.lane, e.slot);
    return !at || at.kind !== e.kind;
  });
}

/**
 * "Rebuild last layout": re-places the blueprint's machines with their settings (when they can be set now), on the
 * lanes owned. Uses machines in the tray, then buys more at the normal price. Skips spots that are taken or that need
 * a lane not bought yet. Stops buying a kind when it can't afford one or owns the most. Returns the entries placed.
 */
export function restoreBlueprint(s: SimState): BlueprintEntry[] {
  const placed: BlueprintEntry[] = [];
  const broke = new Set<MachineKind>();
  for (const e of blueprintMissing(s)) {
    if (broke.has(e.kind) || machineAt(s, e.lane, e.slot)) continue;
    const list = machines(s, e.kind);
    let i = list.findIndex((m) => m.slot === null);
    if (i < 0) {
      const id = SHOP_ID[e.kind];
      if (isMaxed(s, id) || buy(s, id, 1) === 0) { broke.add(e.kind); continue; }
      i = list.length - 1;
    }
    if (!canPlace(s, e.kind, i, e.lane, e.slot)) continue;
    place(s, e.kind, i, e.lane, e.slot);
    if (e.kind === 'smelter') setSmelterTier(s, i, e.tier);
    else if (e.kind === 'assembler' && assemblerRecipes(s).includes(e.tier)) setAssemblerRecipe(s, i, e.tier);
    else if (e.kind === 'arm') {
      const f = e.tier < 0 ? null : e.tier;
      if (armFilters(s).includes(f)) s.arms[i].filter = f;
    }
    placed.push(e);
  }
  return placed;
}
