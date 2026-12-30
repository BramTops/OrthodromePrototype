import { useLayoutEffect, useRef } from 'react';
import { Sim } from '../sim/sim';
import type { Plane } from '../sim/state';
import { money, num } from '../sim/types';
import { cur, range, trend } from './metrics';

// Longer than the time between two updates (0.5 s at 1x), so a glide is still going when the next one starts: no stops in between
const GLIDE_MS = 600;

/** Glides from the values on screen to `to` and draws every frame. Writes to the DOM directly, so React does not render per frame. */
function useGlide(to: number[], draw: (v: number[]) => void) {
  const shown = useRef(to), latest = useRef(draw);
  useLayoutEffect(() => { latest.current = draw; draw(shown.current); });
  useLayoutEffect(() => {
    const from = shown.current, start = performance.now();
    if (to.every((x, i) => x === from[i])) return;
    let raf = 0;
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / GLIDE_MS);
      shown.current = to.map((x, i) => (t < 1 ? from[i] + (x - from[i]) * t : x));
      latest.current(shown.current);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, to);
}

const setText = (el: HTMLElement, s: string) => { if (el.textContent !== s) el.textContent = s; };

/** A live number that runs through the values in between. */
export function Num({ v, fmt = num }: { v: number; fmt?(v: number): string }) {
  const el = useRef<HTMLSpanElement>(null);
  useGlide([v], ([x]) => setText(el.current!, fmt(x)));
  return <span ref={el} />;
}

/** Progress bar with the live value it is calculated from. With `k` (its metric) also the lowest and highest
 *  value of the last minutes as a band with two marks, and the 60-second trend. Negative values show an empty bar. */
export function Bar({ v, of, fmt, k, label, title, tone = '' }: { v: number; of: number; fmt(v: number): string; k?: string; label?: string; title?: string; tone?: string }) {
  const pos = (x: number) => of > 0 ? Math.max(0, Math.min(100, (x / of) * 100)) : 0;
  const pct = pos(v), t = k ? trend(k, of) : null, r = k ? range(k) : null;
  const favorableTrend = k?.endsWith('.queue') ? -(t ?? 0) : (t ?? 0);
  const fill = useRef<HTMLElement>(null), band = useRef<HTMLElement>(null), val = useRef<HTMLElement>(null);
  useGlide([v, pct, r ? pos(r.min) : pct, r ? pos(r.max) : pct], ([x, p, lo, hi]) => {
    fill.current!.style.transform = `translateX(${p - 100}%)`;
    if (band.current) { band.current.style.left = `${lo}%`; band.current.style.right = `${100 - hi}%`; }
    setText(val.current!, fmt(x));
  });
  return (
    <span className="rate" data-tip={(title ?? `${Math.round(pct)}%`) + (r ? `\nLast ${r.minutes * 60} seconds: ${k!.endsWith('.queue') ? 'average low ' : ''}${fmt(r.min)} to ${fmt(r.max)}` : '')}>
      {label && <small>{label}</small>}
      <span className={'pbar ' + tone}>
        <i ref={fill} />
        {r && <s ref={band} />}
      </span>
      <b ref={val} className={'val' + (v < 0 ? ' bad' : '')} />
      {t !== null && <span className={'trend ' + (favorableTrend > 0 ? 'good' : favorableTrend < 0 ? 'bad' : 'dim')} data-tip={t > 0 ? 'Growing (last 60 s)' : t < 0 ? 'Shrinking (last 60 s)' : 'Steady (last 60 s)'}>{t > 0 ? '▲' : t < 0 ? '▼' : '–'}</span>}
    </span>
  );
}

// Bars that compare an entity with others of its kind use at least this scale, so the first route/plane/airport does
// not start at 100% (arbitrary: about one well-used Sparrow route; tune with balance).
export const FLOOR = { routePax: 200, routeProfit: 5_000, planeProfit: 3_000, airportDemand: 300, airportPax: 400 };

/** The largest value in a set, but at least `floor`: the 100% mark of a relative bar. */
export const scale = (values: number[], floor: number) => Math.max(floor, ...values);

export interface Spec { id: string; label: string; v: number; of: number; fmt(v: number): string; k: string; tone?: string; title?: string; pills?: { soon: boolean; tone: string }[] }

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
  const { total, used, taken, holding } = sim.gates(i);
  return { id: 'gates', label: 'Gates', v: used, of: total, fmt: v => `${num(v)}/${total}`, k: `a${i}.gates`, pills: taken,
    title: `${used} of ${total} gates taken (a plane about to land counts)${holding ? `, ${holding} plane${holding > 1 ? 's' : ''} holding until a gate is free (each connection uses at most one). Yellow: a plane of the same connection waits for that gate. Red: no gate left for other connections` : ''}` };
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

/** One pill per unit instead of a bar, coloured when taken: softer when `soon`, yellow or red by `tone`. The empty trend keeps the value in line with the bars around it. */
const Pills = ({ s, label }: { s: Spec; label: boolean }) => (
  <span className="rate" data-tip={s.title}>
    {label && <small>{s.label}</small>}
    <span className="pills">{Array.from({ length: s.of }, (_, i) => { const p = s.pills![i]; return <i key={i} className={p ? 'on' + (p.soon ? ' soon' : '') + (p.tone && ' ' + p.tone) : ''} />; })}</span>
    <b className="val">{s.fmt(s.v)}</b>
    <span className="trend" />
  </span>
);

/** Keyed by metric: another entity or metric in the same place starts at its own value instead of gliding there. */
export const SpecBar = ({ s, label = true }: { s: Spec; label?: boolean }) => s.pills ? <Pills key={s.k} s={s} label={label} /> :
  <Bar key={s.k} v={s.v} of={s.of} fmt={s.fmt} k={s.k} label={label ? s.label : undefined} title={s.title} tone={s.tone} />;
