// Where the save lives: save.json via Electron (see electron/preload.cjs), or localStorage in a plain browser.
interface SaveApi {
  read(): string | null;
  readBackup(): string | null;
  keepCorrupt(json: string): string;
  write(json: string): Promise<void>;
  writeSync(json: string): boolean;
}

const KEY = 'motherlode-express.save';
const BAK = `${KEY}.bak`;
const CORRUPT = `${KEY}.corrupt`;
const api = (window as unknown as { saveApi?: SaveApi }).saveApi;

export const storageName = api ? 'save.json' : 'localStorage';

export function readSave(): string | null {
  return api ? api.read() : localStorage.getItem(KEY);
}

/** The previous good save (save.bak), kept by every write. */
export function readBackup(): string | null {
  return api ? api.readBackup() : localStorage.getItem(BAK);
}

/** Keeps an unreadable save aside so a new game never overwrites it. Returns where it went. */
export function keepCorruptSave(json: string): string {
  if (api) return api.keepCorrupt(json);
  localStorage.setItem(CORRUPT, json);
  return CORRUPT;
}

function parses(json: string): boolean {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

function writeLocal(json: string): void {
  // Only a save that still parses becomes the backup, so a bad save never replaces a good one.
  const old = localStorage.getItem(KEY);
  if (old && parses(old)) localStorage.setItem(BAK, old);
  localStorage.setItem(KEY, json);
}

export async function writeSave(json: string): Promise<void> {
  if (api) await api.write(json);
  else writeLocal(json);
}

/** Blocking write, for quit. */
export function writeSaveSync(json: string): void {
  if (api) api.writeSync(json);
  else writeLocal(json);
}
