// Only sustained overflow costs reputation: a queue above its soft cap for longer than the grace period. At 0 the run is lost.
import { B } from '../balance.ts';
import { allQueues, queueLevel, queueSoft } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';

export const reputation: SystemDef<Env> = {
  id: 'reputation',
  every: 1 / 24,
  run({ world, state: s }, ctx) {
    let drain = 0, bad = 0;
    for (const q of allQueues(s)) {
      const soft = queueSoft(world, s, q.at), grace = B.overflowGraceDays;
      q.over = Math.max(0, Math.min(2 * grace, q.over + (q.pax.length > soft ? ctx.dt : -ctx.dt)));
      if (queueLevel(q, soft) !== 'drain') continue;
      bad++;
      drain += (B.repDrain + B.repDrainExcess * Math.min(3, q.pax.length / soft - 1)) * (q.over / grace);
    }
    s.repRate = bad ? -Math.min(B.repDrainMax, drain) : B.repRecover;
    const old = s.reputation;
    s.reputation = Math.max(0, Math.min(100, old + s.repRate * ctx.dt));
    if (s.reputation === 0) s.over = true;
    if (bad) ctx.log(`${old.toFixed(1)} -> ${s.reputation.toFixed(1)}, ${bad} queues in sustained overflow`);
  },
};
