export interface Airport {
  i: number; iata: string; name: string; city: string; shortName: string; cc: string;
  lat: number; lon: number; large: boolean; runway: number; pop: number;
}

export interface Country { cc: string; name: string; pop: number; rings: number[][][] }

export interface WorldData { airports: Airport[]; countries: Country[] }

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const dp = (b.lat - a.lat) * r, dl = (b.lon - a.lon) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dl / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function money(v: number): string {
  const s = v < 0 ? '-' : '', a = Math.abs(v);
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `${s}$${Math.round(a)}`;
}

export function num(v: number): string {
  return Math.round(v).toLocaleString('en-US');
}
