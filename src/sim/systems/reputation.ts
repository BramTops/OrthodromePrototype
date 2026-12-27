// Only sustained overflow costs reputation: a queue above its soft cap for longer than the grace period. At 0 the run is lost.
import { B } from '../balance.ts';
import { allQueues, graceDays, overflowShare, perk, queueLevel, queueSoft } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';

export const reputation: SystemDef<Env> = {
  id: 'reputation',
  every: 1 / 24,
  run({ world, state: s }, ctx) {
    const worst = new Map<number, number>(); // airport that costs reputation -> its longest overflow clock
    for (const q of allQueues(s)) {
      const soft = queueSoft(world, s, q.at);
      q.over = Math.max(0, Math.min(graceDays(s) + B.repRampDays, q.over + (q.pax.length > soft ? ctx.dt : -ctx.dt)));
      if (queueLevel(s, q, soft) === 'drain') worst.set(q.at, Math.max(q.over, worst.get(q.at) ?? 0));
    }
    let drain = 0;
    for (const over of worst.values()) drain += B.repDrain * perk(s, 'drain') * (B.repDrainStart + (1 - B.repDrainStart) * overflowShare(s, over, 'drain'));
    s.repRate = worst.size ? -drain : B.repRecover;
    const old = s.reputation;
    s.reputation = Math.max(0, Math.min(100, old + s.repRate * ctx.dt));
    if (s.reputation === 0) s.over = true;
    if (worst.size) ctx.log(`${old.toFixed(1)} -> ${s.reputation.toFixed(1)}, ${worst.size} airports in sustained overflow`);
  },
};
