// Where the save lives: save.json via Electron (see electron/preload.cjs), or localStorage in a plain browser.
interface SaveApi {
  read(): string | null;
  write(json: string): Promise<void>;
  writeSync(json: string): boolean;
}

const KEY = 'motherlode-express.save';
const api = (window as unknown as { saveApi?: SaveApi }).saveApi;

export const storageName = api ? 'save.json' : 'localStorage';

export function readSave(): string | null {
  return api ? api.read() : localStorage.getItem(KEY);
}

export async function writeSave(json: string): Promise<void> {
  if (api) await api.write(json);
  else localStorage.setItem(KEY, json);
}

/** Blocking write, for quit. */
export function writeSaveSync(json: string): void {
  if (api) api.writeSync(json);
  else localStorage.setItem(KEY, json);
}
