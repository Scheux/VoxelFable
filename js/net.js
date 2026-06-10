// ============================================================================
// Voxelfable — net.js
// Multiplayer client: WebSocket connection to the dedicated server
// (server.js), world-seed + edit-history sync on join, player position
// streaming, remote-player avatars with name tags, block sync, chat.
// ============================================================================

import * as THREE from 'three';

export class Net {
  constructor(scene) {
    this.scene = scene;
    this.ws = null;
    this.id = null;
    this.players = new Map();   // id -> {mesh, name, pos, yaw, targetPos, targetYaw}
    this.onBlock = null;
    this.onChat = null;
    this.onDisconnect = null;
    this.onTime = null;
    this.connected = false;
    this.moveTimer = 0;
  }

  /** Connect and resolve with {seed, mods, time} after the init handshake. */
  connect(url, name) {
    return new Promise((resolve, reject) => {
      let settled = false;
      try { this.ws = new WebSocket(url); } catch (e) { return reject(e); }
      this.ws.onerror = () => { if (!settled) { settled = true; reject(new Error('Connection failed')); } };
      this.ws.onclose = () => {
        this.connected = false;
        if (!settled) { settled = true; reject(new Error('Connection closed')); }
        else if (this.onDisconnect) this.onDisconnect();
      };
      this.ws.onopen = () => this.#send({ t: 'join', name });
      this.ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.t === 'init') {
          this.id = msg.id;
          this.connected = true;
          for (const p of msg.players) this.#addPlayer(p.id, p.name, p.pos);
          settled = true;
          resolve(msg);
        } else this.#handle(msg);
      };
      setTimeout(() => { if (!settled) { settled = true; reject(new Error('Connection timed out')); } }, 8000);
    });
  }

  #send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  #handle(msg) {
    switch (msg.t) {
      case 'pjoin':
        this.#addPlayer(msg.id, msg.name, msg.pos);
        if (this.onChat) this.onChat(`* ${msg.name} joined`);
        break;
      case 'pleave': {
        const p = this.players.get(msg.id);
        if (p) {
          this.scene.remove(p.mesh);
          this.players.delete(msg.id);
          if (this.onChat) this.onChat(`* ${p.name} left`);
        }
        break;
      }
      case 'pmove': {
        const p = this.players.get(msg.id);
        if (p) {
          p.targetPos.set(msg.pos[0], msg.pos[1], msg.pos[2]);
          p.targetYaw = msg.yaw;
        }
        break;
      }
      case 'block':
        if (this.onBlock) this.onBlock(msg.x, msg.y, msg.z, msg.id);
        break;
      case 'chat':
        if (this.onChat) this.onChat(msg.text);
        break;
      case 'time':
        if (this.onTime) this.onTime(msg.time);
        break;
    }
  }

  #addPlayer(id, name, pos) {
    if (id === this.id || this.players.has(id)) return;
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.8, 0.32), new THREE.MeshLambertMaterial({ color: 0x3a76c8 }));
    body.position.y = 1.05; body.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), new THREE.MeshLambertMaterial({ color: 0xd8a37a }));
    head.position.y = 1.68; head.castShadow = true;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.65, 0.3), new THREE.MeshLambertMaterial({ color: 0x2a3a5c }));
    legs.position.y = 0.33; legs.castShadow = true;
    group.add(body, head, legs);
    group.add(makeNameTag(name));
    this.scene.add(group);
    this.players.set(id, {
      mesh: group, name,
      targetPos: new THREE.Vector3(pos[0], pos[1], pos[2]),
      targetYaw: 0,
    });
    group.position.set(pos[0], pos[1], pos[2]);
  }

  /** Stream our position ~10 Hz and interpolate remote players. */
  update(dt, player) {
    if (!this.connected) return;
    this.moveTimer -= dt;
    if (this.moveTimer <= 0) {
      this.moveTimer = 0.1;
      this.#send({ t: 'move', pos: [+player.pos.x.toFixed(2), +player.pos.y.toFixed(2), +player.pos.z.toFixed(2)], yaw: +player.yaw.toFixed(2) });
    }
    for (const p of this.players.values()) {
      p.mesh.position.lerp(p.targetPos, Math.min(1, dt * 12));
      p.mesh.rotation.y += (p.targetYaw - p.mesh.rotation.y) * Math.min(1, dt * 12);
    }
  }

  sendBlock(x, y, z, id) { this.#send({ t: 'block', x, y, z, id }); }
  sendChat(text) { this.#send({ t: 'chat', text }); }

  disconnect() {
    if (this.ws) { this.ws.onclose = null; this.ws.close(); }
    for (const p of this.players.values()) this.scene.remove(p.mesh);
    this.players.clear();
    this.connected = false;
  }
}

function makeNameTag(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, 256, 48);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 26px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 16), 128, 24);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(1.6, 0.3, 1);
  sprite.position.y = 2.15;
  return sprite;
}
