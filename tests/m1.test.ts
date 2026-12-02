import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { createState, advance, SimState } from '../src/sim/sim';
import { buyMiner } from '../src/sim/shop';
import { formatNumber } from '../src/sim/format';

const FRAME = 1 / 60;
function run(s: SimState, seconds: number): void {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) advance(s, FRAME);
}

describe('M1 flow', () => {
  it('1 miner sells 1.0 ±0.05 items/s over 60 s after a 15 s warm-up', () => {
    const s = createState(openSettings());
    run(s, 15);
    const before = s.itemsSold;
    run(s, 60);
    const rate = (s.itemsSold - before) / 60;
    expect(rate).toBeGreaterThanOrEqual(0.95);
    expect(rate).toBeLessThanOrEqual(1.05);
  });

  it('miners 2–6 go to slots 3, 6, 9, 12, 15; a 7th purchase is refused', () => {
    const s = createState(openSettings());
    s.coins = 1e9;
    for (let i = 0; i < 5; i++) expect(buyMiner(s)).toBe(true);
    expect(s.miners.map((m) => m.slot)).toEqual([0, 3, 6, 9, 12, 15]);
    const coins = s.coins;
    expect(buyMiner(s)).toBe(false);
    expect(s.miners.length).toBe(6);
    expect(s.coins).toBe(coins);
  });

  it('miner purchase is refused without enough coins', () => {
    const s = createState(openSettings());
    s.coins = 19;
    expect(buyMiner(s)).toBe(false);
    s.coins = 20;
    expect(buyMiner(s)).toBe(true);
    expect(s.coins).toBe(0);
  });

  it('at 10x game speed, 60 s gives 10x the coins of 1x (±2%)', () => {
    const earned = (speed: number) => {
      const s = createState(openSettings());
      run(s, 15); // warm-up at 1x so the belt is flowing in both runs
      s.gameSpeed = speed;
      const before = s.coins;
      run(s, 60);
      return s.coins - before;
    };
    const ratio = earned(10) / earned(1);
    expect(ratio).toBeGreaterThanOrEqual(9.8);
    expect(ratio).toBeLessThanOrEqual(10.2);
  });

  it('formats numbers', () => {
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1234)).toBe('1.23K');
    expect(formatNumber(1.5e15)).toBe('1.50Qa');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(12345)).toBe('12.3K');
    expect(formatNumber(999999)).toBe('999K');
    expect(formatNumber(1e6)).toBe('1.00M');
    expect(formatNumber(1.234e21)).toBe('1.23e21');
  });
});
