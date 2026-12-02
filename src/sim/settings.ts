import defaults from '../../settings.json';

export type Settings = typeof defaults;

/** A deep copy of settings.json, so a running game can tweak values safely. */
export function defaultSettings(): Settings {
  return structuredClone(defaults);
}
