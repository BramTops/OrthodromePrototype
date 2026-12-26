import type { Sim } from '../sim/sim';

const NAME_KEY = 'orthodrome.playerName';
export const MAX_NAME_LEN = 24;

export interface ScoreEntry {
  id: string; // publicId of the run
  name: string;
  paxPerDay: number;
  cash: number;
  days: number;
  playtime?: number; // real seconds; missing in scores of before it was recorded
  country: string;
  updatedAt: number;
}

export const cleanName = (s: string) => s.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LEN);
export const getPlayerName = () => cleanName(localStorage.getItem(NAME_KEY) ?? '');
export const setPlayerName = (name: string) => {
  const cleaned = cleanName(name);
  if (cleaned) localStorage.setItem(NAME_KEY, cleaned);
  return cleaned;
};

/** Hash of a run id, as the scoreboard shows it (the id itself allows changing the score). Needs https or localhost. */
export async function publicId(runId: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(runId));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Returns null when the API is unavailable (e.g. local Vite dev without Vercel functions). */
export async function fetchScores(): Promise<ScoreEntry[] | null> {
  try {
    const r = await fetch('/api/scores', { cache: 'no-store' });
    if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) return null;
    const data = (await r.json()) as { scores?: ScoreEntry[] };
    return Array.isArray(data.scores) ? data.scores : null;
  } catch {
    return null;
  }
}

const lastSent = new Map<string, string>();

/** Registers or updates this run's score on the server; silent on network/offline errors. */
export function submitScore(sim: Sim): void {
  if (!sim.started || new URLSearchParams(location.search).has('demo')) return;
  const name = getPlayerName();
  const country = [...sim.ownedCountries][0];
  if (!name || !country) return;

  const payload = {
    id: sim.runId,
    name,
    paxPerDay: Math.round(sim.state.delivered.rate),
    cash: Math.round(sim.cash),
    days: Math.floor(sim.day),
    playtime: Math.round(sim.state.playtime),
    country,
  };
  const sig = `${payload.name}|${payload.paxPerDay}|${payload.cash}|${payload.days}|${payload.playtime}`;
  if (lastSent.get(sim.runId) === sig) return;
  lastSent.set(sim.runId, sig);

  fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).then(r => {
    if (!r.ok && lastSent.get(sim.runId) === sig) lastSent.delete(sim.runId);
  }).catch(() => {
    if (lastSent.get(sim.runId) === sig) lastSent.delete(sim.runId);
  });
}
