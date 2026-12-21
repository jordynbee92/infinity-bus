// Draws the board. The engine settles each tap at once; here the track really turns, people
// get off only at the exit, and it always ends up where the engine already is.
import {LENGTH, SEATS_PER_ROW, CAPACITY, MAX_SPOTS, STEP, rect, isMystery} from './engine.js';

export const COLORS = [
  ['#ef4056', '#b81d35'], ['#2f7df6', '#1a55b8'], ['#ffc52e', '#cc8f00'], ['#2fb860', '#1b8040'], ['#9a55e8', '#6b2fb0'],
  ['#ff8a2b', '#c75c08'], ['#25c4d9', '#128a9b'], ['#ff7fc0', '#cc4a8e'], ['#8a5a3c', '#5d3922'], ['#fbfaff', '#a9a6c9'],
];
const INK = '#2b2a4c', ROAD = '#4b4a70', ROAD_EDGE = '#ffffff', GROUND = '#dff1ea', LOT = '#f7efe0', LOT_EDGE = '#e6d8bd';
if (!CanvasRenderingContext2D.prototype.roundRect) {  // iPadOS 15 and older
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
  };
}
const markOn = color => color === 9 ? '#4b4a70' : '#fff';   // symbols and arrows; white needs a dark one
const LAP = 4200, IDLE_LAP = 14000;            // ms for one turn of the track, with and without people boarding
const PATIENCE = 2500;                         // ms before a long chain starts to speed up
const HURRY = 1.4;                             // the most it ever speeds up when catching up
const JOIN = .5;                               // where on the track new people step on: the crossing, upper strand
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function symbol(c, kind, x, y, r) {            // one shape per color
  c.beginPath();
  const poly = (n, turn, inner) => {
    const m = inner ? n * 2 : n;
    for (let i = 0; i < m; i++) {
      const a = turn + i * 2 * Math.PI / m, q = inner && i % 2 ? r * inner : r;
      c.lineTo(x + q * Math.cos(a), y + q * Math.sin(a));
    }
    c.closePath();
  };
  switch (kind) {
    case 0: c.moveTo(x, y + r); c.bezierCurveTo(x - r * 1.9, y - r * .3, x - r * .8, y - r * 1.4, x, y - r * .35); c.bezierCurveTo(x + r * .8, y - r * 1.4, x + r * 1.9, y - r * .3, x, y + r); break;
    case 1: c.arc(x, y, r * .85, 0, 7); break;
    case 2: poly(5, -Math.PI / 2, .45); break;
    case 3: poly(3, -Math.PI / 2); break;
    case 4: poly(4, 0); break;
    case 5: c.rect(x - r * .75, y - r * .75, r * 1.5, r * 1.5); break;
    case 6: poly(6, 0); break;
    case 7: for (let i = 0; i < 5; i++) { const a = i * Math.PI * .4 - Math.PI / 2, px = x + r * .55 * Math.cos(a), py = y + r * .55 * Math.sin(a); c.moveTo(px + r * .42, py); c.arc(px, py, r * .42, 0, 7); } break;
    case 8: { const w = r * .34; c.rect(x - w, y - r, w * 2, r * 2); c.rect(x - r, y - w, r - w, w * 2); c.rect(x + w, y - w, r - w, w * 2); } break;
    case 9: c.arc(x, y, r * .95, .5, 5.6); c.arc(x + r * .42, y, r * .62, 5.1, 1.18, true); c.closePath(); break;
  }
  c.fill();
}

export function createBoard(canvas) {
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1, geo = null, level = null, state = null;
  let v = blank(), clock = 0, last = 0, raf = 0, dead = false;
  let busy = false, busyFor = 0, speed = 0, haste = 1, idlers = [];
  let sprites = new Map(), hintId = null, phase = 0;

  function blank() {
    return {lot: [], leaving: [], parked: [], order: [], away: [], tokens: [], hopping: [], queue: {i: 0, left: 0}, bumps: new Map()};
  }

  // ---------- where things go ----------
  function layout() {
    const land = W > H, pad = 10;
    const top = land ? {x: 0, y: 0, w: W * .47, h: H * .68} : {x: 0, y: 0, w: W, h: H * .315};
    const row = land ? {x: 0, y: H * .72, w: W * .47, h: H * .2} : {x: 0, y: H * .325, w: W, h: H * .105};
    const lot = land ? {x: W * .48, y: pad, w: W * .52 - pad, h: H - 2 * pad} : {x: pad, y: H * .45, w: W - 2 * pad, h: H * .55 - pad};
    const cap = level.loopCap, cx = top.x + top.w / 2;
    let r = clamp(top.h / 26, 5, 15);             // radius of one passenger
    const laneH = r * 4.2, roomY = top.h - laneH - 14, cy = top.y + laneH + 8 + roomY / 2;
    const rx = Math.min(top.w / 2 - r * 3 - 6, roomY * 1.5), ry = roomY / 2 - r * 2.7;
    // Gerono's figure eight, walked at an even speed.
    const N = 240, pts = [], len = [0];
    for (let i = 0; i <= N; i++) {
      const t = i / N * 2 * Math.PI;
      pts.push([cx + rx * Math.sin(t), cy + ry * Math.sin(2 * t)]);
      if (i) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    const wide = r * 4.8;
    r = Math.min(r, len[N] / cap / 3.9);
    const at = u => {
      const d = (((u % 1) + 1) % 1) * len[N];
      let lo = 0, hi = N;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (len[m] <= d) lo = m; else hi = m; }
      const f = (d - len[lo]) / (len[hi] - len[lo] || 1), a = pts[lo], b = pts[hi];
      return {x: lerp(a[0], b[0], f), y: lerp(a[1], b[1], f), a: Math.atan2(b[1] - a[1], b[0] - a[0])};
    };
    // The exit is the lowest point of the left loop.
    let low = 0;
    pts.forEach((p, i) => { if (p[0] < cx && (!low || p[1] > pts[low][1])) low = i; });
    const exit = {u: len[low] / len[N], x: pts[low][0], y: pts[low][1]};
    const sw = Math.min(row.w * .92 / MAX_SPOTS, row.h * .8), sx = row.x + (row.w - sw * MAX_SPOTS) / 2;
    const spots = Array.from({length: MAX_SPOTS}, (_, i) => ({x: sx + sw * (i + .5), y: row.y + row.h * .44, w: sw * .84, h: Math.min(row.h * .84, sw * 1.15)}));
    const cell = Math.min(lot.w / (level.w + .4), lot.h / (level.h + .4), 74);
    const lx = lot.x + (lot.w - cell * level.w) / 2, ly = lot.y + (lot.h - cell * level.h) / 2;
    return {land, top, row, lot, laneY: top.y + laneH / 2 + 4, laneH, wide, cx, cy, r, pts, at, exit, spots, cell, lx, ly};
  }

  const busBox = id => {                        // center and size, before turning it the way it points
    const g = rect(level.buses[id]), c = geo.cell;
    return {x: geo.lx + g.x * c, y: geo.ly + g.y * c, ux: g.ux, uy: g.uy, w: LENGTH[level.buses[id].size] * c, h: c};
  };
  const angle = Object.fromEntries(Object.entries(STEP).map(([dir, [x, y]]) => [dir, Math.atan2(y, x)]));
  const mouth = side => ({x: geo.cx + (side ? 1 : -1) * geo.wide * .7, y: geo.laneY});
  const slotAt = slot => geo.at(slot / level.loopCap + phase);

  // ---------- pictures ----------
  function sprite(name, w, h, draw) {
    let s = sprites.get(name);
    if (!s) {
      s = document.createElement('canvas');
      s.width = Math.ceil(w * dpr); s.height = Math.ceil(h * dpr);
      const c = s.getContext('2d'); c.scale(dpr, dpr); draw(c); s.w = w; s.h = h;
      sprites.set(name, s);
    }
    return s;
  }
  function busSprite(color, size, hidden, dir = 'U') {   // faces right; its symbol stays upright once turned
    const c = geo.cell, w = LENGTH[size] * c, h = c;
    return sprite(`b${color}${size}${hidden}${dir}`, w, h, g => {
      const [main, dark] = hidden ? ['#6d6c8f', '#4a4968'] : COLORS[color];
      const m = c * .07, bh = h - 2 * m, rad = c * .2;
      g.fillStyle = 'rgba(43,42,76,.22)'; g.beginPath(); g.roundRect(m * 1.2, m * 1.9, w - 2 * m, bh, rad); g.fill();
      g.fillStyle = dark; g.beginPath(); g.roundRect(m, m, w - 2 * m, bh, rad); g.fill();
      g.fillStyle = main; g.beginPath(); g.roundRect(m, m, w - 2 * m, bh * .88, rad); g.fill();
      g.fillStyle = 'rgba(255,255,255,.22)'; g.beginPath(); g.roundRect(m * 2, m * 1.7, w - 4 * m - c * .2, bh * .2, rad * .5); g.fill();
      g.fillStyle = '#d8f3ff'; g.beginPath(); g.roundRect(w - m - c * .24, h * .24, c * .15, h * .48, c * .05); g.fill();
      g.fillStyle = '#fff8c9'; for (const y of [.17, .74]) { g.beginPath(); g.arc(w - m - c * .06, h * y + h * .04, c * .05, 0, 7); g.fill(); }
      if (color === 9 && !hidden) { g.strokeStyle = dark; g.lineWidth = Math.max(1, c * .035); g.beginPath(); g.roundRect(m, m, w - 2 * m, bh, rad); g.stroke(); }
      g.fillStyle = hidden ? '#fff' : markOn(color);
      g.save(); g.translate(c * .45, h * .48); g.rotate(-angle[dir]);
      if (hidden) { g.font = `800 ${c * .55}px ui-rounded, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 0, c * .03); }
      else symbol(g, color, 0, 0, c * .2);
      g.restore();
      const ax = w - c * 1.18 + (size === 'S' ? c * .1 : 0), ay = h * .48, al = c * (size === 'S' ? .52 : .7), t = c * .075;
      const x0 = size === 'S' ? w - c * .86 - al * .3 : ax - al * .3;
      g.beginPath(); g.moveTo(x0, ay - t); g.lineTo(x0 + al * .5, ay - t); g.lineTo(x0 + al * .5, ay - t * 3); g.lineTo(x0 + al, ay);
      g.lineTo(x0 + al * .5, ay + t * 3); g.lineTo(x0 + al * .5, ay + t); g.lineTo(x0, ay + t); g.fill();
    });
  }
  function personSprite(color) {
    const r = geo.r, s = r * 2.6;
    return sprite('p' + color, s, s, g => {
      const [main, dark] = COLORS[color], x = s / 2, y = s / 2;
      g.fillStyle = 'rgba(43,42,76,.25)'; g.beginPath(); g.ellipse(x, y + r * .75, r * .85, r * .4, 0, 0, 7); g.fill();
      g.fillStyle = dark; g.beginPath(); g.arc(x, y + r * .2, r * .88, 0, 7); g.fill();
      g.fillStyle = main; g.beginPath(); g.arc(x, y - r * .1, r * .85, 0, 7); g.fill();
      if (r > 6) { g.globalAlpha = .9; g.fillStyle = markOn(color); symbol(g, color, x, y - r * .1, r * .42); }
    });
  }
  const stamp = (s, x, y, a = 0, k = 1) => {
    ctx.save(); ctx.translate(x, y); if (a) ctx.rotate(a); if (k !== 1) ctx.scale(k, k);
    ctx.drawImage(s, -s.w / 2, -s.h / 2, s.w, s.h); ctx.restore();
  };
  function rowOfPeople(color, x, y, a, k = 1) {   // a row is two pairs, one behind the other
    const s = personSprite(color), d = geo.r * .94 * k, w = s.w * k, c = Math.cos(a) * d, n = Math.sin(a) * d;
    const at = [[-c + n, -n - c], [c + n, n - c], [-c - n, -n + c], [c - n, n + c]].sort((p, q) => p[1] - q[1]);
    for (const [dx, dy] of at) ctx.drawImage(s, x + dx - w / 2, y + dy - w / 2, w, w);
  }
  function road(points, width, color) {
    ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; ctx.stroke();
  }

  // ---------- drawing ----------
  function tokenPos(t) {
    const p = slotAt(t.slot);
    if (!t.from) return p;
    const f = ease(clamp((clock - t.t0) / t.dur, 0, 1));
    if (f >= 1) t.from = null;
    return {x: lerp(t.fx, p.x, f), y: lerp(t.fy, p.y, f), a: p.a};
  }
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = GROUND; ctx.fillRect(0, 0, W, H);
    const {top, pts, lot, cell, wide} = geo, rim = wide + 8, k = .74;

    // waiting lines and track, drawn as one road
    const y = geo.laneY, gap = geo.r * 3.85 * k, N = pts.length, right = top.x + top.w;
    const lane = [[top.x - 5, y], [right, y]], ramp = [[geo.cx, y], [geo.cx, geo.cy]], track = [...pts, pts[1]];
    const {exit, row} = geo, out = [[exit.x, exit.y], [exit.x, row.y + 2]];
    for (const [w, c] of [[rim, ROAD_EDGE], [wide, ROAD]]) { road(lane, w * k, c); road(ramp, w * k, c); road(track, w, c); road(out, w * .8, c); }
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath();   // this way out
    { const q = geo.r * 1.1, ay = Math.max(row.y - q * 1.3, exit.y + wide * .5); ctx.moveTo(exit.x - q, ay); ctx.lineTo(exit.x + q, ay); ctx.lineTo(exit.x, ay + q * 1.1); ctx.fill(); }
    ctx.save(); ctx.beginPath(); ctx.rect(top.x, top.y, top.w, top.h); ctx.clip();
    for (const side of [0, 1]) {
      let n = 0, x = 0;
      for (let i = v.queue.i; i < level.queue.length && x < top.w / 2; i++) {
        if (i % 2 !== side) continue;
        const rows = i === v.queue.i ? v.queue.left : level.queue[i][1];
        for (let j = 0; j < rows && x < top.w / 2; j++, n++) {
          x = wide * .7 + n * gap;
          rowOfPeople(level.queue[i][0], geo.cx + (side ? x : -x), y, 0, k);
        }
      }
    }
    ctx.restore();
    const all = v.tokens.map(t => ({t, p: tokenPos(t)})), mid = N >> 1, span = N >> 4;
    // The strand on top is the half-way point of the track.
    const nearTop = ({t}) => !t.from && Math.abs((t.slot / level.loopCap + phase) % 1 - .5) < span / N + .045;
    const over = all.filter(nearTop);
    for (const o of all) if (!over.includes(o)) rowOfPeople(o.t.color, o.p.x, o.p.y, o.p.a);
    road(pts.slice(mid - span, mid + span + 1), rim, ROAD_EDGE);
    road(pts.slice(mid - span - 1, mid + span + 2), wide, ROAD);
    for (const o of over) rowOfPeople(o.t.color, o.p.x, o.p.y, o.p.a);

    // parking
    geo.spots.forEach((s, i) => {
      const open = i < v.parked.length;
      ctx.lineWidth = 3; ctx.setLineDash(open ? [] : [7, 6]);
      ctx.fillStyle = open ? ROAD : 'rgba(75,74,112,.12)'; ctx.strokeStyle = open ? '#fff' : 'rgba(75,74,112,.55)';
      ctx.beginPath(); ctx.roundRect(s.x - s.w / 2, s.y - s.h / 2, s.w, s.h, 10); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      if (!open) { ctx.fillStyle = '#ef4056'; symbol(ctx, 0, s.x, s.y + 1, s.w * .3); ctx.fillStyle = '#fff'; const q = s.w * .035; ctx.fillRect(s.x - q * 4, s.y - q - s.w * .03, q * 8, q * 2); ctx.fillRect(s.x - q, s.y - q * 4 - s.w * .03, q * 2, q * 8); }
    });
    v.parked.forEach((p, i) => { if (p) drawParked(p, geo.spots[i]); });

    // the lot
    ctx.fillStyle = LOT_EDGE; ctx.beginPath(); ctx.roundRect(geo.lx - cell * .2, geo.ly - cell * .2, cell * (level.w + .4), cell * (level.h + .4), 16); ctx.fill();
    ctx.fillStyle = LOT; ctx.beginPath(); ctx.roundRect(geo.lx - cell * .1, geo.ly - cell * .1, cell * (level.w + .2), cell * (level.h + .2), 12); ctx.fill();
    for (const id of v.lot) {
      const b = level.buses[id], box = busBox(id); let {x, y: by} = box;
      const bump = v.bumps.get(id);
      if (bump !== undefined) {
        const f = (clock - bump) / 260;
        if (f >= 1) v.bumps.delete(id); else { const k = Math.sin(f * Math.PI) * cell * .16; x += STEP[b.dir][0] * k; by += STEP[b.dir][1] * k; }
      }
      const glow = id === hintId;
      if (glow) { ctx.save(); ctx.translate(x, by); ctx.rotate(angle[b.dir]); ctx.fillStyle = `rgba(239,64,86,${.45 + .3 * Math.sin(performance.now() / 160)})`; ctx.beginPath(); ctx.roundRect(-box.w / 2 - 5, -box.h / 2 - 5, box.w + 10, box.h + 10, cell * .3); ctx.fill(); ctx.restore(); }
      stamp(busSprite(b.color, b.size, isMystery(state, id), b.dir), x, by, angle[b.dir]);
    }
    for (const t of v.leaving) {
      const b = level.buses[t.id], box = busBox(t.id), [dx, dy] = STEP[b.dir], s = busSprite(b.color, b.size, false, b.dir);
      const f = clamp((clock - t.t0) / t.dur, 0, 1), top = lot.y - cell;
      const far = Math.min(dx ? (dx > 0 ? W - box.x : box.x) / Math.abs(dx) : Infinity, dy ? (dy > 0 ? H - box.y : box.y - top) / Math.abs(dy) : Infinity);
      const ex = box.x + dx * far, ey = box.y + dy * far;
      if (t.spot === undefined) stamp(s, lerp(box.x, ex, f * f), lerp(box.y, ey, f * f), angle[b.dir]);
      else {
        const p = geo.spots[t.spot], g = ease(clamp((clock - t.t1) / t.dur1, 0, 1)), k = parkedScale(b.size, p);
        stamp(s, lerp(ex, p.x, g), lerp(ey, p.y, g), lerp(angle[b.dir], angle[b.dir] > Math.PI / 2 - .01 ? Math.PI * 1.5 : -Math.PI / 2, g), lerp(1, k, g));
      }
    }
    for (const t of v.away) {
      const f = clamp((clock - t.t0) / t.dur, 0, 1), s = busSprite(t.color, t.size, false), q = geo.spots[t.spot];
      ctx.globalAlpha = 1 - f * .3; stamp(s, lerp(q.x, geo.row.x + geo.row.w + 120, f * f), q.y + Math.sin(f * 1.6) * q.h * .5, lerp(-Math.PI / 2, 0, Math.min(1, f * 3)), parkedScale(t.size, q)); ctx.globalAlpha = 1;
    }
    v.away = v.away.filter(t => clock - t.t0 < t.dur);
    for (const t of v.hopping) {                 // down the way out, then over to the bus
      const f = clamp((clock - t.t0) / t.dur, 0, 1), q = geo.spots[t.spot], my = geo.row.y, g = 1 - f;
      rowOfPeople(t.color, g * g * t.x + 2 * f * g * t.x + f * f * q.x, g * g * t.y + 2 * f * g * my + f * f * q.y, lerp(t.a, Math.PI * 1.5, f), 1 - f * .55);
    }
  }
  const parkedScale = (size, s) => Math.min((s.h - 6) / (LENGTH[size] * geo.cell), (s.w - 6) / geo.cell);
  function drawParked(p, s) {
    stamp(busSprite(p.color, p.size, false), s.x, s.y, -Math.PI / 2, parkedScale(p.size, s));
    const seats = p.left * SEATS_PER_ROW, fs = clamp(s.w * .3, 13, 24), y = s.y + s.h / 2 + fs * .15;
    ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(s.x - fs * 1.05, y - fs * .65, fs * 2.1, fs * 1.3, fs * .65); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `800 ${fs}px ui-rounded, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(seats, s.x, y + 1);
  }

  function frame(now) {
    if (dead) return;
    const dt = Math.min(50, now - (last || now)); last = now;
    if (level && geo && W && H) { move(dt); draw(); }
    raf = requestAnimationFrame(frame);
  }

  // ---------- the moving world ----------
  const seatsFor = color => v.order.find(p => p.color === color && p.left > p.coming);
  function settled() {
    if (v.leaving.length || v.hopping.length) return false;
    if (v.tokens.length < level.loopCap && v.queue.i < level.queue.length) return false;
    return !v.tokens.some(t => seatsFor(t.color));
  }

  function move(dt) {
    busy = !settled();
    busyFor = busy ? busyFor + dt : 0;
    // Buses waiting for a spot mean the player is ahead, so the track hurries after them.
    const waiting = v.leaving.filter(t => t.t1 === undefined && clock > t.t0 + t.dur).length;
    const rush = Math.max(clamp((busyFor - PATIENCE) / 3000, 0, 1), Math.min(1, waiting / 2));
    haste += (1 + (HURRY - 1) * rush - haste) * Math.min(1, dt / 400);
    dt *= haste; clock += dt;
    const want = busy ? 1 / LAP : still ? 0 : 1 / IDLE_LAP;
    speed += (want - speed) * Math.min(1, dt / 300);
    // Turn in steps shorter than one place, so nobody slips past the exit.
    const turn = dt * Math.min(speed, 1 / LAP), steps = Math.max(1, Math.ceil(turn * level.loopCap * 8));
    for (let i = 0; i < steps; i++) step(turn / steps);
    for (const h of v.hopping.filter(h => clock >= h.t0 + h.dur)) land(h);
    park();
    v.away = v.away.filter(t => clock - t.t0 < t.dur);
    if (busy && settled()) busy = false;
    if (!busy) { const list = idlers; idlers = []; list.forEach(go => go()); }
  }

  function step(turn) {
    const here = new Map(v.tokens.map(t => [t.slot, t])), before = phase;
    phase += turn;
    for (let slot = 0; slot < level.loopCap; slot++) {
      const u = slot / level.loopCap, passes = at => Math.floor(u + phase - at) > Math.floor(u + before - at);
      const t = here.get(slot);
      if (t && passes(geo.exit.u)) {
        const bus = seatsFor(t.color);
        if (!bus) continue;
        const p = tokenPos(t);
        bus.coming++; v.tokens.splice(v.tokens.indexOf(t), 1);
        v.hopping.push({color: t.color, x: p.x, y: p.y, a: p.a, spot: v.parked.indexOf(bus), bus, t0: clock, dur: 420});
      } else if (!t && v.queue.i < level.queue.length && passes(JOIN)) {
        const {i, left} = v.queue, from = mouth(i % 2);
        v.tokens.push({color: level.queue[i][0], slot, from: true, fx: from.x, fy: from.y, t0: clock, dur: 300});
        v.queue = left > 1 ? {i, left: left - 1} : {i: i + 1, left: level.queue[i + 1]?.[1] ?? 0};
      }
    }
  }

  function land(h) {
    const bus = h.bus;
    v.hopping.splice(v.hopping.indexOf(h), 1);
    bus.left--; bus.coming--;
    if (bus.left) return;
    v.parked[h.spot] = null; v.order.splice(v.order.indexOf(bus), 1);
    v.away.push({...bus, spot: h.spot, t0: clock, dur: 650});
  }

  // Buses park in the order they were tapped, each in the first spot that looks free. When taps
  // outrun the track that can be another spot than the engine's, which makes no difference to the game.
  function park() {
    for (const t of [...v.leaving]) {
      if (t.t1 === undefined) {
        const spot = v.parked.findIndex((p, i) => !p && !v.leaving.some(o => o.spot === i));
        if (clock < t.t0 + t.dur || spot < 0) break;
        t.spot = spot; t.t1 = clock;
      } else if (clock >= t.t1 + t.dur1) {
        const b = level.buses[t.id], bus = {id: t.id, color: b.color, size: b.size, left: CAPACITY[b.size], coming: 0};
        v.leaving.splice(v.leaving.indexOf(t), 1);
        v.parked[t.spot] = bus; v.order.push(bus);
      }
    }
  }

  const api = {
    show(s, l) {
      level = l; state = s; hintId = null; v = blank();
      busyFor = 0; phase = phase % 1;
      v.lot = [...s.lot]; v.queue = {...s.queue};
      v.parked = s.parked.map(p => p && {id: p.id, color: p.color, left: p.left, coming: 0, size: l.buses[p.id].size});
      v.order = s.order.map(id => v.parked.find(p => p?.id === id));
      // At the start, show passengers in the order they arrived; later, by color.
      const fresh = s.lot.length === l.buses.length, rows = [];
      if (fresh) l.queue.slice(0, s.queue.i + 1).forEach(([c, n], i) => { const k = i < s.queue.i ? n : n - s.queue.left; for (let j = 0; j < k; j++) rows.push(c); });
      else s.loop.forEach((n, c) => { for (let j = 0; j < n; j++) rows.push(c); });
      v.tokens = rows.map((color, slot) => ({color, slot, from: null}));
      api.resize();
    },
    play(events, next) {
      state = next; hintId = null;
      if (events[0]?.type === 'bump') { v.bumps.set(events[0].id, clock); return; }
      if (!events.length) return;
      const {id} = events[0];
      v.lot.splice(v.lot.indexOf(id), 1);
      v.leaving.push({id, t0: clock, dur: 300, dur1: 380});
      busy = true; busyFor = Math.min(busyFor, PATIENCE);
    },
    addSpot(next) { state = next; while (v.parked.length < next.parked.length) v.parked.push(null); },
    hint(id) { hintId = id; },
    hitTest(px, py) {
      if (!geo) return null;
      const slack = geo.cell * .25; let best = null, near = slack;
      for (const id of state.lot) {
        const b = busBox(id), dx = px - b.x, dy = py - b.y, along = Math.abs(dx * b.ux + dy * b.uy), across = Math.abs(dx * b.uy - dy * b.ux);
        const d = Math.hypot(Math.max(0, along - b.w / 2), Math.max(0, across - b.h / 2));
        if (d < near) { near = d; best = id; }
      }
      return best;
    },
    hitSpot: (px, py) => geo.spots.some((s, i) => i >= state.parked.length && Math.abs(px - s.x) < s.w * .58 && Math.abs(py - s.y) < s.h * .6),
    busCenter: id => { const b = busBox(id); return {x: b.x, y: b.y}; },
    spotCenter: i => ({x: geo.spots[i].x, y: geo.spots[i].y}),
    resize() {
      const box = canvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
      W = box.width; H = box.height; dpr = d;
      canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
      sprites.clear();
      if (level && W && H) {
        geo = layout();
        for (const h of v.hopping) { h.x = geo.exit.x; h.y = geo.exit.y; }   // old places mean nothing on the new layout
        for (const t of v.tokens) t.from = null;
        draw();
      }
    },
    exitPoint: () => ({x: geo.exit.x, y: geo.exit.y}),
    idle: () => new Promise(go => idlers.push(go)),
    snapshot: () => ({
      lot: [...v.lot], parked: v.parked.map(p => p && [p.id, p.left]),
      loop: level.colors ? Array.from({length: level.colors}, (_, c) => v.tokens.filter(t => t.color === c).length) : [], queue: {...v.queue},
      turned: phase, hopping: v.hopping.map(({x, y}) => ({x, y})),
    }),
    destroy() { dead = true; cancelAnimationFrame(raf); },
  };
  raf = requestAnimationFrame(frame);
  return api;
}
