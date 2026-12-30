// Shots and settings stay on this phone.
let db;
const open = () => db ||= new Promise((ok, no) => {
  const r = indexedDB.open('golf', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('shots', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; no(r.error); };
});
const tx = async (mode, fn) => { const d = await open(); return new Promise((ok, no) => {
  const t = d.transaction('shots', mode), r = fn(t.objectStore('shots'));
  t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };
export const saveShot = s => tx('readwrite', o => o.put(s));
export const deleteShot = id => tx('readwrite', o => o.delete(id));
export const allShots = async () => (await tx('readonly', o => o.getAll())).sort((a, b) => b.id - a.id);

const DEFAULTS = { club: '7 iron', view: 'face', hand: 'R', altitudeFt: 0, refIn: 48, slomoFps: 240, cal: null };
export const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('golf') || '{}') };
export const set = patch => { Object.assign(settings, patch); localStorage.setItem('golf', JSON.stringify(settings)); };
