// The Great Drill, D1 checks (SPEC_DRILL.md).
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { createState, tick, SimState, Tier } from '../src/sim/sim';
import { equipPart, metresFor, startBuild, partBuilt, burnRate, layerFloor } from '../src/sim/drill';
import { collectOffline, goOffline } from '../src/sim/offline';

const I = 0;
const C = 1;
const G = 2;

/** One item reaches the Drill on the next tick. Returns what happened to it. */
function deliver(s: SimState, tier: Tier): 'eat' | 'sell' | 'hopper' {
  const lane = s.lanes[0];
  lane.slots.fill(null);
  lane.miners = [];
  lane.slots[lane.slots.length - 1] = tier;
  const sold = s.itemsSold;
  const depth = s.drill.depth;
  const hopper = Object.values(s.drill.hopper).reduce((a, b) => a + b, 0);
  tick(s);
  if (s.itemsSold > sold) return 'sell';
  if (s.drill.depth > depth) return 'eat';
  expect(Object.values(s.drill.hopper).reduce((a, b) => a + b, 0)).toBe(hopper + 1);
  return 'hopper';
}

/** A Drill with every part built (as if bought), the burn timer ready. */
function fullDrill(): SimState {
  const s = createState(drillSettings(), 1);
  s.tierCap = 4;
  s.drill.built = ['spiral', 'crusher', 'ember'];
  return s;
}

describe('D1 the Drill', () => {
  it('eats only the tiers its bit and thrusters allow; everything else sells', () => {
    const s = fullDrill();
    const ready = () => { s.drill.burnTimer = 0; };
    // Spiral, no thrusters: any tier.
    for (const t of [I, C, G]) { ready(); expect(deliver(s, t)).toBe('eat'); }
    // Crusher: copper and up.
    equipPart(s, 'crusher');
    ready(); expect(deliver(s, I)).toBe('sell');
    ready(); expect(deliver(s, C)).toBe('eat');
    // Spiral + Ember: copper and up (iron sells).
    equipPart(s, 'spiral');
    equipPart(s, 'ember');
    ready(); expect(deliver(s, I)).toBe('sell');
    ready(); expect(deliver(s, G)).toBe('eat');
    // Edible, but the burn timer isn't ready: it sells.
    expect(deliver(s, G)).toBe('sell');
  });

  it('with no items reaching the Drill for 10 game minutes, depth does not change', () => {
    const s = createState(drillSettings(), 1);
    s.lanes[0].miners = [];
    s.drill.depth = 42;
    while (s.time < 600) tick(s);
    expect(s.drill.depth).toBe(42);
  });

  it('over 60 s with a full belt, it eats at most burnRate × 60 + 1 gems; the rest sell', () => {
    for (const thrusters of [false, true]) {
      const s = fullDrill();
      s.tierCap = C; // coppers can't merge, so every slot stays a copper
      if (thrusters) equipPart(s, 'ember');
      let eaten = 0;
      let arrived = 0;
      const sold = s.itemsSold;
      while (s.time < 60) {
        s.lanes[0].slots.fill(C);
        s.drillEvents.length = 0;
        tick(s);
        arrived++;
        eaten += s.drillEvents.filter((e) => e.kind === 'eat').length;
      }
      console.log(`burn ${burnRate(s)}/s: ate ${eaten} of ${arrived} in 60 s`);
      expect(eaten).toBeLessThanOrEqual(burnRate(s) * 60 + 1);
      expect(eaten).toBeGreaterThanOrEqual(burnRate(s) * 60 - 1);
      expect(s.itemsSold - sold).toBe(arrived - eaten);
    }
  });

  it('Crusher in a hard layer digs ×1.5 / ×0.4 = 3.75× the metres per gem of Spiral', () => {
    const s = fullDrill();
    s.drill.layer = 1; // Granite, hard
    s.drill.depth = 150;
    s.drill.burnTimer = 0;
    deliver(s, C);
    const spiral = s.drill.depth - 150;
    equipPart(s, 'crusher');
    s.drill.burnTimer = 0;
    const before = s.drill.depth;
    deliver(s, C);
    const crusher = s.drill.depth - before;
    expect(crusher / spiral).toBeCloseTo(3.75, 9);
    expect(metresFor(s, C)).toBeCloseTo(s.settings.drill.metresPerTier[C] * 1.5, 9);
  });

  it('building the Crusher takes exactly 30 copper from the hopper, then it can be equipped', () => {
    const s = createState(drillSettings(), 1);
    expect(startBuild(s, 'crusher')).toBe(false); // locked until Topsoil breaks
    s.drill.layer = 1;
    s.drill.depth = 100;
    expect(startBuild(s, 'crusher')).toBe(true);
    for (let k = 0; k < 29; k++) expect(deliver(s, C)).toBe('hopper');
    expect(partBuilt(s, 'crusher')).toBe(false);
    expect(equipPart(s, 'crusher')).toBe(false);
    expect(deliver(s, I)).not.toBe('hopper'); // only copper goes in
    expect(deliver(s, C)).toBe('hopper');
    expect(s.drill.hopper.crusher).toBe(30);
    expect(partBuilt(s, 'crusher')).toBe(true);
    expect(s.drill.bit).toBe('crusher'); // equipped on completion
    s.drill.burnTimer = 0;
    expect(deliver(s, C)).toBe('eat'); // the 31st copper is eaten, not taken
    expect(s.drill.hopper.crusher).toBe(30);
    expect(equipPart(s, 'spiral')).toBe(true);
    expect(equipPart(s, 'crusher')).toBe(true);
  });

  it('offline digging never passes the current layer floor', () => {
    const s = createState(drillSettings(), 1);
    s.drill.depth = 90;
    s.drillStats.metresHistory = new Array(60).fill(5); // 5 m/s
    goOffline(s, 3600);
    goOffline(s, 3600);
    expect(s.pendingOffline!.metres).toBe(10);
    collectOffline(s);
    expect(s.drill.depth).toBe(layerFloor(s));
    expect(s.drill.layer).toBe(0); // it breaks when the next gem is eaten, with the player there
    s.drill.burnTimer = 0;
    deliver(s, I);
    expect(s.drill.layer).toBe(1);
  });
});
