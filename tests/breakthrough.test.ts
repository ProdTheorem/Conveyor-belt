// D2 Breakthrough checks (SPEC_DRILL.md): the reset keeps the Drill, and the booster parts' eating rules.
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { createState, minerTier, placeSmelter, tick, SimState, Tier } from '../src/sim/sim';
import { equipPart, metresFor, partUnlocked, canEat } from '../src/sim/drill';
import { breakthrough, canBreakthrough, restoreBlueprint } from '../src/sim/breakthrough';

/** A first-geode Drill sitting at the geode floor, with some factory built. */
function atFloor(): SimState {
  const s = createState(drillSettings(), 5);
  s.drill.built = ['spiral', 'crusher', 'ember'];
  equipPart(s, 'crusher');
  equipPart(s, 'ember');
  s.drill.hopper.crusher = 30;
  s.drill.hopper.ember = 15;
  placeSmelter(s, 0, 20);
  s.coins = 5000;
  s.levels.beltSpeed = 4;
  const layers = s.settings.drill.geodes[0].layers;
  s.drill.layer = layers.length;
  s.drill.depth = layers[layers.length - 1].end;
  return s;
}

describe('D2 Breakthrough', () => {
  it('is refused before the geode floor and changes nothing', () => {
    const s = atFloor();
    s.drill.layer -= 1;
    s.drill.depth -= 1;
    expect(canBreakthrough(s)).toBe(false);
    expect(breakthrough(s)).toBe(false);
    expect(s.coins).toBe(5000);
    expect(s.drill.geode).toBe(0);
  });

  it('resets the factory but keeps every Drill part, and the next geode sets its ore', () => {
    const s = atFloor();
    const floor = s.drill.depth;
    expect(breakthrough(s)).toBe(true);
    // Factory reset.
    expect(s.coins).toBe(0);
    expect(s.levels.beltSpeed ?? 0).toBe(0);
    expect(s.smelters.filter((m) => m.slot !== null).length).toBeLessThanOrEqual(1);
    // Drill kept and moved on.
    expect(s.drill.built).toEqual(['spiral', 'crusher', 'ember']);
    expect([s.drill.bit, s.drill.thrusters]).toEqual(['crusher', 'ember']);
    expect(s.drill.hopper.crusher).toBe(30);
    expect(s.drill.geode).toBe(1);
    expect(s.drill.depth).toBe(0);
    expect(s.drill.pastDepth).toBe(floor);
    // Geode 2: miners drop copper; the booster slot is open and the Scrap Scoop unlocked.
    expect(minerTier(s)).toBe(s.settings.drill.geodes[1].oreTier);
    expect(partUnlocked(s, 'scoop')).toBe(true);
    // The blueprint re-places the old smelter at normal prices.
    s.coins = 1e6;
    const free = s.smelters.find((m) => m.slot !== null);
    if (free) free.slot = null;
    expect(restoreBlueprint(s).map((e) => e.slot)).toContain(20);
  });

  it('Scrap Scoop eats one tier below the other parts at half metres; Pile Driver eats gold and up at double', () => {
    const s = atFloor();
    breakthrough(s);
    s.drill.built.push('scoop', 'piledriver');
    // Crusher + Ember: copper and up. With the Scoop, iron too, at reachMul.
    const I: Tier = 0;
    const C: Tier = 1;
    expect(canEat(s, I)).toBe(false);
    const copper = metresFor(s, C);
    equipPart(s, 'scoop');
    expect(canEat(s, I)).toBe(true);
    expect(metresFor(s, I)).toBeCloseTo(s.settings.drill.metresPerTier[0] * 1.5 * s.settings.drill.parts.scoop.reachMul);
    expect(metresFor(s, C)).toBeCloseTo(copper);
    // Pile Driver: gold and up, ×2.
    equipPart(s, 'piledriver');
    expect(canEat(s, C)).toBe(false);
    expect(metresFor(s, 2)).toBeCloseTo(s.settings.drill.metresPerTier[2] * 1.5 * 2);
    tick(s);
  });
});
