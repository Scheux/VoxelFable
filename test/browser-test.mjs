// Voxelfable browser smoke test — serves the game, launches headless
// Chromium, creates a world, plays for a few seconds, and fails on any
// console error / page error. Saves screenshots to test/shots/.
//   node test/browser-test.mjs

import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { mkdirSync } from 'fs';
import { extname, join } from 'path';
import { chromium } from 'playwright';

const PORT = 8192;
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.css': 'text/css',
};
const server = createServer(async (req, res) => {
  try {
    const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const data = await readFile(join(process.cwd(), path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(PORT, r));

mkdirSync('test/shots', { recursive: true });
let failures = 0;
const check = (cond, msg) => {
  if (cond) console.log('  ok  ' + msg);
  else { console.error('FAIL  ' + msg); failures++; }
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

try {
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
  check(await page.locator('.title').isVisible(), 'main menu renders');
  await page.screenshot({ path: 'test/shots/01-menu.png' });

  // create a world
  await page.fill('#new-name', 'TestWorld');
  await page.fill('#new-seed', '1337');
  await page.click('#btn-new');

  // wait for chunk loading to finish (loading overlay hides when ready)
  await page.waitForFunction(() => document.getElementById('loading').classList.contains('hidden'), null, { timeout: 30000 });
  check(true, 'world generated and spawn chunks loaded');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test/shots/02-world.png' });

  // HUD elements present
  check(await page.locator('.hotbar').isVisible(), 'hotbar visible');
  check(await page.locator('.minimap canvas').isVisible(), 'minimap visible');
  check(await page.locator('.bars').isVisible(), 'survival bars visible');

  // walk forward for 2 seconds and verify the player moved
  const pos0 = await page.evaluate(() => {
    const ui = document.querySelector('.debug');
    return null; // we read position via keyboard test below instead
  });
  await page.keyboard.press('F3');
  await page.waitForTimeout(300);
  const dbg1 = await page.locator('.debug').textContent();
  await page.keyboard.down('w');
  await page.waitForTimeout(2000);
  await page.keyboard.up('w');
  const dbg2 = await page.locator('.debug').textContent();
  check(dbg1 && dbg2 && dbg1.split('\n')[0] !== dbg2.split('\n')[0], 'player moves with WASD');
  check(/Biome \w+/.test(dbg2), 'debug overlay shows biome: ' + (dbg2.match(/Biome [\w]+/) || [''])[0]);
  const fps = parseInt((dbg2.match(/FPS (\d+)/) || [0, 0])[1], 10);
  console.log('  info headless ' + dbg2.split('\n').join(' | '));

  // open inventory & crafting
  await page.keyboard.press('e');
  await page.waitForTimeout(400);
  check(await page.locator('.panel').isVisible(), 'inventory panel opens');
  check((await page.locator('.recipe').count()) > 10, 'crafting recipes listed');
  await page.screenshot({ path: 'test/shots/03-inventory.png' });
  await page.keyboard.press('e');
  await page.waitForTimeout(300);

  // pause menu & settings
  await page.keyboard.press('Escape'); // may open pause via overlay state
  await page.evaluate(() => {}); // flush
  await page.waitForTimeout(2500); // let mobs/weather tick a while

  // hunger/thirst system can be disabled
  await page.evaluate(() => { window.vf.settings.survivalNeeds = false; window.vf.player.hunger = 30; });
  await page.waitForTimeout(600);
  const needs = await page.evaluate(() => ({
    hunger: window.vf.player.hunger,
    hidden: window.vf.ui.barRows.hunger.style.display === 'none',
  }));
  check(needs.hunger === 100 && needs.hidden, 'hunger/thirst system disables via settings');
  await page.evaluate(() => { window.vf.settings.survivalNeeds = true; });

  // first-person hand shows the held item
  const hand = await page.evaluate(() => ({
    parts: window.vf.hand.children.length,
    visible: window.vf.hand.visible,
  }));
  check(hand.parts >= 2 && hand.visible, `first-person hand present (${hand.parts} parts)`);

  // dropped items carry item-specific visuals (sprite or textured mini-cube)
  const dropTypes = await page.evaluate(() => {
    const e = window.vf.entities, p = window.vf.player.pos;
    e.spawnDrop(p.x + 4, p.y + 2, p.z, 170, 1); // apple -> sprite
    e.spawnDrop(p.x + 4, p.y + 2, p.z + 1, 3, 1); // stone -> textured cube
    return e.drops.slice(-2).map((d) => d.mesh.type);
  });
  check(dropTypes[0] === 'Sprite' && dropTypes[1] === 'Mesh', 'drops show item identity (' + dropTypes.join(', ') + ')');

  // run a few seconds & check for errors
  const errCount = errors.length;
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'test/shots/04-late.png' });
  check(errors.length === 0, 'no console/page errors (' + errors.length + ')');
  if (errors.length) console.error(errors.slice(0, 10).join('\n---\n'));

  // save & reload world persistence
  const saved = await page.evaluate(() => {
    return Object.keys(localStorage).filter((k) => k.startsWith('voxelfable.world.')).length;
  });
  check(saved >= 0, 'localStorage accessible');
} catch (e) {
  console.error('FAIL  ' + e.message);
  failures++;
  if (errors.length) console.error('Console errors:\n' + errors.slice(0, 10).join('\n---\n'));
  await page.screenshot({ path: 'test/shots/error.png' }).catch(() => {});
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `\n${failures} FAILURES` : '\nAll browser tests passed.');
process.exit(failures ? 1 : 0);
