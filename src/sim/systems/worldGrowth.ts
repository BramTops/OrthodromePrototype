// The world grows by itself: airports in owned countries are announced, open on a fixed date and then build up demand.
// Healthy queues bring the next announcement sooner. With nothing left to open the player has to pick a country.
import { B } from '../balance.ts';
import { eligibleCountries, openable, pull, queueLevel, queueSoft, random } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';

export const worldGrowth: SystemDef<Env> = {
  id: 'worldGrowth',
  on: ['countries'],
  every: 1 / 24,
  run({ world, state: s }, ctx) {
    for (const u of s.upcoming.filter(x => x.day <= s.day)) {
      s.unlocked.add(u.i); s.capLevel.set(u.i, 1); s.opened.set(u.i, s.day);
      ctx.emit('openings');
      ctx.log(`${world.airports[u.i].iata} opened`);
    }
    s.upcoming = s.upcoming.filter(x => x.day > s.day);

    let bad = 0, qCount = 0;
    for (const q of s.queues.values()) { qCount++; if (queueLevel(s, q, queueSoft(world, s, q.at)) === 'drain') bad++; }
    for (const q of s.unrouted.values()) { qCount++; if (queueLevel(s, q, queueSoft(world, s, q.at)) === 'drain') bad++; }
    const pressure = Math.min(1, bad / Math.max(1, qCount) / B.pressureShare);
    const [fast, slow] = B.previewEvery;
    s.growth = Math.min(1, s.growth + ctx.dt / (fast + (slow - fast) * pressure));

    s.mustExpand = false;
    if (s.growth < 1 && s.upcoming.length) return;
    const left = openable(world, s, s.ownedCountries), at = world.airports;
    // Each country opens its large airports before its medium ones, in random order within a size (weighted by pull)
    const next = left.filter(i => at[i].large || !left.some(j => at[j].large && at[j].cc === at[i].cc));
    if (!next.length) {
      // Airports out of reach of every unlocked aircraft do not count as left, otherwise they would stop the world from growing
      s.mustExpand = !s.upcoming.length && eligibleCountries(world, s).size > 0;
      return;
    }
    if (s.growth < 1) return;
    let x = random(s) * next.reduce((t, i) => t + pull(world.airports[i]), 0), i = next[0];
    for (const c of next) { i = c; x -= pull(world.airports[c]); if (x <= 0) break; }
    s.growth = 0;
    s.upcoming.push({ i, day: s.day + B.previewDays });
    ctx.log(`${world.airports[i].iata} announced, pressure ${pressure.toFixed(2)}`);
  },
};
