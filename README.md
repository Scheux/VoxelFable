# Voxelfable

A modern, fully playable 3D voxel sandbox **survival game** in the browser — procedurally
generated infinite worlds, real-time shadows and day/night, survival mechanics, crafting,
creatures with AI, weather, farming, fishing, a boss fight, and **multiplayer** with a
dedicated Node.js server.

Built with **Three.js + Web Workers + WebAudio**, zero asset files — every texture, item
icon, and sound is generated procedurally at runtime.

![status](https://img.shields.io/badge/tests-passing-brightgreen)

---

## Quick start (singleplayer)

The game is a static web app, but it uses ES module workers, so it must be served over
HTTP (not opened as a `file://`):

```bash
# any static server works — pick one:
npx -y serve -l 8080 .          # or:
python -m http.server 8080
```

Open **http://localhost:8080**, create a world (try seed `1337` — forest spawn next to a
river and ocean), and play.

> Tip: a good "showcase" tour of seed `1337`: forest + river at spawn, desert to the
> south-west, mountains and snowfields north, swamp along the coast. Dig down for caves,
> ravines and ores.

## Multiplayer

```bash
npm install            # installs ws
node server.js         # default port 8081, or: node server.js 9000 <seed>
```

Then in the main menu: **Multiplayer → ws://localhost:8081 → Join Server**.

The server is authoritative for the world seed, block-edit history, time of day, and chat.
It validates clients (block reach ≤ 10, edit rate ≤ 30/5s, movement speed sanity) and
persists edits to `world-server.json` (autosave every 60 s and on Ctrl-C).
Note: creatures are simulated client-side and are not synchronized (documented limitation).

## Controls

| Input | Action |
|---|---|
| `WASD` / mouse | Move / look |
| `Space` | Jump / swim up / climb |
| `Ctrl` | Sprint (drains stamina) |
| `Shift` | Sneak |
| `LMB` (hold) | Mine block / attack |
| `RMB` | Place block · use item · interact (doors, chests, furnaces, beds, TNT) |
| `RMB` (hold) | Charge bow |
| `1–9` / wheel | Hotbar selection |
| `E` | Inventory & crafting |
| `Q` | Drop held item |
| `T` | Chat |
| `F3` | Debug overlay (FPS, position, biome, chunk/triangle counts) |
| `Esc` | Pause / settings |

## Surviving your first night

1. Punch trees → craft **Planks → Sticks → Crafting Table → Wood Pickaxe**.
2. Mine stone → **Stone tools** and a **Furnace**. Grab coal for **Torches**.
3. Watch your bars: **health, hunger, thirst, stamina**. Eat apples/meat, craft a
   **flask** (3 glass) and fill it at water to drink. Cook raw meat — it can poison you.
4. Mind the **temperature** gauge: deserts overheat you by day, snowfields and nights
   freeze you. Stand near torches/furnaces, or keep moving.
5. At night zombies, skeletons, spiders and creepers hunt you. Build a shelter with a
   **door**, craft a **bed** (needs spider silk) to sleep until morning and set spawn.
6. Progress tiers: wood → stone → iron → gold → diamond → **mythic** (defeat the
   **Stone Golem** boss — craft a *Golem Totem* from rare crystals found below y=10).

Farming: hoe grass near water → plant seeds → harvest wheat → bread.
Fishing: craft a rod, cast at water (`RMB`), strike when the bobber dips.
Ranged: bow + arrows (sticks, feathers, cobble). Critical hits land while falling.

## Feature highlights

- **World**: infinite chunked terrain from seeded simplex noise (fBm + ridges) — 7 biomes
  (plains, forest, desert, mountains, snowfields, swamp, ocean), rivers, lakes, beaches,
  3D spaghetti caves + caverns, ravines, 6 ore types with depth-based distribution, trees
  (oak/pine), cacti, flowers. Deterministic: same seed → same world.
- **Rendering**: chunk meshing in a **multithreaded worker pool** with hidden-face culling,
  per-vertex **ambient occlusion**, baked sky-light, dynamic **cascading sun/moon shadow**
  that follows the player, animated water with vertex waves, emissive glow layer + dynamic
  point lights for torches, volumetric-style distance fog, **bloom** post-processing,
  drifting clouds, stars, sunrise/sunset sky gradients.
- **Weather**: rain, thunderstorms with lightning flashes + delayed thunder, biome snow,
  wind simulation that drives clouds and particles; weather thickens fog and dims light.
- **Survival**: health, hunger, thirst, stamina, body **temperature** (freezing/overheating),
  oxygen/drowning, fall damage, poison status effects, sleeping, respawn, armor tiers.
- **Crafting**: 48 recipes, crafting-table gating, **furnace smelting** with fuel, tool
  tiers with durability and harvest levels, weapons, armor, food.
- **Building**: place/destroy with block highlight & break progress, falling sand/gravel,
  doors, ladders, torches, chests (persistent storage), furnaces, beds, TNT with chain
  reactions, farmland & growing crops.
- **Creatures**: deer, rabbits, birds, fish (passive — herds, fleeing) and zombies,
  skeletons (ranged), spiders (poison), creepers (explode), plus the **Stone Golem boss**
  (melee slam + rock throws, mythic drops). Day/night spawn rules and underground cave
  spawning. Simple steering AI with obstacle jumping and herd panic.
- **Audio**: 100% synthesized WebAudio — positional (distance + stereo pan), per-material
  footsteps, combat/creature/weather sounds, ambient birds/crickets/wind/rain, underwater
  muffling.
- **UI**: hotbar, drag-and-drop inventory with stack splitting, recipe book, furnace and
  chest screens, live **minimap**, survival HUD, boss bar, settings (render distance 3–32,
  FOV, shadows, bloom, clouds, volume, sensitivity, **hunger & thirst on/off**), chat,
  debug overlay, save slots.
- **First-person presence**: animated hand holding the selected block (textured mini-cube)
  or tool (item icon) with walk bob, mining swing, and bow-draw poses; dropped items render
  as their actual block/item visuals.
- **Persistence**: singleplayer worlds save to localStorage (edit overlay + player +
  chests/furnaces + time) with autosave; server worlds save to JSON.

## Architecture

```
index.html          shell, styles, import map (three.js from CDN)
js/constants.js     block/item/recipe/biome registry  (shared with workers)
js/noise.js         seeded simplex noise + PRNG       (shared)
js/worldgen.js      deterministic terrain pipeline    (shared)
js/mesher.js        chunk → geometry layers, AO       (worker)
js/worker.js        chunk worker: generate + mesh
js/world.js         chunk lifecycle, worker pool, edits, ticks, furnaces, raycast, saves
js/physics.js       swept AABB-vs-voxel collision (player + mobs share it)
js/sky.js           day/night, lights/shadows, weather, clouds, precipitation
js/player.js        movement, survival stats, inventory, tools
js/entities.js      mob AI, combat, projectiles, drops, boss
js/audio.js         procedural positional sound
js/ui.js            HUD + screens (DOM)
js/net.js           multiplayer client
js/main.js          menu, game loop, input, interactions
server.js           dedicated multiplayer server (Node + ws)
test/               smoke, server, and headless-browser tests
```

Design notes: data-oriented block/item registries; deterministic generation lets every
worker (and the server) derive identical pristine chunks, so saves and network sync only
carry the **edit overlay** (sparse `chunk → {index: blockId}` maps). The main thread never
generates or meshes chunks. See `docs/PERFORMANCE.md` for the optimization report.

## Tests

```bash
node test/smoke.mjs          # engine core: registry, noise, worldgen, mesher (no browser)
node test/server-test.mjs    # multiplayer server: join/move/block/chat + anti-cheat
node test/browser-test.mjs   # headless Chromium: full game boots, plays, zero console errors
```

(The browser test needs `npm i -D playwright && npx playwright install chromium`.)

## Scope & roadmap

Implemented honestly above. Not yet implemented (roadmap): redstone-like automation,
villages/NPCs/trading/quests, procedural dungeons, magic, mounts & boats, seasons,
mod API, greedy meshing & LOD, occlusion culling beyond frustum, screen-space
reflections, and server-side creature sync. Rotatable block orientations are
simplified (interactive blocks render the same on all side faces).
