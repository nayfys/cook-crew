const test = require('node:test');
const assert = require('node:assert');
const RoomManager = require('../server/managers/RoomManager');
function fakeIo() { return { to: () => ({ emit: () => { } }) }; }

test('create room gives p1', () => {
  const rm = new RoomManager(fakeIo());
  const r = rm.createRoom('s1', 'A');
  assert.ok(r.ok && r.roomId && r.playerId === 'p1');
});

test('room fills up to 4 players with distinct ids', () => {
  const rm = new RoomManager(fakeIo());
  const r = rm.createRoom('s1', 'A');
  const ids = [r.playerId];
  for (const s of ['s2', 's3', 's4']) {
    const j = rm.joinRoom(s, 'x', r.roomId);
    assert.ok(j.ok, 'join should succeed');
    ids.push(j.playerId);
  }
  assert.strictEqual(new Set(ids).size, 4);
  const fifth = rm.joinRoom('s5', 'x', r.roomId);
  assert.strictEqual(fifth.ok, false);
});

test('unknown room is rejected', () => {
  const rm = new RoomManager(fakeIo());
  assert.strictEqual(rm.joinRoom('s9', 'x', 'ZZZZZ').ok, false);
});

test('leaving frees the slot for a new player', () => {
  const rm = new RoomManager(fakeIo());
  const r = rm.createRoom('s1', 'A');
  rm.joinRoom('s2', 'B', r.roomId);
  rm.joinRoom('s3', 'C', r.roomId);
  rm.joinRoom('s4', 'D', r.roomId);
  rm.removeSocket('s2');
  const j = rm.joinRoom('s5', 'E', r.roomId);
  assert.ok(j.ok && j.playerId === 'p2');
});

test('empty room is deleted', () => {
  const rm = new RoomManager(fakeIo());
  const r = rm.createRoom('s1', 'A');
  rm.removeSocket('s1');
  assert.strictEqual(rm.getRoom(r.roomId), undefined);
});
