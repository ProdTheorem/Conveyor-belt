import { describe, it, expect } from 'vitest';
import settingsFile from '../settings.json';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import {
  createState, tick, placePad, beltSpeed, padHoldTicks, spawnItem, diamondsPerSecond, SimState,
} from '../src/sim/sim';
import { buy } from '../src/sim/shop';
import {
  settingPaths, getSetting, setSetting, exportSettings, sliderSpec, sliderValue, sliderPosition, DEFAULTS,
} from '../src/sim/tuning';
import { snapshot, loadSnapshot } from '../src/sim/snapshot';

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

/** Key structure of a JSON value: every path, leaves typed, so values may differ but shapes may not. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  return typeof v;
}

describe('M4 test panel', () => {
  it('a slider change takes effect on the next tick', () => {
    const s = createState(openSettings());
    run(s, 5);
    // Belt speed: the next tick advances game time by 1 / new speed.
    setSetting(s.settings, 'beltSpeed', 4);
    const t0 = s.time;
    tick(s);
    expect(s.time - t0).toBeCloseTo(1 / 4, 12);
    expect(beltSpeed(s)).toBe(4);
    // Pad hold: an item entering a pad on the next tick gets the new hold.
    placePad(s, 0, 22);
    setSetting(s.settings, 'padHoldTicks', 40);
    s.slots[21] = 0;
    s.slots[22] = null;
    tick(s);
    expect(padHoldTicks(s)).toBe(40);
    expect(s.pads[0].timer).toBe(39); // reset to 40 on entry, minus 1 in Timers
    // A nested key: tier values change what the next sale pays.
    setSetting(s.settings, 'tierValues.0', 7);
    s.slots.fill(null);
    s.slots[23] = 0;
    const c = s.coins;
    tick(s);
    expect(s.coins - c).toBe(7);
  });

  it('there is a slider for every settings key, and slider values stay in range', () => {
    const st = openSettings();
    const paths = settingPaths(st);
    expect(paths).toContain('beltSpeed');
    expect(paths).toContain('cost.miner.base');
    expect(paths).toContain('tierValues.4');
    for (const p of paths) {
      const spec = sliderSpec(st, p);
      const v = getSetting(st, p);
      expect(v).toBeGreaterThanOrEqual(spec.min);
      expect(v).toBeLessThanOrEqual(spec.max);
      for (const t of [0, 0.37, 1]) {
        const x = sliderValue(spec, t);
        expect(x).toBeGreaterThanOrEqual(spec.min);
        expect(x).toBeLessThanOrEqual(spec.max);
      }
      expect(sliderPosition(spec, v)).toBeGreaterThanOrEqual(0);
    }
    expect(sliderSpec(st, 'slotCount').locked).toBe(true);
    expect(sliderSpec(st, 'beltSpeed').min).toBeGreaterThan(0);
  });

  it('the exported JSON keys match settings.json', () => {
    const st = openSettings();
    for (const p of settingPaths(st)) setSetting(st, p, getSetting(st, p) * 2 + 1);
    const exported = JSON.parse(exportSettings(st));
    const file = settingsFile;
    expect(shape(exported)).toEqual(shape(file));
    expect(Object.keys(exported)).toEqual(Object.keys(file));
    expect(exported.beltSpeed).toBe(DEFAULTS.beltSpeed * 2 + 1);
  });

  it('load a snapshot, then save it: the JSON is identical', () => {
    const s = createState(openSettings());
    s.coins = 1e9;
    buy(s, 'miners', 'max');
    buy(s, 'pads', 'max');
    buy(s, 'tierUnlock', 'max');
    for (let k = 0; k < 3; k++) buy(s, 'beltSpeed');
    [16, 18, 20, 22].forEach((slot, i) => placePad(s, i, slot));
    setSetting(s.settings, 'minerRate', 3.5);
    run(s, 37.3);
    spawnItem(s, 4, 10);
    const a = snapshot(s);
    const loaded = loadSnapshot(a);
    expect(snapshot(loaded)).toBe(a);
    // And the loaded game plays on exactly like the original.
    run(s, 20);
    run(loaded, 20);
    expect(snapshot(loaded)).toBe(snapshot(s));
  });

  it('spawn tier X at slot Y, and diamonds/s counts diamonds sold', () => {
    const s = createState(openSettings());
    expect(spawnItem(s, 4, 23)).toBe(true);
    expect(spawnItem(s, 5, 3)).toBe(false);
    expect(spawnItem(s, 0, 24)).toBe(false);
    s.miners.length = 0;
    for (let k = 0; k < 10; k++) {
      spawnItem(s, 4, 23);
      run(s, 1);
    }
    expect(s.diamondsSold).toBe(10);
    expect(diamondsPerSecond(s)).toBeCloseTo(1, 9);
  });
});
