// One play-through of a level: moves, undo, extra spots, save and resume.
import {newGame, tap, openSpot, BASE_SPOTS, MAX_SPOTS} from './engine.js';

// Changes whenever a level does, so old taps are never replayed on a remade level.
function fingerprint(level) {
  let h = 5381;
  for (const c of JSON.stringify(level)) h = (h * 33 ^ c.charCodeAt(0)) >>> 0;
  return h;
}

export class Session {
  constructor(level) { this.level = level; this.restart(); }

  restart() {
    this.state = newGame(this.level);
    this.taps = [];
    this.spots = 0;
    this.past = [];
  }

  tap(id) {
    const {state, events} = tap(this.state, id);
    if (state !== this.state) {
      this.past.push(this.state);
      this.taps.push(id);
      this.state = state;
    }
    return events;
  }

  undo() {
    if (!this.past.length) return false;
    this.state = this.past.pop();
    while (this.state.parked.length < BASE_SPOTS + this.spots) this.state = openSpot(this.state);
    this.taps.pop();
    return true;
  }

  addSpot() {
    if (this.spots >= MAX_SPOTS - BASE_SPOTS || this.state.status === 'won') return false;
    this.state = openSpot(this.state);
    this.spots++;
    return true;
  }

  saved() { return {taps: this.taps, spots: this.spots, level: fingerprint(this.level)}; }

  // An extra spot only matters once the others are full, so opening them all
  // before replaying the taps gives the same position as the original order.
  static resume(level, saved) {
    const game = new Session(level);
    try {
      if (saved.level !== fingerprint(level)) return game;
      if (!(saved.spots >= 0 && saved.spots <= MAX_SPOTS - BASE_SPOTS) || !Array.isArray(saved.taps)) return game;
      for (let i = 0; i < saved.spots; i++) game.addSpot();
      for (const id of saved.taps) game.tap(id);
      if (game.taps.length === saved.taps.length) return game;
    } catch { /* fall through to a fresh start */ }
    return new Session(level);
  }
}
