// Run order = dependency order: a signal reaches later systems in the same tick.
import type { SystemDef } from '../scheduler.ts';
import type { Env } from '../state.ts';
import { capacity } from './capacity.ts';
import { economy } from './economy.ts';
import { history } from './history.ts';
import { ledger } from './ledger.ts';
import { ops } from './ops.ts';
import { reputation } from './reputation.ts';
import { reroute, routing } from './routing.ts';
import { demand, spawn } from './spawn.ts';
import { worldGrowth } from './worldGrowth.ts';

export const SYSTEMS: SystemDef<Env>[] = [worldGrowth, capacity, routing, reroute, demand, spawn, ops, economy, reputation, ledger, history];
