import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, pop, masteryLevel, Tier } from '../src/sim/sim';
import { smeltDown, smeltThreshold } from '../src/sim/smelt';
import { saveJson, loadGame, defaultPrefs, migrate, SAVE_VERSION } from '../src/sim/save';
import { geodeRings, depthZoom, TIER_SHAPES } from '../src/game/geode';
import { PALETTE } from '../src/game/palette';
import indexHtml from '../index.html?raw';
import ofl from '../OFL.txt?raw';

/** Every source file that draws or styles anything, as text. */
const SOURCES: Record<string, string> = {
  ...(import.meta.glob('../src/**/*.{ts,css,html}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>),
  '../index.html': indexHtml,
};

describe('M12: The look', () => {
  it('every colour in the code comes from the palette tokens', () => {
    const colour = /(0x[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\()/g;
    const offenders: string[] = [];
    for (const [f, text] of Object.entries(SOURCES)) {
      if (f.endsWith('/game/palette.ts')) continue;
      text.split('\n').forEach((line, i) => {
        const hits = line.match(colour);
        if (hits) offenders.push(`${f}:${i + 1} ${hits.join(' ')}`);
      });
    }
    expect(Object.keys(SOURCES)).toEqual(expect.arrayContaining(['../src/game/MainScene.ts', '../src/game/TestPanel.ts', '../src/main.ts']));
    expect(offenders).toEqual([]);
    // The tokens are exactly the spec's.
    expect(PALETTE).toEqual({
      background: '#120F1A', rings: '#1F1A2E', belt: '#2A2F3D', rails: '#3B4456', accent: '#9D7CFF',
      text: '#EEF0F5', dim: '#8E93A6', warning: '#FF5C6C',
      tiers: ['#C3CAD6', '#E07A3F', '#F5C542', '#2ECC71', '#8BEAFF', '#FF6FD8', '#FFF6D6'],
    });
  });

  it('rings change after a Smelt Down: one more ring, in a new hue', () => {
    const st = openSettings();
    const a = geodeRings(st, 0, 620, 394);
    const b = geodeRings(st, 1, 620, 394);
    const c = geodeRings(st, 2, 620, 394);
    expect(b.length).toBe(a.length + 1);
    expect(c.length).toBe(b.length + 1);
    expect(a.every((r) => r.hue === null)).toBe(true);
    const newest = (rings: typeof a) => rings.filter((r) => r.hue !== null).pop()!.hue;
    expect(newest(b)).not.toBeNull();
    expect(newest(c)).not.toBe(newest(b));
    // Past the most drawn, the rings still change.
    const max = st.look.rings.maxHued;
    const late = geodeRings(st, max, 620, 394);
    const later = geodeRings(st, max + 1, 620, 394);
    expect(later.map((r) => r.hue)).not.toEqual(late.map((r) => r.hue));
  });

  it('a Smelt Down in the sim adds a ring', () => {
    const s = createState(openSettings(), 1);
    s.diamondsSoldRun = smeltThreshold(s);
    const before = geodeRings(s.settings, s.smelts, 0, 0).length;
    expect(smeltDown(s)).toBe(true);
    expect(geodeRings(s.settings, s.smelts, 0, 0).length).toBe(before + 1);
  });

  it('camera zoom by Depth: 100%, 95%, 90%, 85%', () => {
    const st = openSettings();
    expect([0, 1, 2, 3].map((d) => depthZoom(st, d))).toEqual([1, 0.95, 0.9, 0.85]);
  });

  it('a distinct silhouette per tier; glow, size and sparks grow by tier', () => {
    const st = openSettings();
    expect(new Set(TIER_SHAPES.map((p) => JSON.stringify(p))).size).toBe(7);
    expect(st.look.glowPx).toEqual([0, 2, 4, 6, 10, 12, 14]);
    expect(st.look.tierSizePx).toEqual([14, 15, 16, 18, 20, 22, 24]);
    expect(st.juice.sparks).toEqual([4, 8, 14, 20, 30, 40, 50]);
  });

  it('tier mastery: merges are counted per tier, outlines at 1K, 10K, 100K', () => {
    const s = createState(openSettings(), 1);
    s.tierCap = 4;
    s.slots.fill(null);
    s.slots[21] = 0; s.slots[22] = 0; s.slots[23] = 0;
    s.slots[10] = 1; s.slots[11] = 1; s.slots[12] = 1;
    expect(pop(s)).toBe(2);
    expect(s.tierMerges).toEqual([1, 1, 0, 0, 0, 0, 0]);
    for (const [n, lv] of [[999, 0], [1000, 1], [9999, 1], [10000, 2], [100000, 3], [5e6, 3]]) {
      s.tierMerges[2] = n;
      expect(masteryLevel(s, 2 as Tier)).toBe(lv);
    }
  });

  it('mastery is kept through Smelt Down and survives save/load; a v6 save migrates', () => {
    const s = createState(openSettings(), 1);
    s.tierMerges = [1500, 20, 3, 0, 0];
    s.diamondsSoldRun = smeltThreshold(s);
    smeltDown(s);
    expect(s.tierMerges).toEqual([1500, 20, 3, 0, 0]);
    const json = saveJson(s, defaultPrefs(s.settings), 1000);
    const { state } = loadGame(s.settings, json, 1000);
    expect(state.tierMerges).toEqual([1500, 20, 3, 0, 0, 0, 0]);
    const old = JSON.parse(json);
    delete old.tierMerges;
    old.version = 6;
    const m = migrate(old);
    expect(m.version).toBe(SAVE_VERSION);
    expect(m.tierMerges).toEqual([0, 0, 0, 0, 0]);
  });

  it('fonts are bundled with their OFL license', () => {
    expect(ofl).toContain('Rubik');
    expect(ofl).toContain('JetBrains Mono');
    expect(ofl).toContain('SIL OPEN FONT LICENSE');
  });
});
