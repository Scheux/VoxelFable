// ============================================================================
// Voxelfable — physics.js
// Swept AABB-vs-voxel collision shared by the player and all entities.
// Bodies are axis-aligned boxes: half-width `hw`, full height `h`,
// `pos` is the bottom-center (feet).
// ============================================================================

import { B, BLOCKS } from './constants.js';

export const GRAVITY = 24;

/** True if the body overlaps any solid voxel at the given position. */
export function collidesAt(world, px, py, pz, hw, h) {
  const x0 = Math.floor(px - hw), x1 = Math.floor(px + hw);
  const y0 = Math.floor(py), y1 = Math.floor(py + h - 0.001);
  const z0 = Math.floor(pz - hw), z1 = Math.floor(pz + hw);
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (BLOCKS[world.getBlock(x, y, z)].solid) return true;
      }
    }
  }
  return false;
}

/**
 * Integrate one step with axis-separated collision resolution.
 * Mutates body.pos / body.vel. Sets body.onGround, body.inWater, body.headInWater,
 * body.onLadder, body.hitWall.
 */
export function stepBody(world, body, dt, opts = {}) {
  const { hw, h } = body;
  const pos = body.pos, vel = body.vel;

  // medium checks
  const feetId = world.getBlock(pos.x, pos.y + 0.2, pos.z);
  const midId = world.getBlock(pos.x, pos.y + h * 0.6, pos.z);
  const headId = world.getBlock(pos.x, pos.y + h - 0.15, pos.z);
  body.inWater = feetId === B.WATER || midId === B.WATER;
  body.headInWater = headId === B.WATER;
  body.onLadder = BLOCKS[feetId].climbable || BLOCKS[midId].climbable;

  // gravity / buoyancy
  if (body.onLadder && !opts.noClimb) {
    vel.y = Math.max(vel.y, opts.climbUp ? 4 : (opts.sneak ? 0 : -2));
  } else if (body.inWater) {
    vel.y -= GRAVITY * 0.25 * dt;
    vel.y *= 1 - 2.2 * dt; // drag
    if (opts.swimUp) vel.y = Math.min(vel.y + 18 * dt, 3.2);
  } else if (!opts.noGravity) {
    vel.y -= GRAVITY * dt;
  }
  vel.y = Math.max(vel.y, -50);

  body.onGround = false;
  body.hitWall = false;

  // move axis by axis, substepped so fast bodies don't tunnel
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(vel.x), Math.abs(vel.y), Math.abs(vel.z)) * dt / 0.4));
  const sdt = dt / steps;
  for (let s = 0; s < steps; s++) {
    // X
    let nx = pos.x + vel.x * sdt;
    if (collidesAt(world, nx, pos.y, pos.z, hw, h)) {
      // auto step-up over 1-block ledges (entities only, on ground)
      if (opts.autoStep && body.onGroundPrev && !collidesAt(world, nx, pos.y + 1.05, pos.z, hw, h)) {
        pos.y += 1.05; pos.x = nx;
      } else { vel.x = 0; body.hitWall = true; }
    } else pos.x = nx;
    // Z
    let nz = pos.z + vel.z * sdt;
    if (collidesAt(world, pos.x, pos.y, nz, hw, h)) {
      if (opts.autoStep && body.onGroundPrev && !collidesAt(world, pos.x, pos.y + 1.05, nz, hw, h)) {
        pos.y += 1.05; pos.z = nz;
      } else { vel.z = 0; body.hitWall = true; }
    } else pos.z = nz;
    // Y
    let ny = pos.y + vel.y * sdt;
    if (collidesAt(world, pos.x, ny, pos.z, hw, h)) {
      if (vel.y < 0) body.onGround = true;
      vel.y = 0;
    } else pos.y = ny;
  }
  body.onGroundPrev = body.onGround;
}
