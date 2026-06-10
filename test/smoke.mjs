// Voxelfable smoke test — runs the DOM-free engine core in Node and
// import-checks every module that can load outside a browser.
//   node test/smoke.mjs

import { CHUNK, WORLD_H, SEA_LEVEL, B, BLOCKS, ITEMS, RECIPES, SMELTING, blockIndex, chunkKey } from '../js/constants.js';
import { createGenerator } from '../js/worldgen.js';
import { meshChunk } from '../js/mesher.js';
import { Simplex, mulberry32, hash2 } from '../js/noise.js';

let failures = 0;
function check(cond, msg) {
  if (cond) console.log('  ok  ' + msg);
  else { console.error('FAIL  ' + msg); failures++; }
}

// --- registry integrity ------------------------------------------------------
console.log('[registry]');
let tileProblems = 0;
for (let id = 1; id < BLOCKS.length; id++) {
  const d = BLOCKS[id];
  if (!d) { tileProblems++; console.error('  missing block def ' + id); continue; }
  if (!d.tiles) { tileProblems++; console.error('  block without tiles: ' + d.name); }
}
check(tileProblems === 0, 'all blocks have defs + tiles');

let recipeProblems = 0;
for (const r of RECIPES) {
  if (!ITEMS[r.out.id]) { recipeProblems++; console.error('  recipe output unknown: ' + r.out.id); }
  for (const [id] of r.in) if (!ITEMS[id]) { recipeProblems++; console.error('  recipe input unknown: ' + id); }
}
check(recipeProblems === 0, `all ${RECIPES.length} recipes reference valid items`);

let smeltProblems = 0;
for (const [inId, rec] of Object.entries(SMELTING)) {
  if (!ITEMS[inId] || !ITEMS[rec.out]) { smeltProblems++; console.error('  bad smelting entry ' + inId); }
}
check(smeltProblems === 0, 'smelting table valid');

// drops reference valid items
let dropProblems = 0;
for (let id = 1; id < BLOCKS.length; id++) {
  const d = BLOCKS[id];
  if (d && d.drop !== undefined && d.drop !== B.AIR && !ITEMS[d.drop]) {
    dropProblems++; console.error(`  block ${d.name} drops unknown item ${d.drop}`);
  }
}
check(dropProblems === 0, 'block drops valid');

// --- noise determinism ---------------------------------------------------------
console.log('[noise]');
const s1 = new Simplex(42), s2 = new Simplex(42);
check(s1.noise2(1.5, 2.5) === s2.noise2(1.5, 2.5), 'simplex deterministic');
let inRange = true;
for (let i = 0; i < 5000; i++) {
  const v = s1.noise2(i * 0.137, i * 0.291);
  if (v < -1.05 || v > 1.05) inRange = false;
  const v3 = s1.noise3(i * 0.11, i * 0.07, i * 0.13);
  if (v3 < -1.05 || v3 > 1.05) inRange = false;
}
check(inRange, 'noise output in [-1,1]');
check(hash2(1, 2, 3) === hash2(1, 2, 3) && hash2(1, 2, 3) !== hash2(1, 3, 2), 'hash2 deterministic & positional');

// --- world generation ------------------------------------------------------------
console.log('[worldgen]');
const gen = createGenerator(1337);
const gen2 = createGenerator(1337);
const region = new Map();
const t0 = Date.now();
for (let cx = -1; cx <= 1; cx++) {
  for (let cz = -1; cz <= 1; cz++) region.set(chunkKey(cx, cz), gen.generateChunk(cx, cz));
}
const genMs = (Date.now() - t0) / 9;
const c00 = region.get('0,0');
check(c00.length === CHUNK * WORLD_H * CHUNK, 'chunk data size correct');
check(Buffer.compare(Buffer.from(c00), Buffer.from(gen2.generateChunk(0, 0))) === 0, 'generation deterministic');

// block id sanity + bedrock floor + some variety
let badIds = 0, hasBedrock = true, ids = new Set();
for (let lx = 0; lx < CHUNK; lx++) {
  for (let lz = 0; lz < CHUNK; lz++) {
    if (c00[blockIndex(lx, 0, lz)] !== B.BEDROCK) hasBedrock = false;
    for (let y = 0; y < WORLD_H; y++) {
      const id = c00[blockIndex(lx, y, lz)];
      ids.add(id);
      if (!BLOCKS[id]) badIds++;
    }
  }
}
check(badIds === 0, 'all generated ids valid');
check(hasBedrock, 'bedrock floor present');
check(ids.size >= 4, `terrain variety (${ids.size} distinct block types in spawn chunk)`);
console.log(`  info chunk gen avg ${genMs.toFixed(1)} ms`);

// biomes reachable
const biomes = new Set();
for (let i = 0; i < 6000; i++) {
  biomes.add(gen.biomeAt((i * 137) % 12000 - 6000, (i * ureal(i)) % 12000 - 6000).name);
}
function ureal(i) { return ((i * 2654435761) % 997) + 7; }
console.log('  info biomes found: ' + [...biomes].join(', '));
check(biomes.size >= 5, 'multiple biomes generate');

const spawn = gen.findSpawn();
check(Number.isFinite(spawn.x) && spawn.y > SEA_LEVEL, `spawn found at ${spawn.x.toFixed(1)},${spawn.y.toFixed(1)},${spawn.z.toFixed(1)}`);

// --- meshing -----------------------------------------------------------------------
console.log('[mesher]');
const getBlock = (x, y, z) => {
  if (y < 0 || y >= WORLD_H) return B.AIR;
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  const d = region.get(chunkKey(cx, cz));
  if (!d) return B.AIR;
  return d[blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)];
};
const t1 = Date.now();
const layers = meshChunk(getBlock, () => 1, 0, 0);
const meshMs = Date.now() - t1;
const totalVerts = ['opaque', 'cutout', 'water', 'cross', 'glow'].reduce((n, k) => n + layers[k].pos.length / 3, 0);
check(layers.opaque.idx.length > 0, `opaque geometry produced (${layers.opaque.idx.length / 3} tris)`);
check(totalVerts > 0 && totalVerts < 400000, `vertex count sane (${totalVerts})`);
let bufferOk = true;
for (const k of ['opaque', 'cutout', 'water', 'cross', 'glow']) {
  const L = layers[k];
  const v = L.pos.length / 3;
  if (L.nor.length / 3 !== v || L.uv.length / 2 !== v || L.col.length / 3 !== v) bufferOk = false;
  for (const idx of L.idx) if (idx >= v) bufferOk = false;
}
check(bufferOk, 'buffer attribute counts & indices consistent');
console.log(`  info mesh time ${meshMs} ms`);

// --- three-dependent module imports (load-only) --------------------------------------
console.log('[module imports]');
for (const mod of ['../js/physics.js', '../js/world.js', '../js/player.js', '../js/entities.js', '../js/sky.js', '../js/audio.js', '../js/net.js']) {
  try { await import(mod); console.log('  ok  import ' + mod); }
  catch (e) { console.error('FAIL  import ' + mod + ' — ' + e.message); failures++; }
}

console.log(failures ? `\n${failures} FAILURES` : '\nAll smoke tests passed.');
process.exit(failures ? 1 : 0);
