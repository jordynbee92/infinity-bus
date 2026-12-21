// Game rules. No drawing and no clock: every tap resolves at once to a settled
// state, so how fast someone taps can never change what happens.

export const LENGTH = {S: 2, M: 3, L: 4};      // cells
export const CAPACITY = {S: 4, M: 6, L: 9};    // rows of passengers
export const SEATS_PER_ROW = 4;
export const BASE_SPOTS = 4;
export const MAX_SPOTS = 7;
const D = Math.SQRT1_2;
export const STEP = {U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0], UR: [D, -D], UL: [-D, -D], DR: [D, D], DL: [-D, D]};
export const WIDTH = .86;                       // of a bus, in cells; its length also gives up the same gap

export const isAngled = dir => dir.length === 2;

// The ground a bus covers: center, unit vector the way it points, half its length and width.
// x, y is the top left cell of a straight bus, but the center of an angled one.
export function rect(bus, width = WIDTH) {
  const [ux, uy] = STEP[bus.dir], n = LENGTH[bus.size], turned = isAngled(bus.dir);
  return {
    x: bus.x + (turned ? 0 : ux ? n / 2 : .5), y: bus.y + (turned ? 0 : uy ? n / 2 : .5),
    ux, uy, long: (n - 1 + WIDTH) / 2, wide: width / 2,
  };
}

// Two rectangles are apart if some side of one has all of the other beyond it.
export function overlaps(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const reach = (r, x, y) => r.long * Math.abs(r.ux * x + r.uy * y) + r.wide * Math.abs(r.ux * y - r.uy * x);
  for (const [x, y] of [[a.ux, a.uy], [-a.uy, a.ux], [b.ux, b.uy], [-b.uy, b.ux]])
    if (Math.abs(dx * x + dy * y) >= reach(a, x, y) + reach(b, x, y) - 1e-9) return false;
  return true;
}

// Would `bus`, driving off the way it points, hit `other`?
const FAR = 100;
export function inPath(bus, other, width = .8) {
  const r = rect(bus, width), ahead = r.long + FAR / 2;
  return overlaps({...r, x: r.x + r.ux * ahead, y: r.y + r.uy * ahead, long: FAR / 2}, rect(other));
}

// Buses never move within the lot, so who can block whom is fixed per level.
const blockerCache = new WeakMap();
export function blockers(level) {
  let all = blockerCache.get(level);
  if (all) return all;
  const ground = level.buses.map(b => rect(b));
  all = level.buses.map((b, i) => {
    const me = ground[i], ahead = id => (ground[id].x - me.x) * me.ux + (ground[id].y - me.y) * me.uy;
    return level.buses.filter(o => o !== b && inPath(b, o)).map(o => o.id).sort((p, q) => ahead(p) - ahead(q));   // nearest first
  });
  blockerCache.set(level, all);
  return all;
}

export function newGame(level) {
  const s = {
    level,
    lot: level.buses.map(b => b.id),
    here: new Uint8Array(level.buses.length).fill(1),   // here[id]: still in the lot
    parked: Array(BASE_SPOTS).fill(null),
    order: [],                                          // parked ids, earliest first
    loop: Array(level.colors).fill(0),                  // rows per color
    queue: {i: 0, left: level.queue[0]?.[1] ?? 0},      // current block, rows left in it
    status: 'playing',
  };
  settle(s, []);
  return s;
}

const copy = s => ({
  ...s, lot: [...s.lot], here: s.here.slice(), parked: s.parked.map(p => p && {...p}),
  order: [...s.order], loop: [...s.loop], queue: {...s.queue},
});

export function canExit(s, id) {
  return !!s.here[id] && blockers(s.level)[id].every(b => !s.here[b]);
}

export function tap(s, id) {
  if (s.status !== 'playing' || !s.here[id]) return {state: s, events: []};
  const by = blockers(s.level)[id].find(b => s.here[b]);
  if (by !== undefined) return {state: s, events: [{type: 'bump', id, by}]};
  const n = copy(s), bus = s.level.buses[id], spot = n.parked.indexOf(null);
  n.here[id] = 0;
  n.lot.splice(n.lot.indexOf(id), 1);
  n.parked[spot] = {id, color: bus.color, left: CAPACITY[bus.size]};
  n.order.push(id);
  const events = [{type: 'park', id, spot}];
  settle(n, events);
  return {state: n, events};
}

export function openSpot(s) {
  if (s.parked.length >= MAX_SPOTS || s.status === 'won') return s;
  const n = copy(s);
  n.parked.push(null);
  n.status = 'playing';
  return n;
}

function settle(s, events) {
  for (let changed = true; changed;) {
    changed = refill(s, events);
    for (const id of [...s.order]) {
      const spot = s.parked.findIndex(p => p?.id === id), p = s.parked[spot];
      const rows = Math.min(p.left, s.loop[p.color]);
      if (!rows) continue;
      changed = true;
      p.left -= rows;
      s.loop[p.color] -= rows;
      events.push({type: 'board', id, spot, color: p.color, rows});
      if (!p.left) {
        s.parked[spot] = null;
        s.order.splice(s.order.indexOf(id), 1);
        events.push({type: 'leave', id, spot});
      }
    }
  }
  if (!s.lot.length && !s.order.length) s.status = 'won';
  else s.status = s.parked.includes(null) ? 'playing' : 'stuck';
  if (s.status !== 'playing') events.push({type: s.status});
}

function refill(s, events) {
  let room = s.level.loopCap - s.loop.reduce((a, b) => a + b, 0), any = false;
  while (room > 0 && s.queue.i < s.level.queue.length) {
    const block = s.queue.i, color = s.level.queue[block][0], rows = Math.min(room, s.queue.left);
    s.loop[color] += rows;
    s.queue.left -= rows;
    room -= rows;
    any = true;
    events.push({type: 'enter', block, color, rows});
    if (!s.queue.left) s.queue = {i: block + 1, left: s.level.queue[block + 1]?.[1] ?? 0};
  }
  return any;
}

// Every other bus that has to leave before this one can.
export function inTheWay(s, id) {
  const all = blockers(s.level), seen = new Set([id]), todo = [id];
  while (todo.length) for (const b of all[todo.pop()]) if (s.here[b] && !seen.has(b)) { seen.add(b); todo.push(b); }
  seen.delete(id);
  return seen;
}

// How deeply the easiest-to-reach bus of a color is buried.
export function depth(s, color) {
  let best = Infinity;
  for (const id of s.lot) if (s.level.buses[id].color === color) best = Math.min(best, inTheWay(s, id).size);
  return best;
}

export function neededColors(s) {
  const out = [];
  s.loop.forEach((rows, c) => { if (rows && !s.parked.some(p => p?.color === c)) out.push(c); });
  return out;
}

// A hidden bus shows its color once its way out is clear.
export const isMystery = (s, id) => s.level.buses[id].hidden && !canExit(s, id);
