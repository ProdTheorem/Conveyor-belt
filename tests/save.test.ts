// Save files (D1 check, and the v12 → v13 migration).
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { advance, createState, placeSmelter } from '../src/sim/sim';
import { defaultPrefs, fromSave, migrate, saveJson, toSave } from '../src/sim/save';
import { startBuild } from '../src/sim/drill';

const strip = (json: string) => {
  const d = JSON.parse(json);
  delete d.savedAt;
  return d;
};

describe('save', () => {
  it('save → load → save gives identical JSON, apart from savedAt', () => {
    const st = drillSettings();
    const s = createState(st, 7);
    placeSmelter(s, 0, 16);
    for (let i = 0; i < 60 * 90; i++) advance(s, 1 / 60);
    s.drill.layer = 1;
    s.drill.depth = 123.4;
    startBuild(s, 'crusher');
    for (let i = 0; i < 60 * 20; i++) advance(s, 1 / 60);
    const prefs = defaultPrefs(st);
    const a = saveJson(s, prefs, 1000);
    const { state, prefs: p2 } = fromSave(st, migrate(JSON.parse(a)));
    const b = saveJson(state, p2, 2000);
    expect(strip(b)).toEqual(strip(a));
    expect(JSON.parse(a).drill.building).toBe('crusher');
  });

  it('a v12 save loads with the Drill at 0 m and the Spiral Bit', () => {
    const st = drillSettings();
    const s = createState(st, 3);
    s.coins = 500;
    const d: any = toSave(s, defaultPrefs(st), 0);
    d.version = 12;
    delete d.drill;
    delete d.stats.metresHistory;
    delete d.stats.metresBucket;
    d.pendingOffline = { coins: 10, diamonds: 0, awaySeconds: 100, paidSeconds: 100 };
    const { state } = fromSave(st, migrate(d));
    expect(state.coins).toBe(500);
    expect(state.drill.depth).toBe(0);
    expect(state.drill.bit).toBe('spiral');
    expect(state.drill.built).toEqual(['spiral']);
    expect(state.pendingOffline!.metres).toBe(0);
  });
});
