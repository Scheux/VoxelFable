// ============================================================================
// Voxelfable — server.js
// Dedicated multiplayer server (Node.js + ws).
//
//   npm install
//   node server.js [port] [seed]
//
// Authoritative for: world seed, block-edit history, world time, chat.
// Anti-cheat validation: block-reach checks, edit rate limiting, movement
// speed sanity checks, payload validation. World edits persist to
// world-server.json (autosave every 60 s and on shutdown).
// ============================================================================

import { WebSocketServer } from 'ws';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const PORT = parseInt(process.argv[2] || '8081', 10);
const SAVE_FILE = 'world-server.json';
const DAY_LENGTH = 600; // keep in sync with js/constants.js

// --- world state -------------------------------------------------------------
let seed = parseInt(process.argv[3] || '0', 10) || Math.floor(Math.random() * 2 ** 31);
let time = 0.3;
const blocks = new Map(); // "x,y,z" -> block id

if (existsSync(SAVE_FILE)) {
  try {
    const saved = JSON.parse(readFileSync(SAVE_FILE, 'utf8'));
    seed = saved.seed;
    time = saved.time || 0.3;
    for (const [k, v] of Object.entries(saved.blocks)) blocks.set(k, v);
    console.log(`Loaded world: seed ${seed}, ${blocks.size} edits`);
  } catch (e) { console.error('Could not load save:', e.message); }
}

function save() {
  const obj = { seed, time, blocks: Object.fromEntries(blocks) };
  writeFileSync(SAVE_FILE, JSON.stringify(obj));
  console.log(`Saved world (${blocks.size} edits)`);
}

// --- players -----------------------------------------------------------------
let nextId = 1;
const players = new Map(); // id -> {ws, name, pos, lastMoveAt, edits: number[], strikes}

function broadcast(obj, exceptId = null) {
  const data = JSON.stringify(obj);
  for (const [id, p] of players) {
    if (id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
  }
}

const wss = new WebSocketServer({ port: PORT });
console.log(`Voxelfable server listening on ws://0.0.0.0:${PORT} (seed ${seed})`);

wss.on('connection', (ws) => {
  let id = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (typeof msg !== 'object' || !msg) return;

    if (msg.t === 'join' && id === null) {
      id = nextId++;
      const name = String(msg.name || 'Player').slice(0, 16).replace(/[<>&]/g, '') || 'Player';
      players.set(id, { ws, name, pos: [0, 80, 0], lastMoveAt: Date.now(), edits: [], strikes: 0 });
      ws.send(JSON.stringify({
        t: 'init', id, seed, time,
        mods: [...blocks.entries()].map(([k, v]) => [...k.split(',').map(Number), v]),
        players: [...players.entries()].filter(([pid]) => pid !== id).map(([pid, p]) => ({ id: pid, name: p.name, pos: p.pos })),
      }));
      broadcast({ t: 'pjoin', id, name, pos: [0, 80, 0] }, id);
      console.log(`+ ${name} (#${id}) joined — ${players.size} online`);
      return;
    }
    const p = players.get(id);
    if (!p) return;

    switch (msg.t) {
      case 'move': {
        if (!Array.isArray(msg.pos) || msg.pos.length !== 3 || msg.pos.some((v) => typeof v !== 'number' || !isFinite(v))) return;
        // anti-cheat: speed sanity (generous to allow falling/knockback)
        const now = Date.now();
        const dt = Math.max(0.05, (now - p.lastMoveAt) / 1000);
        const d = Math.hypot(msg.pos[0] - p.pos[0], msg.pos[1] - p.pos[1], msg.pos[2] - p.pos[2]);
        if (d / dt > 60 && d > 12) {
          if (++p.strikes > 8) { console.log(`! kicked ${p.name}: movement`); p.ws.close(); return; }
          return; // reject the teleport
        }
        p.pos = msg.pos;
        p.lastMoveAt = now;
        broadcast({ t: 'pmove', id, pos: msg.pos, yaw: +msg.yaw || 0 }, id);
        break;
      }
      case 'block': {
        const { x, y, z } = msg;
        const bid = msg.id;
        if (![x, y, z, bid].every((v) => Number.isInteger(v))) return;
        if (y < 1 || y > 127 || bid < 0 || bid > 64) return;
        // anti-cheat: reach
        const reach = Math.hypot(x + 0.5 - p.pos[0], y + 0.5 - p.pos[1], z + 0.5 - p.pos[2]);
        if (reach > 10) { p.strikes++; return; }
        // anti-cheat: rate limit (30 edits / 5 s)
        const now = Date.now();
        p.edits = p.edits.filter((t) => now - t < 5000);
        if (p.edits.length >= 30) return;
        p.edits.push(now);
        blocks.set(`${x},${y},${z}`, bid);
        broadcast({ t: 'block', x, y, z, id: bid }, id);
        break;
      }
      case 'chat': {
        const text = String(msg.text || '').slice(0, 120).replace(/[<>&]/g, '');
        if (!text) return;
        broadcast({ t: 'chat', text: `<${p.name}> ${text}` });
        console.log(`<${p.name}> ${text}`);
        break;
      }
    }
  });

  ws.on('close', () => {
    if (id !== null && players.has(id)) {
      console.log(`- ${players.get(id).name} left`);
      players.delete(id);
      broadcast({ t: 'pleave', id });
    }
  });
});

// world time advances server-side; clients sync periodically
setInterval(() => {
  time = (time + 5 / DAY_LENGTH) % 1;
  broadcast({ t: 'time', time });
}, 5000);

setInterval(save, 60000);
process.on('SIGINT', () => { save(); process.exit(0); });
