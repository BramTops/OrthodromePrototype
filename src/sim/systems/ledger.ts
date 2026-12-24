// Cheap per-tick integration: ticket income booked by ops at departure, operating cost at the daily rate.
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';

export const ledger: SystemDef<Env> = {
  id: 'ledger',
  every: 0,
  run({ state: s }, ctx) {
    s.cash += s.earned - s.daily.cost * ctx.dt;
  },
};
