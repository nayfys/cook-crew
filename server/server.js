'use strict';
// server/server.js — binds 0.0.0.0 so other computers on the LAN can connect
require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const RoomManager = require('./managers/RoomManager');
const setupSocket = require('./socket');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, '..', 'client')));

const rm = new RoomManager(null);
const io = setupSocket(server, rm);
rm.io = io;

server.listen(PORT, HOST, () => {
  console.log(`COOK CREW on http://${HOST}:${PORT}`);
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) if (a.family === 'IPv4' && !a.internal) console.log(`  hry na siti: http://${a.address}:${PORT}  (${name})`);
  }
});
