// ============================================================================
// Voxelfable — sky.js
// Day/night cycle, sun & moon with dynamic shadow-casting light, stars,
// drifting volumetric-style clouds, distance fog, and the weather system
// (rain / thunderstorms / snow, wind, lightning flashes).
// ============================================================================

import * as THREE from 'three';
import { DAY_LENGTH, BIOMES } from './constants.js';

const DAY_SKY = new THREE.Color(0x7ec8f0);
const DUSK_SKY = new THREE.Color(0xf08a4a);
const NIGHT_SKY = new THREE.Color(0x070b18);
const RAIN_SKY = new THREE.Color(0x5a6878);

export class Sky {
  constructor(scene, renderDistance) {
    this.scene = scene;
    this.time = 0.3; // fraction of a day; 0.25 = sunrise, 0.5 = noon, 0.75 = sunset
    this.renderDistance = renderDistance;
    this.weather = 'clear';
    this.weatherIntensity = 0;   // 0..1 fade
    this.weatherTimer = 60 + Math.random() * 90;
    this.wind = new THREE.Vector2(1, 0.3);
    this.windAngle = 0;
    this.flash = 0;
    this.lightningTimer = 0;
    this.onLightning = null;
    this.daylight = 1;

    // lights
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6a5a40, 0.8);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2cc, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70;
    sc.near = 10; sc.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.4;
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.moon = new THREE.DirectionalLight(0x8aa8ff, 0.18);
    scene.add(this.moon);
    scene.add(this.moon.target);

    // celestial group follows the player
    this.group = new THREE.Group();
    scene.add(this.group);

    this.sunMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshBasicMaterial({ color: 0xffe8a0, fog: false, transparent: true, opacity: 0.95 }));
    this.group.add(this.sunMesh);
    this.moonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(22, 22),
      new THREE.MeshBasicMaterial({ color: 0xd8e2ff, fog: false, transparent: true, opacity: 0.9 }));
    this.group.add(this.moonMesh);

    // stars
    const starGeo = new THREE.BufferGeometry();
    const starPos = new Float32Array(700 * 3);
    for (let i = 0; i < 700; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(380);
      starPos[i * 3] = v.x; starPos[i * 3 + 1] = Math.abs(v.y); starPos[i * 3 + 2] = v.z;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, fog: false, transparent: true, opacity: 0 });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.group.add(this.stars);

    // clouds: drifting translucent slabs
    this.cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, fog: false, depthWrite: false });
    this.clouds = new THREE.Group();
    this.cloudData = [];
    for (let i = 0; i < 46; i++) {
      const w = 18 + Math.random() * 36, d = 14 + Math.random() * 30;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 3.2, d), this.cloudMat);
      m.position.set((Math.random() - 0.5) * 560, 108 + Math.random() * 10, (Math.random() - 0.5) * 560);
      this.clouds.add(m);
      this.cloudData.push(m);
    }
    scene.add(this.clouds);

    // precipitation particles
    this.center = new THREE.Vector3();
    const N = 1600;
    this.precipN = N;
    const pGeo = new THREE.BufferGeometry();
    this.precipPos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) this.#resetDrop(i, true);
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.precipPos, 3));
    this.precipMat = new THREE.PointsMaterial({ color: 0x9ab8e8, size: 0.16, transparent: true, opacity: 0, fog: true });
    this.precip = new THREE.Points(pGeo, this.precipMat);
    this.precip.frustumCulled = false;
    scene.add(this.precip);

    scene.fog = new THREE.Fog(DAY_SKY.clone(), 30, renderDistance * 16);
    scene.background = DAY_SKY.clone();
  }

  #resetDrop(i, randomY = false) {
    this.precipPos[i * 3] = this.center.x + (Math.random() - 0.5) * 44;
    this.precipPos[i * 3 + 1] = this.center.y + (randomY ? Math.random() * 26 : 22 + Math.random() * 6);
    this.precipPos[i * 3 + 2] = this.center.z + (Math.random() - 0.5) * 44;
  }

  /** Pick the next weather state, biased by biome. */
  #rollWeather(biome) {
    const r = Math.random();
    if (biome === BIOMES.desert) return r < 0.92 ? 'clear' : 'rain';
    const precip = biome === BIOMES.snow ? 'snow' : 'rain';
    if (r < 0.55) return 'clear';
    if (r < 0.85) return precip;
    return biome === BIOMES.snow ? 'snow' : 'storm';
  }

  update(dt, playerPos, biome, settings) {
    this.center.copy(playerPos);
    this.time = (this.time + dt / DAY_LENGTH) % 1;
    const ang = (this.time - 0.25) * Math.PI * 2; // 0 at sunrise
    const sunDir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0.25).normalize();
    const elev = sunDir.y;
    const day = Math.min(1, Math.max(0, (elev + 0.08) / 0.3)); // 0 night .. 1 day
    this.daylight = day;

    // weather state machine
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      this.weather = this.#rollWeather(biome);
      this.weatherTimer = this.weather === 'clear' ? 90 + Math.random() * 150 : 45 + Math.random() * 75;
    }
    const targetI = this.weather === 'clear' ? 0 : 1;
    this.weatherIntensity += (targetI - this.weatherIntensity) * Math.min(1, dt * 0.4);
    const wet = this.weatherIntensity;
    const stormy = this.weather === 'storm' ? wet : 0;

    // wind drifts slowly
    this.windAngle += dt * 0.02;
    const windSpeed = 1.5 + wet * 4 + stormy * 4;
    this.wind.set(Math.cos(this.windAngle), Math.sin(this.windAngle * 0.7)).multiplyScalar(windSpeed);

    // lightning
    this.flash = Math.max(0, this.flash - dt * 6);
    if (stormy > 0.5) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 4 + Math.random() * 11;
        this.flash = 1;
        if (this.onLightning) this.onLightning();
      }
    }

    // sky & fog colors
    const sky = new THREE.Color();
    if (elev > 0.18) sky.copy(DAY_SKY);
    else if (elev > -0.06) {
      const t = (elev + 0.06) / 0.24;
      sky.lerpColors(t < 0.5 ? NIGHT_SKY : DUSK_SKY, t < 0.5 ? DUSK_SKY : DAY_SKY, t < 0.5 ? t * 2 : (t - 0.5) * 2);
    } else sky.copy(NIGHT_SKY);
    sky.lerp(RAIN_SKY.clone().multiplyScalar(0.25 + day * 0.75), wet * 0.8);
    if (this.flash > 0) sky.lerp(new THREE.Color(0xffffff), this.flash * 0.55);
    this.scene.background.copy(sky);
    this.scene.fog.color.copy(sky);
    const biomeFog = biome ? biome.fog : 1;
    const far = this.renderDistance * 16;
    this.scene.fog.near = far * (0.25 - wet * 0.13) * biomeFog;
    this.scene.fog.far = far * (1.0 - wet * 0.35) * biomeFog;

    // lights
    this.hemi.intensity = 0.12 + day * 0.85 - wet * 0.25 * day + this.flash * 2.5;
    this.sun.intensity = Math.max(0, day * 2.4 * (1 - wet * 0.65));
    this.sun.visible = this.sun.intensity > 0.02;
    this.sun.castShadow = settings.shadows;
    this.moon.intensity = (1 - day) * 0.22;

    // shadow camera follows player (snapped to reduce shimmer)
    const sx = Math.round(playerPos.x / 4) * 4, sz = Math.round(playerPos.z / 4) * 4;
    this.sun.position.set(sx + sunDir.x * 140, sunDir.y * 140 + 60, sz + sunDir.z * 140);
    this.sun.target.position.set(sx, 60, sz);
    this.moon.position.set(sx - sunDir.x * 140, -sunDir.y * 140 + 80, sz - sunDir.z * 140);
    this.moon.target.position.set(sx, 60, sz);

    // celestial meshes
    this.group.position.copy(playerPos);
    this.sunMesh.position.copy(sunDir).multiplyScalar(360);
    this.sunMesh.lookAt(playerPos);
    this.moonMesh.position.copy(sunDir).multiplyScalar(-360);
    this.moonMesh.lookAt(playerPos);
    this.starMat.opacity = Math.max(0, (1 - day) - wet * 0.7);
    this.stars.rotation.y += dt * 0.004;

    // clouds drift with the wind and wrap around the player
    this.clouds.visible = settings.clouds;
    this.cloudMat.opacity = 0.35 + wet * 0.45;
    this.cloudMat.color.setScalar(0.25 + day * 0.75 * (1 - stormy * 0.45));
    for (const m of this.cloudData) {
      m.position.x += this.wind.x * dt * 0.8;
      m.position.z += this.wind.y * dt * 0.8;
      if (m.position.x - playerPos.x > 300) m.position.x -= 600;
      if (playerPos.x - m.position.x > 300) m.position.x += 600;
      if (m.position.z - playerPos.z > 300) m.position.z -= 600;
      if (playerPos.z - m.position.z > 300) m.position.z += 600;
    }

    // precipitation
    const snowing = this.weather === 'snow' || (biome === BIOMES.snow && this.weather !== 'clear');
    this.precipMat.opacity = wet * (snowing ? 0.9 : 0.55);
    this.precipMat.color.set(snowing ? 0xffffff : 0x9ab8e8);
    this.precipMat.size = snowing ? 0.22 : 0.13;
    if (wet > 0.02) {
      const fall = snowing ? 3.2 : 24;
      const p = this.precipPos;
      for (let i = 0; i < this.precipN; i++) {
        p[i * 3 + 1] -= fall * dt;
        p[i * 3] += this.wind.x * dt * (snowing ? 0.8 : 0.25);
        p[i * 3 + 2] += this.wind.y * dt * (snowing ? 0.8 : 0.25);
        if (p[i * 3 + 1] < playerPos.y - 6) this.#resetDrop(i);
      }
      this.precip.geometry.attributes.position.needsUpdate = true;
      this.precip.visible = true;
    } else this.precip.visible = false;

    return { day, isNight: day < 0.25, weather: this.weather, wet, snowing, stormy };
  }
}
