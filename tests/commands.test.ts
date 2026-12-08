// The sim/render split: input reaches the sim only as commands, and the sim runs with no Phaser or browser.
import { describe, it, expect } from 'vitest';
import { drillSettings } from './helpers';
import { createState, advance } from '../src/sim/sim';
import { run, type Command } from '../src/sim/commands';
import { snapshot } from '../src/sim/snapshot';

const FRAME = 1 / 60;

describe('commands', () => {
  it('the same seed and the same commands at the same ticks give the same state', () => {
    const script: [number, Command][] = [
      [0, { type: 'skipGuide' }],
      [60, { type: 'place', kind: 'smelter', index: 0, lane: 0, slot: 20 }],
      [600, { type: 'buy', id: 'minerSpeed', mode: 'max' }],
      [900, { type: 'cycle', kind: 'smelter', index: 0 }],
      [1200, { type: 'remove', kind: 'smelter', index: 0 }],
    ];
    const play = () => {
      const s = createState(drillSettings(), 42);
      for (let f = 0; f < 1800; f++) {
        for (const [at, cmd] of script) if (at === f) run(s, cmd);
        advance(s, FRAME);
      }
      return snapshot(s);
    };
    expect(play()).toBe(play());
  });

  it('a refused command changes nothing', () => {
    const s = createState(drillSettings(), 1);
    const before = snapshot(s);
    expect(run(s, { type: 'place', kind: 'smelter', index: 0, lane: 0, slot: 999 })).toBe(false);
    expect(run(s, { type: 'buy', id: 'lanes', mode: 1 })).toBe(0);
    expect(run(s, { type: 'breakthrough' })).toBe(false);
    expect(snapshot(s)).toBe(before);
  });

  it('src/sim imports no Phaser and touches no browser globals', () => {
    const files = import.meta.glob<string>('../src/sim/*.ts', { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(files).length).toBeGreaterThan(5);
    for (const [f, code] of Object.entries(files)) {
      expect(code, f).not.toMatch(/from ['"]phaser['"]|\b(window|document|localStorage)\.\w/);
    }
  });
});
