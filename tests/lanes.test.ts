// D3 Lanes checks (SPEC_DRILL.md): lanes and their quarries, transfer arms, the Assembler and the Twin Intake.
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { GEMS, SimState, Tier, createState, gapLanes, hatchIntake, laneOffset, minerTotal, place, tick } from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import { equipPart, startBuild } from '../src/sim/drill';

const I: Tier = 0;
const C: Tier = 1;
const GEAR: Tier = GEMS;

/** A game with `n` lanes, no miners anywhere and empty belts, so tests place every item themselves. */
function lanes(n: number): SimState {
  const s = createState(drillSettings(), 9);
  s.coins = 1e9;
  for (let k = 1; k < n; k++) buy(s, 'lanes', 1);
  s.coins = 0;
  for (const l of s.lanes) { l.miners = []; l.slots.fill(null); }
  return s;
}

describe('D3 lanes', () => {
  it('a new lane comes with a quarry as big as the others; only the main lane feeds the Drill', () => {
    const s = createState(drillSettings(), 9);
    s.coins = 1e9;
    buy(s, 'miners', 1);
    buy(s, 'lanes', 1);
    expect(s.lanes.length).toBe(2);
    expect(s.lanes[1].miners.map((m) => m.slot)).toEqual([0, 3]);
    buy(s, 'miners', 1); // one more miner on every lane
    expect(minerTotal(s)).toBe(6);
    // A gem at the foot of each lane: the main lane's is eaten, the side lane's sells.
    for (const l of s.lanes) { l.miners = []; l.slots.fill(null); l.slots[23] = I; }
    const sold = s.itemsSold;
    tick(s);
    expect(s.drill.depth).toBeGreaterThan(0);
    expect(s.itemsSold - sold).toBe(1);
  });

  it('a transfer arm swings a matching item to the inner lane only when that slot is empty', () => {
    const s = lanes(2); // lane 1 sits left of the main lane
    expect(gapLanes(s, 1)).toEqual([1, 0]);
    s.arms.push({ lane: 0, slot: null, filter: C });
    expect(place(s, 'arm', 0, 0, 10)).toBe(false); // no lane right of the main lane yet
    expect(place(s, 'arm', 0, 1, 10)).toBe(true);
    // Items reach slot 10 on the next move.
    s.lanes[1].slots[9] = C;
    tick(s);
    expect(s.lanes[1].slots[10]).toBe(null);
    expect(s.lanes[0].slots[10]).toBe(C);
    // Inner slot taken: the item rides on.
    s.lanes[1].slots[9] = C;
    s.lanes[0].slots[9] = I;
    tick(s);
    expect(s.lanes[1].slots[10]).toBe(C);
    // Filter: an iron is left alone.
    s.lanes[0].slots.fill(null);
    s.lanes[1].slots.fill(null);
    s.lanes[1].slots[9] = I;
    tick(s);
    expect(s.lanes[1].slots[10]).toBe(I);
  });

  it('an Assembler joins an iron and a copper from two lanes into a Gear; 12 Gears build the Twin Intake, which feeds side lanes to the Drill', () => {
    const s = lanes(2);
    s.assemblers.push({ lane: 0, slot: null, recipe: 0, have: [0, 0], busy: false, progress: 0, ready: [] });
    expect(place(s, 'assembler', 0, 1, 20)).toBe(true);
    s.lanes[1].slots[19] = I; // outer lane
    s.lanes[0].slots[19] = C; // inner (main) lane
    let made = -1;
    for (let k = 0; k < 40 && made < 0; k++) {
      tick(s);
      const at = s.lanes[0].slots.indexOf(GEAR);
      if (at >= 0) made = at;
    }
    expect(made).toBe(20); // set on the inner lane at its slot
    expect(s.lanes[1].slots.includes(GEAR)).toBe(false);
    expect(s.assemblers[0].have).toEqual([0, 0]);
    // The Gear rides down the main lane into the Twin Intake's hopper.
    s.drill.layer = 1;
    s.drill.depth = 100;
    expect(startBuild(s, 'twin')).toBe(true);
    while (s.lanes[0].slots.includes(GEAR)) tick(s);
    expect(s.drill.hopper.twin).toBe(1);
    s.drill.hopper.twin = 11;
    s.lanes[0].slots[23] = GEAR;
    tick(s);
    expect(s.drill.intake).toBe('twin');
    // Now the side lane feeds the Drill on its own timer: two gems at once are both eaten.
    equipPart(s, 'twin');
    s.drill.burnTimer = 0;
    s.drill.burnTimer2 = 0;
    for (const l of s.lanes) { l.slots.fill(null); l.slots[23] = I; }
    const depth = s.drill.depth;
    const sold = s.itemsSold;
    tick(s);
    expect(s.itemsSold).toBe(sold);
    expect(s.drill.depth).toBeGreaterThan(depth);
  });

  it('U2: every lane ends at a Drill hatch; the Twin Intake opens the two beside the main lane, the rest stay closed', () => {
    const s = lanes(4);
    expect(s.lanes.map((_, k) => hatchIntake(s, k))).toEqual([0, null, null, null]);
    s.drill.built.push('twin');
    equipPart(s, 'twin');
    expect(s.lanes.map((_, k) => (hatchIntake(s, k) === null ? 'closed' : laneOffset(s, k)))).toEqual([0, -1, 1, 'closed']);
  });
});
