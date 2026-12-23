// Run order = dependency order: a signal reaches later systems in the same tick.
import type { SystemDef } from '../scheduler';
import type { Env } from '../state';
import { capacity } from './capacity';
import { economy } from './economy';
import { ledger } from './ledger';
import { ops } from './ops';
import { reputation } from './reputation';
import { reroute, routing } from './routing';
import { demand, spawn } from './spawn';
import { worldGrowth } from './worldGrowth';

export const SYSTEMS: SystemDef<Env>[] = [worldGrowth, capacity, routing, reroute, demand, spawn, ops, economy, reputation, ledger];
