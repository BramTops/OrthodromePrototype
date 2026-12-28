// Journeys with a fair number of layovers for their distance earn reputation, those with more cost it, and so does sustained
// overflow (a queue above its soft cap for longer than the grace period). At 0 the run is lost.
import { B } from '../balance.ts';
import { graceDays, journeyRep, perk, queueLoss } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';

export const reputation: SystemDef<Env> = {
  id: 'reputation',
  every: 1 / 24,
  run({ world, state: s }, ctx) {
    const cap = graceDays(s) + B.repRampDays, queuePerk = perk(s, 'queue');
    const update = (q: { at: number; pax: unknown[]; over: number }) => {
      const soft = Math.round(B.queueSoft[world.airports[q.at].large ? 'L' : 'M'][(s.capLevel.get(q.at) ?? 1) - 1] * queuePerk);
      q.over = Math.max(0, Math.min(cap, q.over + (q.pax.length > soft ? ctx.dt : -ctx.dt)));
    };
    for (const q of s.queues.values()) update(q);
    for (const q of s.unrouted.values()) update(q);
    const worst = queueLoss(world, s);
    const { gain, loss } = journeyRep(s);
    s.repRate = gain - loss;
    for (const q of worst.values()) s.repRate -= q.loss;
    const old = s.reputation;
    s.reputation = Math.max(0, Math.min(100, old + s.repRate * ctx.dt));
    if (s.reputation === 0) s.over = true;
    if (worst.size) ctx.log(`${old.toFixed(1)} -> ${s.reputation.toFixed(1)}, ${worst.size} airports in sustained overflow`);
  },
};
