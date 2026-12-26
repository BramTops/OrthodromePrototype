import { createHash } from 'node:crypto';
import { Redis } from '@upstash/redis';

const RANK_KEY = 'scores:rank';
const DATA_KEY = 'scores:data';
const TOP_N = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CC_RE = /^[A-Z]{2,3}$/;

interface ScoreEntry {
  id: string;
  name: string;
  paxPerDay: number;
  cash: number;
  days: number;
  playtime?: number; // real seconds; missing in older scores
  country: string;
  updatedAt: number;
}

/** Keeps the run's peak: below it only the name changes. One script, so simultaneous saves cannot overwrite a higher score. */
const SAVE_SCRIPT = `
local new = cjson.decode(ARGV[2])
local raw = redis.call('HGET', KEYS[1], ARGV[1])
if raw then
  local old = cjson.decode(raw)
  new.country = old.country
  local better = new.paxPerDay > old.paxPerDay
  if new.paxPerDay == old.paxPerDay then
    better = new.days > old.days or (new.days == old.days and new.cash > old.cash)
  end
  if not better then
    if new.name ~= old.name then
      old.name = new.name
      redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(old))
    end
    return 0
  end
end
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(new))
redis.call('ZADD', KEYS[2], new.paxPerDay, ARGV[1])
return 1
`;

/** The run id is what allows changing a score, so only its hash is public. Same as publicId in src/ui/scores.ts. */
const publicId = (id: string) => createHash('sha256').update(id).digest('hex');

function getRedis(readOnly: boolean): Redis | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = readOnly
    ? (process.env.KV_REST_API_READ_ONLY_TOKEN ?? process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN)
    : (process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN);
  return url && token ? new Redis({ url, token }) : null;
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(): Promise<Response> {
  const redis = getRedis(true);
  if (!redis) return json({ error: 'Scoreboard not configured' }, 503);

  try {
    const ids = await redis.zrange<string[]>(RANK_KEY, 0, TOP_N - 1, { rev: true });
    if (!ids.length) return json({ scores: [] });
    const raw = await redis.hmget<Record<string, ScoreEntry | null>>(DATA_KEY, ...ids);
    const scores = ids.map(id => raw?.[id]).filter((s): s is ScoreEntry => Boolean(s))
      .map(s => ({ ...s, id: publicId(s.id) }));
    return json({ scores });
  } catch (e) {
    console.error('GET /api/scores failed', e);
    return json({ error: 'Failed to load scoreboard' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  const redis = getRedis(false);
  if (!redis) return json({ error: 'Scoreboard not configured' }, 503);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const id = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim() : '';
  const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : '';
  const rawPax = Number(body.paxPerDay);
  const rawCash = Number(body.cash);
  const rawDays = Number(body.days);
  const rawPlaytime = body.playtime === undefined ? undefined : Number(body.playtime); // not sent by tabs still running an older version

  if (!UUID_RE.test(id)) return json({ error: 'Invalid run id' }, 400);
  if (!name || name.length > 24) return json({ error: 'Name must be 1-24 characters' }, 400);
  if (!CC_RE.test(country)) return json({ error: 'Invalid country' }, 400);
  if (!Number.isFinite(rawPax) || rawPax < 0 || rawPax > 1e9) return json({ error: 'Invalid paxPerDay' }, 400);
  if (!Number.isFinite(rawCash) || Math.abs(rawCash) > 1e15) return json({ error: 'Invalid cash' }, 400);
  if (!Number.isFinite(rawDays) || rawDays < 0 || rawDays > 1e7) return json({ error: 'Invalid days' }, 400);
  if (rawPlaytime !== undefined && !(rawPlaytime >= 0 && rawPlaytime <= 1e9)) return json({ error: 'Invalid playtime' }, 400);

  try {
    const entry: ScoreEntry = {
      id, name, country,
      paxPerDay: Math.round(rawPax), cash: Math.round(rawCash), days: Math.floor(rawDays),
      playtime: rawPlaytime === undefined ? undefined : Math.round(rawPlaytime),
      updatedAt: Date.now(),
    };
    await redis.eval(SAVE_SCRIPT, [DATA_KEY, RANK_KEY], [id, JSON.stringify(entry)]);
    return json({ ok: true });
  } catch (e) {
    console.error('POST /api/scores failed', e);
    return json({ error: 'Failed to save score' }, 500);
  }
}
