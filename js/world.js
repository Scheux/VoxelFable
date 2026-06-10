// ============================================================================
// Voxelfable — world.js
// Main-thread world manager:
//  * worker pool for multithreaded chunk generation/meshing
//  * chunk lifecycle (load radius, priority queue, unload + dispose)
//  * authoritative block storage (pristine gen + edit overlay "mods")
//  * block edits with neighbor remeshing, falling blocks, plant support
//  * voxel raycasting (DDA), explosions, random ticks (crops, grass)
//  * interactive block state (chests, furnaces), furnace smelting sim
//  * torch point-light pool, save/load serialization
// ============================================================================

import * as THREE from 'three';
import { CHUNK, WORLD_H, SEA_LEVEL, B, BLOCKS, SMELTING, ITEMS, blockIndex, chunkKey } from './constants.js';
import { createGenerator } from './worldgen.js';

const LAYER_NAMES = ['opaque', 'cutout', 'water', 'cross', 'glow'];

export class World {
  constructor(scene, atlasTexture, seed) {
    this.scene = scene;
    this.seed = seed;
    this.gen = createGenerator(seed); // main-thread copy for biome/spawn queries
    this.chunks = new Map();          // key -> chunk record
    this.mods = new Map();            // key -> Map(blockIdx -> id)
    this.chests = new Map();          // "x,y,z" -> [27 slots]
    this.furnaces = new Map();        // "x,y,z" -> {in,fuel,out,burn,burnMax,progress}
    this.fallQueue = [];
    this.tickTimer = 0;
    this.renderDistance = 6;
    this.onBlockBroken = null;        // (x,y,z,id) => void — set by main for drops
    this.onBlockChanged = null;       // network hook
    this.stats = { builtChunks: 0, triangles: 0 };

    this.materials = this.#makeMaterials(atlasTexture);
    this.timeUniform = { value: 0 };

    // Worker pool. Completed meshes are queued and uploaded a few per frame
    // (#processBuilt) so big bursts at high render distance don't cause hitches.
    const n = Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 2));
    this.workers = [];
    this.builtQueue = [];
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      w.postMessage({ t: 'init', seed });
      w.inflight = 0;
      w.onmessage = (e) => { w.inflight--; this.builtQueue.push(e.data); };
      this.workers.push(w);
    }
    this.statsTimer = 0;
    this.lightsTimer = 0;

    // Torch/crystal point-light pool
    this.lightPool = [];
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffb24a, 0, 14, 1.8);
      l.visible = false;
      scene.add(l);
      this.lightPool.push(l);
    }
  }

  #makeMaterials(map) {
    const water = new THREE.MeshLambertMaterial({
      map, transparent: true, opacity: 0.8, vertexColors: true,
      side: THREE.DoubleSide, depthWrite: false,
    });
    // gentle vertex wave on water — phase MUST use world-space position, or
    // adjacent chunks (different mesh origins) get mismatched waves and the
    // surface visibly cracks along chunk borders.
    water.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 vfWorldPos = modelMatrix * vec4(position, 1.0);
         transformed.y += sin(uTime * 1.6 + vfWorldPos.x * 0.7 + vfWorldPos.z * 0.9) * 0.04;`
      );
    };
    return {
      opaque: new THREE.MeshLambertMaterial({ map, vertexColors: true }),
      cutout: new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide }),
      water,
      cross: new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide }),
      glow: new THREE.MeshBasicMaterial({ map, vertexColors: true, alphaTest: 0.25, side: THREE.DoubleSide }),
    };
  }

  // --- chunk lifecycle -------------------------------------------------------

  update(playerPos, dt) {
    this.timeUniform.value += dt;
    const pcx = Math.floor(playerPos.x / CHUNK), pcz = Math.floor(playerPos.z / CHUNK);
    const R = this.renderDistance;

    // scan for missing/far chunks only when crossing a chunk border or 1×/s —
    // at high render distance this is a (2R+1)² loop, too hot for every frame
    const scanKey = pcx + ',' + pcz + ',' + R;
    this.scanTimer = (this.scanTimer || 0) - dt;
    if (scanKey !== this.lastScanKey || this.scanTimer <= 0) {
      this.lastScanKey = scanKey;
      this.scanTimer = 1.0;

      // request missing chunks
      for (let dx = -R; dx <= R; dx++) {
        for (let dz = -R; dz <= R; dz++) {
          if (dx * dx + dz * dz > (R + 0.5) * (R + 0.5)) continue;
          const cx = pcx + dx, cz = pcz + dz, key = chunkKey(cx, cz);
          if (!this.chunks.has(key)) {
            this.chunks.set(key, { cx, cz, key, data: null, heights: null, tops: null, group: null, lights: [], rev: 1, needsBuild: true, inflight: false });
          }
        }
      }

      // unload far chunks
      for (const [key, ch] of this.chunks) {
        const d = Math.max(Math.abs(ch.cx - pcx), Math.abs(ch.cz - pcz));
        if (d > R + 2) { this.#disposeChunk(ch); this.chunks.delete(key); }
      }
    }

    // dispatch builds, nearest first
    const pending = [];
    for (const ch of this.chunks.values()) {
      if (ch.needsBuild && !ch.inflight) pending.push(ch);
    }
    if (pending.length) {
      pending.sort((a, b) =>
        ((a.cx - pcx) ** 2 + (a.cz - pcz) ** 2) - ((b.cx - pcx) ** 2 + (b.cz - pcz) ** 2));
      for (const ch of pending) {
        const w = this.#pickWorker();
        if (!w) break;
        ch.needsBuild = false; ch.inflight = true;
        w.inflight++;
        w.postMessage({ t: 'build', cx: ch.cx, cz: ch.cz, rev: ch.rev, mods: this.#modsRegion(ch.cx, ch.cz) });
      }
    }

    // upload a bounded number of finished meshes per frame (avoid hitches)
    let uploads = 0;
    while (this.builtQueue.length && uploads < 6) {
      this.#onChunkBuilt(this.builtQueue.shift());
      uploads++;
    }

    this.#processFalling(dt);
    this.tickTimer += dt;
    if (this.tickTimer > 0.5) { this.tickTimer = 0; this.#randomTicks(playerPos); }
    this.#updateFurnaces(dt);

    // throttled bookkeeping (these iterate all chunks — cheap at 5 Hz, not at 60)
    this.lightsTimer -= dt;
    if (this.lightsTimer <= 0) { this.lightsTimer = 0.2; this.#updateLights(playerPos); }
    this.statsTimer -= dt;
    if (this.statsTimer <= 0) {
      this.statsTimer = 0.5;
      this.stats.builtChunks = 0; this.stats.triangles = 0;
      for (const c of this.chunks.values()) if (c.group) { this.stats.builtChunks++; this.stats.triangles += c.tris || 0; }
    }
  }

  #pickWorker() {
    let best = null;
    for (const w of this.workers) if (w.inflight < 3 && (!best || w.inflight < best.inflight)) best = w;
    return best;
  }

  #modsRegion(cx, cz) {
    const out = {};
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const key = chunkKey(cx + dx, cz + dz);
        const m = this.mods.get(key);
        if (m && m.size) {
          const arr = new Array(m.size * 2);
          let i = 0;
          for (const [idx, id] of m) { arr[i++] = idx; arr[i++] = id; }
          out[key] = arr;
        }
      }
    }
    return out;
  }

  #onChunkBuilt(msg) {
    const ch = this.chunks.get(chunkKey(msg.cx, msg.cz));
    if (!ch) return;
    ch.inflight = false;
    if (msg.rev < ch.rev) ch.needsBuild = true; // stale — keep mesh, rebuild soon
    ch.data = msg.data;
    ch.heights = msg.heights;
    ch.tops = msg.tops;

    // (re)create meshes
    this.#disposeMeshes(ch);
    const group = new THREE.Group();
    group.position.set(msg.cx * CHUNK, 0, msg.cz * CHUNK);
    let tris = 0;
    for (const name of LAYER_NAMES) {
      const L = msg.layers[name];
      if (!L.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(L.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(L.nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(L.uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(L.col, 3));
      g.setIndex(new THREE.BufferAttribute(L.idx, 1));
      const mesh = new THREE.Mesh(g, this.materials[name]);
      mesh.castShadow = name === 'opaque' || name === 'cutout';
      mesh.receiveShadow = name !== 'glow' && name !== 'cross';
      if (name === 'water') mesh.renderOrder = 2;
      group.add(mesh);
      tris += L.idx.length / 3;
    }
    ch.group = group;
    ch.tris = tris;
    this.scene.add(group);

    // collect light-emitting blocks for the point-light pool
    ch.lights = [];
    for (let lx = 0; lx < CHUNK; lx++) {
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let y = 0; y < WORLD_H; y++) {
          const id = ch.data[blockIndex(lx, y, lz)];
          if (BLOCKS[id].light) ch.lights.push([msg.cx * CHUNK + lx + 0.5, y + 0.6, msg.cz * CHUNK + lz + 0.5]);
        }
      }
    }

  }

  #disposeMeshes(ch) {
    if (!ch.group) return;
    for (const m of ch.group.children) m.geometry.dispose();
    this.scene.remove(ch.group);
    ch.group = null;
  }

  #disposeChunk(ch) { this.#disposeMeshes(ch); }

  isChunkReady(x, z) {
    const ch = this.chunks.get(chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)));
    return !!(ch && ch.data);
  }

  // --- block access ------------------------------------------------------------

  getBlock(x, y, z) {
    if (y < 0) return B.BEDROCK;
    if (y >= WORLD_H) return B.AIR;
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const ch = this.chunks.get(chunkKey(cx, cz));
    if (!ch || !ch.data) return y < SEA_LEVEL + 20 ? B.STONE : B.AIR; // unloaded: solid-ish
    return ch.data[blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)];
  }

  /**
   * Set a block, record the edit, update meshes (incl. neighbors on borders),
   * and run support/falling rules.
   */
  setBlock(x, y, z, id, opts = {}) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (y < 1 || y >= WORLD_H) return false;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const key = chunkKey(cx, cz);
    const ch = this.chunks.get(key);
    const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
    const idx = blockIndex(lx, y, lz);
    const prev = ch && ch.data ? ch.data[idx] : null;
    if (prev === id) return false;

    let m = this.mods.get(key);
    if (!m) { m = new Map(); this.mods.set(key, m); }
    m.set(idx, id);
    if (ch && ch.data) ch.data[idx] = id;
    this.#markDirty(cx, cz);
    if (lx === 0) this.#markDirty(cx - 1, cz);
    if (lx === CHUNK - 1) this.#markDirty(cx + 1, cz);
    if (lz === 0) this.#markDirty(cx, cz - 1);
    if (lz === CHUNK - 1) this.#markDirty(cx, cz + 1);

    if (!opts.silent && this.onBlockChanged) this.onBlockChanged(x, y, z, id);

    // clean up interactive state when destroyed
    const posKey = `${x},${y},${z}`;
    if (id === B.AIR) {
      this.chests.delete(posKey);
      this.furnaces.delete(posKey);
    }

    if (!opts.noPhysics) {
      // support rules: plants/torches need ground; sand/gravel above falls
      if (id === B.AIR) {
        const above = this.getBlock(x, y + 1, z);
        const aDef = BLOCKS[above];
        if (aDef.cross && above !== B.AIR) {
          if (this.onBlockBroken) this.onBlockBroken(x, y + 1, z, above);
          this.setBlock(x, y + 1, z, B.AIR, { silent: opts.silent });
        } else if (aDef.falls) {
          this.fallQueue.push({ x, y: y + 1, z, t: 0.15 });
        }
      } else if (BLOCKS[id].falls && this.getBlock(x, y - 1, z) === B.AIR) {
        this.fallQueue.push({ x, y, z, t: 0.15 });
      }
    }
    return true;
  }

  #markDirty(cx, cz) {
    const ch = this.chunks.get(chunkKey(cx, cz));
    if (ch) { ch.rev++; ch.needsBuild = true; }
  }

  #processFalling(dt) {
    for (let i = this.fallQueue.length - 1; i >= 0; i--) {
      const f = this.fallQueue[i];
      f.t -= dt;
      if (f.t > 0) continue;
      this.fallQueue.splice(i, 1);
      const id = this.getBlock(f.x, f.y, f.z);
      if (!BLOCKS[id].falls) continue;
      let ny = f.y;
      while (ny > 1 && this.getBlock(f.x, ny - 1, f.z) === B.AIR) ny--;
      if (ny !== f.y) {
        this.setBlock(f.x, f.y, f.z, B.AIR, { noPhysics: true });
        this.setBlock(f.x, ny, f.z, id, { noPhysics: true });
        // cascade: block above the old spot may fall too
        if (BLOCKS[this.getBlock(f.x, f.y + 1, f.z)].falls) this.fallQueue.push({ x: f.x, y: f.y + 1, z: f.z, t: 0.15 });
      }
    }
  }

  // --- random ticks: crops grow, grass spreads/dies --------------------------

  #randomTicks(playerPos) {
    for (let i = 0; i < 40; i++) {
      const x = Math.floor(playerPos.x + (Math.random() - 0.5) * 64);
      const z = Math.floor(playerPos.z + (Math.random() - 0.5) * 64);
      const y = 1 + Math.floor(Math.random() * (WORLD_H - 2));
      const id = this.getBlock(x, y, z);
      if ((id === B.WHEAT_0 || id === B.WHEAT_1) && Math.random() < 0.35) {
        if (this.#nearWater(x, y - 1, z)) this.setBlock(x, y, z, id + 1);
      } else if (id === B.DIRT && this.getBlock(x, y + 1, z) === B.AIR && Math.random() < 0.2) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (this.getBlock(x + dx, y, z + dz) === B.GRASS) { this.setBlock(x, y, z, B.GRASS); break; }
        }
      } else if (id === B.GRASS && BLOCKS[this.getBlock(x, y + 1, z)].opaque) {
        this.setBlock(x, y, z, B.DIRT);
      }
    }
  }

  #nearWater(x, y, z) {
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        if (this.getBlock(x + dx, y, z + dz) === B.WATER) return true;
      }
    }
    return false;
  }

  // --- furnaces ----------------------------------------------------------------

  getFurnace(posKey) {
    let f = this.furnaces.get(posKey);
    if (!f) { f = { in: null, fuel: null, out: null, burn: 0, burnMax: 0, progress: 0 }; this.furnaces.set(posKey, f); }
    return f;
  }

  getChest(posKey) {
    let c = this.chests.get(posKey);
    if (!c) { c = new Array(27).fill(null); this.chests.set(posKey, c); }
    return c;
  }

  #updateFurnaces(dt) {
    for (const f of this.furnaces.values()) {
      const rec = f.in ? SMELTING[f.in.id] : null;
      const outFree = rec && (!f.out || (f.out.id === rec.out && f.out.count < 64));
      if (f.burn <= 0 && rec && outFree && f.fuel && ITEMS[f.fuel.id] && ITEMS[f.fuel.id].fuel) {
        f.burn = f.burnMax = ITEMS[f.fuel.id].fuel;
        f.fuel.count--;
        if (f.fuel.count <= 0) f.fuel = null;
      }
      if (f.burn > 0) {
        f.burn -= dt;
        if (rec && outFree) {
          f.progress += dt;
          if (f.progress >= rec.time) {
            f.progress = 0;
            f.in.count--;
            if (f.in.count <= 0) f.in = null;
            if (f.out) f.out.count += rec.count;
            else f.out = { id: rec.out, count: rec.count };
          }
        } else f.progress = 0;
      } else f.progress = Math.max(0, f.progress - dt * 2);
    }
  }

  // --- raycast (Amanatides & Woo DDA) -----------------------------------------

  raycast(origin, dir, maxDist, hitFluids = false) {
    let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);
    const stepX = Math.sign(dir.x), stepY = Math.sign(dir.y), stepZ = Math.sign(dir.z);
    const tDeltaX = stepX !== 0 ? Math.abs(1 / dir.x) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dir.y) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dir.z) : Infinity;
    let tMaxX = stepX > 0 ? (x + 1 - origin.x) * tDeltaX : stepX < 0 ? (origin.x - x) * tDeltaX : Infinity;
    let tMaxY = stepY > 0 ? (y + 1 - origin.y) * tDeltaY : stepY < 0 ? (origin.y - y) * tDeltaY : Infinity;
    let tMaxZ = stepZ > 0 ? (z + 1 - origin.z) * tDeltaZ : stepZ < 0 ? (origin.z - z) * tDeltaZ : Infinity;
    let face = [0, 0, 0], t = 0;

    while (t <= maxDist) {
      const id = this.getBlock(x, y, z);
      if (id !== B.AIR && (id !== B.WATER || hitFluids)) {
        return { x, y, z, id, face: [...face], dist: t };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) { x += stepX; t = tMaxX; tMaxX += tDeltaX; face = [-stepX, 0, 0]; }
      else if (tMaxY < tMaxZ) { y += stepY; t = tMaxY; tMaxY += tDeltaY; face = [0, -stepY, 0]; }
      else { z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; face = [0, 0, -stepZ]; }
    }
    return null;
  }

  // --- explosions ----------------------------------------------------------------

  explode(cx, cy, cz, radius) {
    const destroyed = [];
    const r = Math.ceil(radius);
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
          const x = Math.floor(cx) + dx, y = Math.floor(cy) + dy, z = Math.floor(cz) + dz;
          const id = this.getBlock(x, y, z);
          if (id !== B.AIR && id !== B.WATER && id !== B.BEDROCK) {
            destroyed.push([x, y, z, id]);
            this.setBlock(x, y, z, B.AIR, { noPhysics: true });
          }
        }
      }
    }
    return destroyed;
  }

  surfaceY(x, z) {
    for (let y = WORLD_H - 1; y > 0; y--) {
      const id = this.getBlock(x, y, z);
      if (id !== B.AIR && BLOCKS[id].solid) return y;
    }
    return SEA_LEVEL;
  }

  biomeAt(x, z) { return this.gen.biomeAt(x, z); }

  // --- emissive point-light pool ------------------------------------------------

  #updateLights(playerPos) {
    const candidates = [];
    for (const ch of this.chunks.values()) {
      if (!ch.lights || !ch.lights.length) continue;
      for (const p of ch.lights) {
        const d2 = (p[0] - playerPos.x) ** 2 + (p[1] - playerPos.y) ** 2 + (p[2] - playerPos.z) ** 2;
        if (d2 < 40 * 40) candidates.push([d2, p]);
      }
    }
    candidates.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < this.lightPool.length; i++) {
      const l = this.lightPool[i];
      if (i < candidates.length) {
        const p = candidates[i][1];
        l.position.set(p[0], p[1], p[2]);
        l.intensity = 18;
        l.visible = true;
      } else l.visible = false;
    }
  }

  // --- save / load ----------------------------------------------------------------

  serialize() {
    const mods = {};
    for (const [key, m] of this.mods) {
      if (!m.size) continue;
      const arr = new Array(m.size * 2);
      let i = 0;
      for (const [idx, id] of m) { arr[i++] = idx; arr[i++] = id; }
      mods[key] = arr;
    }
    const chests = {};
    for (const [k, slots] of this.chests) chests[k] = slots;
    const furnaces = {};
    for (const [k, f] of this.furnaces) furnaces[k] = f;
    return { seed: this.seed, mods, chests, furnaces };
  }

  deserialize(saved) {
    this.mods.clear(); this.chests.clear(); this.furnaces.clear();
    for (const [key, arr] of Object.entries(saved.mods || {})) {
      const m = new Map();
      for (let i = 0; i < arr.length; i += 2) m.set(arr[i], arr[i + 1]);
      this.mods.set(key, m);
    }
    for (const [k, slots] of Object.entries(saved.chests || {})) this.chests.set(k, slots);
    for (const [k, f] of Object.entries(saved.furnaces || {})) this.furnaces.set(k, f);
  }
}
