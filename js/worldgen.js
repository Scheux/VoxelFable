// ============================================================================
// Voxelfable — worldgen.js
// Deterministic, seedable world generation. Pure data — runs identically on
// the main thread (biome queries) and in chunk workers (full generation).
//
// Pipeline per column: continental base -> mountain ridges -> river carving ->
// biome classification -> strata fill -> 3D caves & ravines -> ores ->
// surface features (trees, cacti, plants, snow, ice).
// ============================================================================

import { CHUNK, WORLD_H, SEA_LEVEL, B, BIOMES, blockIndex } from './constants.js';
import { Simplex, hash2 } from './noise.js';

export function createGenerator(seed) {
  const sHeight = new Simplex(seed);
  const sDetail = new Simplex(seed + 101);
  const sTemp = new Simplex(seed + 202);
  const sMoist = new Simplex(seed + 303);
  const sMount = new Simplex(seed + 404);
  const sRiver = new Simplex(seed + 505);
  const sCaveA = new Simplex(seed + 606);
  const sCaveB = new Simplex(seed + 707);
  const sCavern = new Simplex(seed + 808);
  const sOre = new Simplex(seed + 909);

  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  /** Climate + terrain shape for one world column. */
  function columnInfo(x, z) {
    const temp = 0.5 + 0.5 * sTemp.fbm2(x * 0.0016, z * 0.0016, 3);
    const moist = 0.5 + 0.5 * sMoist.fbm2(x * 0.0019 + 50, z * 0.0019 - 50, 3);
    const cont = sHeight.fbm2(x * 0.0011, z * 0.0011, 4);          // continentalness
    const detail = sDetail.fbm2(x * 0.012, z * 0.012, 3);          // local bumps

    // Mountains: ridged noise gated by a low-frequency mask
    const mountMask = smooth(0.35, 0.75, 0.5 + 0.5 * sMount.fbm2(x * 0.0009 + 300, z * 0.0009, 2));
    const ridge = Math.pow(sMount.ridge2(x * 0.004, z * 0.004), 2.2);

    let h = 48 + cont * 24 + detail * 5 + mountMask * ridge * 52;

    // Rivers: carve where a winding noise line crosses zero (skip oceans/high peaks)
    const rv = Math.abs(sRiver.noise2(x * 0.0023, z * 0.0023));
    let river = 0;
    if (h > SEA_LEVEL - 4 && h < SEA_LEVEL + 34) {
      river = 1 - smooth(0.015, 0.055, rv);
      if (river > 0) h = h + (SEA_LEVEL - 3 - h) * river;
    }

    const height = Math.max(4, Math.min(WORLD_H - 10, Math.round(h)));

    // Biome classification
    let biome;
    if (height < SEA_LEVEL - 2) biome = BIOMES.ocean;
    else if (mountMask > 0.55 && height > SEA_LEVEL + 22) biome = BIOMES.mountains;
    else if (temp < 0.24) biome = BIOMES.snow;
    else if (temp > 0.72 && moist < 0.45) biome = BIOMES.desert;
    else if (moist > 0.74 && temp > 0.4 && height < SEA_LEVEL + 8) biome = BIOMES.swamp;
    else if (moist > 0.48) biome = BIOMES.forest;
    else biome = BIOMES.plains;

    return { height, biome, temp, moist, river };
  }

  function biomeAt(x, z) { return columnInfo(x, z).biome; }
  function heightAt(x, z) { return columnInfo(x, z).height; }

  /** True when a 3D cave passes through (x,y,z). */
  function isCave(x, y, z, surf) {
    if (y <= 3 || y > surf) return false;
    // Don't punch holes in shallow seabeds / riverbeds
    if (surf <= SEA_LEVEL + 1 && y > surf - 5) return false;
    if (y > surf - 3) { // surface entrances only where the noise is strong
      const a = sCaveA.noise3(x * 0.045, y * 0.045, z * 0.045);
      const b = sCaveB.noise3(x * 0.045, y * 0.045, z * 0.045);
      return Math.abs(a) < 0.045 && Math.abs(b) < 0.045;
    }
    const a = sCaveA.noise3(x * 0.045, y * 0.045, z * 0.045);
    const b = sCaveB.noise3(x * 0.045, y * 0.045, z * 0.045);
    if (Math.abs(a) < 0.07 && Math.abs(b) < 0.07) return true; // spaghetti tunnels
    if (y < 36 && sCavern.noise3(x * 0.02, y * 0.03, z * 0.02) > 0.58) return true; // caverns
    return false;
  }

  /** Ore placement inside stone. Clustered via low-frequency gate noise. */
  function oreAt(x, y, z) {
    const gate = sOre.noise3(x * 0.1, y * 0.1, z * 0.1);
    if (gate < 0.52) return B.STONE;
    const r = hash2(seed ^ (y * 2654435761), x, z);
    if (y < 14 && r < 0.045) return B.DIAMOND_ORE;
    if (y < 10 && r >= 0.045 && r < 0.058) return B.CRYSTAL_ORE;
    if (y < 30 && r >= 0.06 && r < 0.13) return B.GOLD_ORE;
    if (y < 48 && r >= 0.13 && r < 0.30) return B.IRON_ORE;
    if (y < 56 && r >= 0.30 && r < 0.42) return B.COPPER_ORE;
    if (r >= 0.42 && r < 0.62) return B.COAL_ORE;
    return B.STONE;
  }

  /** Fill one chunk's block data. */
  function generateChunk(cx, cz) {
    const data = new Uint8Array(CHUNK * WORLD_H * CHUNK);
    const infos = [];

    for (let lx = 0; lx < CHUNK; lx++) {
      for (let lz = 0; lz < CHUNK; lz++) {
        const x = cx * CHUNK + lx, z = cz * CHUNK + lz;
        const info = columnInfo(x, z);
        infos[lx * CHUNK + lz] = info;
        const { height: h, biome, temp, river } = info;

        // Ravines: deep trenches on land
        let ravineBottom = -1;
        if (h > SEA_LEVEL + 3 && sRiver.ridge2(x * 0.0035 + 999, z * 0.0035) > 0.986) {
          ravineBottom = Math.max(10, h - 26 - ((hash2(seed, x >> 3, z >> 3) * 8) | 0));
        }

        for (let y = 0; y < WORLD_H; y++) {
          let id = B.AIR;
          if (y === 0 || (y === 1 && hash2(seed ^ 7, x, z) < 0.5)) id = B.BEDROCK;
          else if (y <= h) {
            if (ravineBottom >= 0 && y >= ravineBottom) id = B.AIR;
            else if (isCave(x, y, z, h)) id = B.AIR;
            else if (y < h - 3) id = oreAt(x, y, z);
            else if (y < h) { // subsurface strata by biome
              if (biome === BIOMES.desert) id = y < h - 1 ? B.SANDSTONE : B.SAND;
              else if (biome === BIOMES.swamp) id = B.MUD;
              else if (biome === BIOMES.ocean || river > 0.4) id = hash2(seed ^ 11, x + y, z) < 0.3 ? B.GRAVEL : B.SAND;
              else id = B.DIRT;
            } else { // surface block
              if (biome === BIOMES.desert) id = B.SAND;
              else if (biome === BIOMES.ocean || river > 0.4) id = B.SAND;
              else if (biome === BIOMES.snow) id = B.SNOWY_GRASS;
              else if (biome === BIOMES.swamp) id = B.MUD;
              else if (biome === BIOMES.mountains) {
                id = h > 88 ? B.SNOW_BLOCK : (h > SEA_LEVEL + 30 ? B.STONE : B.GRASS);
              } else id = B.GRASS;
            }
          } else if (y <= SEA_LEVEL) {
            id = (y === SEA_LEVEL && temp < 0.22) ? B.ICE : B.WATER;
          }
          data[blockIndex(lx, y, lz)] = id;
        }
      }
    }

    placeFeatures(data, cx, cz, infos);
    return data;
  }

  /** Write a block into `data` if (wx,wy,wz) falls inside chunk (cx,cz). */
  function setIfInside(data, cx, cz, wx, wy, wz, id, replaceSolid = false) {
    const lx = wx - cx * CHUNK, lz = wz - cz * CHUNK;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || wy < 0 || wy >= WORLD_H) return;
    const i = blockIndex(lx, wy, lz);
    if (replaceSolid || data[i] === B.AIR || data[i] === B.LEAVES) data[i] = id;
  }

  /**
   * Surface features. Trees may overlap chunk borders, so each chunk evaluates
   * candidate features for itself AND its 8 neighbors (deterministic from
   * coordinates), writing only the blocks that land inside this chunk.
   */
  function placeFeatures(data, cx, cz, infos) {
    for (let ncx = cx - 1; ncx <= cx + 1; ncx++) {
      for (let ncz = cz - 1; ncz <= cz + 1; ncz++) {
        const attempts = 9; // candidate feature sites per chunk
        for (let a = 0; a < attempts; a++) {
          const r1 = hash2(seed ^ (a * 1013), ncx, ncz);
          const r2 = hash2(seed ^ (a * 2027 + 7), ncx, ncz);
          const r3 = hash2(seed ^ (a * 3041 + 13), ncx, ncz);
          const wx = ncx * CHUNK + ((r1 * CHUNK) | 0);
          const wz = ncz * CHUNK + ((r2 * CHUNK) | 0);
          const info = columnInfo(wx, wz);
          const h = info.height, biome = info.biome;
          if (h <= SEA_LEVEL || info.river > 0.3) continue;

          if (biome === BIOMES.forest && r3 < 0.85) tree(data, cx, cz, wx, h, wz, r3);
          else if (biome === BIOMES.plains && r3 < 0.10) tree(data, cx, cz, wx, h, wz, r3);
          else if (biome === BIOMES.swamp && r3 < 0.45) tree(data, cx, cz, wx, h, wz, r3, true);
          else if (biome === BIOMES.snow && r3 < 0.18) pine(data, cx, cz, wx, h, wz, r3);
          else if (biome === BIOMES.desert && r3 < 0.22) {
            const ch = 2 + ((r3 * 37) % 2 | 0);
            for (let y = 1; y <= ch; y++) setIfInside(data, cx, cz, wx, h + y, wz, B.CACTUS);
          }
        }
      }
    }

    // Small decorations stay within the chunk: tall grass, flowers
    for (let lx = 0; lx < CHUNK; lx++) {
      for (let lz = 0; lz < CHUNK; lz++) {
        const info = infos[lx * CHUNK + lz];
        const h = info.height;
        if (h <= SEA_LEVEL || h + 1 >= WORLD_H) continue;
        const ground = data[blockIndex(lx, h, lz)];
        const above = data[blockIndex(lx, h + 1, lz)];
        if (above !== B.AIR || (ground !== B.GRASS && ground !== B.SNOWY_GRASS)) continue;
        const r = hash2(seed ^ 99, cx * CHUNK + lx, cz * CHUNK + lz);
        if (info.biome === BIOMES.forest || info.biome === BIOMES.plains) {
          if (r < 0.10) data[blockIndex(lx, h + 1, lz)] = B.TALL_GRASS;
          else if (r < 0.13) data[blockIndex(lx, h + 1, lz)] = B.FLOWER;
        } else if (info.biome === BIOMES.swamp && r < 0.2) {
          data[blockIndex(lx, h + 1, lz)] = B.TALL_GRASS;
        }
      }
    }
  }

  function tree(data, cx, cz, wx, h, wz, r, swampy = false) {
    const th = 4 + ((r * 1000) % 3 | 0) + (swampy ? 1 : 0);
    for (let y = 1; y <= th; y++) setIfInside(data, cx, cz, wx, h + y, wz, B.LOG, true);
    for (let dy = th - 2; dy <= th + 1; dy++) {
      const rad = dy >= th ? 1 : 2;
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dz = -rad; dz <= rad; dz++) {
          if (dx === 0 && dz === 0 && dy <= th) continue;
          if (Math.abs(dx) === rad && Math.abs(dz) === rad && hash2(seed, wx + dx * 31, wz + dz * 17 + dy) < 0.5) continue;
          setIfInside(data, cx, cz, wx + dx, h + dy, wz + dz, B.LEAVES);
        }
      }
    }
  }

  function pine(data, cx, cz, wx, h, wz, r) {
    const th = 6 + ((r * 1000) % 3 | 0);
    for (let y = 1; y <= th; y++) setIfInside(data, cx, cz, wx, h + y, wz, B.LOG, true);
    for (let dy = 2; dy <= th + 1; dy++) {
      const rad = dy > th ? 0 : Math.max(1, ((th - dy) / 2) | 0);
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dz = -rad; dz <= rad; dz++) {
          if (dx === 0 && dz === 0 && dy <= th) continue;
          if (Math.abs(dx) + Math.abs(dz) > rad + 1) continue;
          setIfInside(data, cx, cz, wx + dx, h + dy, wz + dz, B.LEAVES);
        }
      }
    }
    setIfInside(data, cx, cz, wx, h + th + 1, wz, B.LEAVES);
  }

  /** Find a comfortable land spawn near the origin. */
  function findSpawn() {
    for (let r = 0; r < 64; r++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const x = ((hash2(seed ^ r, attempt, 1) - 0.5) * 2 * (8 + r * 8)) | 0;
        const z = ((hash2(seed ^ r, attempt, 2) - 0.5) * 2 * (8 + r * 8)) | 0;
        const info = columnInfo(x, z);
        if (info.height > SEA_LEVEL + 1 && info.river < 0.2 && info.biome !== BIOMES.mountains) {
          return { x: x + 0.5, y: info.height + 2.5, z: z + 0.5 };
        }
      }
    }
    return { x: 0.5, y: 80, z: 0.5 };
  }

  return { generateChunk, biomeAt, heightAt, columnInfo, findSpawn, seed };
}
