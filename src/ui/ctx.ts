import { createContext, useContext, useState } from 'react';
import type { Selection } from '../globe/Globe';
import type { Sim } from '../sim/sim';
import type { PlaneOp } from '../sim/state';
import type { SoundName } from './sound';

export type Dialog =
  | { kind: 'research' }
  | { kind: 'expand' }
  | { kind: 'stats' }
  | null;

export interface Ctx {
  sim: Sim;
  sel: Selection;
  /** Select and fly the globe to it. */
  select(s: Selection, fly?: boolean): void;
  /** Runs a sim command; a string result is shown as an error toast. `sound` plays when it worked. Returns whether it worked. */
  act(fn: () => unknown, sound?: SoundName): boolean;
  /** Live place of a plane on its connection (0 = airport a, 1 = b), and on its holding loop (0..1) while in one, or how far along its stop (`gate`: deboarding up to 0.5, then boarding up to 1); undefined while there is no globe. */
  planeAt(op: PlaneOp, km: number): { at: number; loop?: number; gate?: number } | undefined;
  dialog: Dialog;
  setDialog(d: Dialog): void;
}

export const SimCtx = createContext<Ctx>(null!);
export const useGame = () => useContext(SimCtx);

/** Like useState, but remembered in the save. `ok` refuses a saved value this version does not know: `initial` is shown instead. */
export function useShown<T>(sim: Sim, key: string, initial: T, ok: (v: T) => boolean = () => true): [T, (v: T) => void] {
  const [, redraw] = useState(0);
  const saved = sim.state.shown[key] as T | undefined;
  return [saved !== undefined && ok(saved) ? saved : initial, v => { sim.state.shown[key] = v; redraw(n => n + 1); }];
}
