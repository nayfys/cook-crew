'use strict';
// server/game/Kitchen.js — Overcooked-like engine, 4 quadrant kitchen.
//
// Map legend: # wall, . floor, T tomato(N), L lettuce(S), P patty(W), C cheese(E),
// B cutting board, S stove, A assembly counter, V serving window, D plate pile,
// W wash sink, o counter (single-item shelf), u walkable bun spawn, x walkable trash.
// Each side room belongs to one player slot -> when more players join, they MUST trade.
const MAP = [
  '#########################',
  '####.......TTT.......####',
  '####..B..........S...####',
  '####.o.............o.####',
  '####......x...x......####',
  '##########.###.##########',
  '#..B....#V.AVA.D#....B..#',
  '#Px.....ou.....uo......C#',
  '#P.........x.x.........C#',
  '#P......ou.....uo.....xC#',
  '#..S....#B.BSW.W#....S..#',
  '##########.###.##########',
  '####......x...x......####',
  '####.o.............o.####',
  '####..B..........S...####',
  '####.......LLL.......####',
  '#########################'
];
const COLS = 25, ROWS = 17, TILE = 32;
// room index of a tile: 0=N(p1), 1=E(p2), 2=S(p3), 3=W(p4), null = shared
function roomOf(x, y) {
  if (y >= 1 && y <= 4 && x >= 4 && x <= 20) return 0;
  if (y >= 6 && y <= 10 && x >= 21) return 1;
  if (y >= 12 && y <= 15 && x >= 4 && x <= 20) return 2;
  if (y >= 6 && y <= 10 && x <= 3) return 3;
  return null;
}
const SPAWNS = [{ x: 5, y: 2 }, { x: 22, y: 8 }, { x: 19, y: 14 }, { x: 2, y: 9 }];
const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#eab308'];
const SPAWN_ITEM = { T: 'tomato', L: 'lettuce', P: 'patty', C: 'cheese' };
const CHOP_HITS = 3, COOK_MS = 2500, BURN_MS = 6000, WASH_MS = 1200;
const MOVE_CD = 130, THROW_DIST = 8, THROW_MS = 250, ROUND_MS = 180000, TICK_MS = 50;
const MAX_PLAYERS = 4, ORDER_SLOTS = 3, PLATES = 6;
// which rooms each player may use, by player count
const ACCESS = {
  1: [[0, 1, 2, 3]],
  2: [[0, 2], [1, 3]],
  3: [[0, 2], [1], [3]],
  4: [[0], [1], [2], [3]]
};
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
const WALK = ['.', 'u', 'x'];

class Kitchen {
  constructor(roomId, io) {
    this.roomId = roomId; this.io = io;
    this.state = 'lobby';
    this.players = {}; this.slot = 0;
    this.stations = new Map();
    this.loose = []; this.flying = [];
    this.orders = []; this.score = 0; this.served = 0;
    this.clean = PLATES; this.dirty = 0;
    this.timeLeft = ROUND_MS; this.countdown = 3;
    this.tickInterval = null; this.countdownTimer = null;
    this.last = Date.now();
    this.buildStations();
  }
  buildStations() {
    this.stations = new Map();
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const c = MAP[y][x];
      const s = { x, y, room: roomOf(x, y) };
      if ('TLC'.includes(c) || c === 'P') this.stations.set(KEY(x, y), Object.assign(s, { t: c }));
      else if (c === 'u') this.stations.set(KEY(x, y), Object.assign(s, { t: 'U' }));
      else if (c === 'x') this.stations.set(KEY(x, y), Object.assign(s, { t: 'X' }));
      else if (c === 'B') this.stations.set(KEY(x, y), Object.assign(s, { t: 'B', item: null, hits: 0 }));
      else if (c === 'S') this.stations.set(KEY(x, y), Object.assign(s, { t: 'S', item: null, cook: 0 }));
      else if (c === 'A') this.stations.set(KEY(x, y), Object.assign(s, { t: 'A', dish: { plate: 0, items: [] } }));
      else if (c === 'V') this.stations.set(KEY(x, y), Object.assign(s, { t: 'V' }));
      else if (c === 'D') this.stations.set(KEY(x, y), Object.assign(s, { t: 'D' }));
      else if (c === 'W') this.stations.set(KEY(x, y), Object.assign(s, { t: 'W', stage: 0, t_wait: 0 }));
      else if (c === 'o') this.stations.set(KEY(x, y), Object.assign(s, { t: 'O', item: null }));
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
  walk(x, y) { return x >= 0 && y >= 0 && x < COLS && y < ROWS && WALK.includes(MAP[y][x]); }
  facingStation(p) { return this.stations.get(KEY(p.x + p.facing.x, p.y + p.facing.y)) || null; }
  canUse(p, s) { return s.room === null || (this.access && this.access[p.id] && this.access[p.id].includes(s.room)); }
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
  assignRooms() {
    const ids = Object.keys(this.players).sort().slice(0, MAX_PLAYERS);
    const acc = ACCESS[Math.min(ids.length, 4)] || ACCESS[4];
    this.access = {};
    ids.forEach((id, i) => { this.access[id] = (acc[i] || []).slice(); });
  }
  begin() {
    this.stop();
    this.buildStations();
    this.assignRooms();
    this.loose = []; this.flying = [];
    this.score = 0; this.served = 0; this.timeLeft = ROUND_MS;
    this.clean = PLATES; this.dirty = 0;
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
    this.score = 0; this.served = 0; this.clean = PLATES; this.dirty = 0;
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
    if (!p.carry) {
      const li = this.loose.findIndex(l => (l.x === p.x && l.y === p.y) || (l.x === p.x + p.facing.x && l.y === p.y + p.facing.y));
      if (li >= 0) { p.carry = this.loose[li].carry; this.loose.splice(li, 1); this.evt(p, 'grab'); return; }
    }
    const own = this.stations.get(KEY(p.x, p.y));
    if (own && this.canUse(p, own)) {
      if (own.t === 'X' && p.carry) { p.carry = null; this.evt(p, 'trash'); return; }
      if (own.t === 'U' && !p.carry) { p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } }; this.evt(p, 'grab'); return; }
    }
    const s = this.facingStation(p); if (!s) return;
    if (!this.canUse(p, s)) { this.evt(p, 'locked'); return; }
    switch (s.t) {
      case 'T': case 'L': case 'C': case 'P':
        if (!p.carry) { p.carry = { kind: 'item', item: { k: SPAWN_ITEM[s.t], f: 'raw' } }; this.evt(p, 'grab'); }
        break;
      case 'U':
        if (!p.carry) { p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } }; this.evt(p, 'grab'); }
        break;
      case 'B': this.pressBoard(p, s); break;
      case 'S': this.pressStove(p, s); break;
      case 'A': this.pressAssembly(p, s); break;
      case 'V': this.pressServe(p, s); break;
      case 'D':
        if (!p.carry && this.clean > 0) { this.clean--; p.carry = { kind: 'plate' }; this.evt(p, 'grab'); }
        break;
      case 'W': this.pressSink(p, s); break;
      case 'O':
        if (p.carry && p.carry.kind === 'item' && !s.item) { s.item = p.carry.item; p.carry = null; this.evt(p, 'place'); }
        else if (!p.carry && s.item) { p.carry = { kind: 'item', item: s.item }; s.item = null; this.evt(p, 'grab'); }
        break;
      case 'X':
        if (p.carry) { p.carry = null; this.evt(p, 'trash'); }
        break;
    }
  }
  pressSink(p, s) {
    if (p.carry) return;
    if (s.stage === 0 && this.dirty > 0) { this.dirty--; s.stage = 1; s.t_wait = 0; this.evt(p, 'place'); }
    else if (s.stage === 1 && s.t_wait >= WASH_MS) { s.stage = 0; this.clean++; this.evt(p, 'wash'); }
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
    const d = s.dish;
    if (p.carry && p.carry.kind === 'plate' && !d.plate) { d.plate = 1; p.carry = null; this.evt(p, 'place'); return; }
    if (p.carry && p.carry.kind === 'item') {
      if (!d.plate) { this.evt(p, 'wrong'); return; } // talir musi byt prvni
      if (d.items.length < 3 && !d.items.some(it => it.k === p.carry.item.k)) { d.items.push(p.carry.item); p.carry = null; this.evt(p, 'place'); }
      return;
    }
    if (!p.carry && d.plate && d.items.length) { p.carry = { kind: 'dish', items: d.items }; d.plate = 0; d.items = []; this.evt(p, 'grab'); }
  }
  pressServe(p, s) {
    if (!p.carry || p.carry.kind !== 'dish') return;
    const have = p.carry.items.map(ikey).sort().join('|');
    const oi = this.orders.findIndex(o => o.items.slice().sort().join('|') === have);
    if (oi < 0) { this.evt(p, 'wrong'); return; }
    const o = this.orders[oi];
    this.served++; this.score += o.points;
    this.orders[oi] = this.randOrder();
    this.dirty++;                       // spinavy talir se vraci do drezu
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
          if (this.walk(nx, ny)) { p.px = p.x; p.py = p.y; p.x = nx; p.y = ny; p.mt = 0; p.cd = MOVE_CD; }
          else p.cd = 80;
        }
      }
      if (p.mt !== undefined) p.mt += dt;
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
      if (s.t === 'W' && s.stage === 1) s.t_wait += dt;
    }
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i]; f.t += dt;
      if (f.t >= f.dur) { this.loose.push({ x: f.x1, y: f.y1, carry: f.carry }); this.flying.splice(i, 1); }
    }
  }
  toState() {
    const players = {};
    for (const p of Object.values(this.players)) players[p.id] = {
      id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, px: p.px === undefined ? p.x : p.px, py: p.py === undefined ? p.y : p.py,
      mt: p.mt || 0, facing: p.facing, carry: p.carry, ready: p.ready,
      rooms: (this.access && this.access[p.id]) || [0, 1, 2, 3]
    };
    const stations = [];
    for (const s of this.stations.values()) stations.push({
      x: s.x, y: s.y, t: s.t, room: s.room,
      item: s.item || null, hits: s.hits || 0, cook: s.cook || 0,
      dish: s.dish ? s.dish : null, stage: s.stage || 0, t_wait: s.t_wait || 0
    });
    return {
      state: this.state, timeLeft: this.timeLeft, score: this.score, served: this.served,
      clean: this.clean, dirty: this.dirty,
      orders: this.orders, players, stations,
      loose: this.loose, flying: this.flying,
      map: MAP, cols: COLS, rows: ROWS, tile: TILE
    };
  }
}
module.exports = Kitchen;
module.exports.MAP = MAP; module.exports.COLS = COLS; module.exports.ROWS = ROWS;
module.exports.RECIPES = RECIPES; module.exports.MAX_PLAYERS = MAX_PLAYERS; module.exports.roomOf = roomOf;
