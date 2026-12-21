// Draws the board and replays engine events. Never decides anything about the rules.
import {LENGTH, SEATS_PER_ROW, CAPACITY, MAX_SPOTS, STEP, isWide, isMystery, BASE_SPOTS} from './engine.js';

export const COLORS = [
  ['#ef4056', '#b81d35'], ['#2f7df6', '#1a55b8'], ['#ffc52e', '#cc8f00'], ['#2fb860', '#1b8040'], ['#9a55e8', '#6b2fb0'],
  ['#ff8a2b', '#c75c08'], ['#25c4d9', '#128a9b'], ['#ff7fc0', '#cc4a8e'], ['#8a5a3c', '#5d3922'],
];
const INK = '#2b2a4c', ROAD = '#4b4a70', ROAD_EDGE = '#ffffff', GROUND = '#dff1ea', LOT = '#f7efe0', LOT_EDGE = '#e6d8bd';
if (!CanvasRenderingContext2D.prototype.roundRect) {  // iPadOS 15 and older
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
  };
}
const LONGEST = 4000;                          // ms one tap may take to play out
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
  }
  c.fill();
}

export function createBoard(canvas) {
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1, geo = null, level = null, state = null;
  let v = blank(), run = 0, clock = 0, last = 0, raf = 0, dead = false;
  let timers = [], pending = 0, chain = Promise.resolve(), idlers = [];
  let sprites = new Map(), hintId = null, phase = 0, haste = 1;

  function blank() {
    return {lot: [], leaving: [], parked: [], away: [], tokens: [], flying: [], queue: {i: 0, left: 0}, bumps: new Map()};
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
    const sw = Math.min(row.w * .92 / MAX_SPOTS, row.h * .8), sx = row.x + (row.w - sw * MAX_SPOTS) / 2;
    const spots = Array.from({length: MAX_SPOTS}, (_, i) => ({x: sx + sw * (i + .5), y: row.y + row.h * .44, w: sw * .84, h: Math.min(row.h * .84, sw * 1.15)}));
    const cell = Math.min(lot.w / (level.w + .4), lot.h / (level.h + .4), 74);
    const lx = lot.x + (lot.w - cell * level.w) / 2, ly = lot.y + (lot.h - cell * level.h) / 2;
    return {land, top, row, lot, laneY: top.y + laneH / 2 + 4, laneH, wide, cx, cy, r, pts, at, spots, cell, lx, ly};
  }

  const busBox = id => {
    const b = level.buses[id], n = LENGTH[b.size], c = geo.cell, wide = isWide(b.dir);
    return {x: geo.lx + (b.x + (wide ? n : 1) / 2) * c, y: geo.ly + (b.y + (wide ? 1 : n) / 2) * c, w: (wide ? n : 1) * c, h: (wide ? 1 : n) * c};
  };
  const angle = {R: 0, D: Math.PI / 2, L: Math.PI, U: -Math.PI / 2};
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
      g.fillStyle = '#fff';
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
      if (r > 6) { g.fillStyle = 'rgba(255,255,255,.9)'; symbol(g, color, x, y - r * .1, r * .42); }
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
    for (const [w, c] of [[rim, ROAD_EDGE], [wide, ROAD]]) { road(lane, w * k, c); road(ramp, w * k, c); road(track, w, c); }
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
      if (glow) { ctx.fillStyle = `rgba(239,64,86,${.45 + .3 * Math.sin(clock / 160)})`; ctx.beginPath(); ctx.roundRect(x - box.w / 2 - 5, by - box.h / 2 - 5, box.w + 10, box.h + 10, cell * .3); ctx.fill(); }
      stamp(busSprite(b.color, b.size, isMystery(state, id), b.dir), x, by, angle[b.dir]);
    }
    for (const t of v.leaving) {
      const b = level.buses[t.id], box = busBox(t.id), [dx, dy] = STEP[b.dir], s = busSprite(b.color, b.size, false, b.dir);
      const f = clamp((clock - t.t0) / t.dur, 0, 1), edge = (dx ? (dx > 0 ? W - box.x : box.x) : (dy > 0 ? H - box.y : box.y - lot.y + cell)) ;
      const far = Math.min(edge, cell * (level.w + level.h));
      const ex = box.x + dx * far, ey = box.y + dy * far;
      if (t.spot === undefined) stamp(s, lerp(box.x, ex, f * f), lerp(box.y, ey, f * f), angle[b.dir]);
      else {
        const p = geo.spots[t.spot], g = ease(clamp((clock - t.t1) / t.dur1, 0, 1)), k = parkedScale(b.size, p);
        stamp(s, lerp(ex, p.x, g), lerp(ey, p.y, g), lerp(angle[b.dir], b.dir === 'D' || b.dir === 'L' ? Math.PI * 1.5 : -Math.PI / 2, g), lerp(1, k, g));
      }
    }
    for (const t of v.away) {
      const f = clamp((clock - t.t0) / t.dur, 0, 1), s = busSprite(t.color, t.size, false), q = geo.spots[t.spot];
      ctx.globalAlpha = 1 - f * .3; stamp(s, lerp(q.x, geo.row.x + geo.row.w + 120, f * f), q.y + Math.sin(f * 1.6) * q.h * .5, lerp(-Math.PI / 2, 0, Math.min(1, f * 3)), parkedScale(t.size, q)); ctx.globalAlpha = 1;
    }
    v.away = v.away.filter(t => clock - t.t0 < t.dur);
    for (const t of v.flying) {
      const f = ease(clamp((clock - t.t0) / t.dur, 0, 1)), q = geo.spots[t.spot];
      rowOfPeople(t.color, lerp(t.x, q.x, f), lerp(t.y, q.y, f) - Math.sin(f * Math.PI) * 16, lerp(t.a, Math.PI / 2, f), 1 - f * .55);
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
    clock += dt * Math.max(haste, pending > 1 ? Math.min(5, pending + 1) : 1);
    if (!still) phase = (phase + dt / 32000) % 1;
    const due = timers.filter(t => t.at <= clock);
    if (due.length) { timers = timers.filter(t => t.at > clock); due.forEach(t => t.go()); }
    if (level && W && H) draw();
    raf = requestAnimationFrame(frame);
  }
  const wait = ms => new Promise(go => timers.push({at: clock + ms, go}));

  // ---------- replaying events ----------
  function enter(e) {
    const from = mouth(e.block % 2), taken = new Set(v.tokens.map(t => t.slot));
    const free = Array.from({length: level.loopCap}, (_, i) => i).filter(i => !taken.has(i));
    // Fill the longest empty stretch in order, so a color walks as a group.
    let start = free[0], best = 0;
    for (const f of free) {
      if (!taken.has((f + level.loopCap - 1) % level.loopCap)) continue;
      let n = 0; while (n < level.loopCap && !taken.has((f + n) % level.loopCap)) n++;
      if (n > best) { best = n; start = f; }
    }
    for (let k = 0, slot = start; k < e.rows; slot = (slot + 1) % level.loopCap) {
      if (taken.has(slot)) continue;
      v.tokens.push({color: e.color, slot, from: true, fx: from.x, fy: from.y, t0: clock + k * 25, dur: 420}); k++;
    }
    v.queue.left -= e.rows;
    if (!v.queue.left) v.queue = {i: e.block + 1, left: level.queue[e.block + 1]?.[1] ?? 0};
  }

  // A long chain of buses filling up plays faster instead of making you wait.
  const lasts = e => e.type === 'park' ? 680 : e.type === 'board' ? e.rows * 72 + 356 : e.type === 'leave' ? 176 : e.type === 'enter' ? 216 : 0;

  async function replay(events, mine) {
    haste = Math.max(1, events.reduce((a, e) => a + lasts(e), 0) / LONGEST);
    for (const e of events) {
      if (mine !== run) return;
      if (e.type === 'park') {
        const t = v.leaving.find(t => t.id === e.id), b = level.buses[e.id];
        if (clock < t.t0 + t.dur) await wait(t.t0 + t.dur - clock);
        if (mine !== run) return;
        t.spot = e.spot; t.t1 = clock; t.dur1 = 380;
        await wait(380);
        if (mine !== run) return;
        v.leaving = v.leaving.filter(x => x !== t);
        v.parked[e.spot] = {id: e.id, color: b.color, size: b.size, left: CAPACITY[b.size]};
      } else if (e.type === 'board') {
        const s = geo.spots[e.spot];
        const picked = v.tokens.filter(t => t.color === e.color).map(t => ({t, p: tokenPos(t)}))
          .sort((a, b) => Math.hypot(a.p.x - s.x, a.p.y - s.y) - Math.hypot(b.p.x - s.x, b.p.y - s.y)).slice(0, e.rows);
        for (const {t, p} of picked) {
          v.tokens.splice(v.tokens.indexOf(t), 1);
          const f = {color: t.color, x: p.x, y: p.y, a: p.a, spot: e.spot, t0: clock, dur: 330};
          v.flying.push(f);
          wait(330).then(() => { if (mine === run) { v.flying.splice(v.flying.indexOf(f), 1); v.parked[e.spot].left--; } });
          await wait(55);
          if (mine !== run) return;
        }
        await wait(340);
      } else if (e.type === 'leave') {
        const p = v.parked[e.spot];
        v.parked[e.spot] = null;
        v.away.push({...p, spot: e.spot, t0: clock, dur: 650});
        await wait(160);
      } else if (e.type === 'enter') { enter(e); await wait(200); }
    }
  }

  function finish() {
    haste = 1;
    if (--pending === 0) { const list = idlers; idlers = []; list.forEach(go => go()); }
  }

  const api = {
    show(s, l) {
      run++; level = l; state = s; hintId = null; v = blank();
      timers.forEach(t => t.go()); timers = [];
      v.lot = [...s.lot]; v.queue = {...s.queue};
      v.parked = s.parked.map(p => p && {id: p.id, color: p.color, left: p.left, size: l.buses[p.id].size});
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
      const mine = run, id = events[0].id;
      v.lot.splice(v.lot.indexOf(id), 1);
      v.leaving.push({id, t0: clock, dur: 300});
      pending++;
      chain = chain.then(() => replay(events, mine)).then(finish, err => { finish(); throw err; });
    },
    addSpot(next) { state = next; while (v.parked.length < next.parked.length) v.parked.push(null); },
    hint(id) { hintId = id; },
    hitTest(px, py) {
      if (!geo) return null;
      const slack = geo.cell * .25; let best = null, near = slack;
      for (const id of state.lot) {
        const b = busBox(id), d = Math.hypot(Math.max(0, Math.abs(px - b.x) - b.w / 2), Math.max(0, Math.abs(py - b.y) - b.h / 2));
        if (d === 0) return id;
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
      if (level && W && H) { geo = layout(); draw(); }
    },
    idle: () => pending ? new Promise(go => idlers.push(go)) : Promise.resolve(),
    snapshot: () => ({
      lot: [...v.lot], parked: v.parked.map(p => p && [p.id, p.left]),
      loop: level.colors ? Array.from({length: level.colors}, (_, c) => v.tokens.filter(t => t.color === c).length) : [], queue: {...v.queue},
    }),
    destroy() { dead = true; cancelAnimationFrame(raf); },
  };
  raf = requestAnimationFrame(frame);
  return api;
}
