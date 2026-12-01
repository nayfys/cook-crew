'use strict';
// server/game/Kitchen.js — Overcooked-like engine, 4-way symmetric kitchen.
//
// Map legend: # wall, . floor, T tomato(N), L lettuce(S), P patty(W), C cheese(E),
// B cutting board, S stove, A assembly counter, V serving window,
// u walkable bun spawn, x walkable trash (stand on it / face it).
// Each side of the map owns one ingredient -> every recipe needs the other players.
const MAP = [
  '#####################',
  '#........TTT........#',
  '#...................#',
  '#...................#',
  '#...................#',
  '#.......#V.V#.......#',
  '#P......Su.uS......C#',
  '#P......A.x.A......C#',
  '#P......Su.uS......C#',
  '#.......#B.B#.......#',
  '#...................#',
  '#...................#',
  '#...................#',
  '#........LLL........#',
  '#####################'
];
const WALKABLE = ['.', 'u', 'x'];
const COLS = 21, ROWS = 15, TILE = 32;
const SPAWNS = [{ x: 4, y: 4 }, { x: 16, y: 4 }, { x: 4, y: 10 }, { x: 16, y: 10 }];
const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#eab308'];
const SPAWN_ITEM = { T: 'tomato', L: 'lettuce', P: 'patty', C: 'cheese', U: 'bun' };
const CHOP_HITS = 3, COOK_MS = 2500, BURN_MS = 6000;
const MOVE_CD = 130, THROW_DIST = 7, THROW_MS = 250, ROUND_MS = 180000, TICK_MS = 50;
const MAX_PLAYERS = 4, ORDER_SLOTS = 3;
const RECIPES = [
  { name: 'Salat', items: ['tomato:ch', 'lettuce:ch'] },
  { name: 'Burger', items: ['patty:co', 'bun:raw', 'cheese:raw'] },
  { name: 'Pizza', items: ['cheese:ch', 'tomato:ch', 'bun:raw'] },
  { name: 'Zabalka', items: ['lettuce:ch', 'patty:co', 'bun:raw'] },
  { name: 'Hrinec', items: ['tomato:co', 'lettuce:co', 'bun:raw'] },
  { name: 'Trio', items: ['tomato:ch', 'patty:co', 'cheese:ch'] }
];
const KEY = (x, y) => x + ',' + y;
const ikey = it => it.k + ':' + it.f;

class Kitchen {
  constructor(roomId, io) {
    this.roomId = roomId; this.io = io;
    this.state = 'lobby'; // lobby | countdown | playing | finished
    this.players = {}; this.slot = 0;
    this.stations = new Map();
    this.loose = []; this.flying = [];
    this.orders = []; this.score = 0; this.served = 0;
    this.timeLeft = ROUND_MS; this.countdown = 3;
    this.tickInterval = null; this.countdownTimer = null;
    this.last = Date.now();
    this.buildStations();
  }
  buildStations() {
    this.stations = new Map();
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const c = MAP[y][x];
      if ('TLC'.includes(c)) this.stations.set(KEY(x, y), { x, y, t: c });
      else if (c === 'u') this.stations.set(KEY(x, y), { x, y, t: 'U' });
      else if (c === 'x') this.stations.set(KEY(x, y), { x, y, t: 'X' });
      else if (c === 'B') this.stations.set(KEY(x, y), { x, y, t: 'B', item: null, hits: 0 });
      else if (c === 'S') this.stations.set(KEY(x, y), { x, y, t: 'S', item: null, cook: 0 });
      else if (c === 'A') this.stations.set(KEY(x, y), { x, y, t: 'A', dish: [] });
      else if (c === 'V') this.stations.set(KEY(x, y), { x, y, t: 'V' });
      else if (c === 'X') this.stations.set(KEY(x, y), { x, y, t: 'X' });
    }
  }
  addPlayer(id, name) {
    const i = this.slot++ % MAX_PLAYERS;
    this.players[id] = {
      id, name, color: COLORS[i], x: SPAWNS[i].x, y: SPAWNS[i].y,
      facing: { x: 0, y: 1 }, carry: null, ready: false, input: {}, cd: 0
    };
  }
  removePlayer(id) { delete this.players[id]; }
  walk(x, y) { return x >= 0 && y >= 0 && x < COLS && y < ROWS && WALKABLE.includes(MAP[y][x]); }
  facingStation(p) {
    const s = this.stations.get(KEY(p.x + p.facing.x, p.y + p.facing.y));
    return s || null;
  }
  // ---- lifecycle -----------------------------------------------------------
  startCountdown() {
    if (this.state !== 'lobby') return;
    this.state = 'countdown'; this.countdown = 3;
    this.io.to(this.roomId).emit('game:starting', { countdown: this.countdown });
    const step = () => {
      this.countdown--;
      if (this.countdown <= 0) this.begin();
      else { this.io.to(this.roomId).emit('game:starting', { countdown: this.countdown }); this.countdownTimer = setTimeout(step, 1000); }
    };
    this.countdownTimer = setTimeout(step, 1000);
  }
  begin() {
    this.stop();
    this.buildStations();
    this.loose = []; this.flying = [];
    this.score = 0; this.served = 0; this.timeLeft = ROUND_MS;
    this.orders = Array.from({ length: ORDER_SLOTS }, () => this.randOrder());
    let i = 0;
    for (const p of Object.values(this.players)) {
      const s = SPAWNS[i++ % MAX_PLAYERS];
      p.x = s.x; p.y = s.y; p.carry = null; p.cd = 0;
    }
    this.state = 'playing'; this.last = Date.now();
    this.tickInterval = setInterval(() => this.frame(), TICK_MS);
    this.io.to(this.roomId).emit('game:started', {});
  }
  stop() {
    if (this.tickInterval) { clearInterval(this.tickInterval); this.tickInterval = null; }
    if (this.countdownTimer) { clearTimeout(this.countdownTimer); this.countdownTimer = null; }
  }
  finish() {
    this.stop(); this.state = 'finished';
    this.io.to(this.roomId).emit('game:finished', { score: this.score, served: this.served });
  }
  reset() {
    this.stop(); this.state = 'lobby';
    this.buildStations(); this.loose = []; this.flying = [];
    this.score = 0; this.served = 0;
    let i = 0;
    for (const p of Object.values(this.players)) {
      const s = SPAWNS[i++ % MAX_PLAYERS];
      p.x = s.x; p.y = s.y; p.carry = null; p.cd = 0; p.ready = false; p.input = {};
    }
  }
  // ---- input ---------------------------------------------------------------
  handleInput(id, input) {
    const p = this.players[id]; if (!p) return;
    const prev = p.input; p.input = input || {};
    if (this.state !== 'playing') return;
    if (p.input.action && !prev.action) this.press(p);
    if (p.input.throw && !prev.throw) this.throwItem(p);
  }
  evt(p, type, data) { this.io.to(this.roomId).emit('game:event', Object.assign({ playerId: p.id, type }, data)); }
  press(p) {
    // picking up a loose item under your feet / in front of you has priority
    if (!p.carry) {
      const li = this.loose.findIndex(l => (l.x === p.x && l.y === p.y) || (l.x === p.x + p.facing.x && l.y === p.y + p.facing.y));
      if (li >= 0) { p.carry = this.loose[li].carry; this.loose.splice(li, 1); this.evt(p, 'grab'); return; }
    }
    // walkable stations you are standing on (bun spawn, trash)
    const own = this.stations.get(KEY(p.x, p.y));
    if (own && (MAP[own.y][own.x] === 'u' || MAP[own.y][own.x] === 'x')) {
      if (own.t === 'X' && p.carry) { p.carry = null; this.evt(p, 'trash'); return; }
      if (own.t === 'U' && !p.carry) { p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } }; this.evt(p, 'grab'); return; }
    }
    const s = this.facingStation(p); if (!s) return;
    switch (s.t) {
      case 'T': case 'L': case 'C': case 'P': case 'U':
        if (!p.carry) { p.carry = { kind: 'item', item: { k: SPAWN_ITEM[s.t], f: 'raw' } }; this.evt(p, 'grab'); }
        break;
      case 'B': this.pressBoard(p, s); break;
      case 'S': this.pressStove(p, s); break;
      case 'A': this.pressAssembly(p, s); break;
      case 'V': this.pressServe(p, s); break;
      case 'X': if (p.carry) { p.carry = null; this.evt(p, 'trash'); } break;
    }
  }
  pressBoard(p, s) {
    if (p.carry && p.carry.kind === 'item' && !s.item) { s.item = p.carry.item; p.carry = null; this.evt(p, 'place'); return; }
    if (p.carry) return;
    if (s.item) {
      if (s.hits >= CHOP_HITS) { p.carry = { kind: 'item', item: s.item }; s.item = null; s.hits = 0; this.evt(p, 'grab'); }
      else { s.hits++; if (s.hits >= CHOP_HITS) s.item.f = 'ch'; this.evt(p, 'chop'); }
    }
  }
  pressStove(p, s) {
    if (p.carry && p.carry.kind === 'item' && !s.item) { s.item = p.carry.item; s.cook = 0; p.carry = null; this.evt(p, 'place'); return; }
    if (!p.carry && s.item) { p.carry = { kind: 'item', item: s.item }; s.item = null; s.cook = 0; this.evt(p, 'grab'); }
  }
  pressAssembly(p, s) {
    if (p.carry && p.carry.kind === 'item') {
      if (s.dish.length < 4 && !s.dish.some(it => it.k === p.carry.item.k)) { s.dish.push(p.carry.item); p.carry = null; this.evt(p, 'place'); }
      return;
    }
    if (!p.carry && s.dish.length) { p.carry = { kind: 'dish', items: s.dish.splice(0, s.dish.length) }; this.evt(p, 'grab'); }
  }
  pressServe(p, s) {
    if (!p.carry || p.carry.kind !== 'dish') return;
    const have = p.carry.items.map(ikey).sort().join('|');
    const oi = this.orders.findIndex(o => o.items.slice().sort().join('|') === have);
    if (oi < 0) { this.evt(p, 'wrong'); return; }
    const o = this.orders[oi];
    this.served++; this.score += o.points;
    this.orders[oi] = this.randOrder();
    p.carry = null;
    this.evt(p, 'score', { points: o.points, name: o.name });
  }
  throwItem(p) {
    if (!p.carry) return;
    const carry = p.carry; p.carry = null;
    let x = p.x, y = p.y;
    for (let i = 0; i < THROW_DIST; i++) {
      const nx = x + p.facing.x, ny = y + p.facing.y;
      if (!this.walk(nx, ny)) break;
      x = nx; y = ny;
    }
    this.flying.push({ carry, x0: p.x, y0: p.y, x1: x, y1: y, t: 0, dur: THROW_MS });
    this.evt(p, 'throw');
  }
  randOrder() {
    const r = RECIPES[Math.floor(Math.random() * RECIPES.length)];
    return { name: r.name, items: r.items.slice(), points: 10 + 5 * (r.items.length - 2) };
  }
  // ---- simulation ----------------------------------------------------------
  frame() {
    const now = Date.now();
    const dt = Math.min(100, now - this.last); this.last = now;
    this.step(dt);
    this.io.to(this.roomId).emit('game:state', this.toState());
  }
  step(dt) {
    if (this.state !== 'playing') return;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) { this.timeLeft = 0; this.finish(); return; }
    for (const p of Object.values(this.players)) {
      p.cd -= dt;
      const i = p.input;
      const d = i.up ? { x: 0, y: -1 } : i.down ? { x: 0, y: 1 } : i.left ? { x: -1, y: 0 } : i.right ? { x: 1, y: 0 } : null;
      if (d) {
        p.facing = d;
        if (p.cd <= 0) {
          const nx = p.x + d.x, ny = p.y + d.y;
          if (this.walk(nx, ny)) { p.x = nx; p.y = ny; p.cd = MOVE_CD; } else p.cd = 80;
        }
      }
      if (!p.carry) {
        const li = this.loose.findIndex(l => l.x === p.x && l.y === p.y);
        if (li >= 0) { p.carry = this.loose[li].carry; this.loose.splice(li, 1); }
      }
    }
    for (const s of this.stations.values()) {
      if (s.t === 'S' && s.item && (s.item.f === 'raw' || s.item.f === 'co')) {
        s.cook += dt;
        if (s.cook >= BURN_MS) s.item.f = 'burnt';
        else if (s.cook >= COOK_MS && s.item.f === 'raw') s.item.f = 'co';
      }
    }
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i]; f.t += dt;
      if (f.t >= f.dur) { this.loose.push({ x: f.x1, y: f.y1, carry: f.carry }); this.flying.splice(i, 1); }
    }
  }
  toState() {
    const players = {};
    for (const p of Object.values(this.players)) players[p.id] = {
      id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, facing: p.facing, carry: p.carry, ready: p.ready
    };
    const stations = [];
    for (const s of this.stations.values()) stations.push({
      x: s.x, y: s.y, t: s.t,
      item: s.item || null, hits: s.hits || 0, cook: s.cook || 0,
      dish: s.dish ? s.dish.slice() : null
    });
    return {
      state: this.state, timeLeft: this.timeLeft, score: this.score, served: this.served,
      orders: this.orders, players, stations,
      loose: this.loose, flying: this.flying,
      map: MAP, cols: COLS, rows: ROWS, tile: TILE
    };
  }
}
module.exports = Kitchen;
module.exports.MAP = MAP; module.exports.COLS = COLS; module.exports.ROWS = ROWS; module.exports.RECIPES = RECIPES; module.exports.MAX_PLAYERS = MAX_PLAYERS;
