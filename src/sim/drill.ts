// The Great Drill (SPEC_DRILL.md D1). Pure simulation: never import Phaser here.
//
// The Drill sits in a bay at the foot of the belt, where the Vault was. An item leaving slot 23 reaches it and, in
// order: goes into the part hopper (if a part is being built and wants that tier), or is eaten (if the bit and
// thrusters eat that tier and the burn timer is ready), or sells for coins as the Vault did.
import type { SimState, Tier } from './sim';
import { isGem } from './sim';

export const PART_IDS = ['spiral', 'crusher', 'ember', 'scoop', 'piledriver', 'twin'] as const;
export type PartId = (typeof PART_IDS)[number];
export type PartSlot = 'bit' | 'thrusters' | 'booster' | 'intake';
export const PART_SLOTS: PartSlot[] = ['bit', 'thrusters', 'booster', 'intake'];

export interface DrillState {
  /** D2: the geode being dug (index into drill.geodes). A Breakthrough moves to the next one. */
  geode: number;
  /** D2: metres dug in the geodes already broken through (the geode floors added up). */
  pastDepth: number;
  /** Metres dug in this geode. Only gems the Drill eats add to it. */
  depth: number;
  /** Layers broken (0..layers.length). layers.length means the geode floor is reached. */
  layer: number;
  /** Parts built, in build order. The Spiral Bit is built from the start. */
  built: PartId[];
  /** Equipped parts: a bit always, thrusters or none. */
  bit: PartId;
  thrusters: PartId | null;
  /** D2: the booster (a slot the Frame gains at the first Breakthrough), or none. */
  booster: PartId | null;
  /** D3: the intake (the Twin Intake lets the two lanes beside the main one feed the Drill), or none. */
  intake: PartId | null;
  /** The part being built, or null. Cancelling keeps its hopper count. */
  building: PartId | null;
  /** Gems delivered toward each part (kept when a build is cancelled). */
  hopper: Record<PartId, number>;
  /**
   * Game seconds until the Drill can eat again (ready at 0 or below). Eating adds 1 / burn rate; idle time counts
   * down to at most one tick below 0, so the average never runs over the burn rate.
   */
  burnTimer: number;
  /** D3: the Twin Intake's own burn timer, for gems from the side lanes. */
  burnTimer2: number;
}

/** Drill readouts (not saved, apart from the metres history that offline digging uses). */
export interface DrillStats {
  /** Per game second over drill.statsSeconds: [ticks the timer was ready with nothing edible, ticks]. */
  starved: [number, number][];
  starvedBucket: number;
  tickBucket: number;
  /** Per game second over drill.statsSeconds: [edible gems sold because the timer wasn't ready, edible gems]. */
  maxed: [number, number][];
  maxedBucket: number;
  edibleBucket: number;
  /** Gems eaten per game second over drill.statsSeconds. */
  eaten: number[];
  eatenBucket: number;
  /** Metres per game second, newest last: drill.statsSeconds for the readout, offline.averageSeconds kept. */
  metresHistory: number[];
  metresBucket: number;
}

/** What the Drill did this tick, for drawing and sound only. */
export type DrillEvent =
  | { kind: 'eat'; tier: Tier; metres: number }
  | { kind: 'hopper'; tier: Tier; part: PartId }
  | { kind: 'break'; layer: number }
  | { kind: 'built'; part: PartId };

export function emptyHopper(): Record<PartId, number> {
  return Object.fromEntries(PART_IDS.map((id) => [id, 0])) as Record<PartId, number>;
}

export function createDrill(): DrillState {
  return {
    geode: 0,
    pastDepth: 0,
    depth: 0,
    layer: 0,
    built: ['spiral'],
    bit: 'spiral',
    thrusters: null,
    booster: null,
    intake: null,
    building: null,
    hopper: emptyHopper(),
    burnTimer: 0,
    burnTimer2: 0,
  };
}

export function createDrillStats(): DrillStats {
  return {
    starved: [], starvedBucket: 0, tickBucket: 0,
    maxed: [], maxedBucket: 0, edibleBucket: 0,
    eaten: [], eatenBucket: 0,
    metresHistory: [], metresBucket: 0,
  };
}

export const partSpec = (s: SimState, id: PartId) => s.settings.drill.parts[id];
export const partSlot = (s: SimState, id: PartId) => partSpec(s, id).slot as PartSlot;

/** D3: true when an equipped part (the Twin Intake) lets the lanes beside the main one feed the Drill. */
export const sideIntakeOn = (s: SimState) => equipped(s).some((id) => partSpec(s, id).sideIntake > 0);

/** The test panel can switch the Drill off: then everything sells, as the Vault did. */
export const drillOn = (s: SimState) => s.settings.drill.enabled;

/** D2: the geode being dug, and its layers. Past the last geode in settings, the last one's settings apply. */
export function currentGeode(s: SimState) {
  const g = s.settings.drill.geodes;
  return g[Math.min(s.drill.geode, g.length - 1)];
}
export const geodeLayers = (s: SimState) => currentGeode(s).layers;

/** True once the geode's last layer is broken: the Drill stops eating until the Breakthrough. */
export const geodeFloor = (s: SimState) => s.drill.layer >= geodeLayers(s).length;

/** Total metres dug across every geode (top bar, welcome-back). */
export const totalDepth = (s: SimState) => s.drill.pastDepth + s.drill.depth;

/** D2: the Frame grows one size per Breakthrough; it opens the booster slot from drill.boosterFromGeode. */
export const frameLevel = (s: SimState) => s.drill.geode;
export const slotOpen = (s: SimState, slot: PartSlot) => slot !== 'booster' || s.drill.geode >= s.settings.drill.boosterFromGeode;

/** The layer being dug (the last one once the floor is reached). */
export function currentLayer(s: SimState) {
  const layers = geodeLayers(s);
  return layers[Math.min(s.drill.layer, layers.length - 1)];
}

/** Depth where the current layer starts and ends. */
export function layerStart(s: SimState): number {
  const layers = geodeLayers(s);
  const i = Math.min(s.drill.layer, layers.length - 1);
  return i > 0 ? layers[i - 1].end : 0;
}
export const layerFloor = (s: SimState) => currentLayer(s).end;

/** Progress through the current layer, 0..1. */
export function layerProgress(s: SimState): number {
  const a = layerStart(s);
  const b = layerFloor(s);
  return b > a ? Math.min(1, Math.max(0, (s.drill.depth - a) / (b - a))) : 1;
}

/** Equipped parts: the bit, then the thrusters and the booster if any. */
export function equipped(s: SimState): PartId[] {
  const d = s.drill;
  return [d.bit, d.thrusters, d.booster, d.intake].filter((id): id is PartId => id !== null);
}

/** Tiers below the parts' minimum that a part (the Scrap Scoop) still lets the Drill eat. */
function reach(s: SimState): number {
  let r = 0;
  for (const id of equipped(s)) r = Math.max(r, partSpec(s, id).reach);
  return r;
}

/** Gems per second the Drill can eat: drill.burnRate, or the equipped thrusters' rate. */
export function burnRate(s: SimState): number {
  let r = s.settings.drill.burnRate;
  for (const id of equipped(s)) if (partSpec(s, id).burnRate > 0) r = partSpec(s, id).burnRate;
  return r;
}

/** Lowest tier the Drill eats: the highest minTier among the equipped parts. */
export function minEdibleTier(s: SimState): Tier {
  let t = 0;
  for (const id of equipped(s)) t = Math.max(t, partSpec(s, id).minTier);
  return t;
}

/** True when the equipped bit and thrusters eat this tier (whatever the burn timer says). */
export function canEat(s: SimState, tier: Tier): boolean {
  return isGem(tier) && tier >= edibleFrom(s);
}

/** Lowest tier the Drill eats at all, a booster's reach included (for the readout). */
export const edibleFrom = (s: SimState): Tier => Math.max(0, minEdibleTier(s) - reach(s));

/** Metres-per-gem multiplier of the equipped parts in the current layer's hardness (soft or hard). */
export function hardnessMultiplier(s: SimState): number {
  const hard = currentLayer(s).hard;
  let k = 1;
  for (const id of equipped(s)) k *= hard ? partSpec(s, id).hard : partSpec(s, id).soft;
  return k;
}

/** Metres a gem of `tier` digs now: drill.metresPerTier[tier] × the parts' multiplier. */
export function metresFor(s: SimState, tier: Tier): number {
  const m = s.settings.drill.metresPerTier;
  let k = hardnessMultiplier(s);
  // A gem the Drill eats only through a part's reach (the Scrap Scoop) digs at that part's reachMul.
  if (tier < minEdibleTier(s)) for (const id of equipped(s)) if (partSpec(s, id).reach > 0) k *= partSpec(s, id).reachMul;
  return m[Math.min(tier, m.length - 1)] * k;
}

function push(s: SimState, e: DrillEvent): void {
  if (s.drillEvents.length < s.settings.maxPopEvents) s.drillEvents.push(e);
}

/** Breaks every layer the depth has reached. At the geode floor the depth stops at the last layer's end. */
function checkBreak(s: SimState): void {
  const layers = geodeLayers(s);
  while (s.drill.layer < layers.length && s.drill.depth >= layers[s.drill.layer].end) {
    s.drill.layer++;
    push(s, { kind: 'break', layer: s.drill.layer });
  }
  if (geodeFloor(s)) s.drill.depth = Math.min(s.drill.depth, layers[layers.length - 1].end);
}

/**
 * An item left slot 23 and reached the Drill. Returns 'hopper' or 'eat' when the Drill took it, or null when it
 * should sell (the caller sells it, exactly as the Vault did).
 */
export function drillTake(s: SimState, tier: Tier, intake: 0 | 1 = 0): 'hopper' | 'eat' | null {
  if (!drillOn(s)) return null;
  const d = s.drill;
  // 1. Part hopper.
  if (d.building) {
    const p = partSpec(s, d.building);
    if (tier === p.costTier && d.hopper[d.building] < p.cost) {
      const id = d.building;
      d.hopper[id]++;
      push(s, { kind: 'hopper', tier, part: id });
      if (d.hopper[id] >= p.cost) completePart(s, id);
      return 'hopper';
    }
  }
  // 2. Eat.
  if (geodeFloor(s) || !canEat(s, tier)) return null;
  const st = s.drillStats;
  st.edibleBucket++;
  // D3: the main lane uses the burn timer; the side lanes (Twin Intake) use a second one of their own.
  const timer = intake === 0 ? 'burnTimer' : 'burnTimer2';
  if (d[timer] > 0) {
    st.maxedBucket++;
    return null;
  }
  const m = metresFor(s, tier);
  d.depth += m;
  d[timer] += 1 / burnRate(s);
  st.metresBucket += m;
  st.eatenBucket++;
  push(s, { kind: 'eat', tier, metres: m });
  checkBreak(s);
  return 'eat';
}

/** End of each tick: the starved count, then the burn timer runs down by one tick of game time. */
export function drillTick(s: SimState, dt: number): void {
  if (!drillOn(s) || geodeFloor(s)) return;
  const st = s.drillStats;
  st.tickBucket++;
  if (s.drill.burnTimer <= 0) st.starvedBucket++;
  s.drill.burnTimer = Math.max(s.drill.burnTimer - dt, -dt);
  s.drill.burnTimer2 = Math.max(s.drill.burnTimer2 - dt, -dt);
}

/** Each whole game second: rolls the buckets into the readout windows and the offline metres history. */
export function drillSecond(s: SimState): void {
  const st = s.drillStats;
  const win = s.settings.drill.statsSeconds;
  const keep = (h: unknown[], n: number) => { while (h.length > n) h.shift(); };
  st.starved.push([st.starvedBucket, st.tickBucket]);
  keep(st.starved, win);
  st.maxed.push([st.maxedBucket, st.edibleBucket]);
  keep(st.maxed, win);
  st.eaten.push(st.eatenBucket);
  keep(st.eaten, win);
  st.metresHistory.push(st.metresBucket);
  keep(st.metresHistory, Math.max(win, s.settings.offline.averageSeconds));
  st.starvedBucket = st.tickBucket = st.maxedBucket = st.edibleBucket = st.eatenBucket = 0;
  st.metresBucket = 0;
}

const ratio = (h: [number, number][]) => {
  let a = 0;
  let b = 0;
  for (const [x, y] of h) { a += x; b += y; }
  return b > 0 ? a / b : 0;
};
const mean = (h: number[]) => (h.length > 0 ? h.reduce((a, b) => a + b, 0) / h.length : 0);

/** Share of ticks (last statsSeconds) the burn timer was ready but nothing edible arrived. */
export const drillStarved = (s: SimState) => ratio(s.drillStats.starved);
/** Share of edible gems (last statsSeconds) that sold because the burn timer wasn't ready. */
export const drillMaxed = (s: SimState) => ratio(s.drillStats.maxed);
/** Gems eaten and metres dug per game second, last statsSeconds. */
export const gemsEatenPerSecond = (s: SimState) => mean(s.drillStats.eaten);
export const metresPerSecond = (s: SimState) => mean(s.drillStats.metresHistory.slice(-s.settings.drill.statsSeconds));
/** Metres per game second over the offline window (offline.averageSeconds). */
export const offlineMetresRate = (s: SimState) => mean(s.drillStats.metresHistory.slice(-s.settings.offline.averageSeconds));

/** Metres still to dig before the current layer's floor (0 at the geode floor). */
export function metresToFloor(s: SimState): number {
  return geodeFloor(s) ? 0 : Math.max(0, layerFloor(s) - s.drill.depth);
}

/** Offline digging: rate × the 60 s average metres/s × paid seconds, stopping at the current layer's floor. */
export function offlineMetres(s: SimState, paidSeconds: number): number {
  if (!drillOn(s)) return 0;
  return Math.min(s.settings.offline.rate * offlineMetresRate(s) * paidSeconds, metresToFloor(s));
}

/** Collect: adds offline metres, never past the current layer's floor (the layer breaks when the next gem is eaten). */
export function addOfflineMetres(s: SimState, metres: number): number {
  const add = Math.max(0, Math.min(metres, metresToFloor(s)));
  s.drill.depth += add;
  return add;
}

// ---- Parts ----

/** A part unlocks when its layer breaks in its geode (and stays unlocked in later geodes). */
export function partUnlocked(s: SimState, id: PartId): boolean {
  const p = partSpec(s, id);
  if (!slotOpen(s, partSlot(s, id))) return false;
  return s.drill.geode > p.unlockGeode || (s.drill.geode === p.unlockGeode && s.drill.layer >= p.unlockLayer);
}
export const partBuilt = (s: SimState, id: PartId) => s.drill.built.includes(id);
export const partEquipped = (s: SimState, id: PartId) => equipped(s).includes(id);

/** Parts that fit a slot, in settings order. */
export function partsFor(s: SimState, slot: PartSlot): PartId[] {
  return PART_IDS.filter((id) => partSlot(s, id) === slot);
}

/** Starts building an unlocked part. Only one builds at a time: starting another pauses the first (keeping its count). */
export function startBuild(s: SimState, id: PartId): boolean {
  if (!partUnlocked(s, id) || partBuilt(s, id)) return false;
  s.drill.building = id;
  if (s.drill.hopper[id] >= partSpec(s, id).cost) completePart(s, id);
  return true;
}

/** Stops the build. Its hopper count is kept for later. */
export function cancelBuild(s: SimState): void {
  s.drill.building = null;
}

/** Equips a built part in its slot. Free and instant. */
export function equipPart(s: SimState, id: PartId): boolean {
  if (!partBuilt(s, id)) return false;
  const slot = partSlot(s, id);
  if (slot === 'bit') s.drill.bit = id;
  else if (slot === 'thrusters') s.drill.thrusters = id;
  else if (slot === 'intake') s.drill.intake = id;
  else s.drill.booster = id;
  return true;
}

/** Takes the thrusters, the booster or the intake off (the bit always stays). */
export function unequip(s: SimState, slot: PartSlot): void {
  if (slot === 'thrusters') s.drill.thrusters = null;
  if (slot === 'booster') s.drill.booster = null;
  if (slot === 'intake') s.drill.intake = null;
}

function completePart(s: SimState, id: PartId): void {
  const d = s.drill;
  d.hopper[id] = partSpec(s, id).cost;
  if (!d.built.includes(id)) d.built.push(id);
  d.building = null;
  equipPart(s, id);
  push(s, { kind: 'built', part: id });
}

/** "Crusher Bit 12 / 30 Copper". */
export function buildText(s: SimState, id: PartId, tierNames: readonly string[]): string {
  const p = partSpec(s, id);
  return `${p.name} ${s.drill.hopper[id]} / ${p.cost} ${tierNames[p.costTier]}`;
}

export function copyDrill(d: DrillState): DrillState {
  return { ...d, built: [...d.built], hopper: { ...d.hopper } };
}
