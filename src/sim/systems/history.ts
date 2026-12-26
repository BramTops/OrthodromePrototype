// Company figures over time, for the graphs: fine for the last month, one sample a day for longer (a save has to stay small).
import { B } from '../balance.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env, Figures, SimState } from '../state.ts';

const RECENT_DAYS = 30, DAILY_DAYS = 5 * 365;
const JOURNEY_DAYS = 4 * B.rateDays; // a path nobody took for so long has all but faded

export const figures = (s: SimState): Figures => [+s.day.toFixed(3), Math.round(s.delivered.rate), +s.reputation.toFixed(1), Math.round(s.measured.revenue - s.daily.cost), Math.round(s.cash)];

export const history: SystemDef<Env> = {
  id: 'history',
  every: 1 / 12,
  run({ state: s }) {
    const { recent, daily } = s.history, now = figures(s);
    recent.push(now);
    while (recent[0][0] < s.day - RECENT_DAYS) recent.shift();
    for (const [key, [, , day]] of s.journeys) if (day < s.day - JOURNEY_DAYS) s.journeys.delete(key);
    if (daily.length && s.day - daily[daily.length - 1][0] < 0.999) return;
    daily.push(now);
    while (daily[0][0] < s.day - DAILY_DAYS) daily.shift();
  },
};
