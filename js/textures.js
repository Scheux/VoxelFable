// ============================================================================
// Voxelfable — textures.js
// Procedural texture atlas (no external assets needed). Paints every block
// tile into one 16x16-tile canvas atlas at 32px/tile, plus item icons for
// the UI. Deterministic via seeded PRNG so the atlas is stable.
// ============================================================================

import { T, B, ITEMS, TIERS, BLOCKS } from './constants.js';
import { mulberry32 } from './noise.js';

export const TILE_PX = 32;
const GRID = 16;

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, ((n >> 16) & 255) * f)) | 0;
  const g = Math.min(255, Math.max(0, ((n >> 8) & 255) * f)) | 0;
  const b = Math.min(255, Math.max(0, (n & 255) * f)) | 0;
  return `rgb(${r},${g},${b})`;
}

/** Build the atlas canvas. Returns the canvas; caller wraps it in a texture. */
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GRID * TILE_PX;
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(1337);

  // -- painting helpers (operate inside the current tile's translate) --------
  const px = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const fill = (color) => px(0, 0, TILE_PX, TILE_PX, color);
  const speckle = (color, n, s = 2) => {
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) ctx.fillRect((rand() * TILE_PX) | 0, (rand() * TILE_PX) | 0, s, s);
  };
  const noiseFill = (base, varAmt, n = 240) => {
    fill(base);
    for (let i = 0; i < n; i++) {
      const f = 1 + (rand() - 0.5) * varAmt;
      px((rand() * TILE_PX) | 0, (rand() * TILE_PX) | 0, 2, 2, shade(base, f));
    }
  };
  const oreSpots = (stoneBase, oreColor) => {
    noiseFill(stoneBase, 0.25);
    for (let i = 0; i < 6; i++) {
      const x = 3 + rand() * (TILE_PX - 9), y = 3 + rand() * (TILE_PX - 9);
      px(x | 0, y | 0, 4, 4, oreColor);
      px((x + 1) | 0, (y + 1) | 0, 2, 2, shade(oreColor.startsWith('#') ? oreColor : '#ffffff', 1.4));
    }
  };
  const clearTile = () => ctx.clearRect(0, 0, TILE_PX, TILE_PX);

  const painters = {
    [T.GRASS_TOP]: () => { noiseFill('#5fa838', 0.3); speckle('#76c24a', 50); },
    [T.GRASS_SIDE]: () => { noiseFill('#8a6440', 0.3); px(0, 0, TILE_PX, 7, '#5fa838'); speckle('#4c8c2c', 14); },
    [T.DIRT]: () => { noiseFill('#8a6440', 0.32); },
    [T.STONE]: () => { noiseFill('#8c8c8c', 0.2); speckle('#777', 30, 3); },
    [T.SAND]: () => { noiseFill('#e0d29a', 0.14); },
    [T.WATER]: () => { fill('rgba(40,90,190,0.82)'); ctx.fillStyle = 'rgba(120,170,255,0.5)'; for (let i = 0; i < 7; i++) ctx.fillRect(rand() * 24, 4 + i * 4, 8 + rand() * 8, 1.5); },
    [T.LOG_SIDE]: () => { noiseFill('#6b4f2e', 0.18); for (let i = 0; i < 5; i++) px(i * 7, 0, 2, TILE_PX, '#553e22'); },
    [T.LOG_TOP]: () => { noiseFill('#a8854f', 0.15); ctx.strokeStyle = '#6b4f2e'; for (let r = 3; r < 16; r += 4) { ctx.beginPath(); ctx.arc(16, 16, r, 0, 7); ctx.stroke(); } },
    [T.LEAVES]: () => { clearTile(); for (let i = 0; i < 200; i++) { const f = 0.8 + rand() * 0.55; px((rand() * TILE_PX) | 0, (rand() * TILE_PX) | 0, 3, 3, shade('#3d7a25', f)); } },
    [T.PLANKS]: () => { noiseFill('#b08d55', 0.12); for (let i = 0; i < 4; i++) px(0, i * 8 + 7, TILE_PX, 1.5, '#7a5c33'); px(8, 0, 1.5, 8, '#7a5c33'); px(22, 16, 1.5, 8, '#7a5c33'); },
    [T.COBBLE]: () => { noiseFill('#7d7d7d', 0.2); ctx.strokeStyle = '#5a5a5a'; ctx.lineWidth = 2; for (let i = 0; i < 6; i++) { ctx.strokeRect(rand() * 20, rand() * 20, 8 + rand() * 8, 8 + rand() * 8); } },
    [T.SNOW]: () => { noiseFill('#eef4f8', 0.06); },
    [T.SNOW_SIDE]: () => { noiseFill('#8a6440', 0.3); px(0, 0, TILE_PX, 8, '#eef4f8'); },
    [T.SANDSTONE]: () => { noiseFill('#d8c585', 0.1); px(0, 10, TILE_PX, 1.5, '#b3a05e'); px(0, 22, TILE_PX, 1.5, '#b3a05e'); },
    [T.COAL_ORE]: () => oreSpots('#8c8c8c', '#2b2b2b'),
    [T.IRON_ORE]: () => oreSpots('#8c8c8c', '#d8a37a'),
    [T.COPPER_ORE]: () => oreSpots('#8c8c8c', '#cc7445'),
    [T.GOLD_ORE]: () => oreSpots('#8c8c8c', '#f5d442'),
    [T.DIAMOND_ORE]: () => oreSpots('#8c8c8c', '#4aedd9'),
    [T.CRYSTAL_ORE]: () => oreSpots('#6a6a78', '#c44af0'),
    [T.BEDROCK]: () => { noiseFill('#444', 0.45); },
    [T.TABLE_TOP]: () => { noiseFill('#b08d55', 0.12); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 2.5; ctx.strokeRect(2, 2, 28, 28); ctx.strokeRect(8, 8, 16, 16); },
    [T.TABLE_SIDE]: () => { noiseFill('#b08d55', 0.12); px(0, 0, TILE_PX, 5, '#8d6f42'); px(2, 8, 12, 12, '#7a5c33'); px(18, 8, 12, 12, '#7a5c33'); },
    [T.FURNACE_FRONT]: () => { noiseFill('#7d7d7d', 0.18); px(8, 14, 16, 12, '#1f1f1f'); px(10, 18, 12, 8, '#ff8c1a'); px(12, 22, 8, 4, '#ffd24a'); },
    [T.FURNACE_SIDE]: () => { noiseFill('#7d7d7d', 0.18); px(0, 0, TILE_PX, 3, '#5a5a5a'); },
    [T.CHEST_FRONT]: () => { noiseFill('#a8854f', 0.12); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 3; ctx.strokeRect(1, 1, 30, 30); px(13, 12, 6, 8, '#d8d8d8'); px(0, 14, TILE_PX, 2, '#6b4f2e'); },
    [T.CHEST_SIDE]: () => { noiseFill('#a8854f', 0.12); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 3; ctx.strokeRect(1, 1, 30, 30); px(0, 14, TILE_PX, 2, '#6b4f2e'); },
    [T.TORCH]: () => { clearTile(); px(14, 12, 4, 20, '#8a6a3a'); px(12, 6, 8, 8, '#ffce3a'); px(14, 4, 4, 4, '#fff2a8'); },
    [T.CACTUS_SIDE]: () => { noiseFill('#3e8c2f', 0.15); for (let i = 0; i < 6; i++) px(4 + i * 5, 2 + (i % 2) * 4, 1.5, 26, '#2c6420'); },
    [T.CACTUS_TOP]: () => { noiseFill('#4a9c38', 0.12); },
    [T.TALL_GRASS]: () => { clearTile(); ctx.strokeStyle = '#56a334'; ctx.lineWidth = 2.5; for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(4 + i * 4, 32); ctx.quadraticCurveTo(4 + i * 4 + (rand() - 0.5) * 8, 16, 4 + i * 4 + (rand() - 0.5) * 12, 4 + rand() * 8); ctx.stroke(); } },
    [T.FLOWER]: () => { clearTile(); ctx.strokeStyle = '#3e8c2f'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(16, 32); ctx.lineTo(16, 14); ctx.stroke(); px(10, 6, 12, 10, '#e84a5f'); px(13, 9, 6, 5, '#ffd24a'); },
    [T.FARMLAND]: () => { noiseFill('#6e4f30', 0.25); for (let i = 0; i < 4; i++) px(0, i * 8 + 2, TILE_PX, 2, '#4f3820'); },
    [T.WHEAT_0]: () => { clearTile(); ctx.strokeStyle = '#7ec850'; ctx.lineWidth = 2; for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(5 + i * 4.5, 32); ctx.lineTo(5 + i * 4.5, 22); ctx.stroke(); } },
    [T.WHEAT_1]: () => { clearTile(); ctx.strokeStyle = '#b8c84e'; ctx.lineWidth = 2; for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(5 + i * 4.5, 32); ctx.lineTo(5 + i * 4.5, 12); ctx.stroke(); } },
    [T.WHEAT_2]: () => { clearTile(); ctx.strokeStyle = '#d8b83a'; ctx.lineWidth = 2.5; for (let i = 0; i < 6; i++) { const x = 5 + i * 4.5; ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, 8); ctx.stroke(); px(x - 2, 4, 4, 7, '#e8cc5a'); } },
    [T.GRAVEL]: () => { noiseFill('#9a9186', 0.3); speckle('#6f675e', 40, 3); },
    [T.ICE]: () => { fill('rgba(160,200,245,0.88)'); ctx.strokeStyle = 'rgba(220,240,255,0.7)'; ctx.lineWidth = 1.5; for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(rand() * 32, rand() * 32); ctx.lineTo(rand() * 32, rand() * 32); ctx.stroke(); } },
    [T.GLASS]: () => { clearTile(); ctx.strokeStyle = 'rgba(200,225,255,0.9)'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, 30, 30); ctx.beginPath(); ctx.moveTo(6, 14); ctx.lineTo(14, 6); ctx.moveTo(10, 22); ctx.lineTo(22, 10); ctx.stroke(); },
    [T.DOOR]: () => { noiseFill('#9a7948', 0.1); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 2; ctx.strokeRect(2, 2, 28, 28); ctx.strokeRect(7, 6, 18, 9); ctx.strokeRect(7, 19, 18, 9); px(24, 15, 3, 3, '#3a3a3a'); },
    [T.LADDER]: () => { clearTile(); px(6, 0, 4, TILE_PX, '#8a6a3a'); px(22, 0, 4, TILE_PX, '#8a6a3a'); for (let i = 0; i < 4; i++) px(6, 3 + i * 8, 20, 3, '#a8854f'); },
    [T.MUD]: () => { noiseFill('#54452f', 0.25); speckle('#3e3322', 30, 3); },
    [T.STONE_BRICKS]: () => { noiseFill('#8a8a8a', 0.12); ctx.strokeStyle = '#5f5f5f'; ctx.lineWidth = 2; for (let r = 0; r < 4; r++) { px(0, r * 8, TILE_PX, 2, '#5f5f5f'); px(((r % 2) * 16 + 8) % 32, r * 8, 2, 8, '#5f5f5f'); } },
    [T.CRYSTAL_BLOCK]: () => { noiseFill('#b46ae0', 0.2); speckle('#e8b8ff', 40); speckle('#fff', 12); },
    [T.BED]: () => { fill('#8a2f2f'); px(0, 0, TILE_PX, 10, '#e8e8e8'); px(0, 26, TILE_PX, 6, '#6b4f2e'); },
    [T.TNT_SIDE]: () => { fill('#c33'); px(0, 12, TILE_PX, 8, '#e8e0d0'); ctx.fillStyle = '#222'; ctx.font = 'bold 8px monospace'; ctx.fillText('TNT', 7, 19); },
    [T.TNT_TOP]: () => { fill('#c33'); px(12, 12, 8, 8, '#222'); },
  };

  for (const [tileStr, paint] of Object.entries(painters)) {
    const tile = +tileStr;
    ctx.save();
    ctx.translate((tile % GRID) * TILE_PX, ((tile / GRID) | 0) * TILE_PX);
    ctx.beginPath(); ctx.rect(0, 0, TILE_PX, TILE_PX); ctx.clip();
    paint();
    ctx.restore();
  }
  return canvas;
}

// --- Item icons for the UI & 3D item visuals -----------------------------------
const iconCanvasCache = new Map();
const iconCache = new Map();

/** Returns the 48px icon canvas for an item (cached; used for 3D sprites too). */
export function itemIconCanvas(id, atlasCanvas) {
  if (iconCanvasCache.has(id)) return iconCanvasCache.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const def = ITEMS[id];

  if (def && def.place !== undefined && BLOCKS[def.place]) {
    const tiles = BLOCKS[def.place].tiles || { all: 0 };
    const tile = tiles.all !== undefined ? tiles.all : (tiles.side !== undefined ? tiles.side : tiles.top);
    const sx = (tile % GRID) * TILE_PX, sy = ((tile / GRID) | 0) * TILE_PX;
    ctx.drawImage(atlasCanvas, sx, sy, TILE_PX, TILE_PX, 4, 4, 40, 40);
  } else {
    drawItemShape(ctx, id, def);
  }
  iconCanvasCache.set(id, c);
  return c;
}

/** Returns a data URL for an item's 48px icon (cached; used by the DOM UI). */
export function itemIcon(id, atlasCanvas) {
  if (iconCache.has(id)) return iconCache.get(id);
  const url = itemIconCanvas(id, atlasCanvas).toDataURL();
  iconCache.set(id, url);
  return url;
}

function drawItemShape(ctx, id, def) {
  const name = def ? def.name : '?';
  const tool = def && def.tool;
  const tierColor = (t) => (TIERS[t] ? TIERS[t].color : '#999');
  const stick = () => { ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(14, 40); ctx.lineTo(32, 14); ctx.stroke(); };

  if (tool) {
    const col = tierColor(tool.tier);
    stick();
    ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 6;
    if (tool.type === 'pickaxe') { ctx.beginPath(); ctx.arc(28, 22, 16, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke(); }
    else if (tool.type === 'axe') { ctx.fillRect(24, 6, 16, 14); ctx.fillRect(20, 10, 8, 8); }
    else if (tool.type === 'shovel') { ctx.beginPath(); ctx.ellipse(34, 11, 8, 10, 0.8, 0, 7); ctx.fill(); }
    else if (tool.type === 'sword') { ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(16, 36); ctx.lineTo(38, 8); ctx.stroke(); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(10, 30); ctx.lineTo(22, 42); ctx.stroke(); }
    else if (tool.type === 'hoe') { ctx.fillRect(26, 8, 14, 6); }
    return;
  }
  ctx.fillStyle = '#ccc';
  if (name.includes('Ingot')) {
    ctx.fillStyle = name.includes('Iron') ? '#d8d8d8' : name.includes('Gold') ? '#f5d442' : '#cc7445';
    ctx.beginPath(); ctx.moveTo(8, 32); ctx.lineTo(16, 20); ctx.lineTo(40, 20); ctx.lineTo(32, 32); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(16, 20, 24, 3);
  } else if (name.includes('Raw ')) {
    ctx.fillStyle = name.includes('Iron') ? '#d8a37a' : name.includes('Gold') ? '#e0c050' : '#cc7445';
    ctx.beginPath(); ctx.arc(24, 26, 12, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fillRect(16, 26, 16, 4);
  } else if (id === 101) { ctx.fillStyle = '#2b2b2b'; ctx.beginPath(); ctx.arc(24, 26, 11, 0, 7); ctx.fill(); }
  else if (id === 108) { ctx.fillStyle = '#4aedd9'; diamond(ctx); }
  else if (id === 109) { ctx.fillStyle = '#c44af0'; diamond(ctx); }
  else if (id === 110) { ctx.fillStyle = '#e88aff'; diamond(ctx); ctx.fillStyle = '#fff'; ctx.fillRect(21, 18, 4, 4); }
  else if (id === 100) { ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(14, 40); ctx.lineTo(34, 8); ctx.stroke(); }
  else if (id === 160) { ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(18, 24, 16, -1.2, 1.2); ctx.stroke(); ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(24, 9); ctx.lineTo(24, 39); ctx.stroke(); }
  else if (id === 161) { ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(12, 36); ctx.lineTo(34, 12); ctx.stroke(); ctx.fillStyle = '#aaa'; ctx.beginPath(); ctx.moveTo(38, 8); ctx.lineTo(30, 12); ctx.lineTo(34, 18); ctx.closePath(); ctx.fill(); }
  else if (def && def.armor) { ctx.fillStyle = id === 164 ? '#cc7445' : id === 165 ? '#d8d8d8' : id === 166 ? '#f5d442' : id === 167 ? '#4aedd9' : '#c44af0'; ctx.beginPath(); ctx.moveTo(10, 12); ctx.lineTo(20, 8); ctx.lineTo(28, 8); ctx.lineTo(38, 12); ctx.lineTo(36, 40); ctx.lineTo(12, 40); ctx.closePath(); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(18, 8, 12, 6); }
  else if (id === 170) { ctx.fillStyle = '#e23b3b'; ctx.beginPath(); ctx.arc(24, 27, 12, 0, 7); ctx.fill(); ctx.strokeStyle = '#6b4f2e'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(24, 16); ctx.lineTo(27, 8); ctx.stroke(); }
  else if (id === 171) { ctx.fillStyle = '#d8a85a'; ctx.beginPath(); ctx.ellipse(24, 26, 15, 9, 0.3, 0, 7); ctx.fill(); }
  else if (id === 172 || id === 173) { ctx.fillStyle = id === 172 ? '#d05a5a' : '#9a5a30'; ctx.beginPath(); ctx.ellipse(24, 24, 13, 9, 0.5, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(12, 30, 6, 6); }
  else if (id === 174 || id === 175) { ctx.fillStyle = id === 174 ? '#7aa8c8' : '#b8895a'; ctx.beginPath(); ctx.ellipse(22, 24, 14, 7, 0, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(34, 24); ctx.lineTo(42, 17); ctx.lineTo(42, 31); ctx.closePath(); ctx.fill(); }
  else if (id === 176) { ctx.strokeStyle = '#d8b83a'; ctx.lineWidth = 3; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(16 + i * 8, 40); ctx.lineTo(16 + i * 8, 12); ctx.stroke(); ctx.fillStyle = '#e8cc5a'; ctx.fillRect(13 + i * 8, 6, 6, 9); } }
  else if (id === 177) { ctx.fillStyle = '#7ec850'; for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.ellipse(14 + (i % 3) * 10, 18 + ((i / 3) | 0) * 12, 3, 5, 0.5, 0, 7); ctx.fill(); } }
  else if (id === 178 || id === 179) { ctx.strokeStyle = '#bcd'; ctx.lineWidth = 3; ctx.strokeRect(16, 14, 16, 26); ctx.strokeRect(20, 8, 8, 6); if (id === 179) { ctx.fillStyle = 'rgba(60,120,220,0.8)'; ctx.fillRect(18, 22, 12, 16); } }
  else if (id === 180) { stick(); ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(32, 14); ctx.lineTo(36, 34); ctx.stroke(); ctx.fillStyle = '#e84a5f'; ctx.beginPath(); ctx.arc(36, 36, 3, 0, 7); ctx.fill(); }
  else if (id === 181) { ctx.fillStyle = '#c44af0'; diamond(ctx); ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 4; ctx.strokeRect(14, 28, 20, 14); }
  else if (id === 182) { ctx.strokeStyle = '#eee'; ctx.lineWidth = 2; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(24, 24, 6 + i * 5, 0, 7); ctx.stroke(); } }
  else if (id === 183) { ctx.fillStyle = '#eee'; ctx.fillRect(14, 20, 22, 6); ctx.beginPath(); ctx.arc(14, 23, 5, 0, 7); ctx.arc(36, 23, 5, 0, 7); ctx.fill(); }
  else if (id === 184) { ctx.fillStyle = '#555'; ctx.beginPath(); ctx.arc(24, 26, 10, 0, 7); ctx.fill(); ctx.fillStyle = '#888'; ctx.fillRect(14, 16, 4, 4); ctx.fillRect(30, 14, 4, 4); }
  else if (id === 185) { ctx.fillStyle = '#f8f8f8'; ctx.beginPath(); ctx.ellipse(24, 22, 6, 16, 0.4, 0, 7); ctx.fill(); ctx.strokeStyle = '#bbb'; ctx.beginPath(); ctx.moveTo(20, 36); ctx.lineTo(30, 8); ctx.stroke(); }
  else { ctx.fillStyle = '#bbb'; ctx.fillRect(14, 14, 20, 20); }
}

function diamond(ctx) {
  ctx.beginPath(); ctx.moveTo(24, 10); ctx.lineTo(38, 24); ctx.lineTo(24, 40); ctx.lineTo(10, 24); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.moveTo(24, 10); ctx.lineTo(31, 17); ctx.lineTo(17, 17); ctx.closePath(); ctx.fill();
}
