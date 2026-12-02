// Live settings tuning for the test panel. Pure: never import Phaser here.
import type { Settings } from './settings';
import { defaultSettings } from './settings';

/** settings.json as shipped (read-only): slider ranges and "changed" markers are based on it. */
export const DEFAULTS: Readonly<Settings> = defaultSettings();

/** The settings.json value for a key. */
export const defaultValue = (path: string) => getSetting(DEFAULTS, path);

/** Every numeric value in the settings as a dotted path, in file order: "cost.miner.base", "tierValues.2". */
export function settingPaths(obj: unknown, prefix = ''): string[] {
  if (typeof obj === 'number') return [prefix];
  if (obj !== null && typeof obj === 'object') {
    const out: string[] = [];
    for (const [k, v] of Object.entries(obj)) out.push(...settingPaths(v, prefix ? `${prefix}.${k}` : k));
    return out;
  }
  return [];
}

export function getSetting(st: Readonly<Settings>, path: string): number {
  let o: any = st;
  for (const k of path.split('.')) o = o[k];
  return o as number;
}

/** Writes a value in place. The sim reads settings every tick, so it takes effect on the next tick. */
export function setSetting(st: Settings, path: string, value: number): void {
  const keys = path.split('.');
  let o: any = st;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys[keys.length - 1]] = value;
}

/** settings.export.json contents: the same shape and keys as settings.json. */
export function exportSettings(st: Settings): string {
  return JSON.stringify(st, null, 2) + '\n';
}

export interface SliderSpec {
  path: string;
  min: number;
  max: number;
  step: number;
  /** Can't change live (the screen layout assumes it). */
  locked: boolean;
}

/** The layout is drawn for slotCount slots, so it stays fixed. */
const LOCKED = new Set(['slotCount']);
/** Whole-number defaults that still make sense as fractions. */
const FRACTIONAL = new Set(['beltSpeed', 'minerRate', 'vaultMultiplier']);
/** Zero would stop the game or divide by zero. */
const POSITIVE = new Set([
  'beltSpeed', 'beltSpeedCap', 'maxTicksPerFrame', 'rateWindowSeconds', 'shop.bulkAmount',
  'debug.fpsAverageSeconds', 'juice.popMs', 'juice.popBaseHz', 'juice.popSoundMs', 'juice.pitchResetMs',
  'juice.sparkLifeMs',
]);

/**
 * Slider range for a key, based on its settings.json default: 0 to default × sliderRangeFactor
 * (growth keys: 1 to 1 + (default − 1) × factor). A few keys are bounded by other settings so they can't crash the sim.
 */
export function sliderSpec(st: Settings, path: string): SliderSpec {
  const def = defaultValue(path);
  const cur = getSetting(st, path);
  const f = st.debug.sliderRangeFactor;
  const growth = /(^|\.)growth$|Growth$/.test(path);
  const integer = Number.isInteger(def) && !FRACTIONAL.has(path) && !growth;
  let min = growth ? 1 : 0;
  let max = growth ? 1 + (def - 1) * f : Math.max(def * f, integer ? 4 : 1);
  if (path.startsWith('minerSlots.')) max = st.slotCount - 1;
  if (path === 'tierCapStart') max = st.tierValues.length - 1;
  if (path === 'minerCountMax' || path === 'minerCountStart') max = st.minerSlots.length;
  if (path.startsWith('debug.gameSpeeds.')) min = 1;
  let step = integer ? Math.max(1, Math.round((max - min) / st.debug.sliderSteps)) : niceStep((max - min) / st.debug.sliderSteps);
  if (POSITIVE.has(path) && min === 0) min = step;
  // A value set elsewhere (a snapshot, settings.json) widens the range rather than being clipped.
  min = Math.min(min, cur);
  max = Math.max(max, cur);
  return { path, min, max, step, locked: LOCKED.has(path) };
}

/** Rounds a raw step to 1, 2 or 5 × 10^k. */
function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/** Slider position 0..1 → a value on the step grid. */
export function sliderValue(spec: SliderSpec, t: number): number {
  const c = Math.min(1, Math.max(0, t));
  const raw = spec.min + c * (spec.max - spec.min);
  const decimals = Math.max(0, -Math.floor(Math.log10(spec.step)));
  const v = Number((Math.round(raw / spec.step) * spec.step).toFixed(decimals));
  return Math.min(spec.max, Math.max(spec.min, v));
}

export function sliderPosition(spec: SliderSpec, value: number): number {
  return spec.max > spec.min ? (value - spec.min) / (spec.max - spec.min) : 0;
}
