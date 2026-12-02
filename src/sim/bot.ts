// Balance bot (SPEC_PHASE2 M10): plays the whole game on the headless sim, tick by tick, with a simple
// strategy, and logs every new kind of purchase or choice. Pure simulation: never import Phaser here.
import type { Settings } from './settings';
import type { CardId, SimState } from './sim';
import {
  createState, tick, placePad, placeCompactor, setCompactorTier, removeCompactor, compactorTiers, minerTier,
  minerRateRaw, minerRateCap, TIER_NAMES, beltSpeed, minerRate, padHoldTicks, diamondsPerSecond, minersBlocked,
} from './sim';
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
}

export const BOT_DEFAULTS: BotOptions = {
  seed: 1,
  sessionsPerDay: 2,
  offlineShare: 0.7,
  decisionSeconds: 10,
  maxDays: 40,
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
}

const DAY = 86400;

/** Pads go on the slots nearest the Vault; Compactors sit just above them. */
const PAD_SLOTS = [22, 21, 20, 19, 18, 17];
const COMPACTOR_SLOTS = [16, 14];

/** Card picks, best first. */
const CARD_PRIORITY: CardId[] = [
  'minerRate', 'beltLevel', 'padHold', 'vault', 'freeMiner', 'ironValue', 'popSkip', 'compactorNeed', 'offlineCap', 'freePad',
];

/** Upgrades the bot considers, with a weight on their price (lower = bought sooner). */
const WANT: { id: UpgradeId; weight: number }[] = [
  { id: 'tierUnlock', weight: 0.5 },
  { id: 'miners', weight: 1 },
  { id: 'pads', weight: 1 },
  { id: 'beltSpeed', weight: 1 },
  { id: 'minerSpeed', weight: 1 },
  { id: 'padHold', weight: 1 },
  { id: 'deepDrill', weight: 1 },
  { id: 'compactors', weight: 1 },
];

function useful(s: SimState, id: UpgradeId): boolean {
  if (isMaxed(s, id)) return false;
  switch (id) {
    // More miners always help: they share the supply cap, so each drops less often and blocks less.
    case 'miners': return true;
    case 'pads': return s.pads.length < PAD_SLOTS.length;
    case 'deepDrill': return minerRateRaw(s) < minerRateCap(s) - 1e-9;
    case 'compactors': return compactorTiers(s).includes(minerTier(s));
    default: return true;
  }
}

export function runBot(settings: Settings, options: Partial<BotOptions> = {}): BotResult {
  const o = { ...BOT_DEFAULTS, ...options };
  const s = createState(settings, o.seed);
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
    s.pads.forEach((p, i) => {
      if (p.slot !== null) return;
      const free = PAD_SLOTS.find((slot) => !s.pads.some((q) => q.slot === slot));
      if (free !== undefined) placePad(s, i, free);
    });
    const tier = minerTier(s);
    const ok = compactorTiers(s).includes(tier);
    s.compactors.forEach((c, i) => {
      if (!ok) {
        if (c.slot !== null) removeCompactor(s, i);
        return;
      }
      if (c.tier !== tier) setCompactorTier(s, i, tier);
      if (c.slot === null) placeCompactor(s, i, COMPACTOR_SLOTS[i]);
    });
  };

  const decide = () => {
    for (let offer = currentOffer(s); offer; offer = currentOffer(s)) {
      const best = [...offer].sort((a, b) => CARD_PRIORITY.indexOf(a) - CARD_PRIORITY.indexOf(b))[0];
      pickCard(s, offer.indexOf(best));
      note(`card:${best}`);
    }
    if (canSmelt(s)) {
      smeltDown(s);
      note(`smelt:${s.smelts}`);
      log.push(`day ${(t / DAY).toFixed(2)}: Smelt Down ${s.smelts} (Depth ${s.depth}, Cores ${s.cores}), diamonds ${Math.floor(s.diamondsSold)}`);
    }
    if (blueprintMissing(s).length > 0 && restoreBlueprint(s).length > 0) note('blueprint');
    // Buy the cheapest useful upgrade (weighted) while it is affordable.
    for (let guard = 0; guard < 1000; guard++) {
      let pick: UpgradeId | null = null;
      let best = Infinity;
      for (const w of WANT) {
        if (!useful(s, w.id)) continue;
        const c = costAt(s, w.id, level(s, w.id)) * w.weight;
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
  };

  const sessionLen = (DAY * (1 - o.offlineShare)) / o.sessionsPerDay;
  const awayLen = (DAY * o.offlineShare) / o.sessionsPerDay;
  const goal = settings.goalDiamonds;
  let nextDayLog = DAY;

  while (s.diamondsSold < goal && t < o.maxDays * DAY) {
    const sessionEnd = t + sessionLen;
    while (t < sessionEnd && s.diamondsSold < goal) {
      decide();
      const before = s.time;
      play(o.decisionSeconds);
      t += s.time - before;
      if (t >= nextDayLog) {
        log.push(`day ${(t / DAY).toFixed(0)}: diamonds ${Math.floor(s.diamondsSold)}, Depth ${s.depth}, Factory Lv ${s.factoryLevelKept + s.cardsPicked.length}` +
          ` | belt ${beltSpeed(s).toFixed(1)} rate ${minerRate(s).toFixed(2)} miners ${s.miners.length} hold ${padHoldTicks(s)}` +
          ` pads ${s.pads.map((p) => p.slot).join(',')} comp ${s.compactors.map((c) => `${c.slot}:${c.tier}`).join(',')}` +
          ` d/s ${diamondsPerSecond(s).toFixed(2)} blocked ${(minersBlocked(s) * 100).toFixed(0)}% cards ${s.cardsPicked.join(',')}`);
        nextDayLog += DAY;
      }
    }
    if (s.diamondsSold >= goal) break;
    goOffline(s, awayLen);
    collectOffline(s);
    t += awayLen;
  }

  return { reached: s.diamondsSold >= goal, days: t / DAY, events, log, state: s };
}
