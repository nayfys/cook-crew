const test = require('node:test');
const assert = require('node:assert');
const Kitchen = require('../server/game/Kitchen');
function fakeIo() { return { to: () => ({ emit: () => { } }) }; }
function playing() {
  const e = new Kitchen('TEST', fakeIo());
  e.addPlayer('p1', 'A');
  e.state = 'playing';
  return e;
}
function press(e, id) { e.handleInput(id, { action: true }); e.handleInput(id, {}); }

test('map is a clean rectangle with walls around', () => {
  assert.strictEqual(Kitchen.MAP.length, 15);
  for (const r of Kitchen.MAP) assert.strictEqual(r.length, 21);
  assert.match(Kitchen.MAP[0], /^#+$/);
});

test('every station is adjacent to a walkable tile', () => {
  const e = playing();
  const W = (x, y) => e.walk(x, y);
  for (const s of e.stations.values()) {
    const around = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => W(s.x + dx, s.y + dy));
    const onTop = W(s.x, s.y);
    assert.ok(around || onTop, `station ${s.t} at ${s.x},${s.y} is unreachable`);
  }
});

test('player moves with input', () => {
  const e = playing();
  const p = e.players.p1; // spawn 4,4
  e.handleInput('p1', { up: true }); e.step(150);
  assert.strictEqual(p.y, 3);
});

test('movement blocked by wall', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 1; p.y = 3; p.cd = 0;
  e.handleInput('p1', { left: true }); e.step(150);
  assert.strictEqual(p.x, 1, 'must not walk into the wall');
});

test('grab raw ingredient from side spawn', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 9; p.y = 2; p.facing = { x: 0, y: -1 }; // tomato spawn at 9,1
  press(e, 'p1');
  assert.ok(p.carry);
  assert.deepStrictEqual(p.carry.item, { k: 'tomato', f: 'raw' });
});

test('bun spawn is walkable and grabbable when standing on it', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 9; p.y = 6; // 'u' tile
  press(e, 'p1');
  assert.ok(p.carry && p.carry.item.k === 'bun');
});

test('chopping takes 3 hits and changes form', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 9; p.y = 10; p.facing = { x: 0, y: -1 }; // board at 9,9
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'raw' } };
  press(e, 'p1'); // place on board
  assert.strictEqual(p.carry, null);
  const board = e.stations.get('9,9');
  press(e, 'p1'); press(e, 'p1'); press(e, 'p1');
  assert.strictEqual(board.hits, 3);
  assert.strictEqual(board.item.f, 'ch');
  press(e, 'p1'); // take chopped
  assert.ok(p.carry && p.carry.item.f === 'ch');
});

test('stove cooks after 2.5s and burns after 6s', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 7; p.y = 6; p.facing = { x: 1, y: 0 }; // stove at 8,6, then assembly 8,7 via facing update below
  p.carry = { kind: 'item', item: { k: 'patty', f: 'raw' } };
  press(e, 'p1');
  const st = e.stations.get('8,6');
  e.step(2600);
  assert.strictEqual(st.item.f, 'co');
  e.step(3600);
  assert.strictEqual(st.item.f, 'burnt');
});

test('assembly accepts different items only, dish can be picked up', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 7; p.y = 7; p.facing = { x: 1, y: 0 }; // assembly at 8,7
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'ch' } };
  press(e, 'p1');
  p.carry = { kind: 'item', item: { k: 'tomato', f: 'raw' } };
  press(e, 'p1'); // duplicate kind -> refused, still carrying
  assert.ok(p.carry);
  p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } };
  press(e, 'p1');
  assert.strictEqual(e.stations.get('8,7').dish.length, 2);
  press(e, 'p1'); // empty hand -> take dish
  assert.ok(p.carry.kind === 'dish' && p.carry.items.length === 2);
});

test('serving a matching order scores and replaces the order', () => {
  const e = playing();
  e.orders[0] = { name: 'Test', items: ['tomato:ch', 'bun:raw'], points: 10 };
  const p = e.players.p1;
  p.x = 9; p.y = 4; p.facing = { x: 0, y: 1 }; // serve window at 9,5
  p.carry = { kind: 'dish', items: [{ k: 'bun', f: 'raw' }, { k: 'tomato', f: 'ch' }] };
  press(e, 'p1');
  assert.strictEqual(e.score, 10);
  assert.strictEqual(e.served, 1);
  assert.strictEqual(p.carry, null);
});

test('serving a wrong dish does not score', () => {
  const e = playing();
  e.orders[0] = { name: 'Test', items: ['tomato:ch'], points: 10 };
  const p = e.players.p1;
  p.x = 9; p.y = 4; p.facing = { x: 0, y: 1 };
  p.carry = { kind: 'dish', items: [{ k: 'bun', f: 'raw' }] };
  press(e, 'p1');
  assert.strictEqual(e.score, 0);
  assert.ok(p.carry);
});

test('trash destroys what you carry', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 10; p.y = 7; // on 'x'
  p.carry = { kind: 'item', item: { k: 'bun', f: 'raw' } };
  press(e, 'p1');
  assert.strictEqual(p.carry, null);
});

test('throw flies, lands and can be picked up again', () => {
  const e = playing();
  const p = e.players.p1;
  p.x = 5; p.y = 11; p.facing = { x: 1, y: 0 };
  p.carry = { kind: 'item', item: { k: 'cheese', f: 'raw' } };
  e.handleInput('p1', { throw: true });
  assert.strictEqual(e.flying.length, 1);
  assert.strictEqual(p.carry, null);
  e.step(300);
  assert.strictEqual(e.flying.length, 0);
  assert.strictEqual(e.loose.length, 1);
  assert.strictEqual(e.loose[0].x, 12); // 7 tiles east
  p.x = e.loose[0].x; p.y = e.loose[0].y;
  e.step(10); // walking onto it auto-grabs
  assert.ok(p.carry && p.carry.item.k === 'cheese');
});

test('round ends when the timer runs out', () => {
  const e = playing();
  e.timeLeft = 100;
  e.step(200);
  assert.strictEqual(e.state, 'finished');
});

test('recipes only use ingredients that exist on the map', () => {
  const pool = new Set();
  for (const r of Kitchen.RECIPES) for (const it of r.items) pool.add(it.split(':')[0]);
  for (const k of pool) assert.ok(['tomato', 'lettuce', 'cheese', 'patty', 'bun'].includes(k));
});
