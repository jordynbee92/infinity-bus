// Finds winning lines, and plays like a person who sometimes slips.
import {tap, canExit, newGame, neededColors, depth} from './engine.js';
import {rng} from './rng.js';

const key = s => s.here.join('') + s.parked.map(p => p ? p.id + ':' + p.left : '').sort().join();

// Lower is better: few spots tied up, few seats still waiting, needed buses close by.
function cost(s) {
  let c = 0;
  for (const p of s.parked) if (p) c += 6 + p.left;
  for (const color of neededColors(s)) c += Math.min(depth(s, color), 6);
  return c;
}

// Every win takes exactly one tap per bus, so search level by level, keeping the
// most promising positions, and widen until a win is found or nothing was dropped.
export function solve(start, {maxNodes = 60000} = {}) {
  if (start.status === 'won') return [];
  let nodes = 0;
  for (let width = 4; ; width *= 5) {
    let dropped = false, front = [{s: start, path: null}];
    while (front.length) {
      const next = new Map();
      for (const {s, path} of front) for (const id of s.lot) {
        if (!canExit(s, id)) continue;
        const n = tap(s, id).state, step = {id, path};
        nodes++;
        if (n.status === 'won') return unwind(step);
        if (n.status === 'stuck') continue;
        const k = key(n);
        if (!next.has(k)) next.set(k, {s: n, path: step, cost: cost(n)});
      }
      front = [...next.values()];
      if (front.length > width) { front.sort((a, b) => a.cost - b.cost).length = width; dropped = true; }
      if (nodes > maxNodes) return null;
    }
    if (!dropped) return null;
  }
}

function unwind(step) {
  const out = [];
  for (; step; step = step.path) out.push(step.id);
  return out.reverse();
}

export function hint(s) {
  return solve(s, {maxNodes: 15000})?.[0] ?? null;
}

export function botPlay(level, {seed, slip}) {
  const random = rng(seed), states = [newGame(level)];
  let s = states[0];
  while (s.status === 'playing') {
    const open = random.shuffle(s.lot.filter(id => canExit(s, id)));
    let pick = open[0];
    if (random() >= slip) {
      const rows = id => s.loop[level.buses[id].color];
      for (const id of open) if (rows(id) > rows(pick)) pick = id;
    }
    s = tap(s, pick).state;
    states.push(s);
  }
  return {won: s.status === 'won', states};
}
