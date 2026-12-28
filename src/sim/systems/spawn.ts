// Demand: how fast each open airport generates passengers and where they want to go; and the passengers themselves.
import { airSpeed, fare, distance, market, pickWeight, planeSpeeds, ramp, random, researchDemand, spawnRate } from '../rules.ts';
import { B } from '../balance.ts';
import { join } from '../passengers.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env, Spawn } from '../state.ts';

/** Spawn speed and destination weights. They follow the market, new airports, the speed of the planes and research, all gradually. */
export const demand: SystemDef<Env> = {
  id: 'demand',
  on: ['openings', 'market'],
  every: 0.5,
  run({ world, state: s }, ctx) {
    const ease = 1 - Math.exp(-ctx.dt / B.demandEaseDays), speeds = planeSpeeds(s);
    s.appeal += (market(s.day) * researchDemand(s) - s.appeal) * ease;
    for (const i of s.unlocked) {
      const now = airSpeed(s, i);
      s.airSpeed.set(i, now + ((speeds.get(i) ?? B.baseSpeed) - now) * ease);
    }
    const open = [...s.unlocked], build = new Map(open.map(i => [i, ramp(s, i)]));
    s.spawn = new Map(open.map((i): [number, Spawn] => {
      const dest: number[] = [], cum: number[] = [];
      let sum = 0;
      for (const j of open) if (j !== i) { dest.push(j); cum.push(sum += pickWeight(world, s, i, j) * build.get(j)!); }
      return [i, { rate: spawnRate(world, s, i) * build.get(i)!, dest, cum }];
    }));
    ctx.log(`${Math.round([...s.spawn.values()].reduce((t, x) => t + x.rate, 0))} passengers/day from ${open.length} airports`);
  },
};

export const spawn: SystemDef<Env> = {
  id: 'spawn',
  every: 0,
  run({ world, state: s }, ctx) {
    const gap = () => -Math.log(1 - random(s)); // random gaps (a Poisson process), so arrivals do not depend on the tick length
    const nAirports = world.airports.length, rateDays = B.rateDays, invRate = 1 / rateDays;
    for (const [i, d] of s.spawn) {
      let left = (s.spawnLeft.get(i) ?? gap()) - d.rate * ctx.dt;
      for (; left <= 0 && d.dest.length; left += gap()) {
        const x = random(s) * d.cum[d.cum.length - 1];
        let lo = 0, hi = d.cum.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (d.cum[mid] > x) hi = mid; else lo = mid + 1; }
        const dest = d.dest[lo];
        s.spawned++;
        const ak = i * nAirports + dest, m = s.appeared.get(ak);
        if (m) { m.rate = m.rate * Math.exp((m.day - s.day) / rateDays) + invRate; m.day = s.day; }
        else s.appeared.set(ak, { rate: invRate, day: s.day });
        join(world, s, i, { dest, fare: fare(distance(world, i, dest)), queuedAt: s.day, path: [i], born: s.day });
      }
      s.spawnLeft.set(i, left);
    }
  },
};
