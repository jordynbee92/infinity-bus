// Screens and input.
import {LEVELS} from './levels.js';
import {Session} from './game.js';
import {createBoard} from './render.js';
import {hint} from './solver.js';
import {askLove} from './love.js';
import {load, save, finish} from './storage.js';
import {createUpdater} from './update.js';

const $ = id => document.getElementById(id);
const board = createBoard($('board'));
let game, number = 1, asking = false, turn = 0, progress = load();

function start(n) {
  number = n;
  game = Session.resume(LEVELS[n - 1], progress.saves[n]);
  $('home').hidden = true;
  $('play').hidden = false;
  refresh();
  if (game.state.status !== 'playing') settle();
}

function home() {
  turn++;
  closePanel();
  $('play').hidden = true;
  $('home').hidden = false;
  const next = Math.min(progress.unlocked, LEVELS.length);
  $('progress').textContent = `${progress.done.length} of ${LEVELS.length} cleared`;
  $('continue').textContent = progress.current ? `Back to level ${progress.current}` : `Play level ${next}`;
  $('continue').onclick = () => start(progress.current ?? next);
  $('tiles').replaceChildren(...LEVELS.map((_, i) => {
    const n = i + 1, b = document.createElement('button'), done = progress.done.includes(n);
    b.textContent = n;
    b.disabled = n > progress.unlocked && !done;
    b.className = done ? 'done' : n === next ? 'next' : '';
    b.setAttribute('aria-label', `Level ${n}${done ? ', cleared' : b.disabled ? ', locked' : ''}`);
    b.onclick = () => start(n);
    return b;
  }));
}

function keep() {
  if (game.state.status === 'won') progress = finish(progress, number);
  else progress = {...progress, current: number, saves: {...progress.saves, [number]: game.saved()}};
  save(progress);
}

function refresh() {                              // redraw from scratch: new level, undo, restart
  turn++;
  closePanel();
  $('title').textContent = `Level ${number}`;
  board.show(game.state, game.level);
  buttons();
  keep();
}

function buttons() { $('undo').disabled = !game.taps.length; }

function play(id) {
  if (game.state.status === 'stuck') { turn++; return stuck(); }   // the track may still be catching up
  const events = game.tap(id);
  board.play(events, game.state);
  buttons();
  keep();
  if (game.state.status !== 'playing') settle();
}

async function settle() {                         // let the animation finish, then say how it went
  const mine = ++turn;
  await board.idle();
  if (mine === turn) game.state.status === 'won' ? won() : stuck();
}

async function addSpot() {
  if (asking || game.state.status === 'won') return;
  asking = true;
  const forGame = game;
  const yes = await askLove();
  asking = false;
  if (!yes || forGame !== game || !game.addSpot()) return;
  turn++;
  closePanel();
  board.addSpot(game.state);
  keep();
}

function won() {
  const next = number < LEVELS.length;
  if (!next) return panel('You did it!', 'That was the last level. Everyone made it home.', [['All levels', home], ['Play again', restart]]);
  panel('Everyone’s on board!', `Level ${number} cleared.`, [
    ['Next level', () => start(number + 1)],
    ['Play again', restart],
  ]);
}

function stuck() {
  panel('Parking’s full', 'Nobody on the track can board, and there’s nowhere to park.', [
    ['Undo last move', undo],
    game.spots < 3 ? ['Add a parking spot', addSpot] : null,
    ['Restart level', restart],
  ]);
}

function undo() { if (game.undo()) refresh(); }
function restart() { game.restart(); refresh(); }

function panel(title, text, actions) {
  $('panel-title').textContent = title;
  $('panel-text').textContent = text;
  $('panel-buttons').replaceChildren(...actions.filter(Boolean).map(([label, go], i) => {
    const b = document.createElement('button');
    b.textContent = label; b.onclick = go;
    if (!i) b.className = 'main';
    return b;
  }));
  $('panel').hidden = false;
}
function closePanel() { $('panel').hidden = true; }

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2600);
}

const inBoard = e => { const box = $('board').getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
$('board').addEventListener('pointerdown', e => {   // any finger, so quick two-handed play works
  const id = e.button ? null : board.hitTest(...inBoard(e));
  if (id !== null) play(id);
});
// On click, not press: otherwise lifting the finger would press a button in the popup that just opened.
$('board').addEventListener('click', e => { if (board.hitSpot(...inBoard(e))) addSpot(); });
$('undo').onclick = undo;
$('levels').onclick = home;
$('restart').onclick = restart;
$('hint').onclick = () => {
  if (game.state.status !== 'playing') return;
  const id = hint(game.state);
  if (id === null) toast('I can’t find a win from here. Try undoing a move.');
  else board.hint(id);
};
new ResizeObserver(() => { if (!$('play').hidden) board.resize(); }).observe($('stage'));
document.addEventListener('dblclick', e => e.preventDefault());

const updater = createUpdater(navigator.serviceWorker);
let sayTimer;
function say(text, back) {
  $('refresh-text').textContent = text;
  clearTimeout(sayTimer);
  if (back) sayTimer = setTimeout(() => { $('refresh-text').textContent = 'Refresh'; }, 3000);
}
$('refresh').onclick = async () => {              // moves are saved as they are made, so reloading is safe
  $('refresh').disabled = true;
  say('Checking…');
  const found = await updater.check();
  if (found === 'new') {
    try { sessionStorage.setItem('refreshed', '1'); } catch { /* only skips the "Updated" note */ }
    return location.reload();
  }
  $('refresh').disabled = false;
  say(found === 'same' ? 'Up to date' : 'No connection', true);
};
let refreshed = false;
try { refreshed = !!sessionStorage.getItem('refreshed'); sessionStorage.removeItem('refreshed'); } catch { /* no note, then */ }

if (progress.current && !refreshed) start(progress.current); else home();
if (refreshed) say('Updated', true);
document.documentElement.dataset.ready = 'yes';
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search === '?offline')) navigator.serviceWorker.register('sw.js');
