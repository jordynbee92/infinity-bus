// Progress, kept on this device only. Never throws: a broken save means a fresh start.
// {unlocked, done: [levels], current: level or null, saves: {level: {taps, spots}}}

export const KEY = 'infinity-bus';
const LAST = 100;
const isLevel = n => Number.isInteger(n) && n >= 1 && n <= LAST;

export function load() {
  const fresh = {unlocked: 1, done: [], current: null, saves: {}};
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (!d || !isLevel(d.unlocked) || !Array.isArray(d.done)) return fresh;
    const saves = Object.entries(d.saves ?? {}).filter(([n, v]) => isLevel(+n) && Array.isArray(v?.taps));
    return {unlocked: d.unlocked, done: d.done.filter(isLevel), current: isLevel(d.current) ? d.current : null, saves: Object.fromEntries(saves)};
  } catch { return fresh; }
}

export function save(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* play on without saving */ }
}

export function finish(data, n) {
  const {[n]: over, ...saves} = data.saves;
  return {unlocked: Math.max(data.unlocked, Math.min(n + 1, LAST)), done: [...new Set([...data.done, n])], current: null, saves};
}
