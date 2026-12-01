'use strict';
// server/socket.js — Socket.IO wiring
const { Server } = require('socket.io');

function setupSocket(server, rm) {
  const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });
  rm.io = io;
  io.on('connection', socket => {
    socket.on('room:create', (data, cb) => {
      const nick = clean(data && data.nickname);
      const r = rm.createRoom(socket.id, nick);
      socket.join(r.roomId);
      socket.emit('room:created', { roomId: r.roomId, playerId: r.playerId });
      io.to(r.roomId).emit('room:updated', rm.state(r.roomId));
      if (cb) cb(r);
    });
    socket.on('room:join', (data, cb) => {
      const nick = clean(data && data.nickname);
      const code = String((data && data.code) || '').toUpperCase().trim();
      const r = rm.joinRoom(socket.id, nick, code);
      if (!r.ok) { socket.emit('game:error', { message: r.reason }); if (cb) cb(r); return; }
      socket.join(r.roomId);
      socket.emit('room:joined', { roomId: r.roomId, playerId: r.playerId });
      io.to(r.roomId).emit('room:updated', rm.state(r.roomId));
      if (cb) cb(r);
    });
    socket.on('room:leave', () => { const info = rm.removeSocket(socket.id); if (info) socket.leave(info.roomId); });
    socket.on('player:ready', data => {
      const room = rm.getRoom(data && data.roomId); if (!room) return;
      const pid = rm.getPlayerId(data.roomId, socket.id); if (!pid) return;
      room.engine.players[pid].ready = true;
      const ps = Object.values(room.engine.players);
      if (ps.length >= 1 && ps.every(p => p.ready) && room.engine.state === 'lobby') room.engine.startCountdown();
      else io.to(data.roomId).emit('room:updated', rm.state(data.roomId));
    });
    socket.on('player:input', data => {
      const room = rm.getRoom(data && data.roomId); if (!room) return;
      const pid = rm.getPlayerId(data.roomId, socket.id); if (!pid) return;
      room.engine.handleInput(pid, data && data.input);
    });
    socket.on('game:restart', data => {
      const room = rm.getRoom(data && data.roomId); if (!room) return;
      const pid = rm.getPlayerId(data.roomId, socket.id); if (!pid) return;
      room.engine.players[pid].ready = true;
      const ps = Object.values(room.engine.players);
      if (ps.length >= 1 && ps.every(p => p.ready)) { room.engine.reset(); room.engine.startCountdown(); }
      else io.to(data.roomId).emit('room:updated', rm.state(data.roomId));
    });
    socket.on('disconnect', () => { rm.removeSocket(socket.id); });
  });
  return io;
}
function clean(n) { if (!n || typeof n !== 'string') return 'Kuchar'; return n.trim().slice(0, 16) || 'Kuchar'; }
module.exports = setupSocket;
