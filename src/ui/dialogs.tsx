import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
    .filter(b => !q || `${b.iata} ${b.shortName} ${b.city} ${b.name} ${sim.countries.get(b.cc)?.name}`.toLowerCase().includes(q.toLowerCase()))
    .map(b => ({ b, demand: sim.appearing(from, b.i) + sim.appearing(b.i, from), gain: sim.previewConnect(from, b.i), opens: sim.upcoming.find(u => u.i === b.i)?.day, chk: sim.routeCheck(from, b.i) }));
  const open = (b: number) => act(() => {
    const id = sim.openRoute(from, b);
    if (typeof id === 'string') return id;
    setDialog(null);
    select({ kind: 'route', id });
    return null;
  });
  return (
    <Modal wide title={<>New connection from {A.iata} <span className="dim">{A.shortName}</span></>} onClose={() => setDialog(null)}>
      <div className="toolbar">
        <input autoFocus placeholder="Filter destinations…" value={q} onChange={e => setQ(e.target.value)} />
        <span className="dim">Reach of your best aircraft: {num(sim.reach())} km · cash {money(sim.cash)}</span>
      </div>
      <SortTable rows={rows} initial="demand" rowKey={r => r.b.i} cols={[
        { key: 'dest', label: 'Destination', value: r => r.b.iata, render: r => <><b>{r.b.iata}</b> {r.b.shortName} <span className="dim">{sim.countries.get(r.b.cc)?.name}{r.opens !== undefined && ` · opens ${sim.dateText(r.opens)}`}</span></> },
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
          {next ? `Open ${next.shortName} (${next.iata}) now` : 'Open next airport now'}</button>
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

function homeName({ sim }: SavedRun) {
  if (!sim) return 'Cannot be loaded';
  const home = [...sim.ownedCountries][0];
  return sim.countries.get(home)?.name ?? home;
}

export function StartScreen({ saves, preview, setPreview, choosing, choose, onResume, onDelete, onStart, onPreview }: {
  saves: SavedRun[]; preview: SavedRun | null; setPreview(r: SavedRun | null): void;
  choosing: boolean; choose(v: boolean): void; onResume(r: SavedRun): void; onDelete(key: string): void;
  onStart(cc: string, ids: number[]): void; onPreview(cc: string): void;
}) {
  const { sim, sel } = useGame();
  const [popup, setPopup] = useState<'saves' | 'help' | null>(null);
  const [q, setQ] = useState('');
  const cc = sel?.kind === 'country' ? sel.cc : null;
  const countries = useMemo(() => choosing ? sim.startCountries().map(cc => ({ cc, name: sim.countries.get(cc)?.name ?? cc }))
    .sort((a, b) => a.name.localeCompare(b.name)) : [], [sim, choosing]);
  const full = saves.length >= MAX_SAVES;
  const back = () => {
    if (preview) { setPreview(null); setPopup('saves'); }
    else if (choosing) { choose(false); setQ(''); }
    else setPopup(null);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') back(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (preview || choosing) return (
    <section className="start glass">
      <button className="return" onClick={back}>&larr; {preview ? 'Saved games' : 'Main menu'}</button>
      {preview ? <>
        <h1>{homeName(preview)}</h1>
        <p>{sim.date.toLocaleDateString('en-GB', { timeZone: 'UTC' })} &middot; {money(sim.cash)}</p>
        <div className="dim">{sim.unlocked.size} airports &middot; {sim.routes.length} routes</div>
        <button className="btn primary big" onClick={() => onResume(preview)}>Continue &rarr;</button>
      </> : <>
        <h1>Choose your home country</h1>
        <p className="dim">Select on the globe or search below. Start in 1950 with {B.startAirports} airports, {money(B.startCash)} and the Sparrow 20.</p>
        <input aria-label="Search countries" placeholder="Search countries..." value={q} onChange={e => setQ(e.target.value)} />
        <div className="list">
          {countries.filter(c => c.name.toLowerCase().includes(q.trim().toLowerCase())).map(c => (
            <button key={c.cc} className={'row' + (c.cc === cc ? ' active' : '')} onClick={() => onPreview(c.cc)}>{c.name}</button>
          ))}
        </div>
        {full && <p>All {MAX_SAVES} slots are full. Delete a save under Resume to start.</p>}
        <button className="btn primary big" disabled={!cc || full} onClick={() => cc && onStart(cc, sim.startAirports(cc))}>
          {cc ? 'Start in ' + sim.countries.get(cc)?.name : 'Start airline'}
        </button>
      </>}
    </section>
  );

  return <main className="splash">
    <div className="launch" inert={popup === 'help'}>
      <h1><svg viewBox="0 0 520 60" aria-hidden="true">
        <path d="M8 55 Q210 -22 437 30" fill="none" stroke="currentColor" strokeWidth="2"/>
        <path transform="translate(439 30) rotate(13)" d="M0 -3 19 -3 4 -24 11 -24 36 -4 53 -4 Q67 0 53 4 L36 4 11 24 4 24 19 3 0 3 -8 10 -12 10 -8 0 -12 -10 -8 -10Z" fill="currentColor"/>
      </svg>Orthodrome</h1>
      <nav>
        <button onClick={() => { setPopup(null); choose(true); }}>New game <span>&rarr;</span></button>
        <button aria-expanded={popup === 'saves'} onClick={() => setPopup(popup === 'saves' ? null : 'saves')}>Resume <small>{saves.length}/{MAX_SAVES} &#9652;</small></button>
        <button onClick={() => setPopup('help')}>Instructions <span>?</span></button>
      </nav>
      {popup === 'saves' && <>
        <div className="dismiss-saves" onClick={back} />
        <section className="slots glass" aria-label="Saved games">
          {Array.from({ length: MAX_SAVES }, (_, i) => {
            const r = saves[i];
            if (!r) return <div key={i} className="save empty"><strong>0{i + 1}</strong> Empty slot</div>;
            const s = r.sim, name = homeName(r);
            const created = Number(r.key.split('.')[2]);
            return <div key={r.key} className="save">
              <button className="btn" disabled={!s} onClick={() => { setPopup(null); setPreview(r); }}>
                <strong>0{i + 1}</strong>
                <span className="row-label">{name} {s && <>&middot; {s.date.toLocaleDateString('en-GB', { timeZone: 'UTC' })}
                  <small>{s.unlocked.size} airports &middot; {s.routes.length} routes &middot; {money(s.cash)}</small></>}
                  {!!created && <small>Started {new Date(created).toLocaleString()}</small>}
                </span>
              </button>
              <button className="icon" aria-label={'Delete save ' + (i + 1)} onClick={() => { if (confirm('Delete save ' + (i + 1) + ' (' + name + ')?')) onDelete(r.key); }}>&times;</button>
            </div>;
          })}
        </section>
      </>}
    </div>
    {popup === 'help' && <Modal title="How to play" onClose={back}>
        <p><b>Build your network.</b> Choose a home country. Drag from one airport to another to see the route cost. Release to open the route.</p>
        <p><b>Keep queues moving.</b> Connect new airports and add capacity on busy routes. Red warnings mean you are losing reputation. At zero, the game ends.</p>
        <p><b>Explore.</b> Drag the globe to turn it and scroll to zoom. Select airports and routes for details. Press Space to pause or resume.</p>
        <p className="dim">Games save automatically in this browser.</p>
    </Modal>}
  </main>;
}
