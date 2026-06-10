// ============================================================================
// Voxelfable — worker.js
// Chunk worker: generates pristine chunk data (cached), overlays player
// edits ("mods"), and meshes chunks. Several of these run in parallel —
// see World.workerPool. All heavy lifting happens off the main thread.
//
// Protocol (in):  {t:'init', seed}
//                 {t:'build', cx, cz, rev, mods:{'cx,cz':[idx,id,...]}}  (3x3 region mods)
// Protocol (out): {t:'chunk', cx, cz, rev, data, heights, tops, layers}
// ============================================================================

import { CHUNK, WORLD_H, B, BLOCKS, blockIndex, chunkKey } from './constants.js';
import { createGenerator } from './worldgen.js';
import { meshChunk } from './mesher.js';

let gen = null;
const baseCache = new Map(); // key -> pristine Uint8Array
const MAX_CACHE = 1024; // pristine chunks (32 KB each) — sized for render distance 32

function getBase(cx, cz) {
  const key = chunkKey(cx, cz);
  let d = baseCache.get(key);
  if (!d) {
    d = gen.generateChunk(cx, cz);
    baseCache.set(key, d);
    if (baseCache.size > MAX_CACHE) baseCache.delete(baseCache.keys().next().value);
  }
  return d;
}

function compose(cx, cz, mods) {
  const data = getBase(cx, cz).slice();
  const m = mods[chunkKey(cx, cz)];
  if (m) for (let i = 0; i < m.length; i += 2) data[m[i]] = m[i + 1];
  return data;
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.t === 'init') { gen = createGenerator(msg.seed); return; }
  if (msg.t !== 'build') return;

  const { cx, cz, rev, mods } = msg;

  // Compose the 3x3 chunk region (center + neighbors for culling/AO/light)
  const region = new Map();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      region.set(chunkKey(cx + dx, cz + dz), compose(cx + dx, cz + dz, mods));
    }
  }

  const getBlock = (x, y, z) => {
    if (y < 0 || y >= WORLD_H) return B.AIR;
    const ccx = Math.floor(x / CHUNK), ccz = Math.floor(z / CHUNK);
    const d = region.get(chunkKey(ccx, ccz));
    if (!d) return B.AIR;
    return d[blockIndex(x - ccx * CHUNK, y, z - ccz * CHUNK)];
  };

  // Sky-light heightmap for the whole region (topmost opaque block per column)
  const lightH = new Map();
  for (const [key, d] of region) {
    const h = new Uint8Array(CHUNK * CHUNK);
    for (let lx = 0; lx < CHUNK; lx++) {
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let y = WORLD_H - 1; y >= 0; y--) {
          if (BLOCKS[d[blockIndex(lx, y, lz)]].opaque) { h[lx * CHUNK + lz] = y; break; }
        }
      }
    }
    lightH.set(key, h);
  }

  const skyAt = (x, y, z) => {
    const ccx = Math.floor(x / CHUNK), ccz = Math.floor(z / CHUNK);
    const h = lightH.get(chunkKey(ccx, ccz));
    if (!h) return 1;
    const top = h[(x - ccx * CHUNK) * CHUNK + (z - ccz * CHUNK)];
    if (y >= top) return 1;
    return Math.max(0.12, 1 - (top - y) * 0.085);
  };

  const layers = meshChunk(getBlock, skyAt, cx, cz);

  // Minimap data: topmost non-air block + its height, for the center chunk
  const center = region.get(chunkKey(cx, cz));
  const heights = new Uint8Array(CHUNK * CHUNK);
  const tops = new Uint8Array(CHUNK * CHUNK);
  for (let lx = 0; lx < CHUNK; lx++) {
    for (let lz = 0; lz < CHUNK; lz++) {
      for (let y = WORLD_H - 1; y >= 0; y--) {
        const id = center[blockIndex(lx, y, lz)];
        if (id !== B.AIR) { heights[lx * CHUNK + lz] = y; tops[lx * CHUNK + lz] = id; break; }
      }
    }
  }

  const transfer = [center.buffer, heights.buffer, tops.buffer];
  for (const name of ['opaque', 'cutout', 'water', 'cross', 'glow']) {
    const L = layers[name];
    transfer.push(L.pos.buffer, L.nor.buffer, L.uv.buffer, L.col.buffer, L.idx.buffer);
  }
  self.postMessage({ t: 'chunk', cx, cz, rev, data: center, heights, tops, layers }, transfer);
};
