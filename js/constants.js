// ============================================================================
// Voxelfable — constants.js
// Shared game data: block registry, item registry, recipes, smelting, tiers.
// This module is imported by BOTH the main thread and chunk workers, so it
// must stay free of DOM / Three.js dependencies.
// ============================================================================

export const CHUNK = 16;        // chunk width/depth in blocks
export const WORLD_H = 128;     // world height in blocks
export const SEA_LEVEL = 46;    // water surface y
export const DAY_LENGTH = 600;  // seconds per full day/night cycle

// --- Block IDs --------------------------------------------------------------
export const B = {
  AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 4, WATER: 5, LOG: 6, LEAVES: 7,
  PLANKS: 8, COBBLE: 9, SNOWY_GRASS: 10, SANDSTONE: 11, COAL_ORE: 12,
  IRON_ORE: 13, COPPER_ORE: 14, GOLD_ORE: 15, DIAMOND_ORE: 16, CRYSTAL_ORE: 17,
  BEDROCK: 18, CRAFTING_TABLE: 19, FURNACE: 20, CHEST: 21, TORCH: 22,
  CACTUS: 23, TALL_GRASS: 24, FLOWER: 25, FARMLAND: 26, WHEAT_0: 27,
  WHEAT_1: 28, WHEAT_2: 29, GRAVEL: 30, ICE: 31, SNOW_BLOCK: 32, GLASS: 33,
  DOOR: 34, DOOR_OPEN: 35, LADDER: 36, MUD: 37, STONE_BRICKS: 38,
  CRYSTAL_BLOCK: 39, BED: 40, TNT: 41,
};

// --- Atlas tile indices (16x16 grid; textures.js paints these) --------------
export const T = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, SAND: 4, WATER: 5, LOG_SIDE: 6,
  LOG_TOP: 7, LEAVES: 8, PLANKS: 9, COBBLE: 10, SNOW: 11, SNOW_SIDE: 12,
  SANDSTONE: 13, COAL_ORE: 14, IRON_ORE: 15, COPPER_ORE: 16, GOLD_ORE: 17,
  DIAMOND_ORE: 18, CRYSTAL_ORE: 19, BEDROCK: 20, TABLE_TOP: 21, TABLE_SIDE: 22,
  FURNACE_FRONT: 23, FURNACE_SIDE: 24, CHEST_FRONT: 25, CHEST_SIDE: 26,
  TORCH: 27, CACTUS_SIDE: 28, CACTUS_TOP: 29, TALL_GRASS: 30, FLOWER: 31,
  FARMLAND: 32, WHEAT_0: 33, WHEAT_1: 34, WHEAT_2: 35, GRAVEL: 36, ICE: 37,
  GLASS: 38, DOOR: 39, LADDER: 40, MUD: 41, STONE_BRICKS: 42, CRYSTAL_BLOCK: 43,
  BED: 44, TNT_SIDE: 45, TNT_TOP: 46,
};

// --- Block definitions -------------------------------------------------------
// solid: blocks movement & light. opaque: hides faces of neighbors.
// cross: rendered as X-shaped foliage quads. glow: rendered unlit (emissive).
// tool: 'pickaxe' | 'axe' | 'shovel' | null. tier: minimum tool tier to drop.
// hardness: seconds to mine bare-handed with proper tool multiplier applied.
// drop: item id dropped (defaults to self); dropCount optional.
function blk(name, o = {}) {
  return {
    name, solid: true, opaque: true, cross: false, glow: false, climbable: false,
    tool: null, tier: 0, hardness: 1, drop: undefined, dropCount: 1,
    sound: 'stone', falls: false, tickable: false, ...o,
  };
}

export const BLOCKS = [];
BLOCKS[B.AIR] = blk('Air', { solid: false, opaque: false, hardness: 0 });
BLOCKS[B.GRASS] = blk('Grass Block', { tiles: { top: T.GRASS_TOP, side: T.GRASS_SIDE, bottom: T.DIRT }, tool: 'shovel', hardness: 0.9, drop: B.DIRT, sound: 'grass' });
BLOCKS[B.DIRT] = blk('Dirt', { tiles: { all: T.DIRT }, tool: 'shovel', hardness: 0.75, sound: 'grass' });
BLOCKS[B.STONE] = blk('Stone', { tiles: { all: T.STONE }, tool: 'pickaxe', tier: 1, hardness: 6, drop: B.COBBLE });
BLOCKS[B.SAND] = blk('Sand', { tiles: { all: T.SAND }, tool: 'shovel', hardness: 0.8, falls: true, sound: 'sand' });
BLOCKS[B.WATER] = blk('Water', { solid: false, opaque: false, tiles: { all: T.WATER }, hardness: 0 });
BLOCKS[B.LOG] = blk('Oak Log', { tiles: { top: T.LOG_TOP, side: T.LOG_SIDE, bottom: T.LOG_TOP }, tool: 'axe', hardness: 3, sound: 'wood' });
BLOCKS[B.LEAVES] = blk('Leaves', { opaque: false, tiles: { all: T.LEAVES }, hardness: 0.35, sound: 'grass' });
BLOCKS[B.PLANKS] = blk('Planks', { tiles: { all: T.PLANKS }, tool: 'axe', hardness: 3, sound: 'wood' });
BLOCKS[B.COBBLE] = blk('Cobblestone', { tiles: { all: T.COBBLE }, tool: 'pickaxe', tier: 1, hardness: 6.5 });
BLOCKS[B.SNOWY_GRASS] = blk('Snowy Grass', { tiles: { top: T.SNOW, side: T.SNOW_SIDE, bottom: T.DIRT }, tool: 'shovel', hardness: 0.9, drop: B.DIRT, sound: 'snow' });
BLOCKS[B.SANDSTONE] = blk('Sandstone', { tiles: { all: T.SANDSTONE }, tool: 'pickaxe', tier: 1, hardness: 4 });
BLOCKS[B.COAL_ORE] = blk('Coal Ore', { tiles: { all: T.COAL_ORE }, tool: 'pickaxe', tier: 1, hardness: 8, drop: 101, dropCount: 1 });
BLOCKS[B.IRON_ORE] = blk('Iron Ore', { tiles: { all: T.IRON_ORE }, tool: 'pickaxe', tier: 2, hardness: 9, drop: 102 });
BLOCKS[B.COPPER_ORE] = blk('Copper Ore', { tiles: { all: T.COPPER_ORE }, tool: 'pickaxe', tier: 2, hardness: 8.5, drop: 104 });
BLOCKS[B.GOLD_ORE] = blk('Gold Ore', { tiles: { all: T.GOLD_ORE }, tool: 'pickaxe', tier: 3, hardness: 9, drop: 106 });
BLOCKS[B.DIAMOND_ORE] = blk('Diamond Ore', { tiles: { all: T.DIAMOND_ORE }, tool: 'pickaxe', tier: 3, hardness: 10, drop: 108 });
BLOCKS[B.CRYSTAL_ORE] = blk('Crystal Ore', { tiles: { all: T.CRYSTAL_ORE }, tool: 'pickaxe', tier: 4, hardness: 12, drop: 109, glow: true });
BLOCKS[B.BEDROCK] = blk('Bedrock', { tiles: { all: T.BEDROCK }, hardness: Infinity });
BLOCKS[B.CRAFTING_TABLE] = blk('Crafting Table', { tiles: { top: T.TABLE_TOP, side: T.TABLE_SIDE, bottom: T.PLANKS }, tool: 'axe', hardness: 3, sound: 'wood', interact: true });
BLOCKS[B.FURNACE] = blk('Furnace', { tiles: { top: T.COBBLE, side: T.FURNACE_SIDE, front: T.FURNACE_FRONT, bottom: T.COBBLE }, tool: 'pickaxe', tier: 1, hardness: 7, interact: true });
BLOCKS[B.CHEST] = blk('Chest', { tiles: { top: T.PLANKS, side: T.CHEST_SIDE, front: T.CHEST_FRONT, bottom: T.PLANKS }, tool: 'axe', hardness: 3.5, sound: 'wood', interact: true });
BLOCKS[B.TORCH] = blk('Torch', { solid: false, opaque: false, cross: true, glow: true, light: true, tiles: { all: T.TORCH }, hardness: 0.1, sound: 'wood' });
BLOCKS[B.CACTUS] = blk('Cactus', { opaque: false, tiles: { top: T.CACTUS_TOP, side: T.CACTUS_SIDE, bottom: T.CACTUS_TOP }, hardness: 0.7, sound: 'grass', hurts: true });
BLOCKS[B.TALL_GRASS] = blk('Tall Grass', { solid: false, opaque: false, cross: true, tiles: { all: T.TALL_GRASS }, hardness: 0.05, drop: 177, sound: 'grass' });
BLOCKS[B.FLOWER] = blk('Flower', { solid: false, opaque: false, cross: true, tiles: { all: T.FLOWER }, hardness: 0.05, sound: 'grass' });
BLOCKS[B.FARMLAND] = blk('Farmland', { tiles: { top: T.FARMLAND, side: T.DIRT, bottom: T.DIRT }, tool: 'shovel', hardness: 0.75, drop: B.DIRT, sound: 'grass' });
BLOCKS[B.WHEAT_0] = blk('Wheat (young)', { solid: false, opaque: false, cross: true, tickable: true, tiles: { all: T.WHEAT_0 }, hardness: 0.05, drop: 177, sound: 'grass' });
BLOCKS[B.WHEAT_1] = blk('Wheat (growing)', { solid: false, opaque: false, cross: true, tickable: true, tiles: { all: T.WHEAT_1 }, hardness: 0.05, drop: 177, sound: 'grass' });
BLOCKS[B.WHEAT_2] = blk('Wheat (ripe)', { solid: false, opaque: false, cross: true, tiles: { all: T.WHEAT_2 }, hardness: 0.05, drop: 176, sound: 'grass' });
BLOCKS[B.GRAVEL] = blk('Gravel', { tiles: { all: T.GRAVEL }, tool: 'shovel', hardness: 0.9, falls: true, sound: 'sand' });
BLOCKS[B.ICE] = blk('Ice', { opaque: false, tiles: { all: T.ICE }, tool: 'pickaxe', hardness: 2, slippery: true });
BLOCKS[B.SNOW_BLOCK] = blk('Snow Block', { tiles: { all: T.SNOW }, tool: 'shovel', hardness: 0.6, sound: 'snow' });
BLOCKS[B.GLASS] = blk('Glass', { opaque: false, tiles: { all: T.GLASS }, hardness: 0.5, drop: B.AIR });
BLOCKS[B.DOOR] = blk('Door', { opaque: false, tiles: { all: T.DOOR }, tool: 'axe', hardness: 3, sound: 'wood', interact: true });
BLOCKS[B.DOOR_OPEN] = blk('Door (open)', { solid: false, opaque: false, cross: true, tiles: { all: T.DOOR }, hardness: 3, drop: B.DOOR, sound: 'wood', interact: true });
BLOCKS[B.LADDER] = blk('Ladder', { solid: false, opaque: false, cross: true, climbable: true, tiles: { all: T.LADDER }, tool: 'axe', hardness: 0.6, sound: 'wood' });
BLOCKS[B.MUD] = blk('Mud', { tiles: { all: T.MUD }, tool: 'shovel', hardness: 0.9, sound: 'grass', slows: true });
BLOCKS[B.STONE_BRICKS] = blk('Stone Bricks', { tiles: { all: T.STONE_BRICKS }, tool: 'pickaxe', tier: 1, hardness: 7 });
BLOCKS[B.CRYSTAL_BLOCK] = blk('Crystal Block', { tiles: { all: T.CRYSTAL_BLOCK }, tool: 'pickaxe', tier: 1, hardness: 4, glow: true, light: true });
BLOCKS[B.BED] = blk('Bed', { opaque: false, tiles: { all: T.BED }, tool: 'axe', hardness: 1, sound: 'wood', interact: true });
BLOCKS[B.TNT] = blk('TNT', { tiles: { top: T.TNT_TOP, side: T.TNT_SIDE, bottom: T.TNT_TOP }, hardness: 0.4, interact: true, sound: 'grass' });

// --- Tool tiers --------------------------------------------------------------
export const TIERS = {
  wood:    { level: 1, speed: 2.5, damage: 1, durability: 60,   color: '#9a7b4f' },
  stone:   { level: 2, speed: 4.5, damage: 2, durability: 132,  color: '#8a8a8a' },
  iron:    { level: 3, speed: 6.5, damage: 3, durability: 251,  color: '#d8d8d8' },
  gold:    { level: 2, speed: 10,  damage: 2, durability: 65,   color: '#f5d442' },
  diamond: { level: 4, speed: 8.5, damage: 4, durability: 1024, color: '#4aedd9' },
  mythic:  { level: 5, speed: 13,  damage: 7, durability: 2500, color: '#c44af0' },
};

// --- Item registry (block ids < 100 are placeable items) ---------------------
export const ITEMS = {};
for (let id = 1; id < BLOCKS.length; id++) {
  if (BLOCKS[id] && id !== B.WATER && id !== B.DOOR_OPEN && !BLOCKS[id].tickable) {
    ITEMS[id] = { name: BLOCKS[id].name, place: id, stack: 64 };
  }
}
function item(id, name, o = {}) { ITEMS[id] = { name, stack: 64, ...o }; return id; }

export const I = {
  STICK: item(100, 'Stick'),
  COAL: item(101, 'Coal', { fuel: 16 }),
  IRON_CHUNK: item(102, 'Raw Iron'),
  IRON_INGOT: item(103, 'Iron Ingot'),
  COPPER_CHUNK: item(104, 'Raw Copper'),
  COPPER_INGOT: item(105, 'Copper Ingot'),
  GOLD_CHUNK: item(106, 'Raw Gold'),
  GOLD_INGOT: item(107, 'Gold Ingot'),
  DIAMOND: item(108, 'Diamond'),
  CRYSTAL: item(109, 'Rare Crystal'),
  MYTHIC_SHARD: item(110, 'Mythic Shard'),
  BOW: item(160, 'Bow', { stack: 1, ranged: true }),
  ARROW: item(161, 'Arrow'),
  COPPER_ARMOR: item(164, 'Copper Armor', { stack: 1, armor: 0.2 }),
  IRON_ARMOR: item(165, 'Iron Armor', { stack: 1, armor: 0.35 }),
  GOLD_ARMOR: item(166, 'Gold Armor', { stack: 1, armor: 0.3 }),
  DIAMOND_ARMOR: item(167, 'Diamond Armor', { stack: 1, armor: 0.5 }),
  MYTHIC_ARMOR: item(168, 'Mythic Armor', { stack: 1, armor: 0.65 }),
  APPLE: item(170, 'Apple', { food: { hunger: 18, thirst: 8 } }),
  BREAD: item(171, 'Bread', { food: { hunger: 35 } }),
  RAW_MEAT: item(172, 'Raw Meat', { food: { hunger: 15, poison: 0.3 } }),
  COOKED_MEAT: item(173, 'Cooked Meat', { food: { hunger: 45 } }),
  RAW_FISH: item(174, 'Raw Fish', { food: { hunger: 12, poison: 0.25 } }),
  COOKED_FISH: item(175, 'Cooked Fish', { food: { hunger: 32 } }),
  WHEAT: item(176, 'Wheat'),
  SEEDS: item(177, 'Seeds', { plant: B.WHEAT_0 }),
  FLASK: item(178, 'Empty Flask', { stack: 8 }),
  WATER_FLASK: item(179, 'Water Flask', { stack: 8, food: { thirst: 55 } }),
  FISHING_ROD: item(180, 'Fishing Rod', { stack: 1 }),
  BOSS_TOTEM: item(181, 'Golem Totem', { stack: 1 }),
  SILK: item(182, 'Spider Silk'),
  BONE: item(183, 'Bone'),
  GUNPOWDER: item(184, 'Gunpowder'),
  FEATHER: item(185, 'Feather'),
  HOE: item(186, 'Hoe', { stack: 1, tool: { type: 'hoe', tier: 'wood' } }),
};

// Generated tool items: 200 + tierIdx*4 + kindIdx
export const TOOL_KINDS = ['pickaxe', 'axe', 'shovel', 'sword'];
export const TIER_NAMES = ['wood', 'stone', 'iron', 'gold', 'diamond', 'mythic'];
export function toolId(tier, kind) { return 200 + TIER_NAMES.indexOf(tier) * 4 + TOOL_KINDS.indexOf(kind); }
for (const tier of TIER_NAMES) {
  for (const kind of TOOL_KINDS) {
    const t = TIERS[tier];
    const pretty = tier[0].toUpperCase() + tier.slice(1) + ' ' + kind[0].toUpperCase() + kind.slice(1);
    ITEMS[toolId(tier, kind)] = {
      name: pretty, stack: 1,
      tool: { type: kind, tier, level: t.level, speed: t.speed, durability: t.durability },
      damage: kind === 'sword' ? 3 + t.damage * 2 : 1 + t.damage,
    };
  }
}
ITEMS[B.LOG].fuel = 6; ITEMS[B.PLANKS].fuel = 3; ITEMS[I.STICK].fuel = 1.5;

// --- Recipes (shapeless; station: null = hand, 'table' = crafting table) -----
export const RECIPES = [];
function recipe(outId, outCount, ins, station = null) { RECIPES.push({ out: { id: outId, count: outCount }, in: ins, station }); }
recipe(B.PLANKS, 4, [[B.LOG, 1]]);
recipe(I.STICK, 4, [[B.PLANKS, 2]]);
recipe(B.CRAFTING_TABLE, 1, [[B.PLANKS, 4]]);
recipe(B.TORCH, 4, [[I.STICK, 1], [I.COAL, 1]]);
recipe(B.FURNACE, 1, [[B.COBBLE, 8]], 'table');
recipe(B.CHEST, 1, [[B.PLANKS, 8]], 'table');
recipe(B.DOOR, 1, [[B.PLANKS, 6]], 'table');
recipe(B.LADDER, 3, [[I.STICK, 7]], 'table');
recipe(B.STONE_BRICKS, 4, [[B.STONE, 4]], 'table');
recipe(B.BED, 1, [[B.PLANKS, 3], [I.SILK, 3]], 'table');
recipe(B.CRYSTAL_BLOCK, 1, [[I.CRYSTAL, 4]], 'table');
recipe(B.TNT, 1, [[I.GUNPOWDER, 4], [B.SAND, 1]], 'table');
recipe(I.HOE, 1, [[B.PLANKS, 2], [I.STICK, 2]]);
recipe(I.BOW, 1, [[I.STICK, 3], [I.SILK, 3]], 'table');
recipe(I.ARROW, 4, [[I.STICK, 1], [I.FEATHER, 1], [B.COBBLE, 1]]);
recipe(I.FISHING_ROD, 1, [[I.STICK, 3], [I.SILK, 2]], 'table');
recipe(I.BREAD, 1, [[I.WHEAT, 3]]);
recipe(I.FLASK, 1, [[B.GLASS, 3]], 'table');
recipe(I.BOSS_TOTEM, 1, [[I.CRYSTAL, 3], [I.DIAMOND, 1], [I.STICK, 1]], 'table');
recipe(I.COPPER_ARMOR, 1, [[I.COPPER_INGOT, 5]], 'table');
recipe(I.IRON_ARMOR, 1, [[I.IRON_INGOT, 5]], 'table');
recipe(I.GOLD_ARMOR, 1, [[I.GOLD_INGOT, 5]], 'table');
recipe(I.DIAMOND_ARMOR, 1, [[I.DIAMOND, 5]], 'table');
recipe(I.MYTHIC_ARMOR, 1, [[I.MYTHIC_SHARD, 4], [I.DIAMOND, 2]], 'table');
const TOOL_MATS = { wood: [B.PLANKS, 3], stone: [B.COBBLE, 3], iron: [I.IRON_INGOT, 3], gold: [I.GOLD_INGOT, 3], diamond: [I.DIAMOND, 3], mythic: [I.MYTHIC_SHARD, 3] };
for (const tier of TIER_NAMES) {
  const [mat, n] = TOOL_MATS[tier];
  const station = tier === 'wood' ? null : 'table';
  recipe(toolId(tier, 'pickaxe'), 1, [[mat, n], [I.STICK, 2]], station);
  recipe(toolId(tier, 'axe'), 1, [[mat, n], [I.STICK, 2]], station);
  recipe(toolId(tier, 'shovel'), 1, [[mat, 1], [I.STICK, 2]], station);
  recipe(toolId(tier, 'sword'), 1, [[mat, 2], [I.STICK, 1]], station);
}

// --- Smelting: input item id -> { out, count, time (seconds) } ---------------
export const SMELTING = {
  [I.IRON_CHUNK]: { out: I.IRON_INGOT, count: 1, time: 8 },
  [I.COPPER_CHUNK]: { out: I.COPPER_INGOT, count: 1, time: 7 },
  [I.GOLD_CHUNK]: { out: I.GOLD_INGOT, count: 1, time: 8 },
  [I.RAW_MEAT]: { out: I.COOKED_MEAT, count: 1, time: 6 },
  [I.RAW_FISH]: { out: I.COOKED_FISH, count: 1, time: 5 },
  [B.SAND]: { out: B.GLASS, count: 1, time: 6 },
  [B.COBBLE]: { out: B.STONE, count: 1, time: 7 },
};

// --- Biomes ------------------------------------------------------------------
export const BIOMES = {
  ocean:    { id: 0, name: 'Ocean',     temp: 0.5,  fog: 0.9 },
  plains:   { id: 1, name: 'Plains',    temp: 0.55, fog: 1.0 },
  forest:   { id: 2, name: 'Forest',    temp: 0.5,  fog: 1.0 },
  desert:   { id: 3, name: 'Desert',    temp: 0.95, fog: 1.1 },
  mountains:{ id: 4, name: 'Mountains', temp: 0.3,  fog: 1.0 },
  snow:     { id: 5, name: 'Snowfields',temp: 0.05, fog: 0.85 },
  swamp:    { id: 6, name: 'Swamp',     temp: 0.6,  fog: 0.7 },
};
export const BIOME_LIST = Object.values(BIOMES);

export function blockIndex(x, y, z) { return (x * CHUNK + z) * WORLD_H + y; } // x,z in 0..15, y in 0..WORLD_H-1
export function chunkKey(cx, cz) { return cx + ',' + cz; }
export function itemName(id) { return ITEMS[id] ? ITEMS[id].name : '?'; }
