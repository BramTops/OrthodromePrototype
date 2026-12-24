import { useMemo, useState, type ReactNode } from 'react';
import { AIRCRAFT, B, RESEARCH, type AircraftType } from '../sim/balance';
import type { Offer } from '../sim/sim';
import { money, num } from '../sim/types';
import { Bar } from './Bar';
import { useGame } from './ctx';
import { MAX_SAVES, type SavedRun } from './saves';

function Modal({ title, children, onClose, wide }: { title: ReactNode; children: ReactNode; onClose(): void; wide?: boolean }) {
  return (
    <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={'modal glass' + (wide ? ' wide' : '')}>
        <div className="card-head"><h2>{title}</h2><button className="icon close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

export type Col<T> ={ key: string; label: string; title?: string; value(r: T): number | string; render?(r: T): ReactNode; num?: boolean };

const QUEUE_ALERT = { ok: '', over: ' alert over', drain: ' alert' };
/** Sortable table. While the pointer is over the rows their order is frozen, so live values cannot move a row away from the cursor. */
export function SortTable<T>({ rows, cols, initial, asc, rowKey, onRow, active, alert = () => 'ok', empty }: {
  rows: T[]; cols: Col<T>[]; initial: string; asc?: boolean; rowKey(r: T): string | number; onRow?(r: T): void; active?(r: T): boolean; alert?(r: T): 'ok' | 'over' | 'drain' | undefined; empty?: string;
}) {
  const [sort, setSort] = useState({ key: initial, desc: !asc });
  const [frozen, setFrozen] = useState<(string | number)[] | null>(null);
  const col = cols.find(c => c.key === sort.key)!;
  let sorted = [...rows].sort((a, b) => {
    const x = col.value(a), y = col.value(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return sort.desc ? -c : c;
  });
  if (frozen) {
    const byKey = new Map(sorted.map(r => [rowKey(r), r]));
    const held = new Set(frozen);
    sorted = [...frozen.flatMap(k => byKey.get(k) ?? []), ...sorted.filter(r => !held.has(rowKey(r)))];
  }
  return (
    <div className={'table-wrap' + (frozen ? ' frozen' : '')}>
      <table>
        <thead><tr>{cols.map(c => (
          <th key={c.key} title={c.title} className={c.num ? 'num' : ''} onClick={() => { setSort({ key: c.key, desc: sort.key === c.key ? !sort.desc : true }); }}>
            {c.label}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
          </th>))}</tr></thead>
        <tbody onMouseEnter={() => setFrozen(sorted.map(rowKey))} onMouseLeave={() => setFrozen(null)}>{sorted.map(r => (
          <tr key={rowKey(r)} className={(onRow ? 'click' : '') + (active?.(r) ? ' active' : '') + QUEUE_ALERT[alert(r) ?? 'ok']} onClick={() => onRow?.(r)}>{cols.map(c => <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : c.value(r)}</td>)}</tr>
        ))}</tbody>
      </table>
      {!rows.length && empty && <div className="empty">{empty}</div>}
    </div>
  );
}

/** Change of the score, e.g. "+3". */
export const airportsDelta = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;

/** What the price of a new connection is made of. */
export const costParts = (c: { route: number; plane: Offer | null }) => [
  `connection ${money(c.route)}`, c.plane && `${c.plane.type.name} ${money(c.plane.price)}`,
].filter(Boolean).join(' + ');

export function ConnectionDialog({ from }: { from: number }) {
  const { sim, act, select, setDialog } = useGame();
  const [q, setQ] = useState('');
  const A = sim.airports[from];
  // Open and announced airports; a connection to an announced one starts operating when it opens
  const rows = [...sim.unlocked, ...sim.upcoming.map(u => u.i)].map(i => sim.airports[i])
    .filter(b => b.i !== from && !sim.routes.some(r => (r.a === from && r.b === b.i) || (r.b === from && r.a === b.i)))
    .filter(b => !q || `${b.iata} ${b.city} ${b.name} ${sim.countries.get(b.cc)?.name}`.toLowerCase().includes(q.toLowerCase()))
    .map(b => ({ b, demand: sim.appearing(from, b.i) + sim.appearing(b.i, from), gain: sim.previewConnect(from, b.i), opens: sim.upcoming.find(u => u.i === b.i)?.day, chk: sim.routeCheck(from, b.i) }));
  const open = (b: number) => act(() => {
    const id = sim.openRoute(from, b);
    if (typeof id === 'string') return id;
    setDialog(null);
    select({ kind: 'route', id });
    return null;
  });
  return (
    <Modal wide title={<>New connection from {A.iata} <span className="dim">{A.city}</span></>} onClose={() => setDialog(null)}>
      <div className="toolbar">
        <input autoFocus placeholder="Filter destinations…" value={q} onChange={e => setQ(e.target.value)} />
        <span className="dim">Reach of your best aircraft: {num(sim.reach())} km · cash {money(sim.cash)}</span>
      </div>
      <SortTable rows={rows} initial="demand" rowKey={r => r.b.i} cols={[
        { key: 'dest', label: 'Destination', value: r => r.b.iata, render: r => <><b>{r.b.iata}</b> {r.b.city} <span className="dim">{sim.countries.get(r.b.cc)?.name}{r.opens !== undefined && ` · opens ${sim.dateText(r.opens)}`}</span></> },
        { key: 'dist', label: 'Distance', num: true, value: r => r.chk.dist, render: r => `${num(r.chk.dist)} km` },
        { key: 'demand', label: 'Demand / day', title: 'New passengers a day between the two airports, both directions (average of the last 5 days)', num: true, value: r => r.demand, render: r => r.demand ? num(r.demand) : <span className="dim">–</span> },
        { key: 'gain', label: 'Score', title: 'Change in connected airports', num: true, value: r => r.gain,
          render: r => r.gain ? <span className="good">{airportsDelta(r.gain)}</span> : <span className="dim">–</span> },
        { key: 'runway', label: 'Runway', num: true, value: r => r.b.runway, render: r => `${num(r.b.runway)} m` },
        { key: 'cost', label: 'Cost', title: 'Connection and its first plane', num: true, value: r => r.chk.cost,
          render: r => <span title={r.chk.plane ? costParts(r.chk) : undefined}>{r.chk.plane ? money(r.chk.cost) : '–'}</span> },
        { key: 'act', label: '', value: r => (r.chk.ok ? 1 : 0), render: r =>
          <button className="btn small primary" disabled={!r.chk.ok} title={r.chk.reason} onClick={() => open(r.b.i)}>{r.chk.ok ? 'Open' : r.chk.reason}</button> },
      ]} />
    </Modal>
  );
}

export function ResearchDialog() {
  const { sim, act, setDialog } = useGame();
  const node = (id: string) => {
    const r = RESEARCH.find(x => x.id === id)!, why = sim.researchCheck(id), done = sim.researched.has(id);
    return (
      <div key={id} className={'rnode' + (done ? ' done' : '')}>
        <b>{r.name}</b>
        <small>{r.desc}</small>
        {done ? <span className="good">Researched</span>
          : <button className="btn small primary" disabled={!!why} title={why ?? ''} onClick={() => act(() => sim.research(id))}>{why && why !== 'Not enough cash' ? why : `Research · ${money(r.cost)}`}</button>}
      </div>
    );
  };
  const ups = RESEARCH.filter(r => r.upgrade);
  return (
    <Modal wide title="Research" onClose={() => setDialog(null)}>
      <div className="rtree">
        <div className="rcol"><h4>Aircraft</h4><div className="rnode done"><b>Sparrow 20</b><small>21 seats, 1,500 km. Available from the start.</small></div>{node('heron')}{node('albatross')}</div>
        <div className="rcol"><h4>Upgrades</h4>{ups.map(u => node(u.id))}</div>
        <div className="rcol"><h4>Next era</h4>{node('jet')}</div>
      </div>
      <h4>Apply researched upgrades fleet-wide <span className="dim">{Math.round(B.upgradeApplyFactor * 100)}% of the plane price per plane</span></h4>
      <div className="actions">
        {ups.filter(u => sim.researched.has(u.id)).map(u => {
          const todo = sim.planes.filter(p => !p.upgrades.includes(u.upgrade!));
          const cost = todo.reduce((s, p) => s + sim.upgradeCost(p), 0);
          return <button key={u.id} className="btn" disabled={!todo.length} onClick={() => act(() => { const n = sim.applyUpgradeFleet(u.upgrade!); return n < todo.length ? `Upgraded ${n} of ${todo.length}: not enough cash` : null; })}>
            {u.name}: {todo.length} planes · {money(cost)}</button>;
        })}
        {!ups.some(u => sim.researched.has(u.id)) && <span className="dim">No upgrades researched yet.</span>}
      </div>
      <AircraftTypes />
    </Modal>
  );
}

const seatKm = (t: { costPerKm: number; seats: number }) => t.costPerKm / t.seats; // rated per seat: per km would punish big planes

/** Lower is better: the cheapest unlocked type fills the bar. */
const CostBar = ({ v, ut }: { v: number; ut: AircraftType[] }) =>
  <Bar v={Math.min(...ut.map(seatKm))} of={v} fmt={() => `$${v.toFixed(3)}`} title="Per seat-km; the cheapest of your types is 100%" />;

function AircraftTypes() {
  const { sim } = useGame();
  const ut = sim.unlockedTypes();
  return (
    <>
      <h4>Aircraft types</h4>
      <div className="table-wrap types"><table><thead><tr><th>Type</th><th className="num">Seats</th><th className="num">Speed</th><th className="num">Range</th><th className="num">Runway</th><th className="num">Cost / seat-km</th><th className="num">Price</th></tr></thead>
        <tbody>{AIRCRAFT.map(t => (
          <tr key={t.id} className={ut.includes(t) ? '' : 'dim'}><td>{t.name}</td>
            {([['seats', `${t.seats}`], ['speed', `${t.speed} km/h`], ['range', `${num(t.range)} km`]] as const).map(([k, s]) => <td key={k} className="num">{ut.includes(t) ? <Bar v={t[k]} of={Math.max(...ut.map(x => x[k]))} fmt={() => s} /> : s}</td>)}
            <td className="num">{num(t.runway)} m</td>
            <td className="num">{ut.includes(t) ? <CostBar v={seatKm(t)} ut={ut} /> : `$${seatKm(t).toFixed(3)}`}</td><td className="num">{money(t.price)}</td></tr>
        ))}</tbody></table></div>
    </>
  );
}

export function ExpandDialog() {
  const { sim, act, select, setDialog } = useGame();
  const rows = sim.nearestCountries(5).map(r => ({ ...r, name: sim.countries.get(r.cc)?.name ?? r.cc, pop: sim.countries.get(r.cc)?.pop ?? 0, airports: sim.airportsByCountry.get(r.cc)!.length, price: sim.countryPrice(r.cc) }));
  const next = sim.upcoming[0] && sim.airports[sim.upcoming[0].i];
  const openNext = () => act(() => {
    const i = sim.openNextAirport();
    if (typeof i === 'string') return i;
    setDialog(null); select({ kind: 'airport', i });
  });
  return (
    <Modal wide title="Expand" onClose={() => setDialog(null)}>
      <div className="toolbar">
        <button className="btn primary" disabled={!sim.canOpenNext()} title={sim.canOpenNext() ? 'Opens right away instead of on its planned date' : 'No airports left to open in your countries'} onClick={openNext}>
          {next ? `Open ${next.city} (${next.iata}) now` : 'Open next airport now'}</button>
        <span className="dim">Nearest countries in reach of your aircraft. Others can be unlocked from the map{sim.mustExpand && '. Your next country is free'}</span>
      </div>
      <SortTable rows={rows} initial="km" asc rowKey={r => r.cc} onRow={r => select({ kind: 'country', cc: r.cc })} empty="No countries in reach" cols={[
        { key: 'name', label: 'Country', value: r => r.name, render: r => <b>{r.name}</b> },
        { key: 'km', label: 'Distance', title: 'Between your nearest airport and theirs', num: true, value: r => r.km, render: r => `${num(r.km)} km` },
        { key: 'pop', label: 'Population', num: true, value: r => r.pop, render: r => `${r.pop.toFixed(1)}M` },
        { key: 'ap', label: 'Airports', title: 'They open by themselves once the country is yours', num: true, value: r => r.airports },
        { key: 'act', label: '', value: r => r.price, render: r => <button className="btn small primary" onClick={e => { e.stopPropagation(); act(() => sim.unlockCountry(r.cc)); }}>{r.price ? `Unlock ${money(r.price)}` : 'Choose (free)'}</button> },
      ]} />
    </Modal>
  );
}

/** Start: pick a country only. Its largest airports are given (shown on the globe, not listed). */
export function StartScreen({ saves, onResume, onDelete, onStart, onPreview }: { saves: SavedRun[]; onResume(r: SavedRun): void; onDelete(key: string): void; onStart(cc: string, ids: number[]): void; onPreview(cc: string): void }) {
  const { sim } = useGame();
  const countries = useMemo(() => sim.startCountries().map(cc => ({ cc, name: sim.countries.get(cc)?.name ?? cc }))
    .sort((a, b) => a.name.localeCompare(b.name)), [sim]);
  const [cc, setCc] = useState<string | null>(null);
  const full = saves.length >= MAX_SAVES;
  const [q, setQ] = useState('');
  const pick = (c: string) => { setCc(c); onPreview(c); };
  return (
    <div className="start glass">
      <h1>Orthodrome <span className="dim">prototype</span></h1>
      {saves.length > 0 && <>
        <h4>Saved games <span className="dim">{saves.length} of {MAX_SAVES}</span></h4>
        {saves.map(r => {
          const s = r.sim, home = s && [...s.ownedCountries][0], name = home ? s.countries.get(home)?.name ?? home : 'Cannot be loaded';
          return (
            <div key={r.key} className="save">
              <button className="btn" disabled={!s} title="Continue this game" onClick={() => onResume(r)}>
                <span className="row-label">{name}{s && <small>{s.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })} · {num(s.unlocked.size)} airports · {money(s.cash)}</small>}</span>
              </button>
              <button className="icon" title="Delete this game" aria-label={`Delete saved game: ${name}`} onClick={() => { if (confirm(`Delete this saved game (${name})?`)) onDelete(r.key); }}>✕</button>
            </div>
          );
        })}
        <h4>New game</h4>
      </>}
      <p className="dim">Pick a home country to start your airline in 1950. You get its {B.startAirports} largest airports, {money(B.startCash)} and the Sparrow 20.</p>
      <input placeholder="Search country…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="list">
        {countries.filter(c => !q || c.name.toLowerCase().includes(q.toLowerCase())).map(c => (
          <div key={c.cc} className={'row' + (c.cc === cc ? ' active' : '')} onClick={() => pick(c.cc)}>
            <div className="row-main"><div className="row-label">{c.name}</div></div>
          </div>
        ))}
      </div>
      {full && <p className="dim">All {MAX_SAVES} saves are in use. Delete one to start a new airline.</p>}
      <button className="btn primary big" disabled={!cc || full} onClick={() => cc && onStart(cc, sim.startAirports(cc))}>Start airline</button>
    </div>
  );
}
