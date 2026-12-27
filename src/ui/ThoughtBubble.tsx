import { useGame } from './ctx';
import { TrashIcon } from './icons';
import type { useThoughts } from './thoughts';

/** Top centre: what a passenger thinks now, also shown on the globe at the place itself. A click selects what it is about. */
export function ThoughtBubble({ thoughts, leave, remove, running }: ReturnType<typeof useThoughts> & { running: boolean }) {
  const { sim, select } = useGame();
  return thoughts.map(t => {
    const { to } = t, r = to.kind === 'route' ? sim.routes.find(x => x.id === to.id) : undefined;
    const ends = to.kind === 'airport' ? [to.i] : to.kind === 'journey' ? [to.path[0], to.path[to.path.length - 1]] : r ? [r.a, r.b] : []; // none: closed since
    return (
      // Its animation is the timer: the thought leaves when it ends
      <div key={t.id} className={'thought' + (t.leaving ? ' leaving' : running ? '' : ' paused')} inert={t.leaving}
        onAnimationEnd={e => { if (e.target === e.currentTarget) (t.leaving ? remove : leave)(t.id); }}>
        <button className="cloud" data-tip={`${t.meaning ?? "A passenger's thought"}\nClick to go there`} onClick={() => { if (ends.length) select(to); }}>
          <b>{ends.map(i => sim.airports[i].iata).join(' – ')}</b> {t.text}
        </button>
        <button className="icon" data-tip="Dismiss" aria-label="Dismiss thought" onClick={() => leave(t.id)}><TrashIcon /></button>
        <i /><i />
      </div>
    );
  });
}
