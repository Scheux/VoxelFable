// ============================================================================
// Voxelfable — entities.js
// Mob system: passive & hostile creatures with steering AI (wander, chase,
// flee, group cohesion, day/night behavior, underground spawning), ranged
// projectiles (arrows, boss rocks), creeper explosions, the Stone Golem boss,
// item-drop entities with magnet pickup, and the fishing bobber.
// ============================================================================

import * as THREE from 'three';
import { B, BLOCKS, I, SEA_LEVEL } from './constants.js';
import { stepBody } from './physics.js';
import { makeDropObject } from './itemvisuals.js';

const MOB_TYPES = {
  deer:    { passive: true, hp: 24, speed: 2.4, hw: 0.45, h: 1.4, drops: [[I.RAW_MEAT, 1, 2, 1]], group: 3, flees: true },
  rabbit:  { passive: true, hp: 8, speed: 3.4, hw: 0.22, h: 0.5, drops: [[I.RAW_MEAT, 1, 1, 0.8]], group: 2, flees: true, hops: true },
  bird:    { passive: true, hp: 6, speed: 4, hw: 0.2, h: 0.4, drops: [[I.FEATHER, 1, 2, 1]], flying: true, flees: true },
  fish:    { passive: true, hp: 5, speed: 1.6, hw: 0.2, h: 0.3, drops: [[I.RAW_FISH, 1, 1, 1]], aquatic: true },
  zombie:  { hp: 32, speed: 2.0, hw: 0.32, h: 1.85, dmg: 9, drops: [[I.RAW_MEAT, 0, 1, 0.5]], sound: 'zombie' },
  skeleton:{ hp: 26, speed: 2.2, hw: 0.3, h: 1.85, dmg: 0, ranged: true, drops: [[I.BONE, 1, 2, 1], [I.ARROW, 0, 3, 0.7]], sound: 'skeleton' },
  spider:  { hp: 22, speed: 2.9, hw: 0.6, h: 0.8, dmg: 7, poison: 0.35, drops: [[I.SILK, 1, 2, 1]], sound: 'spider' },
  creeper: { hp: 26, speed: 2.3, hw: 0.3, h: 1.6, dmg: 0, exploder: true, drops: [[I.GUNPOWDER, 1, 3, 1]], sound: 'creeper' },
  golem:   { hp: 420, speed: 1.7, hw: 0.85, h: 2.9, dmg: 22, boss: true, ranged: true, drops: [[I.MYTHIC_SHARD, 4, 6, 1], [I.DIAMOND, 2, 4, 1], [I.CRYSTAL, 2, 5, 1]], sound: 'golem' },
};

// Simple box-part models, body-local coordinates (y up from feet)
const MODELS = {
  deer:   [['#8a6a48', 0.9, 0.7, 1.3, 0, 0.85, 0], ['#7a5c3e', 0.4, 0.45, 0.5, 0, 1.45, -0.75], ...legs4('#6e5236', 0.16, 0.6, 0.32, 0.45)],
  rabbit: [['#bdb2a4', 0.42, 0.32, 0.5, 0, 0.18, 0], ['#cfc4b6', 0.26, 0.26, 0.26, 0, 0.42, -0.22], ['#cfc4b6', 0.07, 0.24, 0.07, -0.07, 0.62, -0.22], ['#cfc4b6', 0.07, 0.24, 0.07, 0.07, 0.62, -0.22]],
  bird:   [['#4a7ac8', 0.28, 0.26, 0.42, 0, 0.18, 0], ['#3a66ad', 0.16, 0.16, 0.16, 0, 0.36, -0.22], ['#e8b83a', 0.06, 0.05, 0.14, 0, 0.32, -0.36], ['#3a66ad', 0.5, 0.05, 0.26, 0, 0.28, 0.02]],
  fish:   [['#7aa8c8', 0.18, 0.24, 0.5, 0, 0.1, 0], ['#6a94b2', 0.04, 0.18, 0.18, 0, 0.12, 0.3]],
  zombie: [['#4a7a3e', 0.55, 0.7, 0.32, 0, 1.05, 0], ['#5a8c4a', 0.42, 0.42, 0.42, 0, 1.6, 0], ...legs2('#3a5c33', 0.2, 0.7, 0), ['#4a7a3e', 0.18, 0.6, 0.18, -0.38, 1.1, -0.2], ['#4a7a3e', 0.18, 0.6, 0.18, 0.38, 1.1, -0.2]],
  skeleton: [['#d8d8d0', 0.5, 0.65, 0.26, 0, 1.05, 0], ['#e4e4dc', 0.4, 0.4, 0.4, 0, 1.62, 0], ...legs2('#c8c8c0', 0.14, 0.72, 0)],
  spider: [['#2a2a30', 1.0, 0.5, 1.2, 0, 0.45, 0], ['#1f1f24', 0.55, 0.45, 0.55, 0, 0.5, -0.8], ['#c33', 0.1, 0.08, 0.05, -0.14, 0.62, -1.05], ['#c33', 0.1, 0.08, 0.05, 0.14, 0.62, -1.05], ...spiderLegs()],
  creeper: [['#55b04a', 0.5, 0.85, 0.35, 0, 0.75, 0], ['#62c455', 0.42, 0.42, 0.42, 0, 1.4, 0], ['#3e8838', 0.22, 0.35, 0.22, -0.15, 0.18, -0.18], ['#3e8838', 0.22, 0.35, 0.22, 0.15, 0.18, -0.18], ['#3e8838', 0.22, 0.35, 0.22, -0.15, 0.18, 0.18], ['#3e8838', 0.22, 0.35, 0.22, 0.15, 0.18, 0.18], ['#111', 0.1, 0.12, 0.02, -0.1, 1.48, -0.22], ['#111', 0.1, 0.12, 0.02, 0.1, 1.48, -0.22]],
  golem:  [['#7d7d86', 1.4, 1.3, 0.9, 0, 1.5, 0], ['#8d8d96', 0.8, 0.7, 0.7, 0, 2.5, 0], ['#c44af0', 0.2, 0.12, 0.05, -0.18, 2.55, -0.36], ['#c44af0', 0.2, 0.12, 0.05, 0.18, 2.55, -0.36], ['#6d6d76', 0.45, 1.5, 0.45, -0.95, 1.3, 0], ['#6d6d76', 0.45, 1.5, 0.45, 0.95, 1.3, 0], ...legs2('#5d5d66', 0.45, 0.9, 0, 0.4)],
};

function legs4(c, w, h, dz, dx) {
  return [[c, w, h, w, -dx, h / 2, -dz], [c, w, h, w, dx, h / 2, -dz], [c, w, h, w, -dx, h / 2, dz], [c, w, h, w, dx, h / 2, dz]];
}
function legs2(c, w, h, dz, dx = 0.14) {
  return [[c, w, h, w, -dx, h / 2, dz], [c, w, h, w, dx, h / 2, dz]];
}
function spiderLegs() {
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push(['#1a1a1e', 0.9, 0.07, 0.07, -0.8, 0.5, -0.45 + i * 0.3]);
    out.push(['#1a1a1e', 0.9, 0.07, 0.07, 0.8, 0.5, -0.45 + i * 0.3]);
  }
  return out;
}

function buildModel(type) {
  const group = new THREE.Group();
  for (const [color, w, h, d, x, y, z] of MODELS[type]) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshLambertMaterial({ color }));
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
  }
  return group;
}

export class Entities {
  constructor(scene, world, player, audio, assets) {
    this.scene = scene; this.world = world; this.player = player; this.audio = audio;
    this.assets = assets; // {atlasTex, atlasCanvas} for item visuals
    this.mobs = [];
    this.drops = [];
    this.projectiles = [];
    this.boss = null;
    this.spawnTimer = 0;
    this.onPlayerHit = null; // hook for UI flash
  }

  count(passive) {
    let n = 0;
    for (const m of this.mobs) if (MOB_TYPES[m.type].passive === !!passive) n++;
    return n;
  }

  // --- spawning ------------------------------------------------------------------

  spawnMob(type, x, y, z) {
    const def = MOB_TYPES[type];
    const mesh = buildModel(type);
    this.scene.add(mesh);
    const mob = {
      type, def, hp: def.hp,
      pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(),
      hw: def.hw, h: def.h, yaw: Math.random() * 6.28,
      mesh, state: 'wander', stateT: Math.random() * 3,
      target: null, attackCd: 0, fuse: 0, flashT: 0, walkT: 0,
      age: 0, fleeFrom: null, soundT: 2 + Math.random() * 6,
      onGround: false, dying: 0,
    };
    this.mobs.push(mob);
    if (def.boss) this.boss = mob;
    return mob;
  }

  spawnBoss(x, y, z) {
    const m = this.spawnMob('golem', x, y, z);
    this.audio.play('bossRoar', m.pos);
    return m;
  }

  trySpawns(env) {
    const p = this.player.pos;
    // passive — daytime surface
    if (this.count(true) < 10 && env.day > 0.4) {
      const [x, z] = this.#randAround(p, 24, 44);
      const y = this.world.surfaceY(x, z) + 1;
      if (this.world.isChunkReady(x, z) && y > SEA_LEVEL) {
        const biome = this.world.biomeAt(x, z).name;
        let type = null;
        if (biome === 'Forest' || biome === 'Plains') type = Math.random() < 0.5 ? 'deer' : (Math.random() < 0.6 ? 'rabbit' : 'bird');
        else if (biome === 'Snowfields' || biome === 'Mountains') type = Math.random() < 0.5 ? 'rabbit' : 'bird';
        else if (biome === 'Swamp') type = 'bird';
        if (type) {
          const def = MOB_TYPES[type];
          const n = def.group ? 1 + Math.floor(Math.random() * def.group) : 1;
          for (let i = 0; i < n; i++) {
            const m = this.spawnMob(type, x + (Math.random() - 0.5) * 3, y + (def.flying ? 6 : 0.5), z + (Math.random() - 0.5) * 3);
            m.herd = x * 1000 + z;
          }
        }
      }
      // fish in water
      if (Math.random() < 0.4) {
        const [fx, fz] = this.#randAround(p, 12, 30);
        for (let y = SEA_LEVEL - 1; y > SEA_LEVEL - 8; y--) {
          if (this.world.getBlock(fx, y, fz) === B.WATER && this.world.getBlock(fx, y - 1, fz) === B.WATER) {
            this.spawnMob('fish', fx, y - 1, fz); break;
          }
        }
      }
    }
    // hostile — night surface or underground caves
    if (this.count(false) < 12) {
      const [x, z] = this.#randAround(p, 22, 42);
      if (!this.world.isChunkReady(x, z)) return;
      const surf = this.world.surfaceY(x, z);
      const roll = Math.random();
      if (env.isNight && roll < 0.65) {
        const y = surf + 1;
        if (y > SEA_LEVEL) {
          const type = ['zombie', 'zombie', 'skeleton', 'spider', 'creeper'][Math.floor(Math.random() * 5)];
          this.spawnMob(type, x, y, z);
        }
      } else {
        // underground monsters: find an air pocket below the surface
        for (let tries = 0; tries < 6; tries++) {
          const y = 8 + Math.floor(Math.random() * Math.max(4, surf - 16));
          if (this.world.getBlock(x, y, z) === B.AIR && this.world.getBlock(x, y + 1, z) === B.AIR &&
              BLOCKS[this.world.getBlock(x, y - 1, z)].solid && y < surf - 6) {
            const type = ['zombie', 'spider', 'skeleton'][Math.floor(Math.random() * 3)];
            this.spawnMob(type, x, y, z);
            break;
          }
        }
      }
    }
  }

  #randAround(p, min, max) {
    const a = Math.random() * Math.PI * 2;
    const d = min + Math.random() * (max - min);
    return [Math.floor(p.x + Math.cos(a) * d), Math.floor(p.z + Math.sin(a) * d)];
  }

  // --- drops -----------------------------------------------------------------------

  spawnDrop(x, y, z, id, count, scatter = true) {
    const mesh = makeDropObject(id, this.assets);
    this.scene.add(mesh);
    this.drops.push({
      id, count, mesh,
      pos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(scatter ? (Math.random() - 0.5) * 2 : 0, scatter ? 3 + Math.random() * 2 : 0, scatter ? (Math.random() - 0.5) * 2 : 0),
      hw: 0.15, h: 0.3, age: 0, onGround: false,
    });
  }

  // --- projectiles -------------------------------------------------------------------

  shootArrow(origin, dir, speed, damage, fromPlayer, kind = 'arrow') {
    const size = kind === 'rock' ? 0.45 : 0.12;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, kind === 'rock' ? size : 0.5),
      new THREE.MeshLambertMaterial({ color: kind === 'rock' ? 0x7d7d86 : 0xc8b88a }));
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.projectiles.push({
      pos: origin.clone(), vel: dir.clone().multiplyScalar(speed),
      damage, fromPlayer, mesh, age: 0, stuck: false, kind,
    });
    this.audio.play('bow', origin);
  }

  /** Melee swing: ray vs mob AABBs. Returns the mob hit, or null. */
  attackFrom(origin, dir, range, damage, knockDir, crit = false) {
    let best = null, bestT = range;
    for (const m of this.mobs) {
      if (m.dying) continue;
      const t = rayBox(origin, dir, m);
      if (t !== null && t < bestT) { best = m; bestT = t; }
    }
    if (best) this.hurtMob(best, damage * (crit ? 1.5 : 1), knockDir, crit);
    return best;
  }

  hurtMob(mob, damage, knockDir = null, crit = false) {
    if (mob.dying) return;
    mob.hp -= damage;
    mob.flashT = 0.18;
    mob.fleeFrom = this.player.pos.clone();
    mob.state = mob.def.flees ? 'flee' : mob.def.passive ? 'flee' : 'chase';
    mob.stateT = 5;
    // herd panic
    if (mob.herd) {
      for (const o of this.mobs) {
        if (o.herd === mob.herd && o.pos.distanceTo(mob.pos) < 14) {
          o.state = 'flee'; o.stateT = 5; o.fleeFrom = this.player.pos.clone();
        }
      }
    }
    if (knockDir) {
      mob.vel.x += knockDir.x * 7; mob.vel.z += knockDir.z * 7;
      mob.vel.y = Math.max(mob.vel.y, 4.2);
    }
    this.audio.play(crit ? 'crit' : 'hit', mob.pos);
    if (mob.hp <= 0) this.#killMob(mob);
  }

  #killMob(mob) {
    mob.dying = 0.001;
    for (const [id, min, max, chance] of mob.def.drops) {
      if (Math.random() > chance) continue;
      const n = min + Math.floor(Math.random() * (max - min + 1));
      if (n > 0) this.spawnDrop(mob.pos.x, mob.pos.y + 0.5, mob.pos.z, id, n);
    }
    if (mob.def.boss) this.boss = null;
    this.audio.play('mobDeath', mob.pos);
  }

  // --- per-frame update ---------------------------------------------------------------

  update(dt, env) {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) { this.spawnTimer = 2.5; this.trySpawns(env); }

    const p = this.player;
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i];
      if (m.dying) {
        m.dying += dt;
        m.mesh.scale.setScalar(Math.max(0.01, 1 - m.dying * 3));
        if (m.dying > 0.34) { this.#removeMob(i); }
        continue;
      }
      m.age += dt;
      const distP = m.pos.distanceTo(p.pos);
      if (distP > 76 || m.pos.y < -5 || (!m.def.passive && !m.def.boss && env.day > 0.6 && m.age > 30 && distP > 30)) {
        this.#removeMob(i); continue;
      }
      this.#updateAI(m, dt, env, distP);
      this.#updateMobPhysics(m, dt);
      this.#updateMobVisual(m, dt);
      m.soundT -= dt;
      if (m.soundT <= 0 && m.def.sound && distP < 22) {
        m.soundT = 5 + Math.random() * 9;
        this.audio.play(m.def.sound, m.pos);
      }
    }

    this.#updateDrops(dt);
    this.#updateProjectiles(dt);
  }

  #removeMob(i) {
    const m = this.mobs[i];
    this.scene.remove(m.mesh);
    m.mesh.traverse((c) => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    if (m.def.boss && this.boss === m) this.boss = null;
    this.mobs.splice(i, 1);
  }

  #updateAI(m, dt, env, distP) {
    const def = m.def, p = this.player;
    m.stateT -= dt;
    m.attackCd -= dt;

    // hostiles acquire the player in darkness / underground / when boss
    const aggro = !def.passive && distP < 22 && !p.dead &&
      (def.boss || env.isNight || m.pos.y < this.world.surfaceY(m.pos.x, m.pos.z) - 4);
    if (aggro && m.state !== 'flee') { m.state = 'chase'; m.target = p.pos; }
    else if (m.state === 'chase' && (!aggro || distP > 30)) { m.state = 'wander'; m.stateT = 0; }

    // deer flee from sprinting players nearby
    if (def.flees && distP < (p.sprinting ? 10 : 4) && m.state !== 'flee') {
      m.state = 'flee'; m.stateT = 4; m.fleeFrom = p.pos.clone();
    }

    let want = null, speed = def.speed;

    if (m.state === 'wander') {
      if (m.stateT <= 0) {
        m.stateT = 2 + Math.random() * 4;
        if (Math.random() < 0.55) {
          const a = Math.random() * 6.28, d = 4 + Math.random() * 8;
          m.wanderTo = new THREE.Vector3(m.pos.x + Math.cos(a) * d, m.pos.y, m.pos.z + Math.sin(a) * d);
          // herd cohesion: drift toward herd-mates
          if (m.herd) {
            for (const o of this.mobs) {
              if (o !== m && o.herd === m.herd) { m.wanderTo.lerp(o.pos, 0.35); break; }
            }
          }
        } else m.wanderTo = null;
      }
      want = m.wanderTo; speed = def.speed * 0.5;
    } else if (m.state === 'flee') {
      if (m.stateT <= 0) m.state = 'wander';
      if (m.fleeFrom) {
        const away = m.pos.clone().sub(m.fleeFrom); away.y = 0;
        if (away.lengthSq() < 0.01) away.set(1, 0, 0);
        want = m.pos.clone().add(away.normalize().multiplyScalar(8));
      }
    } else if (m.state === 'chase') {
      want = p.pos;
      if (def.exploder) {
        if (distP < 3) {
          m.fuse += dt;
          want = null;
          if (m.fuse > 1.3) { this.#creeperExplode(m); return; }
        } else m.fuse = Math.max(0, m.fuse - dt * 2);
      } else if (def.ranged && !def.boss) {
        if (distP < 14 && distP > 7) want = null;           // hold position & shoot
        else if (distP <= 7) { // back away
          const away = m.pos.clone().sub(p.pos); away.y = 0;
          want = m.pos.clone().add(away.normalize().multiplyScalar(6));
        }
        if (distP < 16 && m.attackCd <= 0) {
          m.attackCd = 2.1;
          const o = m.pos.clone(); o.y += m.h * 0.8;
          const dir = p.eyePos().sub(o);
          const d = dir.length();
          dir.normalize();
          dir.y += d * 0.02; dir.normalize();               // lob
          this.shootArrow(o, dir, 22, 7, false);
        }
      }
      // melee
      if (def.dmg && distP < m.hw + 1.35 && m.attackCd <= 0 && !p.dead) {
        m.attackCd = 1.1;
        const kd = p.pos.clone().sub(m.pos).setY(0).normalize();
        p.damage(def.dmg, 'mob', kd);
        if (def.poison && Math.random() < def.poison) p.addEffect('poison', 6, 1.8);
        if (this.onPlayerHit) this.onPlayerHit(m);
        this.audio.play('playerHurt', p.pos);
      }
      // boss: ground slam + rock throw
      if (def.boss) {
        if (distP < 6 && m.attackCd <= 0) {
          m.attackCd = 3.2;
          const kd = p.pos.clone().sub(m.pos).setY(0).normalize();
          p.damage(def.dmg, 'mob', kd);
          this.audio.play('slam', m.pos);
        } else if (distP >= 6 && distP < 24 && m.attackCd <= 0) {
          m.attackCd = 2.6;
          const o = m.pos.clone(); o.y += 2.4;
          const dir = p.eyePos().sub(o).normalize(); dir.y += 0.1;
          this.shootArrow(o, dir.normalize(), 16, 16, false, 'rock');
        }
      }
    }

    // steering
    if (want) {
      const dx = want.x - m.pos.x, dz = want.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.6) {
        m.yaw = Math.atan2(-dx, -dz);
        m.vel.x += ((dx / d) * speed - m.vel.x) * Math.min(1, dt * 6);
        m.vel.z += ((dz / d) * speed - m.vel.z) * Math.min(1, dt * 6);
        if (m.hitWall && m.onGround && !def.flying && !def.aquatic) m.vel.y = 7.5; // jump obstacles
        if (def.hops && m.onGround) m.vel.y = 5;
      } else if (!def.flying) { m.vel.x *= 0.8; m.vel.z *= 0.8; }
    } else { m.vel.x *= 1 - Math.min(1, dt * 6); m.vel.z *= 1 - Math.min(1, dt * 6); }

    // flying & aquatic vertical control
    if (def.flying) {
      const ground = this.world.surfaceY(m.pos.x, m.pos.z);
      const targetY = ground + 7 + Math.sin(m.age * 0.7) * 2;
      m.vel.y += ((targetY - m.pos.y) * 1.2 - m.vel.y) * Math.min(1, dt * 2);
    } else if (def.aquatic) {
      if (this.world.getBlock(m.pos.x, m.pos.y + 0.4, m.pos.z) === B.WATER) {
        m.vel.y = Math.sin(m.age * 1.3) * 0.4;
        if (m.age > 120) m.hp = 0;
      } else if (m.age > 12) this.#killMob(m);
    }
  }

  #creeperExplode(m) {
    const p = this.player;
    const d = m.pos.distanceTo(p.pos);
    this.world.explode(m.pos.x, m.pos.y + 0.8, m.pos.z, 3.2);
    if (d < 7 && !p.dead) {
      const kd = p.pos.clone().sub(m.pos).setY(0).normalize();
      p.damage(Math.max(5, 48 - d * 7), 'explosion', kd);
    }
    this.audio.play('explosion', m.pos);
    m.hp = 0; m.def = { ...m.def, drops: [] }; // no drops when it detonates
    this.#killMob(m);
  }

  #updateMobPhysics(m, dt) {
    stepBody(this.world, m, dt, {
      autoStep: true,
      noGravity: m.def.flying || m.def.aquatic,
      swimUp: m.inWater && !m.def.aquatic,
    });
  }

  #updateMobVisual(m, dt) {
    m.mesh.position.copy(m.pos);
    m.mesh.rotation.y = m.yaw;
    // walk bobbing
    const moving = Math.hypot(m.vel.x, m.vel.z) > 0.3;
    if (moving) m.walkT += dt * 9;
    m.mesh.position.y += moving && !m.def.flying ? Math.abs(Math.sin(m.walkT)) * 0.06 : 0;
    // hurt flash / creeper fuse flash
    m.flashT = Math.max(0, m.flashT - dt);
    const flash = m.flashT > 0 ? 0.8 : (m.fuse > 0 ? (Math.sin(m.fuse * 25) > 0 ? 0.9 : 0) : 0);
    m.mesh.traverse((c) => {
      if (c.material && c.material.emissive) c.material.emissive.setRGB(flash, m.fuse > 0 ? flash : 0, m.fuse > 0 ? flash : 0);
    });
    if (m.fuse > 0) m.mesh.scale.setScalar(1 + m.fuse * 0.18);
  }

  #updateDrops(dt) {
    const p = this.player;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      stepBody(this.world, d, dt, {});
      // magnet toward player
      const dist = d.pos.distanceTo(p.pos);
      if (!p.dead && dist < 2.4 && d.age > 0.5) {
        const dir = p.pos.clone().setY(p.pos.y + 0.8).sub(d.pos).normalize();
        d.pos.addScaledVector(dir, dt * 7);
      }
      if (!p.dead && dist < 1.1 && d.age > 0.5) {
        const left = p.addItem(d.id, d.count);
        if (left < d.count) {
          this.audio.play('pickup', d.pos);
          if (this.onPickup) this.onPickup(d.id, d.count - left);
        }
        if (left === 0) { this.#removeDrop(i); continue; }
        d.count = left;
      }
      if (d.age > 120 || d.pos.y < -5) { this.#removeDrop(i); continue; }
      d.mesh.position.copy(d.pos);
      d.mesh.position.y += 0.2 + Math.sin(d.age * 2.5) * 0.06;
      d.mesh.rotation.y += dt * 1.8;
    }
  }

  #removeDrop(i) {
    // drop visuals share cached geometry/materials — never dispose them here
    this.scene.remove(this.drops[i].mesh);
    this.drops.splice(i, 1);
  }

  #updateProjectiles(dt) {
    const p = this.player;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.age += dt;
      if (pr.age > 12) { this.#removeProjectile(i); continue; }
      if (pr.stuck) continue;
      pr.vel.y -= 16 * dt;
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);
      pr.mesh.lookAt(pr.pos.clone().add(pr.vel));

      // hit world
      const id = this.world.getBlock(pr.pos.x, pr.pos.y, pr.pos.z);
      if (id !== B.AIR && BLOCKS[id].solid) {
        if (pr.kind === 'rock') {
          this.audio.play('slam', pr.pos);
          this.#removeProjectile(i);
        } else { pr.stuck = true; pr.age = 9; this.audio.play('arrowHit', pr.pos); }
        continue;
      }
      // hit player
      if (!pr.fromPlayer && !p.dead) {
        if (Math.abs(pr.pos.x - p.pos.x) < p.hw + 0.2 && Math.abs(pr.pos.z - p.pos.z) < p.hw + 0.2 &&
            pr.pos.y > p.pos.y && pr.pos.y < p.pos.y + p.h + 0.2) {
          const kd = pr.vel.clone().setY(0).normalize();
          p.damage(pr.damage, 'arrow', kd);
          this.audio.play('playerHurt', p.pos);
          this.#removeProjectile(i);
          continue;
        }
      }
      // hit mobs (player arrows)
      if (pr.fromPlayer) {
        let hit = null;
        for (const m of this.mobs) {
          if (m.dying) continue;
          if (Math.abs(pr.pos.x - m.pos.x) < m.hw + 0.2 && Math.abs(pr.pos.z - m.pos.z) < m.hw + 0.2 &&
              pr.pos.y > m.pos.y - 0.1 && pr.pos.y < m.pos.y + m.h + 0.2) { hit = m; break; }
        }
        if (hit) {
          this.hurtMob(hit, pr.damage, pr.vel.clone().setY(0).normalize());
          this.#removeProjectile(i);
        }
      }
    }
  }

  #removeProjectile(i) {
    const pr = this.projectiles[i];
    this.scene.remove(pr.mesh);
    pr.mesh.geometry.dispose(); pr.mesh.material.dispose();
    this.projectiles.splice(i, 1);
  }
}

/** Ray vs mob AABB (slab test). Returns distance or null. */
function rayBox(origin, dir, m) {
  const min = [m.pos.x - m.hw, m.pos.y, m.pos.z - m.hw];
  const max = [m.pos.x + m.hw, m.pos.y + m.h, m.pos.z + m.hw];
  const o = [origin.x, origin.y, origin.z], d = [dir.x, dir.y, dir.z];
  let tmin = 0, tmax = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-8) {
      if (o[a] < min[a] || o[a] > max[a]) return null;
    } else {
      let t1 = (min[a] - o[a]) / d[a], t2 = (max[a] - o[a]) / d[a];
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}
