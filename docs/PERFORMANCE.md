# Voxelfable — Performance Optimization Report

Target: **60+ FPS on mid-range hardware** at render distance 6 (≈ 150 loaded chunks).
Measured numbers below are from the automated test suite on this machine; the headless
browser test renders through SwiftShader (software GPU), so its FPS is a *floor*, not
representative of real GPUs.

## Measured baselines (automated)

| Metric | Value | Where measured |
|---|---|---|
| Chunk generation (16×128×16) | **~2.2 ms / chunk** | `test/smoke.mjs`, Node, single thread |
| Chunk meshing (full layers + AO) | **~8 ms / chunk** | `test/smoke.mjs` |
| Spawn area (150 chunks) scene size | **~620 k triangles** | `test/browser-test.mjs` debug overlay |
| Full boot → playable | **< 10 s** (headless software GL) | `test/browser-test.mjs` |
| Software-rendered floor | 20 FPS @ 1280×720 (SwiftShader) | `test/browser-test.mjs` |

On a real mid-range GPU (e.g. GTX 1650 / Apple M1 class), 620 k static triangles across
~600 draw calls with one shadow map is comfortably inside a 16 ms frame budget.

## Techniques used

### Threading
- **Worker pool** (`min(6, cores − 2)` module workers): all terrain generation *and*
  meshing run off the main thread; geometry returns as transferable `ArrayBuffer`s
  (zero-copy). The main thread only uploads `BufferGeometry`.
- Each worker keeps a **pristine-chunk cache** (LRU, 1024 chunks) so re-meshing after an
  edit regenerates nothing — it composes cached data + the sparse edit overlay.
- Builds are dispatched **nearest-first** with a per-worker in-flight cap (3) so the
  chunks around the player always win.
- Finished meshes are queued and **uploaded at most 6 per frame**, so a burst of worker
  results at high render distance never causes a frame hitch.

### Geometry & rendering
- **Hidden-face culling**: only faces adjacent to non-opaque blocks are emitted
  (~5 k vertices per surface chunk instead of ~786 k for naive cubes — a >99 % cut).
- Per-chunk geometry is split into 5 **material layers** (opaque/cutout/water/cross/glow)
  → 1–5 draw calls per chunk, all sharing 5 materials and one texture atlas
  (minimal state changes; texture binds are effectively free).
- **Texture atlas** (single 512² canvas, nearest-filtered, no mipmaps) for all blocks.
- **Per-vertex ambient occlusion** + sky-light + face shading baked into vertex colors at
  mesh time → zero per-frame lighting cost for the terrain; quad diagonals are flipped
  per-face to avoid AO interpolation artifacts.
- **16-bit index buffers** whenever a chunk layer stays under 65 536 vertices (virtually
  always) — half the index memory and upload bandwidth.
- **Frustum culling** per chunk-layer mesh (Three.js bounding spheres).
- One 2048² PCF shadow map whose ortho frustum **follows the player** (snapped to a
  4-block grid to prevent shimmer); moon light casts no shadows.
- Emissive blocks render unlit (no lighting cost) + a small **pooled set of 6 point
  lights** assigned to the nearest torches instead of one light per torch.
- Water animation is a tiny vertex-shader injection (one `sin`), not geometry updates.
- Precipitation/clouds/stars are single `Points`/instanced-style meshes, never re-allocated.

### Memory & GC
- Chunk data is `Uint8Array` (32 KB/chunk); ~9 MB resident at render distance 6.
- Edits are sparse `Map`s; saves/network carry only the overlay, never raw chunks.
- Geometries are explicitly `dispose()`d on chunk unload/remesh; far chunks unload at
  radius + 2. Mob/drop/projectile meshes dispose their materials on removal.
- The hot mesher works on plain arrays converted once to typed arrays; no per-block
  allocation in the generation loop.

### Simulation
- Physics is swept AABB vs voxels — O(occupied cells), no broadphase needed.
- Random ticks (crops/grass) sample 40 positions per 0.5 s near the player, not the world.
- Mob AI updates use squared distances, despawn at 76 m, and cap populations
  (10 passive / 12 hostile).
- The minimap redraws at 2 Hz from cached per-chunk top-block maps (computed in workers)
  and only touches the chunks inside the minimap window — not every loaded chunk.
- All "iterate every loaded chunk" bookkeeping is throttled, which matters once thousands
  of chunks are loaded: the missing/far chunk scan runs on chunk-border crossings (or
  1 Hz), torch point-light reassignment at 5 Hz, triangle/chunk stats at 2 Hz.
- UI slot DOM nodes re-render only when their content signature changes.
- Drop/hand item visuals share cached geometries and materials (one atlas material for
  all block drops, one sprite material per item type).

## Tuning knobs (Settings menu)
- **Render distance** 3–32 chunks (quadratic effect on chunk count — the dominant knob;
  expect ~3 200 chunks and >100 MB of chunk data at 32 — recommended only on strong GPUs).
- **Shadows** on/off (largest GPU cost after raw fill rate).
- **Bloom** on/off (full-screen post pass).
- **Clouds** on/off.

## Known costs / future work
- Greedy meshing would further cut vertices ~40–60 % on flat terrain (culled meshing was
  chosen for correctness with per-face AO; greedy + AO requires splitting runs on AO
  seams).
- Occlusion culling (e.g. cave-aware visibility) and chunk LOD for far terrain.
- `renderer.info`-driven dynamic resolution as an automatic fallback on weak GPUs.
