// ============================================================================
// Voxelfable — main.js
// Bootstrap + game orchestration: main menu (world slots / multiplayer),
// renderer + post-processing, the simulation loop, input handling, mining /
// building / combat / item use, fishing, sleeping, TNT, saving, and the
// glue between world, sky, player, entities, audio, UI and networking.
// ============================================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { B, BLOCKS, ITEMS, I, DAY_LENGTH, itemName, toolId } from './constants.js';
import { buildAtlas } from './textures.js';
import { World } from './world.js';
import { makeHandObject } from './itemvisuals.js';
import { Sky } from './sky.js';
import { Player } from './player.js';
import { Entities } from './entities.js';
import { AudioSys } from './audio.js';
import { UI } from './ui.js';
import { Net } from './net.js';

// ----------------------------------------------------------------------------
// Persistence
// ----------------------------------------------------------------------------
const SETTINGS_KEY = 'voxelfable.settings';
const INDEX_KEY = 'voxelfable.worlds';

function loadSettings() {
  const def = { renderDistance: 6, fov: 75, sensitivity: 1.4, volume: 0.8, shadows: true, clouds: true, bloom: true, survivalNeeds: true };
  try { return { ...def, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return def; }
}
function saveSettings(s) { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }
function loadIndex() {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY) || '[]'); } catch { return []; }
}
function saveIndex(list) { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); }

// ----------------------------------------------------------------------------
// Shared renderer
// ----------------------------------------------------------------------------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

let game = null;

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (game) game.onResize();
});

// ----------------------------------------------------------------------------
// Game
// ----------------------------------------------------------------------------
class Game {
  /** config: {mode:'sp', worldName, seed, saved?} | {mode:'mp', url, playerName} */
  constructor(config) {
    this.config = config;
    this.isMultiplayer = config.mode === 'mp';
    this.settings = loadSettings();
    this.disposed = false;
    this.ready = false;
    this.debugVisible = false;
    this.lastDamageType = 'generic';
    this.fuses = [];
    this.fishing = null;
    this.bowCharge = 0;
    this.swingCd = 0;
    this.mineSoundT = 0;
    this.mining = { key: null, progress: 0 };
    this.nearHeat = false;
    this.heatScanT = 0;
    this.autosaveT = 45;
    this.wasInWater = false;
    this.fpsFrames = 0; this.fpsTime = 0; this.fps = 0;
    this.input = { fwd: false, back: false, left: false, right: false, jump: false, sneak: false, sprint: false };
    this.mouse = { lmb: false, rmb: false };
  }

  async start() {
    document.getElementById('menu').classList.add('hidden');
    const loading = document.getElementById('loading');
    loading.classList.remove('hidden');
    loading.textContent = 'Connecting…';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, window.innerWidth / window.innerHeight, 0.08, 1000);

    this.atlasCanvas = buildAtlas();
    const atlasTex = new THREE.CanvasTexture(this.atlasCanvas);
    atlasTex.magFilter = THREE.NearestFilter;
    atlasTex.minFilter = THREE.NearestFilter;
    atlasTex.generateMipmaps = false;
    atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.assets = { atlasTex, atlasCanvas: this.atlasCanvas };

    // ---- multiplayer handshake decides the seed
    let seed = this.config.seed;
    let serverMods = null;
    if (this.isMultiplayer) {
      this.net = new Net(this.scene);
      const init = await this.net.connect(this.config.url, this.config.playerName);
      seed = init.seed;
      serverMods = init.mods;
      this.serverTime = init.time;
    }

    loading.textContent = 'Generating world…';
    this.audio = new AudioSys();
    this.world = new World(this.scene, atlasTex, seed);
    this.world.renderDistance = this.settings.renderDistance;
    this.sky = new Sky(this.scene, this.settings.renderDistance);
    this.player = new Player(this.world);
    this.entities = new Entities(this.scene, this.world, this.player, this.audio, this.assets);
    this.ui = new UI(this);

    // ---- restore or fresh spawn
    if (this.config.saved) {
      this.world.deserialize(this.config.saved.world);
      this.player.deserialize(this.config.saved.player);
      this.sky.time = this.config.saved.time ?? 0.3;
    } else {
      const spawn = this.world.gen.findSpawn();
      this.player.pos.set(spawn.x, spawn.y, spawn.z);
      if (!this.isMultiplayer) this.player.giveStarterItems();
      else this.player.giveStarterItems();
    }
    if (serverMods) {
      for (const [x, y, z, id] of serverMods) this.world.setBlock(x, y, z, id, { silent: true, noPhysics: true });
    }
    if (this.isMultiplayer && this.serverTime !== undefined) this.sky.time = this.serverTime;

    // ---- hooks
    this.player.onDamage = (amount, type) => {
      this.lastDamageType = type;
      this.ui.flashDamage();
      if (type !== 'starve') this.audio.play('playerHurt', null);
    };
    this.player.onDeath = () => this.ui.showDeath(deathMessage(this.lastDamageType));
    this.world.onBlockBroken = (x, y, z, id) => this.spawnBlockDrops(x, y, z, id);
    if (this.net) {
      this.world.onBlockChanged = (x, y, z, id) => this.net.sendBlock(x, y, z, id);
      this.net.onBlock = (x, y, z, id) => this.world.setBlock(x, y, z, id, { silent: true });
      this.net.onChat = (text) => this.ui.addChat(text);
      this.net.onTime = (t) => { this.sky.time = t; };
      this.net.onDisconnect = () => { this.ui.toast('Disconnected from server'); setTimeout(() => this.quitToMenu(), 1500); };
    }
    this.sky.onLightning = () => this.audio.play('thunder', null, { delay: 0.4 + Math.random() * 2 });

    // ---- block target highlight box
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55 }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    // ---- first-person hand: arm + held block/tool, attached to the camera
    this.scene.add(this.camera);
    this.hand = new THREE.Group();
    this.hand.position.set(0.42, -0.42, -0.72);
    this.camera.add(this.hand);
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.13, 0.46),
      new THREE.MeshLambertMaterial({ color: 0xd8a37a }));
    arm.position.set(0.07, -0.14, 0.18);
    arm.rotation.set(0.45, -0.25, 0.1);
    this.hand.add(arm);
    this.handItem = null;
    this.handSig = '__none';
    this.swingT = 0;
    this.swingPulse = 0;
    this.handBob = 0;

    // ---- post-processing (bloom)
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.6, 0.82);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.#bindInput();
    loading.textContent = 'Loading chunks…';
    this.lastT = performance.now();
    this.running = true;
    window.vf = this; // debug/test handle
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  onResize() {
    if (!this.camera) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    if (this.composer) this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  applySettings() {
    saveSettings(this.settings);
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();
    this.world.renderDistance = this.settings.renderDistance;
    this.sky.renderDistance = this.settings.renderDistance;
    this.audio.setVolume(this.settings.volume);
  }

  requestPointerLock() {
    if (this.disposed || this.ui.isOverlayOpen()) return;
    canvas.requestPointerLock?.();
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------
  #bindInput() {
    const onKeyDown = (e) => {
      if (this.ui.overlay === 'chat') return;
      switch (e.code) {
        case 'KeyW': this.input.fwd = true; break;
        case 'KeyS': this.input.back = true; break;
        case 'KeyA': this.input.left = true; break;
        case 'KeyD': this.input.right = true; break;
        case 'Space': this.input.jump = true; e.preventDefault(); break;
        case 'ShiftLeft': case 'ShiftRight': this.input.sneak = true; break;
        case 'ControlLeft': case 'ControlRight': this.input.sprint = true; e.preventDefault(); break;
        case 'KeyE':
          if (this.ui.overlay === 'inventory') this.ui.closeOverlay();
          else if (!this.ui.isOverlayOpen()) this.ui.openInventory();
          break;
        case 'Escape':
          if (this.ui.isOverlayOpen() && this.ui.overlay !== 'dead') this.ui.closeOverlay();
          break;
        case 'KeyT':
          if (!this.ui.isOverlayOpen()) { this.ui.openChat(); e.preventDefault(); }
          break;
        case 'KeyQ': this.dropHeld(); break;
        case 'F3': this.debugVisible = !this.debugVisible; e.preventDefault(); break;
        default:
          if (e.code.startsWith('Digit')) {
            const n = parseInt(e.code.slice(5), 10);
            if (n >= 1 && n <= 9) this.player.selected = n - 1;
          }
      }
    };
    const onKeyUp = (e) => {
      switch (e.code) {
        case 'KeyW': this.input.fwd = false; break;
        case 'KeyS': this.input.back = false; break;
        case 'KeyA': this.input.left = false; break;
        case 'KeyD': this.input.right = false; break;
        case 'Space': this.input.jump = false; break;
        case 'ShiftLeft': case 'ShiftRight': this.input.sneak = false; break;
        case 'ControlLeft': case 'ControlRight': this.input.sprint = false; break;
      }
    };
    const onMouseMove = (e) => {
      if (document.pointerLockElement !== canvas) return;
      const s = this.settings.sensitivity * 0.0021;
      this.player.yaw -= e.movementX * s;
      this.player.pitch = Math.max(-1.55, Math.min(1.55, this.player.pitch - e.movementY * s));
    };
    const onMouseDown = (e) => {
      this.audio.init(); this.audio.resume();
      if (this.ui.isOverlayOpen()) return;
      if (document.pointerLockElement !== canvas) { this.requestPointerLock(); return; }
      if (e.button === 0) { this.mouse.lmb = true; this.swingCd = 0; }
      if (e.button === 2) { this.mouse.rmb = true; this.onRightClick(); }
    };
    const onMouseUp = (e) => {
      if (e.button === 0) { this.mouse.lmb = false; this.mining.key = null; this.mining.progress = 0; }
      if (e.button === 2) { this.mouse.rmb = false; this.releaseBow(); }
    };
    const onWheel = (e) => {
      if (this.ui.isOverlayOpen()) return;
      this.player.selected = (this.player.selected + (e.deltaY > 0 ? 1 : 8)) % 9;
    };
    const onLockChange = () => {
      if (document.pointerLockElement !== canvas && this.running && !this.ui.isOverlayOpen() && this.ready) {
        this.ui.openPause();
      }
    };
    const onBeforeUnload = () => { if (!this.isMultiplayer && this.ready) this.saveWorld(); };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('wheel', onWheel);
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('beforeunload', onBeforeUnload);
    this.unbind = () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onLockChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }

  // --------------------------------------------------------------------------
  // Interaction: mining, placing, using items
  // --------------------------------------------------------------------------

  targetBlock() {
    return this.world.raycast(this.player.eyePos(), this.player.lookDir(), 5.5);
  }

  updateMining(dt) {
    if (!this.mouse.lmb || this.ui.isOverlayOpen() || this.player.dead) {
      this.mining.key = null; this.mining.progress = 0;
      return;
    }
    this.swingCd -= dt;
    // attack mobs first
    const mob = this.swingCd <= 0
      ? this.entities.attackFrom(
          this.player.eyePos(), this.player.lookDir(), 3.4,
          this.player.attackDamage(),
          this.player.lookDir().setY(0).normalize(),
          !this.player.onGround && this.player.vel.y < -1)
      : null;
    if (mob) {
      this.swingCd = 0.42;
      this.player.damageTool();
      this.mining.key = null; this.mining.progress = 0;
      return;
    }
    const hit = this.targetBlock();
    if (!hit) { this.mining.key = null; this.mining.progress = 0; return; }
    const key = `${hit.x},${hit.y},${hit.z}`;
    if (key !== this.mining.key) { this.mining.key = key; this.mining.progress = 0; }
    const time = this.player.breakTime(hit.id);
    if (time === Infinity) { this.mining.progress = 0; return; }
    this.mining.progress += dt / time;
    this.mineSoundT -= dt;
    if (this.mineSoundT <= 0) {
      this.mineSoundT = 0.22;
      this.audio.step(BLOCKS[hit.id].sound, { x: hit.x + 0.5, y: hit.y + 0.5, z: hit.z + 0.5 }, 0.18);
    }
    if (this.mining.progress >= 1) {
      this.breakBlock(hit.x, hit.y, hit.z, hit.id);
      this.mining.key = null; this.mining.progress = 0;
    }
  }

  breakBlock(x, y, z, id) {
    this.world.setBlock(x, y, z, B.AIR);
    this.spawnBlockDrops(x, y, z, id);
    if (BLOCKS[id].tool && this.player.heldTool() && this.player.heldTool().type === BLOCKS[id].tool) {
      if (this.player.damageTool()) this.ui.toast('Your tool broke!');
    }
    this.audio.play('break', { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
  }

  spawnBlockDrops(x, y, z, id) {
    const def = BLOCKS[id];
    const cx = x + 0.5, cy = y + 0.4, cz = z + 0.5;
    if (id === B.LEAVES) {
      if (Math.random() < 0.10) this.entities.spawnDrop(cx, cy, cz, I.APPLE, 1);
      else if (Math.random() < 0.3) this.entities.spawnDrop(cx, cy, cz, B.LEAVES, 1);
      return;
    }
    if (id === B.WHEAT_2) {
      this.entities.spawnDrop(cx, cy, cz, I.WHEAT, 1);
      this.entities.spawnDrop(cx, cy, cz, I.SEEDS, 1 + Math.floor(Math.random() * 2));
      return;
    }
    const dropId = def.drop !== undefined ? def.drop : id;
    if (dropId === B.AIR) return;
    this.entities.spawnDrop(cx, cy, cz, dropId, def.dropCount || 1);
  }

  onRightClick() {
    if (this.player.dead || this.ui.isOverlayOpen()) return;
    this.swingPulse = 1;
    const p = this.player;
    const held = p.heldItem();
    const def = held ? ITEMS[held.id] : null;
    const hit = this.targetBlock();

    // 1) interact with blocks (unless sneaking)
    if (hit && !this.input.sneak) {
      const bdef = BLOCKS[hit.id];
      if (bdef.interact) { this.interactBlock(hit); return; }
    }
    // 2) use held item
    if (def) {
      if (def.food) {
        const eaten = p.consumeSelected();
        if (eaten) { this.audio.play(def.food.thirst && !def.food.hunger ? 'drink' : 'eat'); return; }
      }
      if (held.id === I.FLASK) {
        const w = this.world.raycast(p.eyePos(), p.lookDir(), 6, true);
        if (w && w.id === B.WATER) {
          held.count--; if (held.count <= 0) p.inventory[p.selected] = null;
          const left = p.addItem(I.WATER_FLASK, 1);
          if (left) this.dropAtPlayer(I.WATER_FLASK, left);
          this.audio.play('splash', null);
          return;
        }
      }
      if (held.id === I.BOW) return; // charging handled per-frame
      if (held.id === I.FISHING_ROD) { this.useFishingRod(); return; }
      if (held.id === I.BOSS_TOTEM) { this.useBossTotem(held); return; }
      if (def.tool && def.tool.type === 'hoe' && hit) {
        const ground = this.world.getBlock(hit.x, hit.y, hit.z);
        if ((ground === B.GRASS || ground === B.DIRT) && this.world.getBlock(hit.x, hit.y + 1, hit.z) === B.AIR) {
          this.world.setBlock(hit.x, hit.y, hit.z, B.FARMLAND);
          this.audio.step('grass', { x: hit.x, y: hit.y, z: hit.z });
          this.player.damageTool();
          return;
        }
      }
      if (def.plant && hit && hit.id === B.FARMLAND && hit.face[1] === 1) {
        this.world.setBlock(hit.x, hit.y + 1, hit.z, def.plant);
        held.count--; if (held.count <= 0) p.inventory[p.selected] = null;
        this.audio.step('grass', { x: hit.x, y: hit.y, z: hit.z });
        return;
      }
      if (def.place !== undefined && hit) { this.placeBlock(hit, held, def.place); return; }
    }
  }

  interactBlock(hit) {
    const key = `${hit.x},${hit.y},${hit.z}`;
    const pos = { x: hit.x + 0.5, y: hit.y + 0.5, z: hit.z + 0.5 };
    switch (hit.id) {
      case B.CRAFTING_TABLE: this.ui.openInventory('table'); break;
      case B.FURNACE: this.ui.openInventory('furnace', key); break;
      case B.CHEST: this.ui.openInventory('chest', key); break;
      case B.DOOR: this.world.setBlock(hit.x, hit.y, hit.z, B.DOOR_OPEN); this.audio.play('door', pos); break;
      case B.DOOR_OPEN: this.world.setBlock(hit.x, hit.y, hit.z, B.DOOR); this.audio.play('door', pos); break;
      case B.BED: this.sleep(hit); break;
      case B.TNT:
        this.world.setBlock(hit.x, hit.y, hit.z, B.AIR, { noPhysics: true });
        this.fuses.push({ x: hit.x, y: hit.y, z: hit.z, t: 2 });
        this.audio.play('fuse', pos);
        break;
    }
  }

  sleep(hit) {
    const t = this.sky.time;
    const isNight = t > 0.76 || t < 0.22;
    if (!isNight) { this.ui.toast('You can only sleep at night'); return; }
    if (this.isMultiplayer) { this.ui.toast('You set your spawn point'); }
    else {
      this.sky.time = 0.26;
      this.ui.toast('You slept until morning');
      this.player.stamina = 100;
    }
    this.player.spawnPoint = { x: hit.x + 0.5, y: hit.y + 1.2, z: hit.z + 0.5 };
    this.audio.play('sleep');
  }

  placeBlock(hit, held, blockId) {
    const x = hit.x + hit.face[0], y = hit.y + hit.face[1], z = hit.z + hit.face[2];
    const cur = this.world.getBlock(x, y, z);
    if (cur !== B.AIR && cur !== B.WATER && cur !== B.TALL_GRASS) return;
    // don't place inside the player
    const p = this.player;
    if (x + 1 > p.pos.x - p.hw && x < p.pos.x + p.hw &&
        y + 1 > p.pos.y && y < p.pos.y + p.h &&
        z + 1 > p.pos.z - p.hw && z < p.pos.z + p.hw && BLOCKS[blockId].solid) return;
    // crops/torches need support below (torch can also hang on walls — keep simple)
    if (BLOCKS[blockId].cross && !BLOCKS[this.world.getBlock(x, y - 1, z)].solid) return;
    this.world.setBlock(x, y, z, blockId);
    held.count--;
    if (held.count <= 0) p.inventory[p.selected] = null;
    this.audio.play('place', { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
  }

  dropHeld() {
    const p = this.player;
    const held = p.heldItem();
    if (!held || this.ui.isOverlayOpen()) return;
    const dir = p.lookDir();
    const pos = p.eyePos().addScaledVector(dir, 0.6);
    this.dropAtPlayer(held.id, 1, dir);
    held.count--;
    if (held.count <= 0) p.inventory[p.selected] = null;
  }

  dropAtPlayer(id, count, dir = null) {
    const p = this.player;
    const d = dir || p.lookDir();
    const pos = p.eyePos().clone().addScaledVector(d, 0.6);
    this.entities.spawnDrop(pos.x, pos.y, pos.z, id, count, false);
    const drop = this.entities.drops[this.entities.drops.length - 1];
    drop.vel.set(d.x * 5, 2.5, d.z * 5);
    drop.age = -0.8; // pickup delay
  }

  // --- bow ---------------------------------------------------------------------
  updateBow(dt) {
    const held = this.player.heldItem();
    const isBow = held && held.id === I.BOW;
    if (this.mouse.rmb && isBow && this.player.countItem(I.ARROW) > 0 && !this.ui.isOverlayOpen()) {
      this.bowCharge = Math.min(1, this.bowCharge + dt * 1.1);
      this.camera.fov = this.settings.fov - this.bowCharge * 12;
      this.camera.updateProjectionMatrix();
    } else if (!this.mouse.rmb && this.bowCharge > 0 && !isBow) {
      this.bowCharge = 0;
    }
  }

  releaseBow() {
    if (this.bowCharge > 0.12) {
      const p = this.player;
      if (p.countItem(I.ARROW) > 0) {
        p.removeItem(I.ARROW, 1);
        const dir = p.lookDir();
        this.entities.shootArrow(p.eyePos().addScaledVector(dir, 0.4), dir, 14 + 30 * this.bowCharge, 5 + 13 * this.bowCharge, true);
        p.damageTool();
      }
    }
    this.bowCharge = 0;
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();
  }

  // --- fishing -------------------------------------------------------------------
  useFishingRod() {
    if (this.fishing) {
      // reel in
      if (this.fishing.window > 0) {
        const roll = Math.random();
        if (roll < 0.75) { this.dropCatch(I.RAW_FISH, 1); }
        else if (roll < 0.85) this.dropCatch(I.SEEDS, 2);
        else this.dropCatch(I.BONE, 1);
        this.audio.play('splash', this.fishing.pos);
        this.player.damageTool();
      }
      this.scene.remove(this.fishing.bobber);
      this.fishing = null;
      return;
    }
    const w = this.world.raycast(this.player.eyePos(), this.player.lookDir(), 14, true);
    if (!w || w.id !== B.WATER) { this.ui.toast('Aim at water to fish'); return; }
    const bobber = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), new THREE.MeshLambertMaterial({ color: 0xe84a5f }));
    const pos = { x: w.x + 0.5, y: w.y + 0.95, z: w.z + 0.5 };
    bobber.position.set(pos.x, pos.y, pos.z);
    this.scene.add(bobber);
    this.fishing = { bobber, pos, biteT: 3 + Math.random() * 6, window: 0, baseY: pos.y };
    this.audio.play('splash', pos);
  }

  dropCatch(id, count) {
    const left = this.player.addItem(id, count);
    if (left) this.dropAtPlayer(id, left);
    this.ui.toast(`Caught ${itemName(id)}!`);
  }

  updateFishing(dt) {
    if (!this.fishing) return;
    const f = this.fishing;
    const held = this.player.heldItem();
    if (!held || held.id !== I.FISHING_ROD || this.player.pos.distanceTo(new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z)) > 18) {
      this.scene.remove(f.bobber); this.fishing = null; return;
    }
    if (f.window > 0) {
      f.window -= dt;
      f.bobber.position.y = f.baseY - 0.25;
      if (f.window <= 0) { f.biteT = 3 + Math.random() * 6; }
    } else {
      f.biteT -= dt;
      f.bobber.position.y = f.baseY + Math.sin(performance.now() * 0.003) * 0.05;
      if (f.biteT <= 0) { f.window = 1.4; this.audio.play('bite', f.pos); }
    }
  }

  // --- boss totem -------------------------------------------------------------------
  useBossTotem(held) {
    if (this.entities.boss) { this.ui.toast('The golem already walks…'); return; }
    const dir = this.player.lookDir();
    const x = Math.floor(this.player.pos.x + dir.x * 9);
    const z = Math.floor(this.player.pos.z + dir.z * 9);
    const y = this.world.surfaceY(x, z) + 1;
    this.entities.spawnBoss(x + 0.5, y, z + 0.5);
    held.count--;
    if (held.count <= 0) this.player.inventory[this.player.selected] = null;
    this.ui.toast('⚠ The Stone Golem awakens!');
  }

  // --- TNT fuses ----------------------------------------------------------------------
  updateFuses(dt) {
    for (let i = this.fuses.length - 1; i >= 0; i--) {
      const f = this.fuses[i];
      f.t -= dt;
      if (f.t > 0) continue;
      this.fuses.splice(i, 1);
      const destroyed = this.world.explode(f.x + 0.5, f.y + 0.5, f.z + 0.5, 4);
      // chain reaction
      for (const [x, y, z, id] of destroyed) {
        if (id === B.TNT) this.fuses.push({ x, y, z, t: 0.3 + Math.random() * 0.4 });
      }
      const d = this.player.pos.distanceTo(new THREE.Vector3(f.x, f.y, f.z));
      if (d < 9 && !this.player.dead) {
        const kd = this.player.pos.clone().sub(new THREE.Vector3(f.x, f.y, f.z)).setY(0).normalize();
        this.player.damage(Math.max(4, 60 - d * 7), 'explosion', kd);
      }
      this.audio.play('explosion', { x: f.x, y: f.y, z: f.z });
    }
  }

  // --------------------------------------------------------------------------
  // Save / quit / respawn / chat
  // --------------------------------------------------------------------------
  saveWorld() {
    if (this.isMultiplayer) return;
    const data = {
      seed: this.world.seed,
      world: this.world.serialize(),
      player: this.player.serialize(),
      time: this.sky.time,
      savedAt: Date.now(),
    };
    localStorage.setItem('voxelfable.world.' + this.config.worldName, JSON.stringify(data));
    const index = loadIndex();
    const entry = index.find((w) => w.name === this.config.worldName);
    if (entry) entry.savedAt = Date.now();
    else index.push({ name: this.config.worldName, seed: this.world.seed, savedAt: Date.now() });
    saveIndex(index);
  }

  respawn() {
    this.ui.overlay = null;
    this.player.respawn(this.world.gen.findSpawn());
    this.requestPointerLock();
  }

  sendChat(text) {
    if (this.net) this.net.sendChat(text);
    else this.ui.addChat('<You> ' + text);
  }

  quitToMenu() {
    this.running = false;
    this.disposed = true;
    this.unbind();
    if (this.net) this.net.disconnect();
    for (const w of this.world.workers) w.terminate();
    document.exitPointerLock?.();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material.dispose) o.material.dispose();
    });
    document.getElementById('ui').innerHTML = '';
    document.getElementById('menu').classList.remove('hidden');
    buildMenu();
    game = null;
  }

  // --------------------------------------------------------------------------
  // Main loop
  // --------------------------------------------------------------------------
  loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    let dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;

    this.fpsFrames++; this.fpsTime += dt;
    if (this.fpsTime >= 0.5) { this.fps = Math.round(this.fpsFrames / this.fpsTime); this.fpsFrames = 0; this.fpsTime = 0; }

    const paused = !this.isMultiplayer && (this.ui.overlay === 'pause' || this.ui.overlay === 'dead');
    const simDt = paused ? 0 : dt;
    const p = this.player;

    // world streaming always runs
    this.world.update(p.pos, simDt || 0.0001);

    // wait until spawn chunks exist before running physics
    if (!this.ready) {
      if (this.world.isChunkReady(p.pos.x, p.pos.z) &&
          this.world.isChunkReady(p.pos.x + 8, p.pos.z) && this.world.isChunkReady(p.pos.x - 8, p.pos.z)) {
        this.ready = true;
        document.getElementById('loading').classList.add('hidden');
        this.ui.toast(this.isMultiplayer ? 'Connected! T to chat' : 'Welcome to Voxelfable');
      } else {
        renderer.render(this.scene, this.camera);
        return;
      }
    }

    const biome = this.world.biomeAt(p.pos.x, p.pos.z);
    const skyInfo = this.sky.update(simDt, p.pos, biome, this.settings);
    const env = { ...skyInfo, biomeTemp: biome.temp, nearHeat: this.nearHeat, needsEnabled: this.settings.survivalNeeds };

    if (simDt > 0) {
      // heat sources scan (twice a second)
      this.heatScanT -= simDt;
      if (this.heatScanT <= 0) {
        this.heatScanT = 0.5;
        this.nearHeat = this.#scanHeat();
      }

      p.update(simDt, this.ui.isOverlayOpen() ? {} : this.input, env);
      this.entities.update(simDt, env);
      this.updateMining(simDt);
      this.updateBow(simDt);
      this.updateFishing(simDt);
      this.updateFuses(simDt);
      if (this.net) this.net.update(simDt, p);

      // footsteps + water splash
      if (p.stepDistance > 2.1) {
        p.stepDistance = 0;
        const ground = this.world.getBlock(p.pos.x, p.pos.y - 0.4, p.pos.z);
        if (ground !== B.AIR) this.audio.step(BLOCKS[ground].sound, null, 0.16);
      }
      if (p.inWater && !this.wasInWater) this.audio.play('splash', null);
      this.wasInWater = p.inWater;

      this.audio.setListener(p.eyePos(), p.yaw, p.headInWater);
      this.audio.updateAmbience(simDt, env, Math.hypot(this.sky.wind.x, this.sky.wind.y));

      this.autosaveT -= simDt;
      if (this.autosaveT <= 0 && !this.isMultiplayer) { this.autosaveT = 45; this.saveWorld(); }
    }

    // camera
    const eye = p.eyePos();
    this.camera.position.copy(eye);
    if (this.input.sneak && p.onGround) this.camera.position.y -= 0.18;
    this.camera.rotation.set(0, 0, 0);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = p.yaw;
    this.camera.rotation.x = p.pitch;
    this.updateHand(dt);

    // block highlight
    const hit = this.ui.isOverlayOpen() || p.dead ? null : this.targetBlock();
    this.highlight.visible = !!hit;
    if (hit) this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    this.ui.setMiningProgress(this.mining.key ? Math.min(1, this.mining.progress) : 0, !!hit);

    this.ui.update(dt, env, { visible: this.debugVisible, fps: this.fps });

    if (this.settings.bloom) this.composer.render();
    else renderer.render(this.scene, this.camera);
  }

  /** First-person hand: swap held item visual on change, swing/bob animation. */
  updateHand(dt) {
    const p = this.player;
    const held = p.heldItem();
    const sig = held ? String(held.id) : '';
    if (sig !== this.handSig) {
      this.handSig = sig;
      if (this.handItem) this.hand.remove(this.handItem);
      this.handItem = makeHandObject(held, this.assets);
      if (this.handItem) {
        if (this.handItem.geometry && this.handItem.geometry.type === 'PlaneGeometry') {
          // tools/items: flat icon angled like a held object
          this.handItem.position.set(-0.02, 0.12, -0.04);
          this.handItem.rotation.set(-0.15, -0.9, 0.25);
        } else {
          // blocks: mini cube
          this.handItem.position.set(-0.02, 0.1, -0.08);
          this.handItem.rotation.set(0.12, 0.78, 0);
        }
        this.hand.add(this.handItem);
      }
    }

    // walking bob + mining swing + use pulse
    const moving = (this.input.fwd || this.input.back || this.input.left || this.input.right) && p.onGround && !this.ui.isOverlayOpen();
    if (moving) this.handBob += dt * (p.sprinting ? 11 : 7.5);
    let swing = 0;
    if (this.mouse.lmb && !this.ui.isOverlayOpen() && !p.dead) {
      this.swingT += dt * 9;
      swing = Math.abs(Math.sin(this.swingT));
    } else this.swingT = 0;
    this.swingPulse = Math.max(0, this.swingPulse - dt * 4.5);
    swing = Math.max(swing, this.swingPulse);
    const charge = this.bowCharge;
    this.hand.position.set(
      0.42 + Math.cos(this.handBob) * 0.018 - charge * 0.18,
      -0.42 + Math.abs(Math.sin(this.handBob)) * 0.022 - swing * 0.1 + charge * 0.06,
      -0.72 - swing * 0.14 + charge * 0.1);
    this.hand.rotation.set(-swing * 0.85, swing * 0.3, 0);
    this.hand.visible = !p.dead;
  }

  #scanHeat() {
    const p = this.player.pos;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -1; dy <= 2; dy++) {
        for (let dz = -3; dz <= 3; dz++) {
          const id = this.world.getBlock(p.x + dx, p.y + dy, p.z + dz);
          if (id === B.TORCH || id === B.FURNACE || id === B.CRYSTAL_BLOCK) return true;
        }
      }
    }
    return false;
  }
}

function deathMessage(type) {
  return {
    fall: 'You fell from a great height.',
    mob: 'You were slain.',
    arrow: 'You were shot.',
    explosion: 'You were blown up.',
    starve: 'You wasted away.',
    drown: 'You drowned.',
    freeze: 'You froze to death.',
    heat: 'You succumbed to the heat.',
    cactus: 'You were pricked to death.',
    void: 'You fell out of the world.',
  }[type] || 'You died.';
}

// ----------------------------------------------------------------------------
// Main menu
// ----------------------------------------------------------------------------
function buildMenu() {
  const menu = document.getElementById('menu');
  menu.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'menu-box';
  menu.appendChild(box);

  box.innerHTML = `
    <h1 class="title">VOXELFABLE</h1>
    <p class="subtitle">A voxel survival sandbox — explore, mine, craft, survive.</p>
    <div class="menu-section">
      <h3>Singleplayer worlds</h3>
      <div id="world-list"></div>
      <div class="menu-row">
        <input id="new-name" placeholder="World name" maxlength="24" value="New World">
        <input id="new-seed" placeholder="Seed (optional)" maxlength="12">
        <button class="btn" id="btn-new">Create World</button>
      </div>
    </div>
    <div class="menu-section">
      <h3>Multiplayer</h3>
      <div class="menu-row">
        <input id="mp-name" placeholder="Player name" maxlength="16" value="Steve">
        <input id="mp-url" placeholder="ws://localhost:8081" value="ws://localhost:8081">
        <button class="btn" id="btn-join">Join Server</button>
      </div>
      <p class="hint">Run the server with: <code>npm install && node server.js</code></p>
    </div>
    <p class="hint">WASD move · Mouse look · LMB mine · RMB place/use · E inventory · Esc pause · F3 debug</p>
  `;

  const list = box.querySelector('#world-list');
  const index = loadIndex();
  if (!index.length) {
    const e = document.createElement('p');
    e.className = 'hint'; e.textContent = 'No worlds yet — create one below!';
    list.appendChild(e);
  }
  for (const w of index) {
    const row = document.createElement('div');
    row.className = 'world-row';
    const label = document.createElement('span');
    label.textContent = `${w.name}  ·  seed ${w.seed}  ·  ${new Date(w.savedAt).toLocaleDateString()}`;
    const play = document.createElement('button');
    play.className = 'btn small'; play.textContent = 'Play';
    play.onclick = () => {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem('voxelfable.world.' + w.name)); } catch {}
      launch({ mode: 'sp', worldName: w.name, seed: saved ? saved.seed : w.seed, saved });
    };
    const del = document.createElement('button');
    del.className = 'btn small danger'; del.textContent = '✕';
    del.onclick = () => {
      if (!confirm(`Delete world "${w.name}"?`)) return;
      localStorage.removeItem('voxelfable.world.' + w.name);
      saveIndex(loadIndex().filter((x) => x.name !== w.name));
      buildMenu();
    };
    row.append(label, play, del);
    list.appendChild(row);
  }

  box.querySelector('#btn-new').onclick = () => {
    let name = box.querySelector('#new-name').value.trim() || 'New World';
    const existing = loadIndex();
    let unique = name, n = 2;
    while (existing.some((w) => w.name === unique)) unique = `${name} ${n++}`;
    const seedStr = box.querySelector('#new-seed').value.trim();
    const seed = seedStr ? (parseInt(seedStr, 10) || hashStr(seedStr)) : Math.floor(Math.random() * 2 ** 31);
    launch({ mode: 'sp', worldName: unique, seed, saved: null });
  };
  box.querySelector('#btn-join').onclick = () => {
    const url = box.querySelector('#mp-url').value.trim();
    const playerName = box.querySelector('#mp-name').value.trim() || 'Player';
    launch({ mode: 'mp', url, playerName });
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

async function launch(config) {
  try {
    game = new Game(config);
    await game.start();
  } catch (e) {
    console.error(e);
    document.getElementById('loading').classList.add('hidden');
    document.getElementById('menu').classList.remove('hidden');
    alert('Could not start game: ' + e.message);
    game = null;
  }
}

buildMenu();
