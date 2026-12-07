// Shared helpers for the core suite (SPEC_DRILL.md testing policy).
import { defaultSettings } from '../src/sim/settings';

/**
 * settings.json with the belt alone: no rocks, no Geode Nuggets, no orders, and the Drill switched off, so every
 * item sells as it did at the Vault. The copied flow and smelter tests measure the belt this way.
 */
export function openSettings() {
  const st = defaultSettings();
  st.rocks.count = 0;
  st.nugget.intervalSeconds = 1e12;
  st.orders.enabled = false;
  st.drill.enabled = false;
  return st;
}

/** The same with the Drill on (as shipped). */
export function drillSettings() {
  const st = openSettings();
  st.drill.enabled = true;
  return st;
}
