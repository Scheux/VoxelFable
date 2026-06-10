// ============================================================================
// Voxelfable — itemvisuals.js
// 3D representations of items, shared by dropped-item entities and the
// first-person hand: placeable blocks render as miniature atlas-textured
// cubes, everything else as a billboard/plane using its inventory icon.
// All geometries/materials are cached and shared — callers must NOT dispose
// the resources of objects created here (use releaseDropObject/just remove).
// ============================================================================

import * as THREE from 'three';
import { BLOCKS, ITEMS } from './constants.js';
import { itemIconCanvas } from './textures.js';

const TILE = 1 / 16;
const blockGeoCache = new Map();   // 'id:size' -> BoxGeometry with atlas UVs
const spriteMatCache = new Map();  // id -> SpriteMaterial
const iconTexCache = new Map();    // id -> CanvasTexture
const planeMatCache = new Map();   // id -> MeshLambertMaterial (hand)
let atlasMat = null;               // shared lit atlas material for mini cubes

function tileFor(tiles, face) {
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  if (tiles.all !== undefined) return tiles.all;
  if (face === 2) return tiles.top;
  if (face === 3) return tiles.bottom;
  if (tiles.front !== undefined && (face === 4 || face === 5)) return tiles.front;
  return tiles.side;
}

/** A small cube geometry whose UVs point at the block's atlas tiles. */
export function blockPreviewGeometry(blockId, size) {
  const key = blockId + ':' + size;
  let geo = blockGeoCache.get(key);
  if (geo) return geo;
  geo = new THREE.BoxGeometry(size, size, size);
  const uv = geo.attributes.uv;
  const tiles = BLOCKS[blockId].tiles || { all: 0 };
  for (let face = 0; face < 6; face++) {
    const tile = tileFor(tiles, face);
    const col = tile % 16, row = (tile / 16) | 0;
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, (col + uv.getX(i)) * TILE, 1 - (row + 1 - uv.getY(i)) * TILE);
    }
  }
  uv.needsUpdate = true;
  blockGeoCache.set(key, geo);
  return geo;
}

function getAtlasMat(assets) {
  if (!atlasMat) {
    atlasMat = new THREE.MeshLambertMaterial({ map: assets.atlasTex, alphaTest: 0.3 });
  }
  return atlasMat;
}

function getIconTexture(id, assets) {
  let tex = iconTexCache.get(id);
  if (!tex) {
    tex = new THREE.CanvasTexture(itemIconCanvas(id, assets.atlasCanvas));
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    iconTexCache.set(id, tex);
  }
  return tex;
}

function isSolidBlockItem(id) {
  const def = ITEMS[id];
  return def && def.place !== undefined && BLOCKS[def.place] && !BLOCKS[def.place].cross;
}

/** Object3D for a dropped item — mini textured cube or icon billboard. */
export function makeDropObject(id, assets) {
  if (isSolidBlockItem(id)) {
    const mesh = new THREE.Mesh(blockPreviewGeometry(ITEMS[id].place, 0.32), getAtlasMat(assets));
    mesh.castShadow = true;
    return mesh;
  }
  let mat = spriteMatCache.get(id);
  if (!mat) {
    mat = new THREE.SpriteMaterial({ map: getIconTexture(id, assets), alphaTest: 0.15 });
    spriteMatCache.set(id, mat);
  }
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.42, 0.42, 1);
  return sprite;
}

/** Object3D shown in the first-person hand for a held stack (or null). */
export function makeHandObject(stack, assets) {
  if (!stack) return null;
  if (isSolidBlockItem(stack.id)) {
    const mesh = new THREE.Mesh(blockPreviewGeometry(ITEMS[stack.id].place, 0.3), getAtlasMat(assets));
    return mesh;
  }
  let mat = planeMatCache.get(stack.id);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({
      map: getIconTexture(stack.id, assets),
      alphaTest: 0.15, side: THREE.DoubleSide, transparent: true,
    });
    planeMatCache.set(stack.id, mat);
  }
  return new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.38), mat);
}
