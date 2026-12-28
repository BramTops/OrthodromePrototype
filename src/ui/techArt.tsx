// Pictograms of the tech tree (own designs, 24-unit grid, currentColor), by id in RESEARCH. Planes are top-down silhouettes.
import type { ReactNode } from 'react';

const Art = ({ children, fill }: { children: ReactNode; fill?: boolean }) => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden className="ico" {...(fill ? { fill: 'currentColor' } : { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' })}>{children}</svg>
);
const line = (d: string, solid = '') => <Art><path d={d} />{solid && <path d={solid} fill="currentColor" fillOpacity={0.35} />}</Art>;

/** `len` and `r`: length and half width of the body, `at`: engines (distance from the middle), `sweep`: how far the wings point back. */
function plane(len: number, r: number, at: number[], sweep = 0) {
  const top = 12 - len / 2, end = 12 + len / 2, wing = 10.6 - sweep * 0.35, tip = wing + 0.9 + sweep, span = 10.8;
  return (
    <Art fill>
      <rect x={12 - r} y={top} width={2 * r} height={len} rx={r} />
      <path d={`M12 ${wing}L${12 + span} ${tip}v1.5L12 ${wing + 3.6 + sweep * 0.25}L${12 - span} ${tip + 1.5}v-1.5z`} />
      <path d={`M12 ${end - 3.2}l4.2 ${1.6 + sweep * 0.3}v1.2l-4.2-.5l-4.2 .5v-1.2z`} />
      {at.flatMap(x => [x, -x]).map(x => <rect key={x} x={12 + x - 0.8} y={wing + (Math.abs(x) / span) * (0.9 + sweep) - 1.7} width={1.6} height={3.6} rx={0.8} />)}
    </Art>
  );
}

export const ART: Record<string, ReactNode> = {
  sparrow: plane(15, 1.3, [3.8]), heron: plane(17.5, 1.3, [3.8]), pelican: plane(17, 1.7, [4]), albatross: plane(20, 1.4, [3.4, 6.6]),
  kestrel: plane(18.5, 1.7, [3.4, 6.6]), condor: plane(22, 1.5, [3.4, 6.6]), swift: plane(21, 1.8, [3.4, 6.6]), jet: plane(21.5, 1.6, [4, 7], 5), dart: plane(20, 1.8, [4.2], 4.5), titan: plane(22, 2.4, [4.6], 5),
  alloys: line('M4 9l3-3h13l-3 3zM4 9h13v4H4zM17 9l3-3v4l-3 3M7 18l2-2h11l-2 2zM7 18h11v2.500H7z', 'M4 9h13v4H4zM7 18h11v2.500H7z'),
  heat: line('M12 21a6 6 0 0 1-6-6c0-4 3.500-5 3-10 3 1.500 4 4 4 6 1-.5 1.500-1.500 1.500-2.500 2 1.500 3.500 4 3.500 6.500a6 6 0 0 1-6 6z', 'M12 21a3 3 0 0 1-3-3c0-2 2-2.500 2.500-5 2 1 3.500 3 3.500 5a3 3 0 0 1-3 3z'),
  ils: line('M3 20h18M20 4L7 16M7 16l1.500-4M7 16l4.200-.8M14 20l1-3M10 20l.5-1', ''),
  containers: line('M3 6h13l5 5v8H3zM8 6v13M13 6v13M3 19h18', 'M3 6h13l5 5v8H3z'),
  tuning: line('M14.5 6.5a4.5 4.5 0 0 0-6 5.6L3.5 17a2.1 2.1 0 0 0 3 3l5-5a4.5 4.5 0 0 0 5.6-6l-2.8 2.8-2.6-.4-.4-2.6z'),
  turbine: line('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 9.5V3.5M14.2 10.8l5.2-3M14.2 13.2l5.2 3M12 14.5v6M9.8 13.2l-5.2 3M9.8 10.8l-5.2-3', 'M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z'),
  efficiency: line('M12 3c4 4.8 6 7.8 6 11a6 6 0 0 1-12 0c0-3.200 2-6.200 6-11zM9.500 14.500l2 2 3.500-4', 'M12 3c4 4.800 6 7.800 6 11a6 6 0 0 1-12 0c0-3.200 2-6.200 6-11z'),
  swept: line('M12 3v18M12 8L3 17v2.500l9-5M12 8l9 9v2.500l-9-5', 'M12 8L3 17v2.500l9-5zM12 8l9 9v2.500l-9-5z'),
  pressure: line('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 12V7M12 7l-1.800 2M12 7l1.800 2M12 12l4.300 2.500M16.300 14.500l-.8-2.500M16.300 14.500l-2.600.6M12 12l-4.300 2.500M7.700 14.500l.8-2.500M7.700 14.500l2.600.6'),
  tanks: line('M3 9.500C3 7.500 5 6 8 6h8c3 0 5 1.500 5 3.500v5c0 2-2 3.500-5 3.500H8c-3 0-5-1.500-5-3.500zM9 6v12M15 6v12', 'M3 12h18v2.500c0 2-2 3.500-5 3.500H8c-3 0-5-1.500-5-3.500z'),
  atc: line('M7 4h10l-1.500 6h-7zM10 10v11M14 10v11M7 21h10M12 4V2M20 5c1 1.500 1 3.500 0 5M4 5c-1 1.500-1 3.500 0 5', 'M7 4h10l-1.500 6h-7z'),
  radio: line('M12 11l-4 10M12 11l4 10M9.500 17h5M8.500 12.500a5 5 0 0 1 0-6M15.500 12.500a5 5 0 0 0 0-6M5.700 15a9 9 0 0 1 0-11M18.300 15a9 9 0 0 0 0-11', 'M12 8a1.500 1.500 0 1 0 0 3a1.500 1.500 0 1 0 0-3z'),
  radar: line('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.500a4.500 4.500 0 1 0 0 9a4.500 4.500 0 1 0 0-9zM12 12l6.300-6.300M8 8.500h.01M15.500 16h.01', 'M12 12l6.300-6.300A9 9 0 0 1 21 12z'),
  simulator: line('M4 6h12l4 4v5H4zM12 6v4h8M7 15l-2 6M17 15l2 6M7 15l5 6 5-6', 'M12 6h4l4 4h-8z'),
  booking: line('M3 7h18v3.500a1.800 1.800 0 0 0 0 3.500V17H3v-3a1.800 1.800 0 0 0 0-3.500zM15 7v10M6.500 10.500h5M6.500 13.500h3.500', 'M3 7h12v10H3v-3a1.800 1.800 0 0 0 0-3.500z'),
  cabin: line('M7 4h3.500l1.500 9h5.500M7 4l2 13h9M10 17v4M16.500 17v4M12 9.500h4', 'M7 4h3.500l1.500 9h5.500v4H9z'),
  handling: line('M4 8h16v11H4zM9 8V5h6v3M8.500 8v11M15.500 8v11', 'M4 8h16v11H4z'),
  tourist: line('M8.500 5a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5zM16.500 7a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM3.500 19c0-4 2-6 5-6s5 2 5 6zM15.500 14c3 0 5 1.500 5 5h-4', 'M3.500 19c0-4 2-6 5-6s5 2 5 6z'),
  lounges: line('M6 11V8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v3M3.500 12a1.800 1.800 0 0 1 3.500 0v3h10v-3a1.800 1.800 0 0 1 3.500 0v6h-17zM6 18v2M18 18v2', 'M7 15h10v-3a1.800 1.800 0 0 1 3.500 0v6h-17v-6a1.800 1.800 0 0 1 3.500 0z'),
  ads: line('M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 8.500h7M7 12h3M7 15h3M12.500 12H14v3h-1.500z', 'M4 5h13v14H6a2 2 0 0 1-2-2z'),
  agents: line('M4 10l1.500-5h13L20 10M4 10a2.600 2.600 0 0 0 5.300 0a2.600 2.600 0 0 0 5.300 0a2.600 2.600 0 0 0 5.400 0M5.500 12.500V20h13v-7.500M10 20v-4.500h4V20', 'M4 10l1.500-5h13L20 10z'),
  television: line('M3 8h18v11H3zM8 3l4 5 4-5M17.500 11.500v.01M17.500 14.500v.01M6 11h8.500v5H6z', 'M6 11h8.500v5H6z'),
  packages: line('M12 5a8 8 0 0 0-8 7h16a8 8 0 0 0-8-7zM12 5V3.500M12 12v6a2 2 0 0 0 4 0M9 12c0-3 1.200-6 3-7 1.800 1 3 4 3 7', 'M12 5a8 8 0 0 0-8 7h16a8 8 0 0 0-8-7z'),
  club: line('M3 6h18v12H3zM3 9.500h18M12 11l1 2 2.200.2-1.700 1.400.6 2.100-2.100-1.200-2.100 1.200.6-2.100L8.800 13.200 11 13z', 'M3 6h18v3.500H3z'),
  jetset: line('M4 10v4h3l8 4.500v-13L7 10zM7 14l1.500 6h2.500l-1.500-5M18 9a4 4 0 0 1 0 6M20 6.500a8 8 0 0 1 0 11', 'M4 10v4h3l8 4.500v-13L7 10z'),
  stands: line('M3 6h18M6 6v4M12 6v4M18 6v4M4 21l2-8 2 8M10 21l2-8 2 8M16 21l2-8 2 8', 'M3 3.500h18V6H3z'),
  waiting: line('M3 9l9-5 9 5v2H3zM5 11v9M19 11v9M3 20h18M9 20v-4M12 20v-4M15 20v-4M9 14v.01M12 14v.01M15 14v.01', 'M3 9l9-5 9 5v2H3z'),
  piers: line('M4 4h16v4H4zM10 8v13h4V8M10 12H6M14 12h4M10 17H6M14 17h4', 'M4 4h16v4H4zM10 8v13h4V8z'),
  halls: line('M3 20V11c3-6 15-6 18 0v9zM3 11h18M8 20v-6M12 20v-6M16 20v-6', 'M3 11c3-6 15-6 18 0z'),
  terminals: line('M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM12 9V3M14.600 13.500l5.200 3M9.400 13.500l-5.200 3M9.500 3h5M18.500 18.700l2.500-4.300M5.500 18.700L3 14.400', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'),
  concrete: line('M9 3L4 21M15 3l5 18M12 5v2M12 10.500v2.500M12 16.500v3', 'M9 3h6l5 18H4z'),
  longrunway: line('M8 2L3 22M16 2l5 20M12 4v2M12 9v2M12 14v2.500M12 19.500v2M7 2h10', 'M8 2h8l5 20H3z'),
  bypass: line('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 3c2 2.500 2 4.500 0 6.500M21 12c-2.500 2-4.500 2-6.500 0M12 21c-2-2.500-2-4.500 0-6.500M3 12c2.500-2 4.500-2 6.500 0', 'M12 9.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5z'),
  winglets: line('M2 17l13-3c3-.7 4-2.500 6-10-.8 9-1.500 12.500-5 13.500L4 20z', 'M15 14c3-.7 4-2.500 6-10-.8 9-1.500 12.500-5 13.500z'),
  composites: line('M12 3l9 4.500-9 4.500-9-4.500zM3 12l9 4.500 9-4.500M3 16.500L12 21l9-4.500', 'M12 3l9 4.500-9 4.500-9-4.500z'),
  recorder: line('M4 8h12v10H4zM16 10.500h2.500a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H16M7 18v2.500M13 18v2.500M7 11.500h6M7 14.500h4', 'M4 8h12v10H4z'),
  autoland: line('M3 20h18M4 5l9 9M13 14l-4.500-.8M13 14l-.8-4.500M16 8.500a5 5 0 0 1 0 7M18.500 6a8.500 8.500 0 0 1 0 12', ''),
  gps: line('M9.500 9.500l5 5M7 12l5-5 5 5-5 5zM3 9l4-4 2.500 2.500-4 4zM14.500 16.500l4-4L21 15l-4 4zM4 16a5 5 0 0 0 4 4M4 20h.01', 'M7 12l5-5 5 5-5 5z'),
  microchip: line('M6 6h12v12H6zM9 3v3M12 3v3M15 3v3M9 18v3M12 18v3M15 18v3M3 9h3M3 12h3M3 15h3M18 9h3M18 12h3M18 15h3', 'M9 9h6v6H9z'),
  internet: line('M3 4h18v12H3zM8 20h8M12 16v4M9 7.500l6 2.500-2.500 1-1 2.500z', 'M9 7.500l6 2.500-2.500 1-1 2.500z'),
  mobile: line('M7 2.500h10v19H7zM11 19h2M9.500 6h2v2h-2zM13 6h1.500v2M9.500 10h2v2M13 10.500h1.500v2H13zM9.500 14h5', 'M7 2.500h10v19H7z'),
  meals: line('M3 17h18M5 17a7 7 0 0 1 14 0M12 10V8M10.500 8h3M2 20h20M8 5c-1-1 1-1.500 0-3M16 5c-1-1 1-1.500 0-3', 'M5 17a7 7 0 0 1 14 0z'),
  movies: line('M3 10h12v9H3zM15 13l6-3v9l-6-3M6 4a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5zM12 4a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5z', 'M3 10h12v9H3z'),
  jetbridge: line('M2 5h5v15M7 8h9v5H7M16 6.500h3.500v8H16zM12 13v7M10 20h4', 'M7 8h9v5H7z'),
  piano: line('M4 20V9c0-3 2-5 5-5 3.500 0 3 4 6 4.500 3 .5 5 1.500 5 4.500v2H4M20 15v5M12 15v5M7.500 15v2M10 15v2', 'M4 15V9c0-3 2-5 5-5 3.500 0 3 4 6 4.500 3 .5 5 1.500 5 4.500v2z'),
  yield: line('M3 20h18M3 4v16M6 16l4-4 3 2 6-8M19 6h-4M19 6v4', 'M6 16l4-4 3 2 6-8v14H6z'),
  alliance: line('M8 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10zM16 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z', 'M12 9a5 5 0 0 1 0 6a5 5 0 0 1 0-6z'),
  lighting: line('M12 3v18M8 6h8M6.500 11h11M5 16h14M12 6h.01M8.500 20.500h7', ''),
  peoplemover: line('M4 6h16v10H4zM4 11h16M12 6v5M7.500 16v2M16.500 16v2M2 20h20', 'M4 6h16v5H4z'),
};
