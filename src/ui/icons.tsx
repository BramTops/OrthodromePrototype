// Entity icons (own designs, 24-unit grid, currentColor): airport = control tower, connection = arc between two
// airports, airplane = top-down silhouette. Distinct shapes, so they read at 14-16 px without colour.
import type { SVGProps } from 'react';

const Svg = (p: SVGProps<SVGSVGElement>) => <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden className="ico" {...p} />;

export const AirportIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M7 3h10l-1.5 5h-7z" fill="currentColor" fillOpacity={0.35} />
    <path d="M10 8v13M14 8v13M6 21h12M12 3V1.5" />
  </Svg>
);

export const DestinationIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
    <path d="M12 21.5C8 16.5 5.5 13 5.5 9.5a6.5 6.5 0 0 1 13 0c0 3.5-2.5 7-6.5 12z" fill="currentColor" fillOpacity={0.35} />
    <circle cx="12" cy="9.5" r="2.2" fill="currentColor" stroke="none" />
  </Svg>
);

export const RouteIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
    <path d="M5 18C7 8 17 8 19 18" strokeDasharray="0.1 3.2" strokeWidth={2.2} />
    <circle cx="5" cy="18" r="2.4" fill="currentColor" stroke="none" />
    <circle cx="19" cy="18" r="2.4" fill="currentColor" stroke="none" />
  </Svg>
);

export const PlaneIcon = () => (
  <Svg fill="currentColor">
    <path d="M12 1.8c.9 0 1.5 1 1.5 2.2v5.3l8 4.6v2.1l-8-2.3v4.6l2.4 1.8v1.7L12 20.9l-3.9 1v-1.7l2.4-1.8v-4.6l-8 2.3V14l8-4.6V4c0-1.2.6-2.2 1.5-2.2z" />
  </Svg>
);

export const ResearchIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3" />
    <path d="M7.5 15h9l2.5 5H5z" fill="currentColor" fillOpacity={0.35} stroke="none" />
  </Svg>
);

export const ExpandIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M12.5 20.5A8.5 8.5 0 1 1 20.5 11" fill="currentColor" fillOpacity={0.2} />
    <path d="M3.5 12h11M12 3.5c-5 5-5 12 0 17M12 3.5c2.6 2.6 3.8 5.3 3.8 8M18 15v6M15 18h6" />
  </Svg>
);

export const StatsIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M5 20v-7h3.5v7zM10.25 20V4h3.5v16zM15.5 20V9.5H19V20z" fill="currentColor" fillOpacity={0.35} />
    <path d="M3 20h18" />
  </Svg>
);

export const LayersIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M12 3l9 5-9 5-9-5z" fill="currentColor" fillOpacity={0.35} />
    <path d="M3 12.5l9 5 9-5M3 17l9 5 9-5" />
  </Svg>
);

export const ThoughtIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
    <path d="M7.5 16a4 4 0 0 1-1-7.8A5.5 5.5 0 0 1 17 7.3a4.4 4.4 0 0 1 .5 8.7z" fill="currentColor" fillOpacity={0.35} />
    <circle cx="8" cy="19.3" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="5" cy="21.7" r="0.9" fill="currentColor" stroke="none" />
  </Svg>
);

export const TrashIcon = () => (
  <Svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
    <path d="M6 7l1 13.5h10L18 7z" fill="currentColor" fillOpacity={0.2} />
    <path d="M4 7h16M9 7V4h6v3M10 11v6M14 11v6" />
  </Svg>
);
