import { Color } from 'three';

export type ColorMode = 'saturation' | 'profit' | 'demand';

type Stop = [number, string];
const ramp = (stops: Stop[], v: number): Color => {
  if (v <= stops[0][0]) return new Color(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    const [x1, c1] = stops[i];
    if (v <= x1) {
      const [x0, c0] = stops[i - 1];
      return new Color(c0).lerp(new Color(c1), (v - x0) / (x1 - x0));
    }
  }
  return new Color(stops[stops.length - 1][1]);
};

export const LEGEND: Record<ColorMode, { stops: Stop[]; labels: [string, string] }> = {
  saturation: { stops: [[0, '#4cc9f0'], [0.5, '#80ed99'], [0.85, '#ffd166'], [1, '#ef476f']], labels: ['empty', 'full'] },
  profit: { stops: [[-1, '#ef476f'], [0, '#9aa5b1'], [1, '#06d6a0']], labels: ['loss', 'profit'] },
  demand: { stops: [[0, '#4cc9f0'], [1, '#80ed99'], [1.5, '#ffd166'], [2.5, '#ef476f']], labels: ['spare seats', 'unmet demand'] },
};

/** value: saturation 0..1, profit $/day, demand = desired/capacity */
export function arcColor(mode: ColorMode, value: number): Color {
  if (mode === 'profit') return ramp(LEGEND.profit.stops, Math.max(-1, Math.min(1, value / 5000)));
  return ramp(LEGEND[mode].stops, value);
}

export function legendGradient(mode: ColorMode): string {
  const s = LEGEND[mode].stops, lo = s[0][0], hi = s[s.length - 1][0];
  return `linear-gradient(90deg, ${s.map(([x, c]) => `${c} ${((x - lo) / (hi - lo)) * 100}%`).join(', ')})`;
}
