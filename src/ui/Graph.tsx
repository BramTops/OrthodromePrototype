// Company figures over time, in one frame: every figure has its own colour and its own y-axis.
import { useState } from 'react';
import type { Sim } from '../sim/sim';
import { figures } from '../sim/systems/history';
import { money, num } from '../sim/types';
import { useGame } from './ctx';

/** In the order of `Figures`, after the day. Colours are checked for colour blindness on the panel background. */
export const SERIES = [
  { label: 'Travellers', color: '#3987e5', axis: num, fmt: (v: number) => `${num(v)}/d` },
  { label: 'Reputation', color: '#c98500', axis: num, fmt: num },
  { label: 'Profit', color: '#17b3a0', axis: money, fmt: (v: number) => `${money(v)}/d` },
  { label: 'Cash', color: '#d6409f', axis: money, fmt: money },
];
const REPUTATION = 1;

const FRAMES = [
  { label: '7 days', days: 7 }, { label: '1 month', days: 30 }, { label: '3 months', days: 91 },
  { label: '1 year', days: 365 }, { label: '5 years', days: 5 * 365 },
];

const W = 580, H = 200, TOP = 8, BOTTOM = 22, AXIS = 50, EDGE = 14;
const INTERVALS = 4; // the same for every axis, so they share the grid lines

/** Round axis that holds all values and 0. */
function axis(values: number[]): { lo: number; step: number } {
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  for (let mag = 10 ** Math.max(0, Math.floor(Math.log10((max - min) / INTERVALS || 1))); ; mag *= 10) {
    for (const m of [1, 2, 3, 4, 5, 6, 8]) {
      const step = m * mag, lo = Math.floor(min / step) * step;
      if (lo + INTERVALS * step >= max) return { lo, step };
    }
  }
}

/** The figures of the chosen frame, up to now. A run younger than the frame fills the whole width. */
function rowsOf(sim: Sim, days: number): number[][] {
  const { recent, daily } = sim.state.history, now = figures(sim.state);
  if (!recent.length) return [now];
  const from = Math.max(daily[0][0], sim.day - days);
  return [...(recent[0][0] <= from + 0.1 ? recent : daily).filter(r => r[0] >= from), now];
}

export function Graph({ shown, days, setDays, onClose }: { shown: number[]; days: number; setDays(d: number): void; onClose(): void }) {
  const { sim } = useGame();
  const [hover, setHover] = useState<number | null>(null); // 0..1 across the plot
  const rows = rowsOf(sim, days), from = rows[0][0], span = Math.max(1e-6, sim.day - from);
  const left = shown.length > 2 ? 2 * AXIS : AXIS, right = W - (shown.length > 3 ? 2 * AXIS : shown.length > 1 ? AXIS : EDGE);
  const bottom = H - BOTTOM, x = (day: number) => left + (right - left) * Math.max(0, day - from) / span;
  const date = (day: number, o: Intl.DateTimeFormatOptions) => new Date(Date.UTC(1950, 0, 1) + day * 86_400_000).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
  const dates = [0, 1, 2, 3].map(i => date(from + span * i / 3, span > 300 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }));
  const at = hover === null ? rows[rows.length - 1] : rows.reduce((a, b) => (Math.abs(b[0] - from - hover * span) < Math.abs(a[0] - from - hover * span) ? b : a));
  const lines = shown.map((id, k) => {
    const { lo, step } = id === REPUTATION ? { lo: 0, step: 25 } : axis(rows.map(r => r[id + 1]));
    const isLeft = k % 2 === 0, off = k > 1 ? AXIS : 0; // axes alternate: left, right, outer left, outer right
    return { ...SERIES[id], id, lo, step, isLeft, ax: isLeft ? left - off : right + off, y: (v: number) => bottom - (bottom - TOP) * (v - lo) / (INTERVALS * step) };
  });
  const gridY = (i: number) => bottom - (bottom - TOP) * i / INTERVALS;
  return (
    <div className="panel pane graph">
      <div className="panel-head">
        <h3>Trends {hover !== null && <span className="dim">{date(at[0], { day: 'numeric', month: 'short', year: 'numeric' })}</span>}</h3>
        <div className="chips" role="group" aria-label="Time frame">
          {FRAMES.map(f => <button key={f.days} className={'chip' + (days === f.days ? ' on' : '')} aria-pressed={days === f.days} onClick={() => setDays(f.days)}>{f.label}</button>)}
        </div>
        <button className="icon" data-tip="Close" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <div className="graph-legend">
        {lines.map(l => <span key={l.id}><i style={{ background: l.color }} />{l.label} <b>{l.fmt(at[l.id + 1])}</b></span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${lines.map(l => l.label).join(', ')} over time`} onPointerLeave={() => setHover(null)}
        onPointerMove={e => {
          const box = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(1, ((e.clientX - box.left) / box.width * W - left) / (right - left))));
        }}>
        <rect width={W} height={H} fill="transparent" />
        {Array.from({ length: INTERVALS + 1 }, (_, i) => <line key={i} className="grid" x1={left} x2={right} y1={gridY(i)} y2={gridY(i)} />)}
        {dates.map((d, i) => d !== dates[i - 1] && <text key={i} x={left + (right - left) * i / 3} y={H - 6} textAnchor={i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}>{d}</text>)}
        {lines.map(l => (
          <g key={l.id}>
            <line x1={l.ax} x2={l.ax} y1={TOP} y2={bottom} stroke={l.color} />
            {Array.from({ length: INTERVALS + 1 }, (_, i) => <text key={i} x={l.ax + (l.isLeft ? -5 : 5)} y={gridY(i) + 4} textAnchor={l.isLeft ? 'end' : 'start'} style={{ fill: l.color }}>{l.axis(l.lo + i * l.step)}</text>)}
            <path d={rows.map((r, i) => `${i ? 'L' : 'M'}${x(r[0]).toFixed(1)} ${l.y(r[l.id + 1]).toFixed(1)}`).join('')} stroke={l.color} />
          </g>
        ))}
        {hover !== null && <line className="cross" x1={x(at[0])} x2={x(at[0])} y1={TOP} y2={bottom} />}
        {hover !== null && lines.map(l => <circle key={l.id} cx={x(at[0])} cy={l.y(at[l.id + 1])} r={4} fill={l.color} />)}
      </svg>
    </div>
  );
}
