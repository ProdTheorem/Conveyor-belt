// Smelt Down prestige (CLAUDE.md §3). Pure simulation: never import Phaser here.
import type { SimState } from './sim';
import { beltCap, createState, minerTier } from './sim';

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
 * Smelt Down: resets coins, upgrades, pads, Compactors, cards, card milestones and the belt.
 * Keeps diamonds sold (total), tier unlocks up to the new Depth, the RNG streams and game speed.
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
  fresh.cores = s.cores + d.coresPerSmelt;
  fresh.depth = depth;
  fresh.tierCap = keptTierCap(s, depth);
  fresh.pendingOffline = s.pendingOffline;
  Object.assign(s, fresh);
  return true;
}
