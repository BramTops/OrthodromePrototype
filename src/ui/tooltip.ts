const DELAY_MS = 300;

/** Shows the `data-tip` text of the hovered element next to the pointer. Use it instead of `title`, which gives the browser's own tooltip. */
export function listenForTooltips() {
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  document.body.append(tip);
  let target: HTMLElement | null = null, x = 0, y = 0, timer = 0, raf = 0;

  const hide = () => { clearTimeout(timer); cancelAnimationFrame(raf); tip.style.display = 'none'; };
  // Every frame: the text is live, and the element can disappear under a still pointer
  const frame = () => {
    if (!target?.isConnected) return hide();
    const text = target.dataset.tip ?? '';
    if (tip.textContent !== text) tip.textContent = text;
    tip.style.display = text ? 'block' : 'none';
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = Math.max(4, Math.min(x + 14, innerWidth - w - 4)), top = y + 18 + h > innerHeight ? Math.max(4, y - h - 10) : y + 18;
    tip.style.transform = `translate(${left}px, ${top}px)`;
    raf = requestAnimationFrame(frame);
  };
  const hover = (el: HTMLElement | null) => {
    if (el === target) return;
    hide();
    target = el;
    if (el) timer = window.setTimeout(frame, DELAY_MS);
  };

  document.addEventListener('pointerover', e => hover(e.pointerType === 'touch' ? null : (e.target as Element).closest<HTMLElement>('[data-tip]')));
  document.addEventListener('pointerout', e => { if (!e.relatedTarget) hover(null); }); // left the window
  document.addEventListener('pointermove', e => { x = e.clientX; y = e.clientY; });
  document.addEventListener('pointerdown', hide, true); // stays away until another element is hovered
}
