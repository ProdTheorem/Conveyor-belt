// Test panel snapshots: the whole sim state, settings included, as JSON. Pure: never import Phaser here.
import type { SimState } from './sim';
import { createState } from './sim';
import { defaultSettings, type Settings } from './settings';

/**
 * Everything except per-frame drawing data (moved flags; pending pop, charge, sale, arm and smelt events; Diamond
 * Moments).
 */
export function snapshot(s: SimState): string {
  const {
    moved: _moved, popEvents: _popEvents, diamondMoments: _moments, chargeEvents: _charges, saleEvents: _sales,
    armEvents: _arms, smeltEvents: _smelts, drillEvents: _drill, ...rest
  } = s;
  return JSON.stringify(rest, null, 2) + '\n';
}

export function loadSnapshot(json: string): SimState {
  const data = JSON.parse(json) as Omit<
    SimState, 'moved' | 'popEvents' | 'diamondMoments' | 'chargeEvents' | 'saleEvents' | 'armEvents' | 'smeltEvents' | 'drillEvents'
  >;
  // Fields added since the snapshot was taken get their fresh-game values.
  const settings = fillDefaults(defaultSettings(), data.settings) as Settings;
  const base = createState(settings, 0);
  return { ...base, ...data, settings, moved: new Array(data.slots.length).fill(false), popEvents: [], diamondMoments: [], chargeEvents: [], saleEvents: [],
    armEvents: [], smeltEvents: [], drillEvents: [],
  };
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
