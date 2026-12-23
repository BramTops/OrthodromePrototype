// Generic multi-rate scheduler in game time. No game knowledge.
// Systems run in registration order. A system runs in full when one of its signals was raised (by a command or an
// earlier system this tick; a later system's signal reaches it next tick), or when its period has fully elapsed;
// a sliced system otherwise processes one slice per elapsed period/slices, round-robin.
// Wall-clock time is only measured for stats, never used for logic, so runs stay deterministic.

export interface RunCtx {
  day: number; // game day at the end of this tick
  dt: number; // game days since this system last ran
  slice: number | null; // null = full run, else the slice to process, 0..slices-1
  slices: number;
  emit(signal: string): void;
  log(msg: string): void;
}

export interface SystemDef<E> {
  id: string;
  on?: string[]; // signals that trigger a full run
  every?: number; // game days between periodic runs; 0 = every tick; omitted = signals only
  slices?: number; // split each periodic run over this many smaller runs
  run(env: E, ctx: RunCtx): void;
}

export interface SystemStats { id: string; runs: number; totalMs: number; lastMs: number; maxMs: number; lastDay: number }
export interface LogEntry { day: number; msg: string }

const LOG_SIZE = 64; // entries kept per system
const EPS = 1e-9; // float slack when comparing accumulated game days

interface Slot<E> {
  def: SystemDef<E>;
  slices: number;
  interval: number; // game days between slice runs
  anchor: number | null; // day the current period started
  lastRun: number | null;
  nextSlice: number;
  pending: boolean;
  stats: SystemStats;
  logs: LogEntry[];
  ctx: RunCtx;
}

export class Scheduler<E> {
  private readonly slots: Slot<E>[] = [];
  private readonly bySignal = new Map<string, Slot<E>[]>();

  constructor(defs: SystemDef<E>[]) {
    for (const def of defs) {
      const slices = def.slices ?? 1;
      const slot: Slot<E> = {
        def, slices, interval: (def.every ?? 0) / slices, anchor: null, lastRun: null, nextSlice: 0, pending: false,
        stats: { id: def.id, runs: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastDay: 0 }, logs: [],
        ctx: {
          day: 0, dt: 0, slice: null, slices,
          emit: s => this.signal(s),
          log: msg => { slot.logs.push({ day: slot.ctx.day, msg }); if (slot.logs.length > LOG_SIZE) slot.logs.shift(); },
        },
      };
      this.slots.push(slot);
      for (const s of def.on ?? []) {
        if (!this.bySignal.has(s)) this.bySignal.set(s, []);
        this.bySignal.get(s)!.push(slot);
      }
    }
  }

  /** Mark every system listening to `name` to run in full on its next turn. */
  signal(name: string) { for (const s of this.bySignal.get(name) ?? []) s.pending = true; }

  /** Run whatever is due at game day `day`, the end of a tick of length `dt`. */
  step(env: E, day: number, dt: number) {
    for (const slot of this.slots) {
      const every = slot.def.every;
      slot.anchor ??= day - dt;
      slot.lastRun ??= day - dt;
      const due = every === undefined ? 0 : every === 0 ? slot.slices : Math.floor((day - slot.anchor) / slot.interval + EPS);
      if (slot.pending || due >= slot.slices) {
        slot.anchor = day;
        this.exec(env, slot, day, null);
      } else {
        for (let k = 0; k < due; k++) {
          slot.anchor += slot.interval;
          this.exec(env, slot, day, slot.nextSlice);
          slot.nextSlice = (slot.nextSlice + 1) % slot.slices;
        }
      }
    }
  }

  private exec(env: E, slot: Slot<E>, day: number, slice: number | null) {
    slot.pending = false; // before run: a system may re-signal itself for the next tick
    const c = slot.ctx;
    c.day = day; c.dt = day - slot.lastRun!; c.slice = slice;
    const t0 = performance.now();
    slot.def.run(env, c);
    const ms = performance.now() - t0;
    const st = slot.stats;
    st.runs++; st.totalMs += ms; st.lastMs = ms; st.maxMs = Math.max(st.maxMs, ms); st.lastDay = day;
    slot.lastRun = day;
  }

  stats(): SystemStats[] { return this.slots.map(s => ({ ...s.stats })); }
  logs(id: string): LogEntry[] { return [...(this.slots.find(s => s.def.id === id)?.logs ?? [])]; }

  /** Human-readable table of all systems, for the console and simtest. */
  report(): string {
    const rows = this.slots.map(({ def, stats: s }) => {
      const when = [def.on?.length ? `on ${def.on.join(',')}` : '', def.every === 0 ? 'every tick'
        : def.every !== undefined ? `every ${+(def.every * 24).toFixed(2)}h${def.slices ? `/${def.slices}` : ''}` : ''].filter(Boolean).join(' + ');
      return `${def.id.padEnd(13)} ${String(s.runs).padStart(7)} ${(s.runs ? s.totalMs / s.runs : 0).toFixed(3).padStart(8)} ${s.maxMs.toFixed(3).padStart(8)} ${s.totalMs.toFixed(1).padStart(8)}  ${when}`;
    });
    return ['system           runs   avg ms   max ms total ms  trigger', ...rows].join('\n');
  }
}
