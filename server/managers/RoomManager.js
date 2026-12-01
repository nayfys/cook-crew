'use strict';
// server/managers/RoomManager.js — rooms with up to 4 players
const Kitchen = require('../game/Kitchen');
const MAX = Kitchen.MAX_PLAYERS;

class RoomManager {
  constructor(io) { this.io = io; this.rooms = new Map(); }
  createRoom(socketId, nickname) {
    let code; do { code = this.genCode(); } while (this.rooms.has(code));
    const room = { id: code, sockets: new Map(), engine: new Kitchen(code, this.io) };
    room.engine.addPlayer('p1', nickname);
    room.sockets.set(socketId, 'p1');
    this.rooms.set(code, room);
    return { ok: true, roomId: code, playerId: 'p1' };
  }
  joinRoom(socketId, nickname, code) {
    const room = this.rooms.get((code || '').toUpperCase().trim());
    if (!room) return { ok: false, reason: 'Mistnost nenalezena' };
    const taken = new Set(room.sockets.values());
    if (taken.size >= MAX) return { ok: false, reason: 'Mistnost je plna' };
    let pid = null;
    for (let i = 1; i <= MAX; i++) { const c = 'p' + i; if (!taken.has(c)) { pid = c; break; } }
    room.engine.addPlayer(pid, nickname);
    room.sockets.set(socketId, pid);
    return { ok: true, roomId: room.id, playerId: pid };
  }
  getRoom(id) { return this.rooms.get((id || '').toUpperCase().trim()); }
  getPlayerId(roomId, socketId) { const r = this.getRoom(roomId); return r ? (r.sockets.get(socketId) || null) : null; }
  state(roomId) {
    const r = this.getRoom(roomId); if (!r) return null;
    return {
      roomId: r.id,
      players: Object.values(r.engine.players).map(p => ({ id: p.id, name: p.name, color: p.color, ready: p.ready }))
    };
  }
  removeSocket(socketId) {
    for (const [rid, room] of this.rooms.entries()) {
      if (room.sockets.has(socketId)) {
        const pid = room.sockets.get(socketId);
        room.sockets.delete(socketId);
        this.io.to(rid).emit('player:disconnected', { playerId: pid });
        if (room.sockets.size === 0) { room.engine.stop(); this.rooms.delete(rid); }
        else room.engine.removePlayer(pid);
        return { roomId: rid, playerId: pid };
      }
    }
    return null;
  }
  genCode() { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += c[Math.floor(Math.random() * c.length)]; return s; }
}
module.exports = RoomManager;
