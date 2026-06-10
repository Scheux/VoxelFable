// Voxelfable server integration test — spins up server.js on a test port,
// connects two clients, and verifies join/move/block/chat/anti-cheat flows.
//   node test/server-test.mjs

import { spawn } from 'child_process';
import WebSocket from 'ws';

const PORT = 8191;
const srv = spawn(process.execPath, ['server.js', String(PORT), '424242'], { stdio: 'pipe' });
srv.stdout.on('data', (d) => process.stdout.write('[srv] ' + d));
srv.stderr.on('data', (d) => process.stdout.write('[srv!] ' + d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, msg) {
  if (cond) console.log('  ok  ' + msg);
  else { console.error('FAIL  ' + msg); failures++; }
}

function client(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  return new Promise((resolve, reject) => {
    ws.on('open', () => { ws.send(JSON.stringify({ t: 'join', name })); resolve({ ws, inbox, send: (o) => ws.send(JSON.stringify(o)) }); });
    ws.on('error', reject);
  });
}

try {
  await sleep(900); // let the server boot

  const a = await client('Alice');
  await sleep(250);
  const initA = a.inbox.find((m) => m.t === 'init');
  check(initA && initA.seed === 424242, 'client A received init with seed');

  const b = await client('Bob');
  await sleep(250);
  const initB = b.inbox.find((m) => m.t === 'init');
  check(initB && initB.players.length === 1 && initB.players[0].name === 'Alice', 'client B sees Alice in player list');
  check(a.inbox.some((m) => m.t === 'pjoin' && m.name === 'Bob'), 'client A notified of Bob joining');

  // movement sync
  a.send({ t: 'move', pos: [3, 70, 4], yaw: 1.2 });
  await sleep(250);
  check(b.inbox.some((m) => m.t === 'pmove' && m.pos[0] === 3), 'movement broadcast to B');

  // legit block edit (within reach of [3,70,4])
  a.send({ t: 'block', x: 4, y: 70, z: 4, id: 3 });
  await sleep(250);
  check(b.inbox.some((m) => m.t === 'block' && m.x === 4 && m.id === 3), 'block edit broadcast to B');

  // anti-cheat: out-of-reach edit must be dropped
  const before = b.inbox.filter((m) => m.t === 'block').length;
  a.send({ t: 'block', x: 500, y: 70, z: 500, id: 3 });
  await sleep(250);
  const after = b.inbox.filter((m) => m.t === 'block').length;
  check(after === before, 'out-of-reach block edit rejected');

  // anti-cheat: teleport move rejected
  a.send({ t: 'move', pos: [9999, 70, 9999], yaw: 0 });
  await sleep(250);
  check(!b.inbox.some((m) => m.t === 'pmove' && m.pos[0] === 9999), 'teleport movement rejected');

  // chat
  a.send({ t: 'chat', text: 'hello <script>' });
  await sleep(250);
  const chat = b.inbox.find((m) => m.t === 'chat');
  check(chat && chat.text.includes('Alice') && !chat.text.includes('<script>'), 'chat broadcast & sanitized');

  // leave
  a.ws.close();
  await sleep(300);
  check(b.inbox.some((m) => m.t === 'pleave'), 'leave broadcast');

  b.ws.close();
} catch (e) {
  console.error('FAIL  ' + e.message);
  failures++;
} finally {
  srv.kill();
}
console.log(failures ? `\n${failures} FAILURES` : '\nAll server tests passed.');
process.exit(failures ? 1 : 0);
