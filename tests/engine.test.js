const test = require('node:test');
const assert = require('node:assert');
const Kitchen = require('../server/game/Kitchen');
function fakeIo() { return { to: () => ({ emit: () => { } }) }; }
function playing(n = 1) {
  const e = new Kitchen('TEST', fakeIo());
  ['A', 'B', 'C', 'D'].slice(0, n).forEach((nm, i) => e.addPlayer('p' + (i + 1), nm));
  e.assignRooms();
  e.state = 'playing';
  return e;
}
function press(e, id) { e.handleInput(id, { action: true }); e.handleInput(id, {}); }

test('map is a clean rectangle with walls around', () => {
  assert.strictEqual(Kitchen.MAP.length, 17);
  for (const r of Kitchen.MAP) assert.strictEqual(r.length, 25);
  assert.match(Kitchen.MAP[0], /^#+$/);
});

test('every station is adjacent to a walkable tile', () => {
  const e = playing();
  for (const s of e.stations.values()) {
    const around = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => e.walk(s.x + dx, s.y + dy));
    assert.ok(around || e.walk(s.x, s.y), `station ${s.t} at ${s.x},${s.y} is unreachable`);
  }
});

test('whole kitchen is one connected area', () => {
  const e = playing();
  const seen = new Set();
  const stack = [[5, 2]];
  while (stack.length) {
    const [x, y] = stack.pop(); const k = x + ',' + y;
    if (seen.has(k) || !e.walk(x, y)) continue;
    seen.add(k);
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => stack.push([x + dx, y + dy]));
  }
  let all = 0;
  for (let y = 0; y < Kitchen.ROWS; y++) for (let x = 0; x < Kitchen.COLS; x++) if (e.walk(x, y)) all++;
  assert.strictEqual(seen.size, all, 'unreachable floor tiles exist');
});

test('player moves and wall blocks', () => {
  const e = playing();
  const p = e.players.p1; // spawn 5,2
  p.x = 6;
  e.handleInput('p1', { down: true }); e.step(150);
  assert.strictEqual(p.y, 3);
  p.x = 0; p.cd = 0;
  e.handleInput('p1', { left: true }); e.step(150);
  assert.strictEqual(p.x, 0);
});

test('solo player can use every side', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 22; p.y = 7; p.facing = { x: 1, y: 0 }; // east cheese
  press(e, 'p1');
  assert.ok(p.carry && p.carry.item.k === 'cheese');
});

test('with two players enemy rooms are locked (must cooperate)', () => {
  const e = playing(2);
  const p1 = e.players.p1, p2 = e.players.p2;
  assert.deepStrictEqual(e.access.p1, [0, 2]);
  assert.deepStrictEqual(e.access.p2, [1, 3]);
  p1.x = 22; p1.y = 7; p1.facing = { x: 1, y: 0 }; // east = p2 room
  press(e, 'p1');
  assert.strictEqual(p1.carry, null, 'p1 must not take p2 cheese');
  p2.x = 22; p2.y = 7; p2.facing = { x: 1, y: 0 };
  press(e, 'p2');
  assert.ok(p2.carry && p2.carry.item.k === 'cheese', 'p2 takes own cheese');
});

test('hub stations are always shared', () => {
  const e = playing(4);
  const p3 = e.players.p3; // owns room 2 (south)
  p3.x = 11; p3.y = 7; p3.facing = { x: 0, y: -1 }; // hub assembly at 11,6
  p3.carry = { kind: 'plate' };
  press(e, 'p3');
  assert.strictEqual(e.stations.get('11,6').dish.plate, 1, 'p3 can use hub assembly');
});

test('plate pile, dish needs plate, sink washes after serve', () => {
  const e = playing(1);
  const p = e.players.p1;
  // take plate from pile D at 15,6 (stand on the door tile 14,6)
  p.x = 14; p.y = 6; p.facing = { x: 1, y: 0 };
  press(e, 'p1');
  assert.ok(p.carry && p.carry.kind === 'plate');
  assert.strictEqual(e.clean, 5);
  // assembly without plate refuses items
  p.x = 10; p.y = 6; p.facing = { x: 1, y: 0 }; // assembly 11,6
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'ch' } };
  press(e, 'p1');
  assert.ok(p.carry, 'item refused on empty assembly');
  // put plate then item
  p.carry = { kind: 'plate' };
  press(e, 'p1');
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'ch' } };
  press(e, 'p1');
  const d = e.stations.get('11,6').dish;
  assert.strictEqual(d.plate, 1);
  assert.strictEqual(d.items.length, 1);
  // take dish and serve
  press(e, 'p1'); // empty hand -> lift dish
  assert.strictEqual(p.carry.kind, 'dish');
  e.orders[0] = { name: 'Test', items: ['tomato:ch'], points: 10 };
  p.x = 9; p.y = 7; p.facing = { x: 0, y: -1 }; // serve window 9,6
  press(e, 'p1');
  assert.strictEqual(e.score, 10);
  assert.strictEqual(e.dirty, 1, 'served dish returns a dirty plate');
  // wash it: sink W at 13,10, stand 13,9 facing down
  p.x = 13; p.y = 9; p.facing = { x: 0, y: 1 };
  press(e, 'p1');            // put dirty plate in sink
  assert.strictEqual(e.dirty, 0);
  e.step(1300);              // wash animation time
  press(e, 'p1');            // take clean plate out
  assert.strictEqual(e.clean, 6);
});

test('counter shelf stores and returns one item', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 7; p.y = 7; p.facing = { x: 1, y: 0 }; // hub counter 8,7
  p.carry = { kind: 'item', item: { k: 'lettuce', f: 'raw' } };
  press(e, 'p1');
  assert.strictEqual(p.carry, null);
  assert.strictEqual(e.stations.get('8,7').item.k, 'lettuce');
  press(e, 'p1');
  assert.ok(p.carry && p.carry.item.k === 'lettuce');
});

test('chopping takes 3 hits and changes form', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 6; p.y = 1; p.facing = { x: 0, y: 1 }; // north room board at 6,2
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'raw' } };
  press(e, 'p1');
  assert.strictEqual(p.carry, null);
  const board = e.stations.get('6,2');
  press(e, 'p1'); press(e, 'p1'); press(e, 'p1');
  assert.strictEqual(board.hits, 3);
  assert.strictEqual(board.item.f, 'ch');
  press(e, 'p1');
  assert.ok(p.carry && p.carry.item.f === 'ch');
});

test('stove cooks after 2.5s and burns after 6s', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 12; p.y = 9; p.facing = { x: 0, y: 1 }; // hub stove 12,10
  p.carry = { kind: 'item', item: { k: 'patty', f: 'raw' } };
  press(e, 'p1');
  const st = e.stations.get('12,10');
  e.step(2600);
  assert.strictEqual(st.item.f, 'co');
  e.step(3600);
  assert.strictEqual(st.item.f, 'burnt');
});

test('serving a wrong dish does not score', () => {
  const e = playing(1);
  e.orders[0] = { name: 'Test', items: ['tomato:ch'], points: 10 };
  const p = e.players.p1;
  p.x = 9; p.y = 7; p.facing = { x: 0, y: -1 };
  p.carry = { kind: 'dish', items: [{ k: 'bun', f: 'raw' }] };
  press(e, 'p1');
  assert.strictEqual(e.score, 0);
  assert.ok(p.carry);
});

test('trash destroys what you carry', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 11; p.y = 8; // on 'x' in the courtyard
  p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } };
  press(e, 'p1');
  assert.strictEqual(p.carry, null);
});

test('throw flies, lands and can be picked up again', () => {
  const e = playing(1);
  const p = e.players.p1;
  p.x = 4; p.y = 8; p.facing = { x: 1, y: 0 };
  p.carry = { kind: 'item', item: { k: 'cheese', f: 'raw' } };
  e.handleInput('p1', { throw: true });
  assert.strictEqual(e.flying.length, 1);
  e.step(300);
  assert.strictEqual(e.loose.length, 1);
  assert.strictEqual(e.loose[0].x, 12); // 8 tiles east through the door into the courtyard
  p.x = e.loose[0].x; p.y = e.loose[0].y;
  e.step(10);
  assert.ok(p.carry && p.carry.item.k === 'cheese');
});

test('round ends when the timer runs out', () => {
  const e = playing(1);
  e.timeLeft = 100;
  e.step(200);
  assert.strictEqual(e.state, 'finished');
});

test('recipes only use ingredients that exist on the map', () => {
  const pool = new Set();
  for (const r of Kitchen.RECIPES) for (const it of r.items) pool.add(it.split(':')[0]);
  for (const k of pool) assert.ok(['tomato', 'lettuce', 'cheese', 'patty', 'bun'].includes(k));
});
