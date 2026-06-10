// ============================================================================
// Voxelfable — ui.js
// All in-game DOM UI: HUD (hotbar, survival bars, crosshair w/ mining
// progress, boss bar, status effects, minimap, debug overlay), inventory /
// crafting / furnace / chest screens with a cursor-stack drag model,
// pause + settings menu, chat, death screen, toasts.
// ============================================================================

import { B, BLOCKS, ITEMS, RECIPES, itemName } from './constants.js';
import { itemIcon } from './textures.js';

const MAP_COLORS = {
  [B.GRASS]: '#5fa838', [B.DIRT]: '#8a6440', [B.STONE]: '#8c8c8c', [B.SAND]: '#e0d29a',
  [B.WATER]: '#2a5abe', [B.LOG]: '#6b4f2e', [B.LEAVES]: '#3d7a25', [B.SNOWY_GRASS]: '#eef4f8',
  [B.SNOW_BLOCK]: '#eef4f8', [B.ICE]: '#a0c8f5', [B.MUD]: '#54452f', [B.CACTUS]: '#3e8c2f',
  [B.SANDSTONE]: '#d8c585', [B.GRAVEL]: '#9a9186', [B.COBBLE]: '#7d7d7d', [B.PLANKS]: '#b08d55',
  [B.TALL_GRASS]: '#56a334', [B.FLOWER]: '#e84a5f', [B.BEDROCK]: '#444444',
};

function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (parent) parent.appendChild(e);
  if (text !== undefined) e.textContent = text;
  return e;
}

export class UI {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('ui');
    this.root.innerHTML = '';
    this.cursor = null;          // held stack {id, count, dur?}
    this.overlay = null;         // 'inventory' | 'pause' | 'chat' | 'dead'
    this.station = null;         // null | 'table' | 'furnace' | 'chest'
    this.stationKey = null;
    this.invDirty = true;
    this.toastTimer = 0;
    this.fps = 0;

    this.#buildHUD();
    this.#buildOverlays();
    this.minimapTimer = 0;
  }

  // ==========================================================================
  // HUD
  // ==========================================================================

  #buildHUD() {
    const hud = el('div', 'hud', this.root);
    this.hud = hud;

    // crosshair with mining progress ring
    this.crossCanvas = el('canvas', 'crosshair', hud);
    this.crossCanvas.width = this.crossCanvas.height = 44;

    // vignette flash
    this.vignette = el('div', 'vignette', hud);

    // hotbar
    this.hotbarEl = el('div', 'hotbar', hud);
    this.hotbarSlots = [];
    for (let i = 0; i < 9; i++) this.hotbarSlots.push(el('div', 'slot', this.hotbarEl));

    // survival bars
    const bars = el('div', 'bars', hud);
    this.bars = {};
    this.barRows = {};
    for (const [key, cls, label] of [['hp', 'hp', '❤'], ['hunger', 'hunger', '🍗'], ['thirst', 'thirst', '💧'], ['stamina', 'stamina', '⚡']]) {
      const row = el('div', 'bar-row', bars);
      this.barRows[key] = row;
      el('span', 'bar-label', row, label);
      const track = el('div', 'bar-track', row);
      this.bars[key] = el('div', 'bar-fill ' + cls, track);
    }
    this.oxygenRow = el('div', 'bar-row', bars);
    el('span', 'bar-label', this.oxygenRow, '🫧');
    this.bars.oxygen = el('div', 'bar-fill oxygen', el('div', 'bar-track', this.oxygenRow));
    // temperature gauge
    const tRow = el('div', 'bar-row', bars);
    el('span', 'bar-label', tRow, '🌡');
    this.tempTrack = el('div', 'bar-track temp-track', tRow);
    this.tempMark = el('div', 'temp-mark', this.tempTrack);

    this.effectsEl = el('div', 'effects', hud);
    this.bossBar = el('div', 'boss-bar hidden', hud);
    el('div', 'boss-name', this.bossBar, 'Stone Golem');
    this.bossFill = el('div', 'boss-fill', el('div', 'boss-track', this.bossBar));

    // minimap
    const mmWrap = el('div', 'minimap', hud);
    this.mmCanvas = el('canvas', '', mmWrap);
    this.mmCanvas.width = this.mmCanvas.height = 160;
    el('div', 'mm-north', mmWrap, 'N');

    // debug overlay
    this.debugEl = el('div', 'debug hidden', hud);

    // held item + tooltip line
    this.heldName = el('div', 'held-name', hud, '');
    this.toastEl = el('div', 'toast hidden', hud);
    this.chatLog = el('div', 'chat-log', hud);
  }

  flashDamage() { this.vignette.style.opacity = 0.55; }

  toast(text) {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = 2.4;
  }

  addChat(line) {
    const e = el('div', 'chat-line', this.chatLog, line);
    setTimeout(() => e.classList.add('fade'), 9000);
    while (this.chatLog.children.length > 8) this.chatLog.removeChild(this.chatLog.firstChild);
  }

  setMiningProgress(p, hasTarget) {
    const c = this.crossCanvas.getContext('2d');
    c.clearRect(0, 0, 44, 44);
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(22, 14); c.lineTo(22, 30); c.moveTo(14, 22); c.lineTo(30, 22); c.stroke();
    if (p > 0) {
      c.strokeStyle = '#ffd24a'; c.lineWidth = 3;
      c.beginPath(); c.arc(22, 22, 17, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); c.stroke();
    } else if (hasTarget) {
      c.strokeStyle = 'rgba(255,255,255,0.25)';
      c.beginPath(); c.arc(22, 22, 17, 0, 7); c.stroke();
    }
  }

  updateHUD(dt, env, debug) {
    const p = this.game.player;
    const needs = this.game.settings.survivalNeeds;
    this.barRows.hunger.style.display = needs ? '' : 'none';
    this.barRows.thirst.style.display = needs ? '' : 'none';
    this.bars.hp.style.width = p.hp + '%';
    this.bars.hunger.style.width = p.hunger + '%';
    this.bars.thirst.style.width = p.thirst + '%';
    this.bars.stamina.style.width = p.stamina + '%';
    this.oxygenRow.style.display = p.oxygen < 99 ? '' : 'none';
    this.bars.oxygen.style.width = p.oxygen + '%';
    this.tempMark.style.left = (p.temp * 100) + '%';
    this.tempTrack.classList.toggle('temp-danger', p.temp < 0.15 || p.temp > 0.9);

    this.vignette.style.opacity = Math.max(0, parseFloat(this.vignette.style.opacity || 0) - dt * 1.5);

    // effects
    let fx = '';
    for (const e of p.effects) fx += e.type === 'poison' ? `☠ Poison ${Math.ceil(e.t)}s  ` : '';
    if (p.temp < 0.15) fx += '🥶 Freezing  ';
    if (p.temp > 0.9) fx += '🥵 Overheating  ';
    if (p.hunger <= 0) fx += '🍗 Starving  ';
    if (p.thirst <= 0) fx += '💧 Dehydrated  ';
    this.effectsEl.textContent = fx;

    // boss bar
    const boss = this.game.entities.boss;
    this.bossBar.classList.toggle('hidden', !boss);
    if (boss) this.bossFill.style.width = Math.max(0, (boss.hp / boss.def.hp) * 100) + '%';

    // hotbar
    const inv = p.inventory;
    for (let i = 0; i < 9; i++) {
      this.#renderSlotEl(this.hotbarSlots[i], inv[i]);
      this.hotbarSlots[i].classList.toggle('selected', i === p.selected);
    }
    const held = inv[p.selected];
    this.heldName.textContent = held ? itemName(held.id) + (held.count > 1 ? ' ×' + held.count : '') : '';

    // toast
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.add('hidden');
    }

    // minimap (throttled)
    this.minimapTimer -= dt;
    if (this.minimapTimer <= 0) { this.minimapTimer = 0.4; this.#drawMinimap(); }

    // debug overlay
    if (debug.visible) {
      this.debugEl.classList.remove('hidden');
      const b = this.game.world.biomeAt(p.pos.x, p.pos.z);
      this.debugEl.textContent =
        `FPS ${debug.fps} | XYZ ${p.pos.x.toFixed(1)} ${p.pos.y.toFixed(1)} ${p.pos.z.toFixed(1)}\n` +
        `Biome ${b.name} | Time ${(this.game.sky.time * 24).toFixed(1)}h | Weather ${this.game.sky.weather}\n` +
        `Chunks ${this.game.world.stats.builtChunks} | Tris ${(this.game.world.stats.triangles / 1000).toFixed(0)}k | ` +
        `Mobs ${this.game.entities.mobs.length} | Drops ${this.game.entities.drops.length}`;
    } else this.debugEl.classList.add('hidden');
  }

  #renderSlotEl(slotEl, stack) {
    const key = stack ? `${stack.id}:${stack.count}:${stack.dur ?? ''}` : '';
    if (slotEl.dataset.key === key) return;
    slotEl.dataset.key = key;
    slotEl.innerHTML = '';
    slotEl.title = '';
    if (!stack) return;
    const img = el('div', 'slot-icon', slotEl);
    img.style.backgroundImage = `url(${itemIcon(stack.id, this.game.atlasCanvas)})`;
    if (stack.count > 1) el('span', 'slot-count', slotEl, stack.count);
    const def = ITEMS[stack.id];
    slotEl.title = itemName(stack.id);
    if (def && def.tool && stack.dur !== undefined) {
      const frac = stack.dur / def.tool.durability;
      const bar = el('div', 'dur-bar', slotEl);
      bar.style.width = (frac * 80) + '%';
      bar.style.background = frac > 0.5 ? '#5fd838' : frac > 0.2 ? '#ffd24a' : '#e84a4a';
    }
  }

  #drawMinimap() {
    const c = this.mmCanvas.getContext('2d');
    const p = this.game.player.pos;
    const world = this.game.world;
    const size = 160, half = size / 2;
    c.fillStyle = '#111';
    c.fillRect(0, 0, size, size);
    const img = c.getImageData(0, 0, size, size);
    const d = img.data;
    const px0 = Math.floor(p.x) - half, pz0 = Math.floor(p.z) - half;
    // only touch the chunks that intersect the minimap window
    const c0x = Math.floor(px0 / 16), c1x = Math.floor((px0 + size - 1) / 16);
    const c0z = Math.floor(pz0 / 16), c1z = Math.floor((pz0 + size - 1) / 16);
    for (let mcx = c0x; mcx <= c1x; mcx++) {
    for (let mcz = c0z; mcz <= c1z; mcz++) {
      const ch = world.chunks.get(mcx + ',' + mcz);
      if (!ch || !ch.tops) continue;
      for (let lx = 0; lx < 16; lx++) {
        const wx = ch.cx * 16 + lx, mx = wx - px0;
        if (mx < 0 || mx >= size) continue;
        for (let lz = 0; lz < 16; lz++) {
          const wz = ch.cz * 16 + lz, mz = wz - pz0;
          if (mz < 0 || mz >= size) continue;
          const id = ch.tops[lx * 16 + lz];
          const hcol = MAP_COLORS[id] || '#999999';
          const n = parseInt(hcol.slice(1), 16);
          const shade = 0.6 + (ch.heights[lx * 16 + lz] / 128) * 0.55;
          const o = (mz * size + mx) * 4;
          d[o] = ((n >> 16) & 255) * shade;
          d[o + 1] = ((n >> 8) & 255) * shade;
          d[o + 2] = (n & 255) * shade;
          d[o + 3] = 255;
        }
      }
    }
    }
    c.putImageData(img, 0, 0);
    // player arrow
    c.save();
    c.translate(half, half);
    c.rotate(-this.game.player.yaw);
    c.fillStyle = '#fff';
    c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 5); c.lineTo(-4, 5); c.closePath(); c.fill();
    c.restore();
  }

  // ==========================================================================
  // Overlays: inventory / crafting / furnace / chest / pause / death / chat
  // ==========================================================================

  #buildOverlays() {
    this.dim = el('div', 'dim hidden', this.root);
    this.panel = el('div', 'panel hidden', this.root);

    // cursor stack visual
    this.cursorEl = el('div', 'cursor-stack hidden', this.root);
    document.addEventListener('mousemove', (e) => {
      this.cursorEl.style.left = e.clientX + 8 + 'px';
      this.cursorEl.style.top = e.clientY + 8 + 'px';
    });

    // chat input
    this.chatInput = el('input', 'chat-input hidden', this.root);
    this.chatInput.maxLength = 120;
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = this.chatInput.value.trim();
        if (text) this.game.sendChat(text);
        this.closeChat();
      } else if (e.key === 'Escape') this.closeChat();
    });

    // death screen
    this.deathEl = el('div', 'death hidden', this.root);
    el('h1', '', this.deathEl, 'You died');
    this.deathCause = el('p', '', this.deathEl, '');
    const respawnBtn = el('button', 'btn', this.deathEl, 'Respawn');
    respawnBtn.onclick = () => { this.deathEl.classList.add('hidden'); this.game.respawn(); };
  }

  isOverlayOpen() { return this.overlay !== null; }

  showDeath(cause) {
    this.overlay = 'dead';
    this.deathCause.textContent = cause;
    this.deathEl.classList.remove('hidden');
    document.exitPointerLock();
  }

  openChat() {
    this.overlay = 'chat';
    this.chatInput.classList.remove('hidden');
    this.chatInput.value = '';
    setTimeout(() => this.chatInput.focus(), 0);
    document.exitPointerLock();
  }

  closeChat() {
    this.chatInput.classList.add('hidden');
    this.overlay = null;
    this.game.requestPointerLock();
  }

  openInventory(station = null, stationKey = null) {
    this.overlay = 'inventory';
    this.station = station;
    this.stationKey = stationKey;
    this.invDirty = true;
    this.dim.classList.remove('hidden');
    this.panel.classList.remove('hidden');
    document.exitPointerLock();
    this.#renderPanel();
  }

  openPause() {
    this.overlay = 'pause';
    this.dim.classList.remove('hidden');
    this.panel.classList.remove('hidden');
    document.exitPointerLock();
    this.#renderPause();
  }

  closeOverlay() {
    if (this.overlay === 'chat') return this.closeChat();
    // drop cursor stack back into inventory
    if (this.cursor) {
      const left = this.game.player.addItem(this.cursor.id, this.cursor.count);
      if (left > 0) this.game.dropAtPlayer(this.cursor.id, left);
      this.cursor = null;
      this.#renderCursor();
    }
    this.overlay = null;
    this.station = null;
    this.dim.classList.add('hidden');
    this.panel.classList.add('hidden');
    this.game.requestPointerLock();
  }

  update(dt, env, debug) {
    this.updateHUD(dt, env, debug);
    if (this.overlay === 'inventory' && this.invDirty) this.#renderPanel();
    // live furnace progress
    if (this.overlay === 'inventory' && this.station === 'furnace' && this.fProgress) {
      const f = this.game.world.getFurnace(this.stationKey);
      this.fProgress.style.width = (f.progress / 8 * 100) + '%';
      this.fBurn.style.height = (f.burnMax > 0 ? Math.max(0, f.burn / f.burnMax) * 100 : 0) + '%';
      if (this.fSlotsDirty(f)) this.invDirty = true;
    }
  }

  fSlotsDirty(f) {
    const sig = JSON.stringify([f.in, f.fuel, f.out]);
    if (sig !== this._fSig) { this._fSig = sig; return true; }
    return false;
  }

  // --- cursor-stack interaction ----------------------------------------------

  #renderCursor() {
    if (this.cursor) {
      this.cursorEl.classList.remove('hidden');
      this.cursorEl.style.backgroundImage = `url(${itemIcon(this.cursor.id, this.game.atlasCanvas)})`;
      this.cursorEl.dataset.count = this.cursor.count > 1 ? this.cursor.count : '';
    } else this.cursorEl.classList.add('hidden');
  }

  /** Generic click handler on a slot accessor {get, set, accepts?, takeOnly?}. */
  #slotClick(acc, e) {
    const cur = this.cursor;
    const s = acc.get();
    if (e.shiftKey && s && acc.quickMove) { acc.quickMove(); this.invDirty = true; return; }
    if (acc.takeOnly) {
      if (!s) return;
      if (!cur) { this.cursor = s; acc.set(null); }
      else if (cur.id === s.id) { cur.count += s.count; acc.set(null); }
      this.invDirty = true; this.#renderCursor(); return;
    }
    if (!cur && s) {
      if (e.button === 2) { // right-click: split half
        const half = Math.ceil(s.count / 2);
        this.cursor = { ...s, count: half };
        s.count -= half;
        acc.set(s.count > 0 ? s : null);
      } else { this.cursor = s; acc.set(null); }
    } else if (cur) {
      if (acc.accepts && !acc.accepts(cur)) return;
      if (!s) {
        if (e.button === 2) { // place one
          acc.set({ ...cur, count: 1 });
          cur.count--;
          if (cur.count <= 0) this.cursor = null;
        } else { acc.set(cur); this.cursor = null; }
      } else if (s.id === cur.id && s.dur === undefined && cur.dur === undefined) {
        const stack = ITEMS[s.id] ? ITEMS[s.id].stack : 64;
        const take = e.button === 2 ? 1 : cur.count;
        const moved = Math.min(take, stack - s.count);
        s.count += moved; cur.count -= moved;
        acc.set(s);
        if (cur.count <= 0) this.cursor = null;
      } else { // swap
        this.cursor = s; acc.set(cur);
      }
    }
    this.invDirty = true;
    this.#renderCursor();
  }

  #makeSlot(parent, acc) {
    const slotEl = el('div', 'slot big', parent);
    this.#renderSlotEl(slotEl, acc.get());
    slotEl.addEventListener('mousedown', (e) => { e.preventDefault(); this.#slotClick(acc, e); });
    slotEl.addEventListener('contextmenu', (e) => e.preventDefault());
    return slotEl;
  }

  // --- inventory panel ----------------------------------------------------------

  #renderPanel() {
    this.invDirty = false;
    this.panel.innerHTML = '';
    const p = this.game.player;
    const title = { table: 'Crafting Table', furnace: 'Furnace', chest: 'Chest' }[this.station] || 'Inventory';
    el('h2', '', this.panel, title);
    const cols = el('div', 'panel-cols', this.panel);
    const left = el('div', 'panel-left', cols);
    const right = el('div', 'panel-right', cols);

    // station area
    if (this.station === 'furnace') this.#renderFurnace(left);
    else if (this.station === 'chest') this.#renderChest(left);
    else this.#renderCrafting(left);

    // armor slot
    const armorRow = el('div', 'armor-row', right);
    el('span', 'label', armorRow, 'Armor');
    this.#makeSlot(armorRow, {
      get: () => p.armor,
      set: (v) => { p.armor = v; },
      accepts: (s) => ITEMS[s.id] && ITEMS[s.id].armor,
    });

    // main inventory grid (9..35) then hotbar (0..8)
    const grid = el('div', 'inv-grid', right);
    for (let i = 9; i < 36; i++) this.#invSlot(grid, i);
    el('div', 'inv-sep', right);
    const hot = el('div', 'inv-grid', right);
    for (let i = 0; i < 9; i++) this.#invSlot(hot, i);

    const hint = el('div', 'hint', right);
    hint.textContent = 'Click: move stack · Right-click: split/place one · Shift-click: quick move · E/Esc: close';
  }

  #invSlot(parent, i) {
    const p = this.game.player;
    this.#makeSlot(parent, {
      get: () => p.inventory[i],
      set: (v) => { p.inventory[i] = v; },
      quickMove: () => {
        const s = p.inventory[i];
        if (!s) return;
        if (this.station === 'chest') {
          const chest = this.game.world.getChest(this.stationKey);
          for (let j = 0; j < chest.length && s.count > 0; j++) {
            if (!chest[j]) { chest[j] = { ...s }; s.count = 0; }
            else if (chest[j].id === s.id && chest[j].dur === undefined) {
              const stack = ITEMS[s.id] ? ITEMS[s.id].stack : 64;
              const take = Math.min(s.count, stack - chest[j].count);
              chest[j].count += take; s.count -= take;
            }
          }
          if (s.count <= 0) p.inventory[i] = null;
        } else if (this.station === 'furnace') {
          const f = this.game.world.getFurnace(this.stationKey);
          const isFuel = ITEMS[s.id] && ITEMS[s.id].fuel;
          const target = isFuel ? 'fuel' : 'in';
          if (!f[target]) { f[target] = s; p.inventory[i] = null; }
          else if (f[target].id === s.id) { f[target].count += s.count; p.inventory[i] = null; }
        }
      },
    });
  }

  #renderFurnace(parent) {
    const f = this.game.world.getFurnace(this.stationKey);
    const wrap = el('div', 'furnace-ui', parent);
    const inCol = el('div', 'f-col', wrap);
    el('span', 'label', inCol, 'Smelt');
    this.#makeSlot(inCol, { get: () => f.in, set: (v) => { f.in = v; } });
    el('span', 'label', inCol, 'Fuel');
    const burnWrap = el('div', 'burn-wrap', inCol);
    this.fBurn = el('div', 'burn-fill', burnWrap);
    this.#makeSlot(inCol, { get: () => f.fuel, set: (v) => { f.fuel = v; }, accepts: (s) => ITEMS[s.id] && ITEMS[s.id].fuel });
    const mid = el('div', 'f-col', wrap);
    el('span', 'label', mid, '→');
    this.fProgress = el('div', 'prog-fill', el('div', 'prog-track', mid));
    const outCol = el('div', 'f-col', wrap);
    el('span', 'label', outCol, 'Output');
    this.#makeSlot(outCol, {
      get: () => f.out, set: (v) => { f.out = v; }, takeOnly: true,
      quickMove: () => { if (f.out) { const left = this.game.player.addItem(f.out.id, f.out.count); f.out = left > 0 ? { ...f.out, count: left } : null; } },
    });
    this._fSig = '';
  }

  #renderChest(parent) {
    const chest = this.game.world.getChest(this.stationKey);
    const grid = el('div', 'inv-grid', parent);
    for (let i = 0; i < 27; i++) {
      this.#makeSlot(grid, {
        get: () => chest[i],
        set: (v) => { chest[i] = v; },
        quickMove: () => {
          const s = chest[i];
          if (!s) return;
          const left = this.game.player.addItem(s.id, s.count);
          chest[i] = left > 0 ? { ...s, count: left } : null;
        },
      });
    }
  }

  #renderCrafting(parent) {
    const p = this.game.player;
    el('h3', '', parent, this.station === 'table' ? 'Recipes (table)' : 'Recipes');
    const list = el('div', 'recipe-list', parent);
    for (const r of RECIPES) {
      if (r.station === 'table' && this.station !== 'table') continue;
      const can = r.in.every(([id, n]) => p.countItem(id) >= n);
      const row = el('div', 'recipe' + (can ? '' : ' disabled'), list);
      const out = el('div', 'slot', row);
      this.#renderSlotEl(out, { id: r.out.id, count: r.out.count });
      el('span', 'recipe-name', row, itemName(r.out.id) + (r.out.count > 1 ? ' ×' + r.out.count : ''));
      const ins = el('span', 'recipe-ins', row);
      ins.textContent = r.in.map(([id, n]) => `${n}× ${itemName(id)}`).join(', ');
      if (can) {
        row.onclick = () => {
          for (const [id, n] of r.in) p.removeItem(id, n);
          const stack = { id: r.out.id, count: r.out.count };
          const def = ITEMS[r.out.id];
          if (def && def.tool) stack.dur = def.tool.durability;
          const left = p.addItem(stack.id, stack.count);
          if (left > 0) this.game.dropAtPlayer(stack.id, left);
          this.game.audio.play('craft');
          this.toast(`Crafted ${itemName(r.out.id)}`);
          this.invDirty = true;
        };
      }
    }
  }

  // --- pause / settings ------------------------------------------------------------

  #renderPause() {
    this.panel.innerHTML = '';
    const g = this.game;
    el('h2', '', this.panel, 'Paused');
    const box = el('div', 'pause-box', this.panel);

    const mkBtn = (label, fn) => { const b = el('button', 'btn', box, label); b.onclick = fn; return b; };
    mkBtn('Resume', () => this.closeOverlay());
    if (!g.isMultiplayer) mkBtn('Save World', () => { g.saveWorld(); this.toast('World saved'); });

    el('h3', '', box, 'Settings');
    const settings = g.settings;
    const slider = (label, key, min, max, step) => {
      const row = el('div', 'set-row', box);
      el('span', '', row, label);
      const input = el('input', '', row);
      input.type = 'range'; input.min = min; input.max = max; input.step = step;
      input.value = settings[key];
      const val = el('span', 'set-val', row, settings[key]);
      input.oninput = () => { settings[key] = parseFloat(input.value); val.textContent = input.value; g.applySettings(); };
    };
    const toggle = (label, key) => {
      const row = el('div', 'set-row', box);
      el('span', '', row, label);
      const input = el('input', '', row);
      input.type = 'checkbox'; input.checked = settings[key];
      input.onchange = () => { settings[key] = input.checked; g.applySettings(); };
    };
    slider('Render distance', 'renderDistance', 3, 32, 1);
    slider('FOV', 'fov', 60, 110, 1);
    slider('Mouse sensitivity', 'sensitivity', 0.5, 3, 0.1);
    slider('Volume', 'volume', 0, 1, 0.05);
    toggle('Shadows', 'shadows');
    toggle('Clouds', 'clouds');
    toggle('Bloom', 'bloom');
    toggle('Hunger & thirst', 'survivalNeeds');

    el('h3', '', box, 'Controls');
    el('pre', 'controls-help', box,
      'WASD move · Space jump/swim · Ctrl sprint · Shift sneak\n' +
      'LMB mine/attack · RMB place/use/interact · Wheel/1-9 hotbar\n' +
      'E inventory · Q drop item · T chat · F3 debug · Esc pause');

    mkBtn('Save & Quit to Menu', () => { if (!g.isMultiplayer) g.saveWorld(); g.quitToMenu(); });
  }
}
