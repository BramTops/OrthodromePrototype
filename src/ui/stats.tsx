import { useMemo, type ReactNode } from 'react';
import { B } from '../sim/balance';
import type { RecordId } from '../sim/state';
import { journeyRep, queueLoss } from '../sim/rules';
import { connectionUse, hubs, journeys, missingDirect, overview, type JourneyRow } from '../sim/stats';
import { money, num } from '../sim/types';
import { useGame, useShown } from './ctx';
import { Modal, SortTable } from './dialogs';

const MAX_ROWS = 100; // a big network has thousands of pairs, too many to draw 5 times a second
/** Travellers per day: single people matter on quiet pairs. */
export const perDay = (v: number) => (v < 9.95 ? v.toFixed(1) : num(v));
const pct = (v: number) => `${Math.round(v * 100)}%`;
const hours = (h: number) => (h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);

const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(Math.abs(v) < 0.1 ? 3 : 2)}`;
/** Effect on reputation: a bar to the right (good) or left (bad) of the middle; `of` = the value that fills half. The figure is only in the tooltip (owner: too abstract). */
const Rep = ({ v, of, tip = `${signed(v)} reputation a day` }: { v: number; of: number; tip?: string }) => {
  const rest = `${50 - 50 * Math.min(1, Math.abs(v) / (of || 1))}%`;
  return <span className={`pbar rep ${v < 0 ? 'bad' : 'ok'}`} role="img" aria-label={tip} data-tip={tip}><i style={v < 0 ? { left: rest, right: '50%' } : { left: '50%', right: rest }} /></span>;
};
/** The strongest effect in a table fills its bar. */
const strongest = (rows: { rep: number }[]) => rows.reduce((m, r) => Math.max(m, Math.abs(r.rep)), 0);
const BAR = 'Green to the right raises your reputation, red to the left lowers it; the strongest one here fills the bar';
const FAIR = `Travellers expect at most 1 layover, and 1 more for every ${num(B.fairLayoverKm)} km of direct distance. Journeys like that raise your reputation, every layover above it lowers it`;

const TABS = { overview: 'Overview', journeys: 'Journeys', missing: 'Missing direct flights', hubs: 'Hubs', connections: 'Connections', records: 'Records' };
type Tab = keyof typeof TABS;

/** Everything about how people travel through the network. Rows show the thing they are about on the globe. */
export function StatsDialog() {
  const { sim, setDialog } = useGame();
  const [tab, setTab] = useShown<Tab>(sim, 'stats.tab', 'overview', t => t in TABS);
  const rows = useMemo(() => journeys(sim), [sim, sim.version]);
  const Body = { overview: Overview, journeys: Journeys, missing: Missing, hubs: Hubs, connections: Connections, records: Records }[tab];
  return (
    <Modal wide title="Statistics" onClose={() => setDialog(null)}>
      <div className="statistics">
        <div className="seg" role="tablist">{(Object.keys(TABS) as Tab[]).map(t => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{TABS[t]}</button>))}</div>
        <Body rows={rows} />
      </div>
    </Modal>
  );
}

/** Closes the dialog and selects, so the globe shows it. */
function useShow() {
  const { select, setDialog } = useGame();
  return (s: Parameters<typeof select>[0]) => { setDialog(null); select(s); };
}

const Share = ({ v, tip }: { v: number; tip?: string }) => (
  <span className="rate" data-tip={tip}><span className="pbar"><i style={{ transform: `translateX(${v * 100 - 100}%)` }} /></span><b className="val">{pct(v)}</b></span>);

function Overview({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const o = overview(rows), rep = journeyRep(sim.state), net = rep.gain - rep.loss;
  const queues = [...queueLoss(sim.world, sim.state).values()].reduce((t, q) => t - q.loss, 0), most = Math.max(B.repFair, Math.abs(net), -queues);
  const kv = (label: string, value: ReactNode, tip: string, cls = '') => <div className={`kv ${cls}`} data-tip={tip}><small>{label}</small><b>{value}</b></div>;
  if (!o.rate) return <div className="empty">Nobody has arrived yet. Come back once your planes have flown.</div>;
  return (
    <>
      <p>Get people where they want to be as fast as you can: fewer layovers, shorter waits and faster planes. Everybody pays the same with or without layovers, but each layover takes up another seat, and too many for the distance cost reputation. Make up for those with good journeys.</p>
      <div className="kvs">
        {kv('Travel time compared with direct', `${o.vsDirect.toFixed(1)}×`, 'Average time from appearing at the airport to arriving, compared with a direct flight in the fastest plane of the game without any waiting. Lower is better, 1× is perfect', 'goal')}
        {kv('Average travel time', hours(o.hours), 'From appearing at the airport to arriving, waiting included')}
        {kv('Travellers flying direct', pct(o.direct), 'Share of the people who arrived without changing planes (average of the last 5 days)')}
        {kv('Airports connected', `${sim.connected} / ${sim.unlocked.size}`, 'Open airports in your largest network. A small network easily gets a good travel time, so look at both')}
        {kv('Layovers per traveller', o.layovers.toFixed(2), 'Average of everybody who arrived')}
        {kv('Reputation impact of journeys', <Rep v={net} of={most} tip={`${signed(net)} reputation a day: +${rep.gain.toFixed(2)} from good journeys, −${rep.loss.toFixed(2)} from those with too many layovers.\n${FAIR}`} />, FAIR)}
        {kv('Reputation impact of queues', <Rep v={queues} of={most} />, 'Queues that have been over their limit for too long')}
        {kv('Seats used by layovers', pct(o.layoverSeats), 'Share of the occupied seats taken by people who change planes on the way')}
      </div>
      <div className="split">
        {o.by.map((n, k) => [k ? `${k} layover${k > 1 ? 's' : ''}` : 'Direct', n] as const).flatMap(([label, n]) => [
          <span key={label}>{label}</span>,
          <span key={`${label}b`} className="pbar"><i style={{ transform: `translateX(${n / o.rate * 100 - 100}%)` }} /></span>,
          <span key={`${label}p`} className="num">{pct(n / o.rate)}</span>,
          <span key={`${label}n`} className="num dim">{perDay(n)}/d</span>,
        ])}
      </div>
    </>
  );
}

function Journeys({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const most = strongest(rows);
  const show = useShow(), iata = (i: number) => sim.airports[i].iata, name = (p: number[]) => p.map(iata).join(' – ');
  return (
    <>
      <p>Who travels where and how, both directions together, average of the last 5 days. Click one to see it on the globe.{rows.length > MAX_ROWS && ` Showing ${MAX_ROWS} of ${num(rows.length)}.`}</p>
      <SortTable id="journeys" rows={rows} max={MAX_ROWS} initial="rate" rowKey={r => r.key} empty="Nobody has arrived yet" onRow={r => show({ kind: 'journey', path: r.paths[0].path })} cols={[
        { key: 'pair', label: 'Between', value: r => name([r.a, r.b]), render: r => <div className="row-label" data-tip={`${sim.airports[r.a].name} – ${sim.airports[r.b].name}`}>{iata(r.a)} <span className="dim">–</span> {iata(r.b)}<small>{num(r.km)} km</small></div> },
        { key: 'path', label: 'Path', title: 'The most used one first', value: r => name(r.paths[0].path), render: r => { const others = r.paths.slice(1).filter(p => p.rate / r.rate >= 0.01); return (
          <div className="row-label">{r.paths[0].path.length > 2 ? `via ${name(r.paths[0].path.slice(1, -1))}` : 'direct'}
            {others.slice(0, 2).map(p => <small key={p.path.join()} className="alt" onClick={e => { e.stopPropagation(); show({ kind: 'journey', path: p.path }); }}>
              {pct(p.rate / r.rate)} {p.path.length > 2 ? `via ${name(p.path.slice(1, -1))}` : 'direct'}</small>)}
            {others.length > 2 && <small>and {others.length - 2} more</small>}</div>); } },
        { key: 'rate', label: 'Travellers', num: true, value: r => r.rate, render: r => `${perDay(r.rate)}/d` },
        { key: 'stops', label: 'Layovers', title: 'Average per traveller', num: true, value: r => r.layovers, render: r => r.layovers.toFixed(1) },
        { key: 'rep', label: 'Reputation impact', title: `${FAIR}. All of these travellers together.\n${BAR}`, num: true, value: r => r.rep, render: r => <Rep v={r.rep} of={most} /> },
        { key: 'income', label: 'Income', num: true, value: r => r.income, render: r => `${money(r.income)}/d` },
        { key: 'seat', label: 'Per seat used', title: 'Income divided by the seats these people take up, one for every flight. Highest when they fly direct', num: true, value: r => r.perSeat, render: r => money(r.perSeat) },
        { key: 'hours', label: 'Travel time', title: 'Average from appearing at the airport to arriving, waiting included', num: true, value: r => r.hours, render: r => hours(r.hours) },
      ]} />
    </>
  );
}

/** Buys the direct connection between two airports; nothing when it exists. */
export function BuildDirect({ a, b }: { a: number; b: number }) {
  const { sim, act } = useGame();
  const c = sim.routeCheck(a, b);
  if (c.reason === 'Connection exists') return null;
  return <button className="btn small primary" disabled={!c.ok} data-tip={c.reason || `Opens ${sim.airports[a].iata} – ${sim.airports[b].iata} with a ${c.plane!.type.name}`}
    onClick={e => { e.stopPropagation(); act(() => sim.openRoute(a, b), 'connect'); }}>{c.plane ? `Build direct ${money(c.cost)}` : c.reason}</button>;
}

function Missing({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const [all, setAll] = useShown(sim, 'missing.all', false);
  const list = missingDirect(sim, rows, all, MAX_ROWS), most = strongest(list);
  const show = useShow(), iata = (i: number) => sim.airports[i].iata;
  return (
    <>
      <p>Pairs without a connection of their own. A direct flight frees the seats these people take up elsewhere, for others who are waiting.</p>
      <div className="seg">{[false, true].map(v => <button key={String(v)} className={all === v ? 'on' : ''} onClick={() => setAll(v)}>{v ? 'All' : 'In reach of your planes'}</button>)}</div>
      <SortTable id="missing" rows={list} initial="freed" rowKey={r => r.key} empty="Nobody with a layover could fly direct with your planes" onRow={r => show({ kind: 'journey', path: r.paths[0].path })} cols={[
        { key: 'pair', label: 'Between', value: r => `${iata(r.a)}${iata(r.b)}`, render: r => <div className="row-label" data-tip={`${sim.airports[r.a].name} – ${sim.airports[r.b].name}`}>{iata(r.a)} <span className="dim">–</span> {iata(r.b)}<small>now via {r.paths[0].path.slice(1, -1).map(iata).join(' – ')}</small></div> },
        { key: 'km', label: 'Distance', num: true, value: r => r.km, render: r => `${num(r.km)} km` },
        { key: 'freed', label: 'Seats freed', title: 'Seats per day on your other connections if all of them flew direct', num: true, value: r => r.freed, render: r => `${perDay(r.freed)}/d` },
        { key: 'rate', label: 'Travellers', title: 'Travelling between these two airports now', num: true, value: r => r.rate, render: r => `${perDay(r.rate)}/d` },
        { key: 'rep', label: 'Reputation impact', title: `Of their journeys now. Flying direct is always good. ${FAIR}.\n${BAR}`, num: true, value: r => r.rep, render: r => <Rep v={r.rep} of={most} /> },
        { key: 'need', label: 'To break even', title: 'Travellers per day whose fares pay for one plane.\nThey already pay you now, so extra income only comes from filling the freed seats. People changing planes can use the new connection too', num: true, value: r => (r.needed === null ? 0 : r.rate / r.needed),
          render: r => (r.needed === null ? '–' : <span className={r.rate >= r.needed ? 'good' : ''}>{r.rate >= r.needed ? '✓ ' : ''}{num(Math.ceil(r.needed))}/d</span>) },
        { key: 'cost', label: '', value: r => r.cost, num: true, render: r => <BuildDirect a={r.a} b={r.b} /> },
      ]} />
    </>
  );
}

function Hubs({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const list = hubs(sim, rows), most = strongest(list);
  const show = useShow();
  return (
    <>
      <p>Where people change planes. They fill up the queues of an airport that is not where they want to be.</p>
      <SortTable id="hubs" rows={list} initial="changing" rowKey={r => r.i} onRow={r => show({ kind: 'airport', i: r.i })} cols={[
        { key: 'ap', label: 'Airport', value: r => sim.airports[r.i].iata, render: r => <div className="row-label" data-tip={sim.airports[r.i].name}>{sim.airports[r.i].iata} <span className="dim">{sim.airports[r.i].shortName}</span></div> },
        { key: 'changing', label: 'Changing planes', num: true, value: r => r.changing, render: r => `${perDay(r.changing)}/d` },
        { key: 'ends', label: 'Starting or ending here', num: true, value: r => r.ends, render: r => `${perDay(r.ends)}/d` },
        { key: 'share', label: 'Share changing', num: true, value: r => r.changing / (r.changing + r.ends || 1), render: r => <Share v={r.changing / (r.changing + r.ends || 1)} /> },
        { key: 'rep', label: 'Reputation impact', title: `The part of this airport in all journeys from, to and through it, minus its queues that have been over their limit for too long. ${FAIR}.\n${BAR}`, num: true, value: r => r.rep, render: r => <Rep v={r.rep} of={most} /> },
      ]} />
    </>
  );
}

function Connections({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const list = connectionUse(sim, rows), most = strongest(list);
  const show = useShow(), iata = (i: number) => sim.airports[i].iata;
  return (
    <>
      <p>Which connections carry people on their way to somewhere else. A full one with many of them needs relief: a direct flight around it.</p>
      <SortTable id="connections" rows={list} initial="share" rowKey={u => u.r.id} empty="No connections yet" onRow={u => show({ kind: 'route', id: u.r.id })} cols={[
        { key: 'route', label: 'Connection', value: u => `${iata(u.r.a)}-${iata(u.r.b)}`, render: u => <div className="row-label">{iata(u.r.a)} <span className="dim">–</span> {iata(u.r.b)}</div> },
        { key: 'pax', label: 'Passengers', num: true, value: u => u.pax, render: u => `${perDay(u.pax)}/d` },
        { key: 'load', label: 'Seats filled', title: 'Passengers compared with the scheduled seats', num: true, value: u => u.load, render: u => <Share v={Math.min(1, u.load)} /> },
        { key: 'share', label: 'Passing through', title: 'Share of the passengers for whom this is one leg of a longer journey', num: true, value: u => u.share, render: u => <Share v={u.share} /> },
        { key: 'rep', label: 'Reputation impact', title: `The part of this connection in all journeys over it, minus its queue when that is the one that costs an airport reputation. ${FAIR}.\n${BAR}`, num: true, value: u => u.rep, render: u => <Rep v={u.rep} of={most} /> },
        { key: 'profit', label: 'Profit', num: true, value: u => u.profit, render: u => <span className={u.profit < 0 ? 'bad' : ''}>{money(u.profit)}/d</span> },
      ]} />
    </>
  );
}

const RECORDS: { id: RecordId; label: string; fmt(v: number): string }[] = [
  { id: 'km', label: 'Longest journey', fmt: v => `${num(v)} km` },
  { id: 'layovers', label: 'Most layovers', fmt: num },
  { id: 'detour', label: 'Biggest detour', fmt: v => `${v.toFixed(1)}× the direct distance` },
  { id: 'hours', label: 'Slowest journey', fmt: hours },
];
const EARTH_KM = 40_075;

function Records({ rows }: { rows: JourneyRow[] }) {
  const { sim } = useGame();
  const show = useShow(), name = (p: number[]) => p.map(i => sim.airports[i].iata).join(' – ');
  const { records, flown } = sim.state;
  const busiest = rows.reduce<JourneyRow | null>((m, r) => (r.rate > (m?.rate ?? 0) ? r : m), null);
  const longest = sim.routes.reduce<(typeof sim.routes)[number] | null>((m, r) => (r.dist > (m?.dist ?? 0) ? r : m), null);
  const list = [
    ...RECORDS.flatMap(({ id, label, fmt }) => { const r = records[id]; return r ? [{ label, value: fmt(r.v), path: r.path, when: `${sim.dateText(r.day)} ${new Date(Date.UTC(1950, 0, 1) + r.day * 86_400_000).getUTCFullYear()}` }] : []; }),
    ...(busiest ? [{ label: 'Busiest pair', value: `${perDay(busiest.rate)}/d`, path: [busiest.a, busiest.b], when: 'now', go: busiest.paths[0].path }] : []),
    ...(longest ? [{ label: 'Longest connection', value: `${num(longest.dist)} km`, path: [longest.a, longest.b], when: 'now' }] : []),
  ];
  return (
    <>
      <p>Your travellers have flown {num(flown)} km together, {(flown / EARTH_KM).toFixed(flown < 10 * EARTH_KM ? 1 : 0)} times around the Earth.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Record</th><th className="num">Value</th><th>Journey</th><th className="num">Set</th></tr></thead>
        <tbody>{list.map(r => (
          <tr key={r.label} className="click" onClick={() => show({ kind: 'journey', path: 'go' in r ? r.go : r.path })}>
            <td><b>{r.label}</b></td><td className="num">{r.value}</td><td>{name(r.path)}</td><td className="num dim">{r.when}</td></tr>))}</tbody>
      </table>{!list.length && <div className="empty">Nobody has arrived yet</div>}</div>
    </>
  );
}
