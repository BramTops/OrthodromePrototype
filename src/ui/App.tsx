import { pageview } from '@vercel/analytics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, type Selection } from '../globe/Globe';
import { LEGEND, type ColorMode } from '../globe/colors';
import { loadWorld, type WorldAssets } from '../globe/world/ground';
import { serialize } from '../sim/save';
import { Sim } from '../sim/sim';
import { pickAirports } from '../sim/subset';
import { money, num, type WorldData } from '../sim/types';
import { DetailPanel } from './cards';
import { SimCtx, useShown, type Ctx, type Dialog } from './ctx';
import { costParts, ExpandDialog, ResearchDialog, StartScreen } from './dialogs';
import { sample, SAMPLE_MS } from './metrics';
import { Notifications } from './Notifications';
import { KINDS, redAlert, track, type Kind, type Tracker } from './triggers';
import { BottomBar, isList, MapMenu, Notices, personalBest, SPEEDS, type AaMode, type ListId } from './panels';
import { loadSaves, newSaveKey, type SavedRun } from './saves';
import { submitScore } from './scores';
import { StatsDialog } from './stats';
import { play, type SoundName } from './sound';
import { ThoughtBubble } from './ThoughtBubble';
import { useThoughts } from './thoughts';

/** Pacing: at 1x one game hour passes per 4 real seconds (a ~150 km Sparrow round trip takes ~15 s). The sim advances in
 *  fixed steps of 1/8 game hour (half a real second at 1x), fine enough for queues to drain visibly during boarding. */
const GAME_HOURS_PER_SEC = 1 / 4;
const STEP_HOURS = 1 / 8;
const MAX_TICKS_PER_FRAME = 64; // catch-up cap so a slow frame cannot snowball; 60x needs 120 ticks/s, a 0.25 s frame at 60x needs 30
const UI_REFRESH_MS = 200; // React panels re-render at most this often from sim ticks (player actions refresh at once)

const AA_KEY = 'orthodrome.aa';
const readAa = (): AaMode => {
  const v = localStorage.getItem(AA_KEY);
  if (v === 'off' || v === 'msaa' || v === 'smaa') return v;
  return localStorage.getItem('orthodrome.smaa') === '1' ? 'smaa' : 'msaa';
};
// Hidden tabs get no animation frames and throttled timers, except in a worker. Shorter than the 0.25 s cap on a clock step.
const HIDDEN_CLOCK = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 200)'], { type: 'text/javascript' }));
const AUTOSAVE_MS = 30_000; // also saved whenever the tab is hidden, reloaded or closed

let playingViewed = false; // '/playing' is reported to Vercel Analytics once per page load, airports on every select

export function App() {
  const [sim, setSim] = useState<Sim | null>(null);
  const [bootError, setBootError] = useState<Error | null>(null);
  const [saveKey, setSaveKey] = useState(newSaveKey); // where the current run is saved
  const [saves, setSaves] = useState<SavedRun[]>([]); // offered on the start screen
  // Console debugging: sim.state, sim.scheduler.report(), sim.scheduler.logs('routing')
  useEffect(() => { (window as unknown as { sim: Sim | null }).sim = sim; }, [sim]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all(['airports', 'countries'].map(async f => {
      const path = `/data/${f}.json`;
      try {
        const response = await fetch(path, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (error) {
        throw new Error(`Could not load ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }))
      .then(([airports, countries]) => {
        if (signal.aborted) return;
        const q = new URLSearchParams(location.search);
        const seed = Number(q.get('seed') ?? Date.now() % 1e9); // ?seed=123 replays a world
        const s = new Sim({ airports, countries } as WorldData, { seed, airports: pickAirports(airports, seed) });
        // Dev shortcut: ?demo=DE skips the start screen with 3 airports and 2 routes
        const demo = q.get('demo');
        if (demo && s.startCountries().includes(demo)) {
          const ids = s.startAirports(demo);
          s.startGame(demo, ids);
          for (const b of [ids[1], ids[2]]) s.openRoute(ids[0], b);
          s.flush();
        }
        setSaves(loadSaves({ airports, countries }));
        setSim(s);
      })
      .catch(error => {
        if (!signal.aborted) setBootError(error instanceof Error ? error : new Error(String(error)));
      });
    return () => controller.abort();
  }, []);
  // The error boundary only catches render-time errors, not rejected promises in effects.
  if (bootError) throw bootError;
  if (!sim) return <div className="loading">Loading world…</div>;
  return <Game sim={sim} saveKey={saveKey} saves={saves} onResume={r => { setSaveKey(r.key); setSim(r.sim); }}
    onDelete={key => { localStorage.removeItem(key); setSaves(saves.filter(r => r.key !== key)); }} />;
}

/** Popup while dragging a new connection: price for the distance so far, or for the airport the drag snapped to. */
function quote(sim: Sim, from: number, to: number | null, km: number): { html: string; ok: boolean } {
  const c = to === null ? sim.connectionCost(km, sim.runway(from)) : sim.routeCheck(from, to);
  const why = c.reason || (sim.cash < ('cost' in c ? c.cost : c.total) ? 'Not enough cash' : '');
  const name = (i: number) => sim.airports[i].iata;
  const demand = to === null ? 0 : sim.appearing(from, to) + sim.appearing(to, from), gain = to === null ? 0 : sim.previewConnect(from, to);
  const opens = Math.max(...sim.upcoming.filter(u => u.i === from || u.i === to).map(u => u.day)); // -Infinity: both are open
  return {
    ok: !why,
    html: `<b>${name(from)} – ${to === null ? '…' : `${name(to)} ${sim.airports[to].shortName}`}</b> <span>${num(km)} km</span>`
      + (c.plane ? `<br><strong>${money('cost' in c ? c.cost : c.total)}</strong><span>of ${money(sim.cash)} cash</span><br><span>${costParts(c)}</span>` : '')
      + (demand ? `<br><span>Demand ${num(demand)}/day</span>` : '')
      + (gain ? `<br><span>+${gain} connected airport${gain > 1 ? 's' : ''}</span>` : '')
      + (opens > 0 ? `<br><span>Starts at the opening, ${sim.dateText(opens)}</span>` : '')
      + (why ? `<em>${why}</em>` : ''),
  };
}

/** Handles the new notifications: plays the sound of the most important news, selects the first one when nothing is selected,
 *  and says whether one of them puts the game back to 1x. */
function hearNews(sim: Sim, tracker: Tracker, seen: { open: number; must: boolean }, select: (s: Selection) => void, selected: Selection): boolean {
  const news = tracker.news.splice(0), has = (k: Kind) => news.some(n => n.kind === k);
  // An opening and a country to pick are heard but are no notification. Not for a new or loaded game
  const opened = seen.open > 0 && sim.unlocked.size > seen.open, must = seen.open > 0 && sim.mustExpand && !seen.must;
  seen.open = sim.unlocked.size; seen.must = sim.mustExpand;
  const sound: SoundName | null = has('drain') ? 'alarm' : has('over') ? 'warning' : must ? 'expand' : opened ? 'airport' : has('soon') ? 'announce' : null;
  if (sound) play(sound);
  if (news.length && !selected) select({ kind: 'airport', i: news[0].i, auto: true });
  return news.some(n => KINDS[n.kind].slows);
}

function GameOver({ sim }: { sim: Sim }) {
  useEffect(() => play('gameOver'), []);
  return (
    <div className="gameover" role="alertdialog" aria-label="Game over">
      <div className="glass">
        <h1>Game over</h1>
        <p>Overflowing airports and travellers with too many layovers brought your reputation to 0.</p>
        <p className="dim">You connected {num(sim.best)} airports in {num(sim.day)} days. Your best on this world: {num(personalBest(sim))}.</p>
        <button autoFocus className="btn primary big" onClick={() => location.reload()}>New game</button>
      </div>
    </div>
  );
}

function Game({ sim: active, saveKey, saves, onResume, onDelete }: { sim: Sim; saveKey: string; saves: SavedRun[]; onResume(r: SavedRun): void; onDelete(key: string): void }) {
  const [preview, setPreview] = useState<SavedRun | null>(null);
  const [choosing, setChoosing] = useState(false);
  const sim = preview?.sim ?? active;
  const intro = !active.started && !choosing && !preview;
  const globeEl = useRef<HTMLDivElement>(null);
  const perf = useRef<HTMLOutputElement>(null);
  const globe = useRef<Globe | null>(null);
  const [version, setVersion] = useState(0);
  const [sel, setSel] = useState<Selection>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [list, setList] = useShown<ListId | null>(sim, 'list', null, l => l === null || isList(l));
  const [mode, setMode] = useShown<ColorMode>(sim, 'routeColours', 'saturation', m => m in LEGEND);
  const [speed, setSpeed] = useState(1);
  const [toast, setToast] = useState<string | null>(null);
  const [aa, setAa] = useState<AaMode>(readAa);
  const msaa = aa === 'msaa';
  const [assets, setAssets] = useState<WorldAssets | null>(null); // 3D world data
  const [noWorld, setNoWorld] = useState(false); // it could not be loaded
  const viewpoint = useRef<Globe['viewpoint'] | null>(null);
  const speedRef = useRef<number | null>(speed);
  speedRef.current = preview ? null : speed;
  // Per `sim`, like the game loop: resuming a previewed save keeps that loop running
  const [tracker, heard] = useMemo<[Tracker, { open: number; must: boolean }]>(() => [{ known: new Map(), news: [] }, { open: 0, must: false }], [sim]);
  const slowStart = useRef(false); // something needed attention while paused: the game resumes at 1x, whatever speed is picked
  const selected = useRef(sel);
  selected.current = sel;
  const connect = useRef<(a: number, b: number) => void>(() => {});
  const running = active.started && !active.over && !active.mustExpand && !preview && speed > 0;
  const mind = useThoughts(active, running, speed <= 2); // faster planes would drag their bubbles across the map

  const select = useCallback((s: Selection) => setSel(s), []);
  const pick = useCallback((s: Selection) => { play('select'); setSel(s); }, []); // on the globe
  const fail = useCallback((text: string) => { play('error'); setToast(text); }, []);
  const changeSpeed = useCallback((s: number) => {
    if (s > 1 && redAlert(sim, tracker)) return fail('No faster than 1× while an airport is losing you reputation');
    if (s && slowStart.current) { s = 1; slowStart.current = false; }
    if (s !== speedRef.current) play(s ? 'speed' : 'pause', s ? 1 + SPEEDS.indexOf(s) / 8 : 1); // faster sounds higher
    setSpeed(s);
  }, [sim, tracker]);
  const changeAa = useCallback((m: AaMode) => { localStorage.setItem(AA_KEY, m); setAa(m); }, []);
  useEffect(() => { loadWorld().then(setAssets, () => setNoWorld(true)); }, []);

  useEffect(() => {
    if (!assets) return;
    const g = new Globe(globeEl.current!, sim.airports, [...sim.countries.values()], {
      onAirport: i => pick(sim.started ? { kind: 'airport', i } : { kind: 'country', cc: sim.airports[i].cc }),
      onRoute: id => pick({ kind: 'route', id }),
      onCountry: cc => { if (sim.started || sim.startCountries().includes(cc)) pick({ kind: 'country', cc }); },
      onEmpty: () => { if (selected.current) play('close'); select(null); },
      onConnect: (a, b) => connect.current(a, b),
      onDrag: play,
      quote: (from, to, km) => quote(sim, from, to, km),
    }, assets, viewpoint.current, msaa);
    globe.current = g;
    const meter = perf.current!;
    let since = 0, frames = 0, stalls = 0, worst = 0, simMs = 0;
    const reset = (now: number) => {
      since = now;
      frames = stalls = worst = simMs = 0;
      g.profile = meter.hidden ? null : { draws: 0, renderMs: 0 };
    };
    const toggle = (e: KeyboardEvent) => {
      if (e.code !== 'F3' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      if (e.repeat) return;
      meter.hidden = !meter.hidden;
      meter.textContent = 'Measuring…';
      reset(performance.now());
    };
    if (!meter.hidden) reset(performance.now()); // still open after switching MSAA
    window.addEventListener('keydown', toggle);
    // Game clock: whole game hours are simulated, the leftover fraction only animates planes
    let last = performance.now(), acc = 0, seen = -1, checked = -1, raf = 0, lastUi = 0, lastSample = 0;
    const step = (now: number) => {
      const start = g.profile ? performance.now() : 0;
      const gap = now - last;
      const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
      last = now;
      if (sim.started && !sim.over && speedRef.current !== null) sim.state.playtime += dt;
      if (sim.started && !sim.over && !sim.mustExpand && speedRef.current !== null && speedRef.current > 0) {
        acc += dt * speedRef.current * GAME_HOURS_PER_SEC / STEP_HOURS; // in steps
        for (let n = 0; acc >= 1 && n < MAX_TICKS_PER_FRAME && !sim.mustExpand; n++) { sim.tick(STEP_HOURS / 24); acc -= 1; }
        acc = Math.min(acc, 1); // drop time beyond the catch-up cap instead of queueing it
      }
      if (sim.started && speedRef.current !== null && sim.version !== checked) {
        checked = sim.version;
        track(sim, tracker);
      }
      // Every frame: the notification panel may have been the one to find the news
      if (sim.started && speedRef.current !== null && hearNews(sim, tracker, heard, select, selected.current)) {
        if (speedRef.current === 0) slowStart.current = true;
        setSpeed(s => Math.min(s, 1)); // stays paused when paused
      }
      if (speedRef.current !== null && speedRef.current > 1 && redAlert(sim, tracker)) setSpeed(s => Math.min(s, 1)); // a red warning can return without being news
      g.setClock(sim.day + acc * STEP_HOURS / 24);
      const refresh = sim.version !== seen && now - lastUi >= UI_REFRESH_MS;
      // Also right before a refresh: the bars show sampled values, which would otherwise be a step behind now and then
      if (sim.started && speedRef.current !== null && (refresh || now - lastSample >= SAMPLE_MS)) { lastSample = now; sample(sim, now); }
      if (g.profile) {
        simMs += performance.now() - start;
        frames++;
        if (gap > 50) stalls++;
        worst = Math.max(worst, gap);
        const seconds = (now - since) / 1000;
        if (seconds >= 1) {
          const { draws, renderMs } = g.profile;
          meter.textContent = [
            `Browser ${Math.round(frames / seconds)} fps · Globe ${Math.round(draws / seconds)} fps`,
            `Stalls >50 ms: ${stalls} · Max gap ${Math.round(worst)} ms`,
            `CPU render ${(renderMs / (draws || 1)).toFixed(2)} ms/draw · Sim ${(simMs / seconds).toFixed(1)} ms/s`,
          ].join('\n');
          reset(now);
        }
      }
      if (refresh) { seen = sim.version; lastUi = now; setVersion(sim.version); }
    };
    const loop = (now: number) => { raf = requestAnimationFrame(loop); step(now); };
    raf = requestAnimationFrame(loop);
    const hiddenClock = new Worker(HIDDEN_CLOCK);
    // Not while paused: a paused game in a hidden tab is not being played
    hiddenClock.onmessage = () => { if (document.hidden && speedRef.current && !sim.mustExpand) step(performance.now()); };
    return () => { hiddenClock.terminate(); window.removeEventListener('keydown', toggle); cancelAnimationFrame(raf); viewpoint.current = g.viewpoint; g.dispose(); globe.current = null; };
  }, [sim, select, pick, assets, msaa]);

  useEffect(() => { globe.current?.setSmaa(aa === 'smaa'); }, [sim, aa, assets]);
  useEffect(() => { globe.current?.update(sim, sel, mode); }, [sim, sel, mode, version, assets, msaa]);
  useEffect(() => { globe.current?.setBubbles(mind.thoughts.filter(t => !t.leaving)); }, [sim, mind.thoughts, assets, msaa]);
  // Camera follows the selection (nothing selected = all unlocked airports). Runs after commit so the open detail panel is measurable.
  useEffect(() => { globe.current?.frameSelection(sel, intro); }, [sel, sim, active.started, intro, assets]);

  const isDemo = new URLSearchParams(location.search).has('demo');

  useEffect(() => {
    if (!active.started || isDemo) return;
    if (!playingViewed) { playingViewed = true; pageview({ route: '/playing', path: '/playing' }); }
    if (sel?.kind === 'airport' && !sel.auto) pageview({ route: '/playing/airport/[code]', path: `/playing/airport/${active.airports[sel.i].iata}` });
  }, [active, active.started, sel, isDemo]);

  useEffect(() => {
    if (isDemo) return; // starts by itself, would fill up the saves
    const save = () => {
      if (!active.started) return;
      personalBest(sim); // records it
      try {
        if (sim.over) localStorage.removeItem(saveKey);
        else localStorage.setItem(saveKey, serialize(sim));
      } catch { fail('The game could not be saved in this browser'); }
      submitScore(sim);
    };
    const hide = () => { if (document.hidden) save(); };
    const timer = setInterval(save, AUTOSAVE_MS);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', save); // closing a tab that is already hidden
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', save); };
  }, [active, sim, saveKey, isDemo]);

  useEffect(() => {
    if (!active.over || isDemo) return;
    try { localStorage.removeItem(saveKey); } catch {}
    submitScore(active);
  }, [active, active.over, saveKey, isDemo]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!active.started) return;
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); if (!sim.mustExpand) changeSpeed(speedRef.current ? 0 : 1); }
      else if (e.key >= '1' && e.key <= '6') { if (!sim.mustExpand) changeSpeed(SPEEDS[Number(e.key)]); }
      else if (e.key === 'Escape') { if (dialog || sel || list) play('close'); if (dialog) setDialog(null); else if (sel) setSel(null); else setList(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, sim, dialog, sel, list, changeSpeed]);

  const act = useCallback((fn: () => unknown, sound?: SoundName) => {
    const r = fn();
    sim.flush();
    if (typeof r === 'string') fail(r);
    else if (sound) play(sound);
    setVersion(v => v + 1);
    return typeof r !== 'string';
  }, [sim]);

  connect.current = (a, b) => act(() => {
    const id = sim.openRoute(a, b);
    if (typeof id === 'string') return id;
    select({ kind: 'route', id });
  }, 'connect');

  const ctx: Ctx = { sim, sel, select, act, planeAt: (op, km) => globe.current?.planeAt(op, km), dialog, setDialog };
  return (
    <SimCtx.Provider value={ctx}>
      <div className="globe" inert={intro || !!preview} ref={globeEl} />
      {!intro && !preview && <MapMenu mode={mode} setMode={setMode} aa={aa} setAa={changeAa} onFx={() => { globe.current?.applyFx(); globe.current?.update(sim, sel, mode); }} started={active.started}>{active.started && <Notifications tracker={tracker} />}</MapMenu>}
      <output hidden ref={perf} className="perf" aria-live="off" />
      {active.started ? (
        <div className="hud">
          <div className="stage">
            <Notices />
            <ThoughtBubble {...mind} running={running} />
            <DetailPanel />
            {dialog?.kind === 'research' && <ResearchDialog />}
            {dialog?.kind === 'expand' && <ExpandDialog />}
            {dialog?.kind === 'stats' && <StatsDialog />}
          </div>
          <BottomBar speed={sim.mustExpand ? 0 : speed} slow={redAlert(sim, tracker)} setSpeed={changeSpeed} list={list} setList={setList} />
        </div>
      ) : (
        <StartScreen saves={saves} preview={preview} setPreview={setPreview} choosing={choosing}
          choose={v => { setSel(null); setChoosing(v); }}
          onResume={r => {
            setPreview(null);
            if (r.sim && !isDemo) {
              try { localStorage.setItem(r.key, serialize(r.sim)); } catch {}
              submitScore(r.sim);
            }
            onResume(r);
          }}
          onDelete={onDelete} onPreview={cc => select({ kind: 'country', cc })}
          onStart={(cc, ids) => {
            act(() => sim.startGame(cc, ids), 'start');
            if (sim.started && !isDemo) {
              try { localStorage.setItem(saveKey, serialize(sim)); } catch {}
              submitScore(sim);
            }
            setSel(null);
          }} />
      )}
      {active.over && <GameOver sim={sim} />}
      {(noWorld || toast) && <div className="toast">{noWorld ? 'The 3D world could not be loaded. Reload the page to try again.' : toast}</div>}
    </SimCtx.Provider>
  );
}
