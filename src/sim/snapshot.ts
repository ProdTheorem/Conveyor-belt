// Test panel snapshots: the whole sim state, settings included, as JSON. Pure: never import Phaser here.
import type { SimState } from './sim';

/** Everything except per-frame drawing data (moved flags, pending pop events). */
export function snapshot(s: SimState): string {
  const { moved: _moved, popEvents: _popEvents, ...rest } = s;
  return JSON.stringify(rest, null, 2) + '\n';
}

export function loadSnapshot(json: string): SimState {
  const data = JSON.parse(json) as Omit<SimState, 'moved' | 'popEvents'>;
  return { ...data, moved: new Array(data.slots.length).fill(false), popEvents: [] };
}
