// One-off visual check: hand visuals + dropped item sprites.
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { extname, join } from 'path';
import { chromium } from 'playwright';

const PORT = 8193;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const data = await readFile(join(process.cwd(), path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
await page.fill('#new-seed', '1337');
await page.click('#btn-new');
await page.waitForFunction(() => document.getElementById('loading').classList.contains('hidden'), null, { timeout: 30000 });
await page.waitForTimeout(1200);

// slot 1 = torches (icon plane in hand)
await page.screenshot({ path: 'test/shots/10-hand-torch.png' });
// slot 2 = wood axe (tool icon in hand)
await page.keyboard.press('2');
await page.waitForTimeout(400);
await page.screenshot({ path: 'test/shots/11-hand-axe.png' });
// drop two apples (slot 3) and look at them as drop sprites
await page.keyboard.press('3');
await page.keyboard.press('q');
await page.waitForTimeout(150);
await page.keyboard.press('q');
await page.waitForTimeout(900);
await page.screenshot({ path: 'test/shots/12-drops.png' });

console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no errors');
await browser.close();
server.close();
process.exit(errors.length ? 1 : 0);
