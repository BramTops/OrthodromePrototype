import { createContext, useContext } from 'react';
import type { Selection } from '../globe/Globe';
import type { Sim } from '../sim/sim';

export type Dialog =
  | { kind: 'connection'; from: number }
  | { kind: 'research' }
  | { kind: 'expand' }
  | null;

export interface Ctx {
  sim: Sim;
  sel: Selection;
  /** Select and fly the globe to it. */
  select(s: Selection, fly?: boolean): void;
  /** Runs a sim command; a string result is shown as an error toast. */
  act(fn: () => unknown): void;
  dialog: Dialog;
  setDialog(d: Dialog): void;
}

export const SimCtx = createContext<Ctx>(null!);
export const useGame = () => useContext(SimCtx);
