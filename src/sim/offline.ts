// Offline earnings. Pure simulation: never import Phaser here.
import type { OfflineReward, SimState } from './sim';
import { beltSpeed, cardLevel, checkMilestones, tick } from './sim';
import { addOfflineMetres, metresToFloor, offlineMetres } from './drill';

const HOUR = 3600;

function average(h: number[]): number {
  if (h.length === 0) return 0;
  let sum = 0;
  for (const v of h) sum += v;
  return sum / h.length;
}

/** Average coins per game second over the last offline.averageSeconds (60 s). */
export const offlineCoinRate = (s: SimState) => average(s.offlineCoinHistory);
export const offlineDiamondRate = (s: SimState) => average(s.offlineDiamondHistory);

/** Factory Level = cards picked, in this run and every earlier one (kept through Smelt Down). */
export const factoryLevel = (s: SimState) => s.factoryLevelKept + s.cardsPicked.length;

/** Offline cap in hours: capHours + capHoursPerLevel × Factory Level + the offline cap cards, at most capHoursMax. */
export function offlineCapHours(s: SimState): number {
  const o = s.settings.offline;
  const card = s.settings.cards.offlineCap.bonus * cardLevel(s, 'offlineCap');
  return Math.min(o.capHours + o.capHoursPerLevel * factoryLevel(s) + card, o.capHoursMax);
}

export const offlineCapSeconds = (s: SimState) => offlineCapHours(s) * HOUR;

/**
 * What `awaySeconds` away pays: rate × 60 s average × min(away, cap), for coins and diamonds.
 * Null when away under minAwaySeconds, or the clock went backwards.
 */
export function offlineReward(s: SimState, awaySeconds: number): OfflineReward | null {
  const o = s.settings.offline;
  if (!Number.isFinite(awaySeconds) || awaySeconds < o.minAwaySeconds) return null;
  const paidSeconds = Math.min(awaySeconds, offlineCapSeconds(s));
  return {
    coins: o.rate * offlineCoinRate(s) * paidSeconds,
    diamonds: Math.floor(o.rate * offlineDiamondRate(s) * paidSeconds),
    metres: offlineMetres(s, paidSeconds),
    awaySeconds,
    paidSeconds,
  };
}

/** Applies a time away: queues the reward on the welcome-back pile (adding to one not yet collected). */
export function goOffline(s: SimState, awaySeconds: number): OfflineReward | null {
  const r = offlineReward(s, awaySeconds);
  if (!r) return null;
  const p = s.pendingOffline;
  s.pendingOffline = p
    ? {
        coins: p.coins + r.coins,
        diamonds: p.diamonds + r.diamonds,
        // Still stops at the layer's floor: the pile holds at most what is left to dig.
        metres: Math.min(p.metres + r.metres, metresToFloor(s)),
        awaySeconds: p.awaySeconds + r.awaySeconds,
        paidSeconds: p.paidSeconds + r.paidSeconds,
      }
    : r;
  return s.pendingOffline;
}

/**
 * A wall-clock gap while the game stayed open (the Mac slept, the window stalled).
 * Gaps of minAwaySeconds or more go to the welcome-back pile, as if the game had been closed.
 * Shorter gaps run as catch-up ticks (at most maxCatchUpTicks), so no time is dropped.
 */
export function resumeAfterGap(s: SimState, gapSeconds: number): 'offline' | 'ticks' | 'none' {
  const o = s.settings.offline;
  if (!Number.isFinite(gapSeconds) || gapSeconds <= 0) return 'none';
  if (gapSeconds >= o.minAwaySeconds) return goOffline(s, gapSeconds) ? 'offline' : 'none';
  s.acc += gapSeconds * beltSpeed(s) * s.gameSpeed;
  let n = 0;
  while (s.acc >= 1 && n < o.maxCatchUpTicks) {
    tick(s);
    s.acc -= 1;
    n++;
  }
  if (s.acc >= 1) s.acc %= 1;
  return 'ticks';
}

/**
 * Collect: adds the pile's coins (they count toward milestones) and diamonds. The diamonds count toward the
 * next Smelt Down, but never toward the 1M goal: only real diamonds sold on the belt count there.
 */
export function collectOffline(s: SimState): OfflineReward | null {
  const r = s.pendingOffline;
  if (!r) return null;
  s.coins += r.coins;
  s.lifetimeCoins += r.coins;
  s.diamondsSoldRun += r.diamonds;
  addOfflineMetres(s, r.metres);
  s.pendingOffline = null;
  checkMilestones(s); // cards earned while away queue behind the welcome-back screen
  return r;
}

/**
 * Return heap (M11): how many nuggets the welcome-back pile shows on the floor by the Vault.
 * Grows with hours away (nuggetsPerHour), at least minNuggets, at most maxNuggets.
 */
export function heapNuggets(s: SimState, awaySeconds: number): number {
  const h = s.settings.heap;
  if (!Number.isFinite(awaySeconds) || awaySeconds <= 0) return 0;
  return Math.max(h.minNuggets, Math.min(h.maxNuggets, Math.round((h.nuggetsPerHour * awaySeconds) / HOUR)));
}

/** "1h 05m", "3d 0h", "59s". */
export function formatDuration(seconds: number): string {
  const t = Math.floor(seconds);
  const d = Math.floor(t / 86400);
  const h = Math.floor((t % 86400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(t % 60).padStart(2, '0')}s`;
  return `${t}s`;
}
