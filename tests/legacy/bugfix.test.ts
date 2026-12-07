// Fixes from the design review: lost time while open, the miner trap.
import { describe, it, expect } from 'vitest';
import { defaultSettings } from '../src/sim/settings';
import { openSettings } from './helpers';
import { advance, createState, tick, SimState } from '../src/sim/sim';
import { buy, costAt, describe as describeUpgrade, level, quote, supplyFull } from '../src/sim/shop';
import { applyCard } from '../src/sim/cards';
import { offlineReward, resumeAfterGap } from '../src/sim/offline';

function run(s: SimState, seconds: number): void {
  const end = s.time + seconds;
  while (s.time < end) tick(s);
}

describe('time is not lost while the game is open', () => {
  it('a 30 s stall runs every tick (not just the 200 per frame)', () => {
    const st = openSettings();
    st.beltSpeed = 20; // 600 ticks in 30 s, past the 200-per-frame cap
    st.beltSpeedCap = 20;
    const a = createState(st, 7);
    const b = createState(structuredClone(st), 7);
    for (let k = 0; k < 3000; k++) advance(a, 0.01); // smooth frames
    expect(resumeAfterGap(b, 30)).toBe('ticks');
    expect(b.coins).toBeCloseTo(a.coins, 6);
    expect(b.time).toBeCloseTo(a.time, 6);
  });

  it('a 1 h sleep goes to the welcome-back pile, like closing the game', () => {
    const s = createState(openSettings(), 7);
    run(s, 90);
    const expected = offlineReward(s, 3600)!;
    expect(resumeAfterGap(s, 3600)).toBe('offline');
    expect(s.pendingOffline!.coins).toBeCloseTo(expected.coins, 6);
  });

  it('a clock that went backwards pays nothing', () => {
    const s = createState(openSettings(), 7);
    expect(resumeAfterGap(s, -500)).toBe('none');
    expect(s.pendingOffline).toBeNull();
  });
});

describe('miners', () => {
  it('a free miner card does not raise the miner price', () => {
    const s = createState(openSettings(), 7);
    const before = quote(s, 'miners', 1).cost;
    applyCard(s, 'freeMiner');
    expect(s.miners.length).toBe(2);
    expect(level(s, 'miners')).toBe(0);
    expect(quote(s, 'miners', 1).cost).toBe(before);
    expect(before).toBe(costAt(s, 'miners', 0));
  });

  it('card miners still count toward the 6-miner limit', () => {
    const s = createState(openSettings(), 7);
    applyCard(s, 'freeMiner');
    s.coins = 1e12;
    expect(buy(s, 'miners', 'max')).toBe(4);
    expect(s.miners.length).toBe(6);
    expect(buy(s, 'miners', 1)).toBe(0);
  });

  it('the shop says when another miner adds no drops', () => {
    const s = createState(openSettings(), 7);
    s.coins = 1e6;
    buy(s, 'beltSpeed', 1);
    expect(supplyFull(s)).toBe(false); // 1 miner: 1.0 of 1.2 drops/s (belt 2.4 × 0.5)
    buy(s, 'miners', 1); // 2 miners want 2.0, the belt allows 1.2
    expect(supplyFull(s)).toBe(true);
    expect(describeUpgrade(s, 'miners')).toContain('supply full: buy belt speed');
  });
});
