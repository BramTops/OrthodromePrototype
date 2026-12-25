// The saved runs in this browser, each under its own key.
import { deserialize } from '../sim/save';
import type { Sim } from '../sim/sim';
import type { WorldData } from '../sim/types';

export const MAX_SAVES = 5;
const PREFIX = 'orthodrome.save'; // without a suffix: the single save of before there were several

/** `sim` is null when the save cannot be loaded. */
export interface SavedRun { key: string; sim: Sim | null; savedAt?: number }

export const newSaveKey = () => `${PREFIX}.${Date.now()}`;

/** All saves, the latest started run first. */
export function loadSaves(world: WorldData): SavedRun[] {
  return Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).sort().reverse().map(key => {
    try { return { key, ...deserialize(localStorage.getItem(key)!, world) }; }
    catch (e) { console.error(`${key} cannot be loaded`, e); return { key, sim: null }; }
  });
}
