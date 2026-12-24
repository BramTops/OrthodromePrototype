import { Sim } from '../sim/sim';
import type { Plane } from '../sim/state';
import { money, num } from '../sim/types';
import { cur, range, trend } from './metrics';

/** Progress bar (1% steps) with the live value it is calculated from. With `k` (its metric) also the lowest and highest
 *  value of the last minutes as a band with two marks, and the 60-second trend. Negative values show an empty bar. */
export function Bar({ v, of, fmt, k, label, title, tone = '' }: { v: number; of: number; fmt(v: number): string; k?: string; label?: string; title?: string; tone?: string }) {
  const pos = (x: number) => of > 0 ? Math.max(0, Math.min(100, Math.round((x / of) * 100))) : 0;
  const pct = pos(v), t = k ? trend(k, of) : null, r = k ? range(k) : null;
  return (
    <span className="rate" title={(title ?? `${pct}%`) + (r ? `\nLast ${r.minutes} minutes: ${fmt(r.min)} to ${fmt(r.max)}` : '')}>
      {label && <small>{label}</small>}
      <span className={'pbar ' + tone}>
        <i style={{ width: `${pct}%` }} />
        {r && <s style={{ left: `${pos(r.min)}%`, right: `${100 - pos(r.max)}%` }} />}
      </span>
      <b className={'val' + (v < 0 ? ' bad' : '')}>{fmt(v)}</b>
      {t !== null && <span className={'trend ' + (t > 0 ? 'good' : t < 0 ? 'bad' : 'dim')} title={t > 0 ? 'Growing (last 60 s)' : t < 0 ? 'Shrinking (last 60 s)' : 'Steady (last 60 s)'}>{t > 0 ? '▲' : t < 0 ? '▼' : '–'}</span>}
    </span>
  );
}

// Bars that compare an entity with others of its kind use at least this scale, so the first route/plane/airport does
// not start at 100% (arbitrary: about one well-used Sparrow route; tune with balance).
export const FLOOR = { routePax: 200, routeProfit: 5_000, planeProfit: 3_000, airportDemand: 300, airportPax: 400, destDemand: 100 };

/** The largest value in a set, but at least `floor`: the 100% mark of a relative bar. */
export const scale = (values: number[], floor: number) => Math.max(floor, ...values);

export interface Spec { id: string; label: string; v: number; of: number; fmt(v: number): string; k: string; tone?: string; title?: string }

/** Title-card bars per entity kind. The lists show one of them, picked with a toggle. */
export const BARS = {
  airport: [{ id: 'queue', label: 'Queue' }, { id: 'demand', label: 'Demand' }, { id: 'gates', label: 'Gates' }],
  route: [{ id: 'thr', label: 'Throughput' }, { id: 'profit', label: 'Profit' }],
  destination: [{ id: 'queue', label: 'Queue' }],
} as const;

const perDay = (v: number) => `${num(v)}/d`;
const moneyPerDay = (v: number) => `${money(v)}/d`;

/** Bar colour for a queue: yellow while a surge is still harmless, red once it costs reputation. */
export const levelTone = (l?: 'ok' | 'over' | 'drain') => (l === 'drain' ? 'bad' : l === 'over' ? 'warn' : '');

export function airportBars(sim: Sim, i: number, level?: 'over' | 'drain'): Spec[] {
  const q = cur(`a${i}.queue`), max = cur(`a${i}.max`), d = cur(`a${i}.demand`);
  return [
    { id: 'queue', label: 'Queue', v: q, of: max, fmt: num, k: `a${i}.queue`, tone: levelTone(level),
      title: `${num(q)} people waiting, room for ${num(max)} over all queues${level ? '; at least one queue is over its limit' : ''}` },
    { id: 'demand', label: 'Demand', v: d, of: scale([...sim.unlocked].map(u => cur(`a${u}.demand`)), FLOOR.airportDemand), fmt: perDay, k: `a${i}.demand`,
      title: `${num(d)} people a day join the queues for your connections (transfers included, average of the last 5 days), relative to your other airports` },
    airportGatesBar(sim, i),
  ];
}

/** Gates taken. Planes can be holding while some are free: one gate per connection. */
export function airportGatesBar(sim: Sim, i: number): Spec {
  const { total, used, holding } = sim.gates(i);
  return { id: 'gates', label: 'Gates', v: used, of: total, fmt: v => `${num(v)}/${total}`, k: `a${i}.gates`, tone: holding ? 'warn' : '',
    title: `${used} of ${total} gates taken (a plane about to land counts)${holding ? `, ${holding} plane${holding > 1 ? 's' : ''} holding until a gate is free (each connection uses at most one)` : ''}` };
}

/** Title-card bar of the selected airport. Every route passenger/day boards or gets off here, so the sum over its routes is the airport's traffic. */
export function airportPaxBar(sim: Sim, i: number): Spec {
  return { id: 'pax', label: 'Passengers', v: cur(`a${i}.pax`), of: scale([...sim.unlocked].map(u => cur(`a${u}.pax`)), FLOOR.airportPax), fmt: perDay, k: `a${i}.pax`,
    title: 'People boarding or getting off here per day (transfers do both; average of the last 5 days), relative to your other airports' };
}

/** One queue at airport `from`: for a connection, or (without `route`) the people without one. */
export interface QueueRow { from: number; to?: number; route?: number; queue: number; level: 'ok' | 'over' | 'drain' }

export function destinationBars(sim: Sim, o: QueueRow): Spec[] {
  const k = o.route === undefined ? `u${o.from}.queue` : `c${o.route}.${o.from}.queue`, q = cur(k, o.queue), soft = sim.queueSoft(o.from);
  return [
    { id: 'queue', label: 'Queue', v: q, of: soft, fmt: num, k, tone: levelTone(o.level),
      title: `${num(q)} waiting, room for ${num(soft)}${o.level === 'drain' ? '. Overflowing for too long: costs reputation' : o.level === 'over' ? '. Overflowing: costs reputation if it lasts' : ''}` },
  ];
}

export function routeBars(sim: Sim, id: number): Spec[] {
  return [
    { id: 'thr', label: 'Throughput', v: cur(`r${id}.thr`), of: scale(sim.routes.map(r => cur(`r${r.id}.thr`)), FLOOR.routePax), fmt: perDay, k: `r${id}.thr`,
      title: 'Travellers per day (average of the last 5 days), relative to your other connections' },
    { id: 'profit', label: 'Profit', v: cur(`r${id}.profit`), of: scale(sim.routes.map(r => cur(`r${r.id}.profit`)), FLOOR.routeProfit), fmt: moneyPerDay, k: `r${id}.profit`,
      title: 'Profit per day (income averaged over the last 5 days), relative to your other connections' },
  ];
}

export function planeBars(sim: Sim, p: Plane): Spec[] {
  const seats = sim.planeStats(p).seats;
  return [
    { id: 'load', label: 'Load', v: cur(`p${p.id}.load`), of: seats, fmt: v => `${num(v)}/${seats}`, k: `p${p.id}.load`,
      title: 'Travellers on the last departure, relative to its seats' },
    { id: 'profit', label: 'Profit', v: cur(`p${p.id}.profit`), of: scale(sim.planes.map(x => cur(`p${x.id}.profit`)), FLOOR.planeProfit), fmt: moneyPerDay, k: `p${p.id}.profit`,
      title: 'Profit per day (income averaged over the last 5 days), relative to your other planes' },
  ];
}

export const SpecBar = ({ s, label = true }: { s: Spec; label?: boolean }) =>
  <Bar v={s.v} of={s.of} fmt={s.fmt} k={s.k} label={label ? s.label : undefined} title={s.title} tone={s.tone} />;
