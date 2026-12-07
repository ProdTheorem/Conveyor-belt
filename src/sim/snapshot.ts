// Test panel snapshots: the whole sim state, settings included, as JSON. Pure: never import Phaser here.
import type { SimState } from './sim';
import { createState } from './sim';
import { defaultSettings, type Settings } from './settings';

type Events = 'popEvents' | 'saleEvents' | 'armEvents' | 'smeltEvents' | 'drillEvents';

/** Everything except per-frame drawing data (moved flags and pending pop, sale, arm, smelt and Drill events). */
export function snapshot(s: SimState): string {
  const { popEvents: _p, saleEvents: _s, armEvents: _a, smeltEvents: _m, drillEvents: _d, ...rest } = s;
  const lanes = rest.lanes.map(({ moved: _moved, ...lane }) => lane);
  return JSON.stringify({ ...rest, lanes }, null, 2) + '\n';
}

export function loadSnapshot(json: string): SimState {
  const data = JSON.parse(json) as Omit<SimState, Events>;
  // Fields added since the snapshot was taken get their fresh-game values.
  const settings = fillDefaults(defaultSettings(), data.settings) as Settings;
  const base = createState(settings, 0);
  const lanes = data.lanes.map((l) => ({ ...l, moved: new Array(l.slots.length).fill(false) }));
  return { ...base, ...data, lanes, settings, popEvents: [], saleEvents: [], armEvents: [], smeltEvents: [], drillEvents: [] };
}

/** `value` with any keys it lacks taken from `defaults` (objects only; arrays and numbers are kept as they are). */
function fillDefaults(defaults: unknown, value: unknown): unknown {
  if (value === undefined) return defaults;
  const isObj = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(defaults) || !isObj(value)) return value;
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const [k, v] of Object.entries(defaults as Record<string, unknown>)) out[k] = fillDefaults(v, out[k]);
  return out;
}
