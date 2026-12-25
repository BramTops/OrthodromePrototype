// Sound effects, synthesized with Web Audio: no audio files, works offline. Everything is tuned to C major pentatonic, so
// effects that overlap still sound fine together.

/** One tone, or with `noise` a band of noise around `f`. Slides to `to`. Times in seconds after the start of the effect. */
interface Note { f: number; to?: number; at?: number; len: number; vol?: number; type?: OscillatorType; noise?: boolean }

const C4 = 261.6, G4 = 392, A4 = 440, C5 = 523.3, D5 = 587.3, E5 = 659.3, G5 = 784, A5 = 880, C6 = 1046.5, E6 = 1318.5, G6 = 1568, C7 = 2093;
/** Notes one after another, `gap` seconds apart. */
const run = (fs: number[], gap: number, len: number, vol: number, type: OscillatorType = 'triangle', at = 0): Note[] => fs.map((f, i) => ({ f, at: at + i * gap, len, vol, type }));

const SOUNDS = {
  // Interface
  click: [{ f: 1100, to: 700, len: 0.05, vol: 0.4, type: 'triangle' }],
  toggle: [{ f: G5, len: 0.05, vol: 0.28, type: 'triangle' }, { f: C6, at: 0.035, len: 0.06, vol: 0.24, type: 'triangle' }],
  open: [{ f: 420, to: 840, len: 0.09, vol: 0.3 }, { f: 1400, to: 3200, len: 0.09, vol: 0.15, noise: true }],
  close: [{ f: 760, to: 380, len: 0.09, vol: 0.3 }, { f: 2800, to: 1200, len: 0.09, vol: 0.13, noise: true }],
  type: [{ f: 2400, len: 0.035, vol: 0.7, noise: true }],
  remove: [{ f: 300, to: 110, len: 0.16, vol: 0.28, type: 'triangle' }, { f: 1500, to: 400, len: 0.14, vol: 0.14, noise: true }],
  error: [{ f: 196, len: 0.1, vol: 0.13, type: 'square' }, { f: 155.6, at: 0.11, len: 0.17, vol: 0.13, type: 'square' }],
  pause: run([E5, A4], 0.07, 0.12, 0.2),
  speed: run([A4, E5], 0.05, 0.1, 0.18),
  // Globe
  select: [{ f: C6, len: 0.11, vol: 0.24 }, { f: G6, at: 0.03, len: 0.13, vol: 0.08 }],
  grab: [{ f: 260, to: 520, len: 0.1, vol: 0.22 }],
  snap: [{ f: 1800, len: 0.03, vol: 0.4, noise: true }, { f: A5, len: 0.08, vol: 0.34, type: 'triangle' }],
  unsnap: [{ f: A5, to: 500, len: 0.07, vol: 0.26, type: 'triangle' }],
  cancel: [{ f: 480, to: 220, len: 0.13, vol: 0.2 }],
  // Commands
  connect: [{ f: 400, to: 3000, len: 0.55, vol: 0.12, noise: true }, ...run([C5, G5, C6, E6], 0.08, 0.28, 0.17)], // a plane taking off
  buy: [{ f: 5000, len: 0.04, vol: 0.14, noise: true }, ...run([E6, C7], 0.07, 0.28, 0.13, 'sine', 0.02)],
  sell: [...run([C7, G6, E6], 0.05, 0.14, 0.11, 'sine'), { f: 5000, at: 0.15, len: 0.05, vol: 0.12, noise: true }],
  upgrade: [{ f: 300, to: 1200, len: 0.2, vol: 0.08, type: 'triangle' }, ...run([G5, A5, C6], 0.07, 0.2, 0.16, 'triangle', 0.06)],
  research: [...run([C5, D5, E5, G5, A5, C6], 0.055, 0.25, 0.13), { f: E6, at: 0.33, len: 0.6, vol: 0.1 }, { f: G6, at: 0.33, len: 0.6, vol: 0.07 }],
  unlock: [...run([G4, C5, E5], 0.1, 0.22, 0.17), ...run([C5, E5, G5, C6], 0, 0.7, 0.09, 'triangle', 0.3)],
  start: [{ f: 200, to: 2600, len: 1, vol: 0.14, noise: true }, ...run([C4, G4, C5, E5, G5], 0.13, 0.4, 0.15), ...run([C5, G5, C6], 0, 0.9, 0.1, 'triangle', 0.65)],
  // Events of the simulation
  announce: [{ f: G5, len: 0.45, vol: 0.18 }, { f: E5, at: 0.18, len: 0.45, vol: 0.18 }, { f: C5, at: 0.36, len: 0.7, vol: 0.18 }], // airport gong
  airport: [...run([C5, E5, G5], 0.1, 0.35, 0.17, 'sine'), { f: C6, at: 0.3, len: 0.8, vol: 0.18 }],
  expand: run([C5, G5, C5, G5, C6], 0.12, 0.35, 0.16),
  warning: run([A5, E5, A5, E5], 0.13, 0.15, 0.16),
  alarm: run([A5, 622.3, A5, 622.3, A5, 622.3], 0.11, 0.12, 0.09, 'square'),
  gameOver: [...run([G4, 370, 329.6, 293.7], 0.24, 0.45, 0.18), { f: 130.8, to: 65.4, at: 0.96, len: 1.5, vol: 0.3, type: 'triangle' }],
} satisfies Record<string, Note[]>;
export type SoundName = keyof typeof SOUNDS;

const KEY = 'orthodrome.sound';
let on = localStorage.getItem(KEY) !== 'off';
let audio: { ctx: AudioContext; out: AudioNode; noise: AudioBuffer } | null = null;
let played = false; // during the current click

export const soundOn = () => on;
export function setSoundOn(v: boolean) { on = v; localStorage.setItem(KEY, v ? 'on' : 'off'); }

function init() {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const out = ctx.createDynamicsCompressor(); // several effects at once do not clip
  out.connect(ctx.destination);
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return { ctx, out, noise };
}

/** `pitch` multiplies the frequencies. */
export function play(name: SoundName, pitch = 1) {
  played = true;
  if (!on || !navigator.userActivation.hasBeenActive) return; // browsers block audio until the first input; it would all play at once then
  const { ctx, out, noise } = (audio ??= init());
  if (ctx.state !== 'running') void ctx.resume();
  for (const n of SOUNDS[name] as Note[]) {
    const t = ctx.currentTime + (n.at ?? 0), end = t + n.len, gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(n.vol ?? 0.2, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    gain.connect(out);
    let source: AudioScheduledSourceNode, f: AudioParam;
    if (n.noise) {
      const s = source = ctx.createBufferSource(), band = ctx.createBiquadFilter();
      s.buffer = noise; s.loop = true;
      band.type = 'bandpass'; f = band.frequency;
      s.connect(band).connect(gain);
    } else {
      const s = source = ctx.createOscillator();
      s.type = n.type ?? 'sine'; f = s.frequency;
      s.connect(gain);
    }
    f.setValueAtTime(n.f * pitch, t);
    if (n.to) f.exponentialRampToValueAtTime(n.to * pitch, end);
    source.start(t); source.stop(end);
  }
}

/** Default sound of whatever is clicked, unless its handler plays its own. */
function clickSound(target: EventTarget | null): SoundName | null {
  const el = (target as Element).closest?.('button, select, tr.click, .drow, .item.related, .dismiss-saves, .table-wrap:not(.types) th');
  if (!el) return null;
  if (el.matches('.icon, .return, .dismiss-saves')) return 'close';
  if (el.matches('.seg button, th, .chip')) return 'toggle';
  const state = el.getAttribute('aria-expanded') ?? el.getAttribute('aria-pressed');
  return state ? (state === 'true' ? 'close' : 'open') : 'click';
}
/** Gives every control a sound; call once. */
export function listenForClicks() {
  let next: SoundName | null = null;
  // Picked before the handlers change the state of the control, played after them
  window.addEventListener('click', e => { played = false; next = clickSound(e.target); }, true);
  window.addEventListener('click', () => { if (next && !played) play(next); });
  window.addEventListener('input', e => play((e.target as Element).matches('select') ? 'toggle' : 'type'));
}
