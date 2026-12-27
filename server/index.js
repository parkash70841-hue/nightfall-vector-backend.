'use strict';
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const allowed = (process.env.CLIENT_ORIGINS || '*').split(',').map(x => x.trim()).filter(Boolean);
app.use(cors({ origin: allowed.includes('*') ? true : allowed }));
app.use(express.json({ limit: '32kb' }));
const io = new Server(server, { cors: { origin: allowed.includes('*') ? '*' : allowed, methods: ['GET','POST'] }, pingInterval: 20000, pingTimeout: 15000 });
const PORT = Number(process.env.PORT || 3000);
const queues = new Map();
const matches = new Map();
const socketMatch = new Map();
const LIMITS = { 'battle-royale': 40, deathmatch: 10 };
const TEAM_SIZES = [1, 2, 4];
const now = () => Date.now();

app.get('/', (_req, res) => res.json({ name: 'Nightfall Vector Match Service', status: 'ok', modes: Object.keys(LIMITS), battleRoyaleCapacity: 40 }));
app.get('/health', (_req, res) => res.json({ ok: true, queued: [...queues.values()].reduce((n,q)=>n+q.length,0), activeMatches: matches.size }));

function queueKey(mode, teamSize) { return `${mode}:${teamSize}`; }
function cleanQueue(socketId) {
  for (const [key, q] of queues) {
    const i = q.findIndex(p => p.id === socketId);
    if (i !== -1) { q.splice(i, 1); if (!q.length) queues.delete(key); }
  }
}
function removeFromMatch(socketId, matchId) {
  const match = matches.get(matchId); if (!match) return;
  match.roster = match.roster.filter(p => p.id !== socketId);
  if (!match.roster.length) matches.delete(matchId);
}
function tryMatch(key) {
  const q = queues.get(key); if (!q || !q.length) return;
  const [mode, sizeText] = key.split(':');
  const teamSize = Number(sizeText), target = LIMITS[mode];
  if (!target || q.length < target) return;
  const picked = q.splice(0, target);
  if (!q.length) queues.delete(key);
  const matchId = `nv-${now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;
  const roster = picked.map((p, i) => ({ id: p.id, name: p.name, team: Math.floor(i / teamSize) + 1, slot: i % teamSize + 1 }));
  const match = { id: matchId, mode, teamSize, capacity: target, roster, startedAt: now(), state: 'running' };
  matches.set(matchId, match);
  for (const player of roster) {
    const s = io.sockets.sockets.get(player.id); if (!s) continue;
    s.join(matchId); socketMatch.set(player.id, matchId);
    s.emit('match:found', { matchId, mode, teamSize, capacity: target, roster, self: player, map: mode === 'battle-royale' ? 'Frontier Expanse' : 'Frostline Arena' });
  }
  io.to(matchId).emit('match:started', { matchId, startedAt: match.startedAt, roster });
}

io.on('connection', socket => {
  socket.data.lastStateAt = 0;
  socket.data.name = `Operator-${socket.id.slice(0,5)}`;

  socket.on('queue:join', payload => {
    const mode = payload && payload.mode === 'deathmatch' ? 'deathmatch' : 'battle-royale';
    const teamSize = mode === 'deathmatch' ? 1 : Number(payload && payload.teamSize);
    if (!TEAM_SIZES.includes(teamSize) || (mode === 'deathmatch' && teamSize !== 1)) {
      socket.emit('queue:error', { message: 'Choose Solo, Duo, or Squad for Battle Royale.' }); return;
    }
    if (socketMatch.has(socket.id)) { socket.emit('queue:error', { message: 'You are already in a match.' }); return; }
    cleanQueue(socket.id);
    const name = String(payload && payload.name || socket.data.name).replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,18) || socket.data.name;
    socket.data.name = name;
    const key = queueKey(mode, teamSize), q = queues.get(key) || [];
    q.push({ id: socket.id, name, joinedAt: now() }); queues.set(key, q);
    socket.data.queueKey = key;
    socket.emit('queue:status', { status: 'searching', mode, teamSize, queued: q.length, required: LIMITS[mode], message: `Searching for ${LIMITS[mode]} players` });
    tryMatch(key);
  });

  socket.on('queue:leave', () => {
    cleanQueue(socket.id); socket.data.queueKey = null;
    socket.emit('queue:status', { status: 'idle', message: 'Matchmaking cancelled.' });
  });

  // Lightweight state relay with strict payload bounds and a per-client rate limit.
  // Combat and hit validation must be moved server-side before a public competitive launch.
  socket.on('player:state', state => {
    const matchId = socketMatch.get(socket.id); if (!matchId || !state || typeof state !== 'object') return;
    const t = now(); if (t - socket.data.lastStateAt < 80) return; socket.data.lastStateAt = t;
    const x = Number(state.x), z = Number(state.z), yaw = Number(state.yaw);
    if (![x,z,yaw].every(Number.isFinite) || Math.abs(x) > 125 || Math.abs(z) > 125) return;
    socket.to(matchId).emit('player:state', { id: socket.id, x, z, yaw, at: t });
  });

  socket.on('match:leave', () => {
    const matchId = socketMatch.get(socket.id); if (!matchId) return;
    socket.to(matchId).emit('player:left', { id: socket.id });
    socket.leave(matchId); socketMatch.delete(socket.id); removeFromMatch(socket.id, matchId);
  });

  socket.on('disconnect', () => {
    cleanQueue(socket.id);
    const matchId = socketMatch.get(socket.id);
    if (matchId) { socket.to(matchId).emit('player:left', { id: socket.id }); socketMatch.delete(socket.id); removeFromMatch(socket.id, matchId); }
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`Nightfall Vector service listening on ${PORT}`));
