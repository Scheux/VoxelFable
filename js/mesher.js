// ============================================================================
// Voxelfable — mesher.js
// Converts chunk voxel data into render-ready geometry buffers. Runs inside
// chunk workers. Emits five draw layers per chunk:
//   opaque  — solid cubes (stone, dirt, ...)        | lit, AO, shadows
//   cutout  — alpha-tested cubes (leaves, glass)    | lit, AO
//   water   — translucent animated water surface    | lit, blended
//   cross   — X-shaped foliage quads (plants)       | lit, alpha-tested
//   glow    — emissive geometry (torches, crystal)  | unlit
//
// Optimizations: hidden-face culling against all 6 neighbors, per-vertex AO
// (4 levels, quad diagonal flipped to avoid anisotropy), baked sky-light
// darkening by depth, single interleaved-free typed-array output per layer.
// ============================================================================

import { CHUNK, WORLD_H, B, BLOCKS } from './constants.js';

// Face tables: dir = outward normal; corners are CCW seen from outside.
const FACES = [
  { dir: [1, 0, 0],  corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.80 },
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.80 },
  { dir: [0, 1, 0],  corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.00 },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { dir: [0, 0, 1],  corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.70 },
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.70 },
];
// Tangent axes per face (for UVs + AO side offsets): [uAxis, vAxis]
const TANGENTS = [[2, 1], [2, 1], [0, 2], [0, 2], [0, 1], [0, 1]];
const AO_LEVELS = [0.42, 0.62, 0.82, 1.0];
const TILE = 1 / 16;

function makeLayer() {
  return { pos: [], nor: [], uv: [], col: [], idx: [], v: 0 };
}

function finalize(layer) {
  return {
    pos: new Float32Array(layer.pos),
    nor: new Float32Array(layer.nor),
    uv: new Float32Array(layer.uv),
    col: new Float32Array(layer.col),
    // 16-bit indices halve index memory/upload for typical chunks
    idx: layer.v <= 65535 ? new Uint16Array(layer.idx) : new Uint32Array(layer.idx),
  };
}

function tileUV(tile, fu, fv) {
  const col = tile % 16, row = (tile / 16) | 0;
  // flipY canvas texture: v grows upward
  return [(col + fu) * TILE, 1 - (row + 1 - fv) * TILE];
}

function tileFor(def, faceIdx) {
  const t = def.tiles;
  if (t.all !== undefined) return t.all;
  if (faceIdx === 2) return t.top;
  if (faceIdx === 3) return t.bottom;
  return t.front !== undefined && (faceIdx === 4 || faceIdx === 5) ? t.front : t.side;
}

/**
 * Mesh one chunk.
 * @param getBlock  (wx, wy, wz) -> block id   (worldspace, must cover 3x3 chunks)
 * @param skyAt     (wx, wy, wz) -> 0..1 sky-light estimate for an air cell
 * @param cx, cz    chunk coordinates
 */
export function meshChunk(getBlock, skyAt, cx, cz) {
  const layers = { opaque: makeLayer(), cutout: makeLayer(), water: makeLayer(), cross: makeLayer(), glow: makeLayer() };
  const ox = cx * CHUNK, oz = cz * CHUNK;

  const opaqueAt = (x, y, z) => {
    if (y < 0) return true;
    if (y >= WORLD_H) return false;
    return BLOCKS[getBlock(x, y, z)].opaque;
  };

  for (let lx = 0; lx < CHUNK; lx++) {
    for (let lz = 0; lz < CHUNK; lz++) {
      const wx = ox + lx, wz = oz + lz;
      for (let y = 0; y < WORLD_H; y++) {
        const id = getBlock(wx, y, wz);
        if (id === B.AIR) continue;
        const def = BLOCKS[id];

        if (def.cross) {
          emitCross(def.glow ? layers.glow : layers.cross, def, lx, y, lz, def.glow ? 1 : skyAt(wx, y, wz));
          continue;
        }
        if (id === B.WATER) {
          emitCube(layers.water, def, id, lx, y, lz, wx, wz, getBlock, opaqueAt, skyAt, true, false);
          continue;
        }
        const layer = def.glow ? layers.glow : (def.opaque ? layers.opaque : layers.cutout);
        emitCube(layer, def, id, lx, y, lz, wx, wz, getBlock, opaqueAt, skyAt, false, def.glow);
      }
    }
  }

  return {
    opaque: finalize(layers.opaque), cutout: finalize(layers.cutout),
    water: finalize(layers.water), cross: finalize(layers.cross), glow: finalize(layers.glow),
  };
}

function emitCube(L, def, id, lx, y, lz, wx, wz, getBlock, opaqueAt, skyAt, isWater, isGlow) {
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    const nx = wx + face.dir[0], ny = y + face.dir[1], nz = wz + face.dir[2];
    let nb = B.AIR;
    if (ny >= 0 && ny < WORLD_H) nb = getBlock(nx, ny, nz);
    else if (ny < 0) nb = B.BEDROCK;

    if (isWater) {
      if (nb === B.WATER || BLOCKS[nb].opaque) continue;
    } else {
      if (BLOCKS[nb].opaque || nb === id) continue;
      if (!def.opaque && nb === B.WATER && id !== B.GLASS && id !== B.ICE) continue;
    }

    const tile = tileFor(def, f);
    const [uAxis, vAxis] = TANGENTS[f];
    const sky = (ny >= 0 && ny < WORLD_H) ? skyAt(nx, ny, nz) : 1;
    const base = isGlow ? 1.15 : face.shade * (0.22 + 0.78 * sky);

    const aos = [0, 0, 0, 0];
    const vstart = L.v;
    for (let c = 0; c < 4; c++) {
      const corner = face.corners[c];
      // vertex position (water tops are lowered slightly)
      let py = corner[1];
      if (isWater && corner[1] === 1 && face.dir[1] >= 0) {
        const above = y + 1 < WORLD_H ? getBlock(wx, y + 1, wz) : B.AIR;
        if (above !== B.WATER) py = 0.875;
      }
      L.pos.push(lx + corner[0], y + py, lz + corner[2]);
      L.nor.push(face.dir[0], face.dir[1], face.dir[2]);

      // ambient occlusion from the 3 blocks touching this vertex on the face plane
      let ao = 3;
      if (!isWater && !isGlow) {
        const off1 = [0, 0, 0], off2 = [0, 0, 0];
        off1[uAxis] = corner[uAxis] ? 1 : -1;
        off2[vAxis] = corner[vAxis] ? 1 : -1;
        const s1 = opaqueAt(nx + off1[0], ny + off1[1], nz + off1[2]) ? 1 : 0;
        const s2 = opaqueAt(nx + off2[0], ny + off2[1], nz + off2[2]) ? 1 : 0;
        const cn = opaqueAt(nx + off1[0] + off2[0], ny + off1[1] + off2[1], nz + off1[2] + off2[2]) ? 1 : 0;
        ao = (s1 && s2) ? 0 : 3 - (s1 + s2 + cn);
      }
      aos[c] = ao;
      const b = base * AO_LEVELS[ao];
      L.col.push(b, b, b);

      const [u, v] = tileUV(tile, corner[uAxis], corner[vAxis]);
      L.uv.push(u, v);
    }
    // flip the quad diagonal so AO interpolates without a diagonal seam
    if (aos[0] + aos[2] >= aos[1] + aos[3]) L.idx.push(vstart, vstart + 1, vstart + 2, vstart, vstart + 2, vstart + 3);
    else L.idx.push(vstart + 1, vstart + 2, vstart + 3, vstart + 1, vstart + 3, vstart);
    L.v += 4;
  }
}

function emitCross(L, def, lx, y, lz, sky) {
  const tile = def.tiles.all;
  const b = Math.max(0.3, 0.25 + 0.75 * sky);
  const quads = [
    [[0.15, 0, 0.15], [0.85, 0, 0.85], [0.85, 1, 0.85], [0.15, 1, 0.15]],
    [[0.85, 0, 0.15], [0.15, 0, 0.85], [0.15, 1, 0.85], [0.85, 1, 0.15]],
  ];
  for (const q of quads) {
    const vstart = L.v;
    for (let c = 0; c < 4; c++) {
      L.pos.push(lx + q[c][0], y + q[c][1], lz + q[c][2]);
      L.nor.push(0, 1, 0);
      L.col.push(b, b, b);
      const [u, v] = tileUV(tile, c === 1 || c === 2 ? 1 : 0, q[c][1]);
      L.uv.push(u, v);
    }
    L.idx.push(vstart, vstart + 1, vstart + 2, vstart, vstart + 2, vstart + 3);
    L.v += 4;
  }
}
