// Switchable effects of the 3D world, stored in the browser.
export const FX = { locked: 'Dim locked countries', ground: 'Ground detail', fine: 'Sharp terrain', waves: 'Waves', trees: 'Trees', buildings: 'Buildings', wind: 'Wind', clouds: 'Clouds', shadows: 'Object shadows', lights: 'Lights', smoke: 'Construction smoke', trails: 'Plane trails' };
export type FxId = keyof typeof FX;
/** Kept by the low preset: the look of the world, and dimming, which saves work. */
const LOW: FxId[] = ['locked', 'trees', 'buildings'];

const KEY = 'orthodrome.fxOff';
const off = new Set((localStorage.getItem(KEY) ?? '').split(','));
export const fxOn = (id: FxId) => !off.has(id);
export function setFx(id: FxId, on: boolean) {
  if (on) off.delete(id); else off.add(id);
  localStorage.setItem(KEY, [...off].filter(Boolean).join());
}

export type Quality = 'low' | 'high';
const wanted = (id: FxId, q: Quality) => q === 'high' || LOW.includes(id);
export const setQuality = (q: Quality) => { for (const id of Object.keys(FX) as FxId[]) setFx(id, wanted(id, q)); };
/** Whether the switches are as this preset sets them. */
export const isQuality = (q: Quality) => (Object.keys(FX) as FxId[]).every(id => fxOn(id) === wanted(id, q));
