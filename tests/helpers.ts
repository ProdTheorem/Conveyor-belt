// Shared test helpers.
import { defaultSettings } from '../src/sim/settings';

/**
 * settings.json with no rocks (M13). The tests from before M13 describe the rules on an open belt, so they
 * place pads on fixed slots; a seeded rock there would refuse the pad. M13 tests and the bot use real settings.
 * Geode Nuggets (M15) and Orders (M16) are switched off too.
 */
export function openSettings() {
  const st = defaultSettings();
  st.rocks.count = 0;
  // M15: no Geode Nuggets either: the older coin-rate tests measure the belt alone.
  st.nugget.intervalSeconds = 1e12;
  // M16: no orders: items sell at the Vault as they arrive.
  st.orders.enabled = false;
  return st;
}
