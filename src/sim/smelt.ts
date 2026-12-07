// Smelt Down prestige (CLAUDE.md §3). Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import type { BlueprintEntry } from './sim';
import {
  beltCap, createState, minerTier, placeSmelter, canPlaceSmelter, compactorAt, isRock, nextRockSeed, scheduleNugget, smelterTiers, defaultSmelterTier,
} from './sim';
import { buy, isMaxed } from './shop';

/**
 * Diamonds this run needed for the next Smelt Down: the listed thresholds in order (1,000, 20,000, 100,000),
 * then the last one × growth^n (100,000 × 2^n).
 */
export function smeltThreshold(s: SimState): number {
  const d = s.settings.smeltDown;
  const t = d.thresholds;
  const k = s.smelts;
  if (k < t.length) return t[k];
  return t[t.length - 1] * Math.pow(d.growth, k - t.length + 1);
}

export function canSmelt(s: SimState): boolean {
  if (!s.settings.legacy.smeltDown) return false; // hidden in D1 (Breakthrough replaces it in D2)
  return s.diamondsSoldRun >= smeltThreshold(s);
}

/** What a Smelt Down would give now, for the confirm dialog. */
export function smeltPreview(s: SimState) {
  const d = s.settings.smeltDown;
  const after = { ...s, smelts: s.smelts + 1, cores: s.cores + d.coresPerSmelt, depth: Math.min(s.depth + 1, d.depthMax) };
  return {
    cores: [s.cores, after.cores],
    beltCap: [beltCap(s), beltCap(after)],
    depth: [s.depth, after.depth],
    minerTier: [minerTier(s), minerTier(after)],
    tierCap: [s.tierCap, keptTierCap(s, after.depth)],
  };
}

/** Tier unlocks kept: those up to the new Depth (cap start + Depth), never more than were bought. */
function keptTierCap(s: SimState, depth: number): number {
  const start = s.settings.tierCapStart;
  return Math.max(start, Math.min(s.tierCap, start + depth));
}

/**
 * Smelt Down: resets coins, upgrades, smelters, Compactors, cards, card milestones and the belt.
 * Keeps diamonds sold (total), tier unlocks up to the new Depth, Factory Level, the RNG streams, game speed,
 * (M15) the Crystal Charms with their open slots, and (M16) Seals, Seal upgrades and the Foreman.
 * Saves the placed smelters (slot and recipe) as the blueprint for "Restore last layout".
 * Grants Cores, +beltCapStep belt cap (up to beltCapMax) and +1 Depth (up to depthMax).
 * Refused (returns false) below the threshold.
 */
export function smeltDown(s: SimState): boolean {
  if (!canSmelt(s)) return false;
  const d = s.settings.smeltDown;
  const depth = Math.min(s.depth + 1, d.depthMax);
  const fresh = createState(s.settings, s.rngState);
  fresh.rngState = s.rngState;
  fresh.popRngState = s.popRngState;
  fresh.gameSpeed = s.gameSpeed;
  fresh.diamondsSold = s.diamondsSold;
  fresh.diamondsSoldRun = 0;
  fresh.smelts = s.smelts + 1;
  fresh.tierMerges = [...s.tierMerges];
  fresh.cores = s.cores + d.coresPerSmelt;
  fresh.depth = depth;
  fresh.tierCap = keptTierCap(s, depth);
  // The free smelter smelts the new Depth's ore (it was made before the Depth was set).
  for (const m of fresh.smelters) m.tier = defaultSmelterTier(fresh);
  fresh.pendingOffline = s.pendingOffline;
  fresh.sessionDiamond = s.sessionDiamond; // a Smelt Down is not a new session
  fresh.diamondMoments = s.diamondMoments;
  fresh.factoryLevelKept = s.factoryLevelKept + s.cardsPicked.length;
  // M15: charms and their open slots are kept; the guide stays where it was; nuggets keep their RNG and the
  // next one is timed from the new run's clock (a running boost ends).
  fresh.charms = [...s.charms];
  fresh.charmSlotsOpen = s.charmSlotsOpen;
  fresh.guideStep = s.guideStep;
  fresh.nuggetStats = s.nuggetStats;
  fresh.nuggetRngState = s.nuggetRngState;
  scheduleNugget(fresh);
  // M16: Seals, Seal upgrades and the Foreman with its switch are kept; orders start fresh (made from the new
  // run's ore once orders open, which they are at once after a first Smelt Down).
  fresh.seals = s.seals;
  fresh.sealLevels = { ...s.sealLevels };
  fresh.foreman = s.foreman;
  fresh.autoReroll = s.autoReroll;
  fresh.orderRngState = s.orderRngState;
  fresh.blueprint = s.smelters.filter((m) => m.slot !== null).map((m) => ({ slot: m.slot!, tier: m.tier }))
    .sort((a, b) => a.slot - b.slot);
  // M13: a new run gets a new rock seed; its rocks come with the vein the player picks next.
  fresh.rockSeed = nextRockSeed(s.rockSeed);
  fresh.rocks = [];
  fresh.vein = 'normal';
  fresh.veinPending = true;
  Object.assign(s, fresh);
  return true;
}

/** A blueprint slot is blocked when a rock (M13) or another machine (a Compactor) sits there now. */
export function blueprintBlocked(s: SimState, slot: number): boolean {
  return isRock(s, slot) || compactorAt(s, slot) !== undefined;
}

/** Blueprint entries without a smelter on their slot yet. Rock slots are left out: a rock stays for the whole run. */
export function blueprintMissing(s: SimState): BlueprintEntry[] {
  if (!s.blueprint || s.veinPending) return [];
  return s.blueprint.filter((e) => !isRock(s, e.slot) && !s.smelters.some((m) => m.slot === e.slot));
}

/**
 * "Restore last layout": re-places smelters on the blueprint's slots with their recipes (when the tier is still
 * unlocked), bottom slot first. Uses smelters in the tray, then buys more at the normal price. Skips blocked slots
 * (another machine is there). Stops when it can't afford a smelter or owns the most. Returns the slots it placed.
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
    // A recipe from the last run may sit below this Depth's ore; it is restored as it was, if still unlocked.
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
