// Balance bot (SPEC_PHASE2 M10): plays the whole game on the headless sim, tick by tick, with a simple
// strategy, and logs every new kind of purchase or choice. Pure simulation: never import Phaser here.
import type { Settings } from './settings';
import type { CardId, CharmId, SimState, Tier, VeinId } from './sim';
import {
  createState, tick, placeSmelter, placeCompactor, setCompactorTier, removeCompactor, compactorTiers, minerTier,
  minerRateRaw, minerRateCap, TIER_NAMES, beltSpeed, minerRate, smeltSeconds, diamondsPerSecond, minersBlocked,
  removeSmelter, isRock, addMiner, beltCap, newSmelter, compactorOutput, setCharm, rerollOrder, orderStale,
  setSmelterTier, supplyCap, smelterInputRate, smeltersMax,
} from './sim';
import { SealUpgradeId, buySeal, sealCost, sealMaxed } from './seals';
import { pickVein, veinRocks } from './veins';
import { UpgradeId, buy, costAt, isMaxed, level } from './shop';
import { currentOffer, pickCard } from './cards';
import { canSmelt, smeltDown, blueprintMissing, restoreBlueprint } from './smelt';
import { goOffline, collectOffline } from './offline';

export interface BotOptions {
  seed: number;
  /** Each simulated day: `sessions` play sessions, with `offlineShare` of the day spent away. */
  sessionsPerDay: number;
  offlineShare: number;
  /** Game seconds between decisions while playing. */
  decisionSeconds: number;
  /** Give up after this many days. */
  maxDays: number;
  /** M16: play with orders (they fill on their own; the bot rerolls stale ones and spends Seals). */
  orders: boolean;
}

export const BOT_DEFAULTS: BotOptions = {
  seed: 1,
  sessionsPerDay: 2,
  offlineShare: 0.7,
  decisionSeconds: 10,
  maxDays: 40,
  orders: true,
};

/** A purchase or choice the bot made for the first time. `t` is seconds since the start (play and away). */
export interface BotEvent {
  t: number;
  kind: string;
}

export interface BotResult {
  reached: boolean;
  /** Days (play + away) until diamonds sold reached the goal, or maxDays. */
  days: number;
  events: BotEvent[];
  /** One line per Smelt Down and per day, for reading a run. */
  log: string[];
  state: SimState;
  /** Coins earned in total (every run, offline pay included). */
  coinsEarned: number;
}

const DAY = 86400;

/** Smelters the bot places (M17): a run of up to this many nearest the Vault, as many as it may own. */
const BOT_SMELTERS = 8;

/** Smelters the bot wants now: BOT_SMELTERS, or fewer when it may not own that many. */
function botSmelterCount(s: SimState): number {
  return Math.min(BOT_SMELTERS, smeltersMax(s));
}

/** Machine slots without a rock, nearest the Vault first. */
function openSlots(s: SimState): number[] {
  const out: number[] = [];
  for (let i = s.settings.slotCount - 2; i >= 0; i--) if (!isRock(s, i)) out.push(i);
  return out;
}

/** Benchmark for layouts: a mid-game belt (6 miners, speed, smelter speed) run for warm-up + measure game seconds. */
const BENCH = { beltSpeed: 10, smeltSpeed: 8, warmSeconds: 60, measureSeconds: 120 };
const layoutCache = new Map<string, number[]>();

/**
 * Recipes for `n` smelters in a chain (M17), top of the belt first: the Depth ore at the top, each tier below it
 * smelting what the one above makes, up to the tier below the cap. Each tier gets one smelter first (from the ore
 * up, so a short chain still starts at the ore); the rest go where the input per smelter is highest: tier k gets
 * about supply / 3^k items per second, and one smelter takes smelterInputRate.
 */
export function botRecipes(s: SimState, n: number): Tier[] {
  const lo = minerTier(s);
  const hi = s.tierCap - 1;
  if (hi < lo || n <= 0) return [];
  const batch = s.settings.smelter.batch;
  const per = smelterInputRate(s);
  const need = (t: Tier) => supplyCap(s) / Math.pow(batch, t - lo) / per;
  const count = new Map<Tier, number>();
  let left = n;
  for (let t = lo; t <= hi && left > 0; t++, left--) count.set(t, 1);
  while (left-- > 0) {
    let best = lo;
    for (let t = lo; t <= hi; t++) if (count.has(t) && need(t) / count.get(t)! > need(best) / count.get(best)!) best = t;
    count.set(best, count.get(best)! + 1);
  }
  const out: Tier[] = [];
  for (let t = lo; t <= hi; t++) for (let k = 0; k < (count.get(t) ?? 0); k++) out.push(t);
  return out;
}

/** Coins earned in the benchmark with smelters on `layout` (top slot first), on this run's rocks and Depth. */
export function layoutScore(s: SimState, layout: number[]): number {
  // M16: no orders in the benchmark: they pay in bursts, which would make a short measure noisy.
  const b = createState({ ...s.settings, orders: { ...s.settings.orders, enabled: false } }, 1);
  b.rocks = [...s.rocks];
  b.depth = s.depth;
  // Up to diamond: the economy the layout serves. Prism and Starstone (M14) only add coins on top.
  b.tierCap = s.settings.diamondTier;
  while (b.miners.length < s.settings.minerCountMax) addMiner(b);
  while (beltSpeed(b) < BENCH.beltSpeed && beltSpeed(b) < beltCap(b)) b.levels.beltSpeed++;
  b.levels.minerSpeed = 40; // supply-capped: miners drop as fast as the belt allows
  b.levels.smeltSpeed = BENCH.smeltSpeed;
  const recipes = botRecipes(b, layout.length);
  b.smelters = layout.map((_, i) => newSmelter(b, recipes[i]));
  layout.forEach((slot, i) => placeSmelter(b, i, slot));
  const warm = b.time + BENCH.warmSeconds;
  while (b.time < warm) tick(b);
  const coins = b.lifetimeCoins;
  const end = b.time + BENCH.measureSeconds;
  while (b.time < end) tick(b);
  return b.lifetimeCoins - coins;
}

/**
 * The bot's best smelter layout (M13, M17): of the runs of n free slots (rocks skipped) from the Vault upward,
 * the one that earns most in the benchmark, top slot first. Cached per rock layout, Depth and n.
 */
export function botSmelterLayout(s: SimState, n = botSmelterCount(s)): number[] {
  const key = `${s.rocks.join(',')}|${s.depth}|${n}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const open = openSlots(s);
  let best = open.slice(0, n).reverse();
  let bestScore = -Infinity;
  for (let k = 0; k + n <= open.length && k <= n; k++) {
    const layout = open.slice(k, k + n).reverse();
    const score = layoutScore(s, layout);
    if (score > bestScore * 1.001) { best = layout; bestScore = score; }
  }
  layoutCache.set(key, best);
  return best;
}

/** Compactor slots: the next free slots above the smelters, one slot apart. */
function compactorSlots(s: SimState): number[] {
  const layout = botSmelterLayout(s);
  const top = Math.min(...layout);
  const out: number[] = [];
  for (const i of openSlots(s)) {
    // Above the smelters only: a Compactor below them (a free slot the layout skipped) sends its output straight
    // to the Vault, unsmelted.
    if (i >= top || (out.length > 0 && out[out.length - 1] - i < 2)) continue;
    out.push(i);
    if (out.length === 2) break;
  }
  return out;
}

/** Rocks in the bottom smelter area (rocks.bottomFrom..bottomTo) a vein would bring. */
function bottomRocks(s: SimState, id: VeinId): number {
  const r = s.settings.rocks;
  return veinRocks(s, id).filter((i) => i >= r.bottomFrom && i <= r.bottomTo).length;
}

/** Vein pick: Rich when its rocks leave the smelter area nearly open, otherwise Wide. */
function chooseVein(s: SimState): VeinId {
  return bottomRocks(s, 'rich') <= 2 ? 'rich' : 'wide';
}

/** Card picks, best first. */
const CARD_PRIORITY: CardId[] = [
  'minerRate', 'beltLevel', 'smeltSpeed', 'vault', 'freeMiner', 'ironValue', 'offlineCap', 'freeSmelter',
];

/**
 * Charms (M15) the bot puts in its slots as they open. Only Hot Smelt (Pad Pops before M17): with pads, the other
 * charms shifted the bot's timing enough to stall its first Smelt Down in some seeds, so it kept to the one charm
 * that pays steadily. Not re-measured with smelters.
 */
const CHARM_PRIORITY: CharmId[] = ['hotSmelt'];

/**
 * Seal upgrades (M16) the bot buys, cheapest first. More order slots and miner rate pay most; the Foreman then
 * rerolls stale orders for it. Smelter max is bought last: the bot places BOT_SMELTERS smelters, the same as smelter.max.
 */
const BOT_REROLL_WAIT = 5;

const SEAL_WANT: SealUpgradeId[] = ['orderSlot', 'minerRate', 'smeltSpeed', 'smelterMax'];

/**
 * Upgrades the bot considers, with a weight on their price (lower = bought sooner). Tier unlocks up to diamond
 * open new merges and are bought early; Prism and Starstone (M14) only add value to diamonds, so they weigh 1.
 */
const WANT: { id: UpgradeId; weight: number }[] = [
  { id: 'tierUnlock', weight: 0.5 },
  { id: 'miners', weight: 1 },
  { id: 'smelters', weight: 1 },
  { id: 'beltSpeed', weight: 1 },
  { id: 'minerSpeed', weight: 1 },
  { id: 'smeltSpeed', weight: 1 },
  { id: 'deepDrill', weight: 1 },
  { id: 'compactors', weight: 1 },
];

/** The bot's Compactors run at this Depth and emit diamonds or better. */
function compactorsMakeDiamonds(s: SimState): boolean {
  const tier = minerTier(s);
  return compactorTiers(s).includes(tier) && compactorOutput(s, tier) >= s.settings.diamondTier;
}

/**
 * The bot runs Compactors from Depth 1 on. At Depth 0 they would absorb the iron its smelter chain needs (with pads, two
 * iron Compactors took seed 1's diamonds/s from 0.055 to 0).
 */
function useCompactors(s: SimState): boolean {
  return s.depth > 0 && compactorTiers(s).includes(minerTier(s));
}

function useful(s: SimState, id: UpgradeId): boolean {
  if (isMaxed(s, id)) return false;
  switch (id) {
    // More miners always help: they share the supply cap, so each drops less often and blocks less.
    case 'miners': return true;
    case 'smelters': return s.smelters.length < botSmelterCount(s);
    case 'deepDrill': return minerRateRaw(s) < minerRateCap(s) - 1e-9;
    case 'compactors': return useCompactors(s);
    // Prism and Starstone (M14): skipped while the bot's Compactors make diamonds (with pads, the unlock made
    // diamonds queue mid-belt and halved diamonds/s at Depth 2). Kept with smelters; the bot still hits its window.
    case 'tierUnlock': return s.tierCap < s.settings.diamondTier || !compactorsMakeDiamonds(s);
    default: return true;
  }
}

export function runBot(settings: Settings, options: Partial<BotOptions> = {}): BotResult {
  const o = { ...BOT_DEFAULTS, ...options };
  const st = o.orders ? settings : { ...settings, orders: { ...settings.orders, enabled: false } };
  const s = createState(st, o.seed);
  let coinsEarned = 0;
  const events: BotEvent[] = [];
  const seen = new Set<string>();
  const log: string[] = [];
  let t = 0;

  const note = (kind: string) => {
    if (seen.has(kind)) return;
    seen.add(kind);
    events.push({ t, kind });
  };

  const placeMachines = () => {
    // The chain for the smelters owned now, on the top slots of the best layout's run nearest the Vault.
    const full = botSmelterLayout(s);
    const layout = full.slice(full.length - Math.min(s.smelters.length, full.length));
    const recipes = botRecipes(s, layout.length);
    // A smelter off the layout (restored from a blueprint onto another run's slot) goes back to the tray.
    s.smelters.forEach((m, i) => {
      if (m.slot !== null && !layout.includes(m.slot)) removeSmelter(s, i);
    });
    s.smelters.forEach((m, i) => {
      if (m.slot !== null) return;
      const free = layout.find((slot) => !s.smelters.some((q) => q.slot === slot));
      if (free !== undefined) placeSmelter(s, i, free);
    });
    s.smelters.forEach((m, i) => {
      const k = m.slot === null ? -1 : layout.indexOf(m.slot);
      if (k >= 0 && recipes[k] !== undefined && m.tier !== recipes[k]) setSmelterTier(s, i, recipes[k]);
    });
    const compSlots = compactorSlots(s);
    const tier = minerTier(s);
    const ok = useCompactors(s);
    s.compactors.forEach((c, i) => {
      if (!ok) {
        if (c.slot !== null) removeCompactor(s, i);
        return;
      }
      if (c.tier !== tier) setCompactorTier(s, i, tier);
      if (c.slot === null && compSlots[i] !== undefined) placeCompactor(s, i, compSlots[i]);
    });
  };

  const decide = () => {
    // Charms (M15) swap only on a card overlay: fill the open slots in priority order, before the pick.
    if (currentOffer(s)) {
      for (let k = 0; k < s.charmSlotsOpen; k++) {
        if (s.charms[k] !== null) continue;
        const want = CHARM_PRIORITY.find((c) => !s.charms.includes(c));
        if (want && setCharm(s, k, want)) note(`charm:${want}`);
      }
    }
    for (let offer = currentOffer(s); offer; offer = currentOffer(s)) {
      const best = [...offer].sort((a, b) => CARD_PRIORITY.indexOf(a) - CARD_PRIORITY.indexOf(b))[0];
      pickCard(s, offer.indexOf(best));
      note(`card:${best}`);
    }
    if (canSmelt(s)) {
      coinsEarned += s.lifetimeCoins;
      smeltDown(s);
      note(`smelt:${s.smelts}`);
      const vein = chooseVein(s);
      const free = pickVein(s, vein) ?? [];
      note(`vein:${vein}`);
      for (const c of free) note(`card:${c}`);
      log.push(`day ${(t / DAY).toFixed(2)}: Smelt Down ${s.smelts} (Depth ${s.depth}, Cores ${s.cores}), diamonds ${Math.floor(s.diamondsSold)}` +
        `, vein ${vein} rocks ${s.rocks.join(',')}`);
    }
    // Orders (M16): spend Seals, cheapest wanted upgrade first. The bot rerolls a stale order only once it has
    // waited BOT_REROLL_WAIT × staleSeconds (a reroll costs 5% of coins), and leaves the Foreman's switch off.
    for (let guard = 0; guard < 100; guard++) {
      const want = SEAL_WANT.filter((id) => !sealMaxed(s, id)).sort((a, b) => sealCost(s, a) - sealCost(s, b))[0];
      if (!want || !buySeal(s, want)) break;
      note(`seal:${want}`);
    }
    const wait = BOT_REROLL_WAIT * s.settings.orders.staleSeconds;
    s.orders.forEach((ord, i) => {
      if (orderStale(s, i) && s.time - ord.lastFillAt >= wait && rerollOrder(s, i)) note('reroll');
    });
    if (blueprintMissing(s).length > 0 && restoreBlueprint(s).length > 0) note('blueprint');
    // Buy the cheapest useful upgrade (weighted) while it is affordable.
    for (let guard = 0; guard < 1000; guard++) {
      let pick: UpgradeId | null = null;
      let best = Infinity;
      for (const w of WANT) {
        if (!useful(s, w.id)) continue;
        const weight = w.id === 'tierUnlock' && s.tierCap >= s.settings.diamondTier ? 1 : w.weight;
        const c = costAt(s, w.id, level(s, w.id)) * weight;
        if (c < best) { best = c; pick = w.id; }
      }
      if (!pick || costAt(s, pick, level(s, pick)) > s.coins) break;
      const tierBefore = s.tierCap;
      if (buy(s, pick, 1) === 0) break;
      note(pick === 'tierUnlock' ? `unlock:${TIER_NAMES[tierBefore + 1]}` : `buy:${pick}`);
    }
    placeMachines();
  };

  const play = (seconds: number) => {
    const end = s.time + seconds;
    while (s.time < end) tick(s);
    // First item made of each tier above diamond (M14): a merge of the tier below.
    for (let tier = settings.diamondTier + 1; tier < settings.tierValues.length; tier++) {
      if (s.tierMerges[tier - 1] > 0) note(`made:${TIER_NAMES[tier]}`);
    }
  };

  const sessionLen = (DAY * (1 - o.offlineShare)) / o.sessionsPerDay;
  const awayLen = (DAY * o.offlineShare) / o.sessionsPerDay;
  const goal = settings.goalDiamonds;
  let nextDayLog = DAY;

  while (s.diamondsSold < goal && t < o.maxDays * DAY) {
    const sessionEnd = t + sessionLen;
    while (t < sessionEnd && t < o.maxDays * DAY && s.diamondsSold < goal) {
      decide();
      const before = s.time;
      play(o.decisionSeconds);
      t += s.time - before;
      if (t >= nextDayLog) {
        log.push(`day ${(t / DAY).toFixed(0)}: diamonds ${Math.floor(s.diamondsSold)}, Depth ${s.depth}, Factory Lv ${s.factoryLevelKept + s.cardsPicked.length}` +
          ` | belt ${beltSpeed(s).toFixed(1)} rate ${minerRate(s).toFixed(2)} miners ${s.miners.length} smelt ${smeltSeconds(s).toFixed(2)}s` +
          ` smelters ${s.smelters.map((m) => `${m.slot}:${m.tier}`).join(',')} comp ${s.compactors.map((c) => `${c.slot}:${c.tier}`).join(',')}` +
          ` d/s ${diamondsPerSecond(s).toFixed(2)} blocked ${(minersBlocked(s) * 100).toFixed(0)}% cards ${s.cardsPicked.join(',')}`);
        nextDayLog += DAY;
      }
    }
    if (s.diamondsSold >= goal) break;
    goOffline(s, awayLen);
    collectOffline(s);
    t += awayLen;
  }

  coinsEarned += s.lifetimeCoins;
  return { reached: s.diamondsSold >= goal, days: t / DAY, events, log, state: s, coinsEarned };
}
