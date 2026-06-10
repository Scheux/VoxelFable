// ============================================================================
// Voxelfable — player.js
// First-person player: movement physics (walk/sprint/sneak/jump/swim/climb),
// survival stats (health, hunger, thirst, stamina, body temperature, oxygen),
// fall damage, status effects, inventory + armor, tool helpers, respawning.
// ============================================================================

import * as THREE from 'three';
import { B, BLOCKS, ITEMS, TIERS } from './constants.js';
import { stepBody } from './physics.js';

const WALK = 4.3, SPRINT = 6.7, SNEAK = 1.7, SWIM = 3.4, JUMP = 8.4;

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3(0, 80, 0);
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.hw = 0.3; this.h = 1.8; this.eye = 1.62;
    this.onGround = false; this.inWater = false; this.headInWater = false; this.onLadder = false;

    // survival stats, all 0..100 (temp is 0..1, 0.5 = comfortable)
    this.hp = 100; this.hunger = 100; this.thirst = 100; this.stamina = 100;
    this.temp = 0.5; this.oxygen = 100;
    this.effects = [];          // {type:'poison', t, dps}
    this.invulnTime = 0;
    this.fallStartY = null;
    this.dead = false;
    this.sprinting = false;
    this.spawnPoint = null;

    // inventory: 36 slots (0-8 hotbar). slot = {id, count, dur?} | null
    this.inventory = new Array(36).fill(null);
    this.armor = null;          // armor slot
    this.selected = 0;

    this.onDamage = null;       // (amount, type) => void  — UI/audio hook
    this.onDeath = null;
    this.stepDistance = 0;
  }

  giveStarterItems() {
    this.addItem(B.TORCH, 6);
    this.addItem(I_AXE_WOOD, 1);
    this.addItem(170, 3); // apples
  }

  heldItem() { return this.inventory[this.selected]; }

  heldTool() {
    const it = this.heldItem();
    return it && ITEMS[it.id] && ITEMS[it.id].tool ? ITEMS[it.id].tool : null;
  }

  attackDamage() {
    const it = this.heldItem();
    if (it && ITEMS[it.id] && ITEMS[it.id].damage) return ITEMS[it.id].damage;
    return 2; // fists
  }

  /** Seconds needed to break the given block with the held item. Infinity = can't. */
  breakTime(blockId) {
    const def = BLOCKS[blockId];
    if (!def || def.hardness === Infinity) return Infinity;
    const tool = this.heldTool();
    let speed = 1, effective = !def.tool;
    if (tool && def.tool === tool.type) { speed = tool.speed; effective = true; }
    if (def.tier > 0) {
      const level = tool && def.tool === tool.type ? TIERS[tool.tier].level : 0;
      if (level < def.tier) return Infinity; // wrong/insufficient tool: can't harvest
    }
    let t = def.hardness / speed;
    if (!effective) t *= 1.6;
    if (this.headInWater) t *= 3;
    return Math.max(0.05, t);
  }

  /** Consume 1 durability on the held tool; remove it when it breaks. Returns true if it broke. */
  damageTool() {
    const it = this.heldItem();
    if (!it || !ITEMS[it.id] || !ITEMS[it.id].tool) return false;
    const max = ITEMS[it.id].tool.durability || 100;
    it.dur = (it.dur === undefined ? max : it.dur) - 1;
    if (it.dur <= 0) { this.inventory[this.selected] = null; return true; }
    return false;
  }

  // --- inventory ---------------------------------------------------------------

  addItem(id, count = 1) {
    const def = ITEMS[id];
    const stack = def ? def.stack : 64;
    // merge into existing stacks first
    for (const slot of this.inventory) {
      if (slot && slot.id === id && slot.count < stack && slot.dur === undefined) {
        const take = Math.min(count, stack - slot.count);
        slot.count += take; count -= take;
        if (!count) return 0;
      }
    }
    for (let i = 0; i < this.inventory.length; i++) {
      if (!this.inventory[i]) {
        const take = Math.min(count, stack);
        this.inventory[i] = { id, count: take };
        count -= take;
        if (!count) return 0;
      }
    }
    return count; // leftover (inventory full)
  }

  countItem(id) {
    let n = 0;
    for (const s of this.inventory) if (s && s.id === id) n += s.count;
    return n;
  }

  removeItem(id, count) {
    for (let i = 0; i < this.inventory.length && count > 0; i++) {
      const s = this.inventory[i];
      if (s && s.id === id) {
        const take = Math.min(count, s.count);
        s.count -= take; count -= take;
        if (s.count <= 0) this.inventory[i] = null;
      }
    }
  }

  consumeSelected() {
    const it = this.heldItem();
    if (!it) return null;
    const def = ITEMS[it.id];
    if (!def || !def.food) return null;
    const f = def.food;
    if (f.hunger && this.hunger >= 99.5 && !f.thirst) return null;
    if (f.thirst && !f.hunger && this.thirst >= 99.5) return null;
    this.hunger = Math.min(100, this.hunger + (f.hunger || 0));
    this.thirst = Math.min(100, this.thirst + (f.thirst || 0));
    if (f.poison && Math.random() < f.poison) this.addEffect('poison', 8, 1.5);
    it.count--;
    if (it.count <= 0) this.inventory[this.selected] = null;
    if (it.id === 179) this.addItem(178, 1); // water flask -> empty flask
    return def;
  }

  addEffect(type, duration, dps) {
    const e = this.effects.find((e) => e.type === type);
    if (e) e.t = Math.max(e.t, duration);
    else this.effects.push({ type, t: duration, dps });
  }

  // --- damage / death -----------------------------------------------------------

  damage(amount, type = 'generic', knockDir = null) {
    if (this.dead || this.invulnTime > 0) return;
    const armorDef = this.armor && ITEMS[this.armor.id];
    if (armorDef && armorDef.armor && type !== 'starve' && type !== 'drown') {
      amount *= 1 - armorDef.armor;
      this.armor.dur = (this.armor.dur === undefined ? 300 : this.armor.dur) - 1;
      if (this.armor.dur <= 0) this.armor = null;
    }
    this.hp -= amount;
    this.invulnTime = 0.5;
    if (knockDir) {
      this.vel.x += knockDir.x * 7;
      this.vel.z += knockDir.z * 7;
      this.vel.y = Math.max(this.vel.y, 4.5);
    }
    if (this.onDamage) this.onDamage(amount, type);
    if (this.hp <= 0) this.die();
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    if (this.onDeath) this.onDeath();
  }

  respawn(spawn) {
    const p = this.spawnPoint || spawn;
    this.pos.set(p.x, p.y, p.z);
    this.vel.set(0, 0, 0);
    this.hp = 100; this.hunger = 80; this.thirst = 80; this.stamina = 100;
    this.oxygen = 100; this.temp = 0.5;
    this.effects = [];
    this.dead = false;
    this.fallStartY = null;
  }

  // --- per-frame update -----------------------------------------------------------

  /**
   * @param input {fwd,back,left,right,jump,sneak,sprint}
   * @param env   {biomeTemp, day, wet, nearHeat, snowing}
   */
  update(dt, input, env) {
    if (this.dead) return;
    this.invulnTime -= dt;

    // --- locomotion
    const wishX = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const wishZ = (input.fwd ? 1 : 0) - (input.back ? 1 : 0);
    const moving = wishX || wishZ;
    this.sprinting = input.sprint && input.fwd && this.stamina > 1 && !this.inWater;
    let speed = this.sprinting ? SPRINT : input.sneak ? SNEAK : WALK;
    if (this.inWater) speed = SWIM;
    const ground = this.world.getBlock(this.pos.x, this.pos.y - 0.3, this.pos.z);
    if (BLOCKS[ground] && BLOCKS[ground].slows) speed *= 0.55;

    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    let vx = 0, vz = 0;
    if (moving) {
      const len = Math.hypot(wishX, wishZ);
      const nx = wishX / len, nz = wishZ / len;
      vx = (nz * -sin + nx * cos) * speed;
      vz = (nz * -cos - nx * sin) * speed;
    }
    const slip = BLOCKS[ground] && BLOCKS[ground].slippery ? 0.02 : 0.22;
    const blend = this.onGround ? Math.min(1, dt / slip) : Math.min(1, dt * 2.2);
    this.vel.x += (vx - this.vel.x) * blend;
    this.vel.z += (vz - this.vel.z) * blend;

    if (input.jump && this.onGround && !this.inWater && this.stamina > 0.5) {
      this.vel.y = JUMP;
      this.stamina = Math.max(0, this.stamina - 2.5);
    }

    stepBody(this.world, this, dt, {
      swimUp: input.jump, climbUp: input.jump || input.fwd, sneak: input.sneak,
    });

    // cactus contact damage
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const id = this.world.getBlock(this.pos.x + dx * 0.45, this.pos.y + 0.5, this.pos.z + dz * 0.45);
      if (BLOCKS[id] && BLOCKS[id].hurts) { this.damage(3, 'cactus'); break; }
    }

    // --- fall damage
    if (!this.onGround && !this.inWater && !this.onLadder) {
      if (this.vel.y < -2 && this.fallStartY === null) this.fallStartY = this.pos.y - this.vel.y * dt;
      if (this.fallStartY !== null) this.fallStartY = Math.max(this.fallStartY, this.pos.y);
    } else {
      if (this.fallStartY !== null && this.onGround) {
        const fall = this.fallStartY - this.pos.y;
        if (fall > 3.5) this.damage((fall - 3.5) * 7, 'fall');
      }
      this.fallStartY = null;
      if (this.inWater) this.fallStartY = null;
    }

    // footsteps accumulator (audio reads & resets)
    if (this.onGround && moving) this.stepDistance += Math.hypot(this.vel.x, this.vel.z) * dt;

    // --- stamina
    if (this.sprinting && moving) this.stamina = Math.max(0, this.stamina - 11 * dt);
    else this.stamina = Math.min(100, this.stamina + (this.hunger > 20 ? 9 : 3) * dt);

    // --- hunger & thirst (can be disabled in settings)
    if (env.needsEnabled === false) {
      this.hunger = 100; this.thirst = 100;
      if (this.hp < 100) this.hp = Math.min(100, this.hp + 1.6 * dt);
    } else {
      const activity = this.sprinting ? 2.2 : moving ? 1.2 : 1;
      this.hunger = Math.max(0, this.hunger - 0.16 * activity * dt);
      const heat = env.biomeTemp > 0.8 ? 1.8 : 1;
      this.thirst = Math.max(0, this.thirst - 0.2 * activity * heat * dt);
      if (this.hunger <= 0) this.damage(1.2 * dt, 'starve');
      if (this.thirst <= 0) this.damage(1.8 * dt, 'starve');
      if (this.hp < 100 && this.hunger > 65 && this.thirst > 45) {
        this.hp = Math.min(100, this.hp + 1.6 * dt);
      }
    }

    // --- temperature
    let target = env.biomeTemp;
    target -= (1 - env.day) * 0.13;                    // nights are colder
    target -= Math.max(0, (this.pos.y - 85) * 0.004);  // altitude
    if (this.inWater) target -= 0.22;
    if (env.wet > 0.3 && !env.snowing) target -= 0.07;
    if (env.nearHeat) target = Math.max(target, 0.55);
    target = Math.min(1, Math.max(0, target));
    this.temp += (target - this.temp) * Math.min(1, dt * 0.05);
    if (this.temp < 0.12) this.damage(1.4 * dt, 'freeze');
    else if (this.temp > 0.92) this.damage(1.2 * dt, 'heat');

    // --- oxygen
    if (this.headInWater) {
      this.oxygen = Math.max(0, this.oxygen - 9 * dt);
      if (this.oxygen <= 0) this.damage(4.5 * dt, 'drown');
    } else this.oxygen = Math.min(100, this.oxygen + 40 * dt);

    // --- status effects
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.t -= dt;
      if (e.type === 'poison') {
        this.hp -= e.dps * dt; // poison bypasses invuln but can't kill
        if (this.hp < 3) this.hp = 3;
      }
      if (e.t <= 0) this.effects.splice(i, 1);
    }
    if (this.hp <= 0) this.die();

    // void safety
    if (this.pos.y < -10) this.damage(50 * dt, 'void');
  }

  eyePos() { return new THREE.Vector3(this.pos.x, this.pos.y + (this.h - 0.18), this.pos.z); }

  lookDir() {
    return new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  // --- persistence ---------------------------------------------------------------

  serialize() {
    return {
      pos: [this.pos.x, this.pos.y, this.pos.z],
      yaw: this.yaw, pitch: this.pitch,
      hp: this.hp, hunger: this.hunger, thirst: this.thirst,
      stamina: this.stamina, temp: this.temp,
      inventory: this.inventory, armor: this.armor, selected: this.selected,
      spawnPoint: this.spawnPoint,
    };
  }

  deserialize(s) {
    this.pos.set(s.pos[0], s.pos[1], s.pos[2]);
    this.yaw = s.yaw; this.pitch = s.pitch;
    this.hp = s.hp; this.hunger = s.hunger; this.thirst = s.thirst;
    this.stamina = s.stamina; this.temp = s.temp;
    this.inventory = s.inventory; this.armor = s.armor || null;
    this.selected = s.selected || 0;
    this.spawnPoint = s.spawnPoint || null;
  }
}

// wood axe id (avoids circular tool-id import gymnastics)
const I_AXE_WOOD = 201;
