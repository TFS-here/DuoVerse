"use client";

import RAPIER from "@dimforge/rapier2d-compat";
import {
  computeMovingRailX,
  FRUIT_DROP_WORLD,
  type FruitDropLevelSpec,
  type FruitId,
  type FruitModifier,
  type GeneratedFruitNode,
} from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Fixed-step 2D XY physics simulation powered by `@dimforge/rapier2d-compat` (per `threejs-physics`).
 * Drives 3D fruit meshes at `(x, y, zLayer)` with `rotation.z = angle` — zero Z-axis tunneling,
 * crisp sloped chute rolling, stable stacking in the glass pit, and kinematic moving rails.
 */

export interface SimFruitBody {
  id: string;
  fruitId: FruitId;
  radius: number;
  modifier: FruitModifier;
  iceHitsRemaining: number;
  ropePartnerId: string | null;
  mysteryHidden: boolean;
  released: boolean;
  matching: boolean;
  removed: boolean;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  prevX: number;
  prevY: number;
  prevAngle: number;
  currX: number;
  currY: number;
  currAngle: number;
}

export interface MovingRailBody {
  specIdx: number;
  body: RAPIER.RigidBody;
  x: number;
  y: number;
}

export interface PhysicsContactCallback {
  onWallClack: (speed: number) => void;
  onMysteryReveal: (fruit: SimFruitBody) => void;
}

const FIXED_STEP = 1 / 60;
const GRAVITY_Y = -12.4;

let rapierReadyPromise: Promise<void> | null = null;

export function ensureRapierReady(): Promise<void> {
  if (!rapierReadyPromise) {
    rapierReadyPromise = RAPIER.init();
  }
  return rapierReadyPromise;
}

export class FruitDropPhysicsWorld {
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  readonly fruits = new Map<string, SimFruitBody>();
  readonly colliderToFruitId = new Map<number, string>();
  readonly movingRails: MovingRailBody[] = [];
  private accumulator = 0;
  private simTimeSec = 0;
  private levelSpec: FruitDropLevelSpec;

  constructor(spec: FruitDropLevelSpec, nodes: GeneratedFruitNode[]) {
    this.levelSpec = spec;
    this.world = new RAPIER.World({ x: 0, y: GRAVITY_Y });
    this.eventQueue = new RAPIER.EventQueue(true);

    this.buildStaticFunnel(spec);
    this.buildMovingRails(spec);
    this.spawnFruits(nodes);
  }

  private addSegmentWall(x1: number, y1: number, x2: number, y2: number, thickness: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.01) return;
    const angle = Math.atan2(dy, dx);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation((x1 + x2) / 2, (y1 + y2) / 2)
        .setRotation(angle),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len / 2, thickness / 2)
        .setFriction(0.28)
        .setRestitution(0.24),
      body,
    );
  }

  private buildStaticFunnel(spec: FruitDropLevelSpec): void {
    const { halfWidth, pitHalfWidth, pitFloorY, pitMouthY, topY } = FRUIT_DROP_WORLD;

    // Outer left/right safety walls preventing fruits from leaving the playfield
    this.addSegmentWall(-halfWidth - 0.14, topY, -halfWidth - 0.14, 0.72, 0.28);
    this.addSegmentWall(halfWidth + 0.14, topY, halfWidth + 0.14, 0.72, 0.28);

    // Tapered glass funnel throat walls guiding sides cleanly into the pit mouth
    this.addSegmentWall(-halfWidth, 0.72, -pitHalfWidth, pitMouthY, 0.2);
    this.addSegmentWall(halfWidth, 0.72, pitHalfWidth, pitMouthY, 0.2);

    // Glass pit vertical left/right walls + solid bottom floor
    this.addSegmentWall(-pitHalfWidth - 0.1, pitMouthY, -pitHalfWidth - 0.1, pitFloorY, 0.2);
    this.addSegmentWall(pitHalfWidth + 0.1, pitMouthY, pitHalfWidth + 0.1, pitFloorY, 0.2);
    this.addSegmentWall(-pitHalfWidth - 0.2, pitFloorY - 0.12, pitHalfWidth + 0.2, pitFloorY - 0.12, 0.24);

    // Level-specific sloped ramps
    for (const ramp of spec.ramps) {
      this.addSegmentWall(ramp.x1, ramp.y1, ramp.x2, ramp.y2, ramp.thickness);
    }

    // Round brass bumper pegs
    for (const peg of spec.pegs) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.ball(peg.radius).setRestitution(0.45).setFriction(0.18),
        body,
      );
    }
  }

  private buildMovingRails(spec: FruitDropLevelSpec): void {
    spec.movingRails.forEach((rail, specIdx) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(rail.baseX, rail.y),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(rail.halfWidth, rail.halfHeight)
          .setFriction(0.22)
          .setRestitution(0.32),
        body,
      );
      this.movingRails.push({ specIdx, body, x: rail.baseX, y: rail.y });
    });
  }

  private spawnFruits(nodes: GeneratedFruitNode[]): void {
    for (const n of nodes) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(n.x, n.y),
      );
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.ball(n.radius)
          .setRestitution(0.28)
          .setFriction(0.32)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        body,
      );
      this.colliderToFruitId.set(collider.handle, n.id);
      this.fruits.set(n.id, {
        id: n.id,
        fruitId: n.fruitId,
        radius: n.radius,
        modifier: n.modifier,
        iceHitsRemaining: n.iceHitsRemaining,
        ropePartnerId: n.ropePartnerId,
        mysteryHidden: n.mysteryHidden,
        released: false,
        matching: false,
        removed: false,
        body,
        collider,
        prevX: n.x,
        prevY: n.y,
        prevAngle: 0,
        currX: n.x,
        currY: n.y,
        currAngle: 0,
      });
    }
  }

  /** Converts a stuck hanging fruit into a dynamic rigid body with a crisp flick impulse. */
  releaseFruit(id: string, sideBias: number): SimFruitBody | null {
    const f = this.fruits.get(id);
    if (!f || f.released || f.removed || f.matching) return null;

    const pos = f.body.translation();
    this.world.removeRigidBody(f.body);
    this.colliderToFruitId.delete(f.collider.handle);

    const dynBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y)
        .setLinearDamping(0.25)
        .setAngularDamping(0.35),
    );
    const dynCol = this.world.createCollider(
      RAPIER.ColliderDesc.ball(f.radius)
        .setDensity(1.0)
        .setRestitution(0.28)
        .setFriction(0.3)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      dynBody,
    );

    // Subtle sideways knock & spin mimicking a hand flick
    const knockX = sideBias * 0.42 + (Math.random() - 0.5) * 0.25;
    dynBody.setLinvel({ x: knockX, y: -1.15 }, true);
    dynBody.setAngvel(sideBias * -4.2, true);

    f.body = dynBody;
    f.collider = dynCol;
    f.released = true;
    f.prevX = pos.x;
    f.prevY = pos.y;
    f.currX = pos.x;
    f.currY = pos.y;
    f.prevAngle = 0;
    f.currAngle = 0;
    this.colliderToFruitId.set(dynCol.handle, f.id);
    return f;
  }

  /** Re-shuffles remaining unreleased/released fruit types while keeping pairs even. */
  shuffleFruitTypes(): void {
    const active = [...this.fruits.values()].filter((f) => !f.removed && !f.matching);
    const types = active.map((f) => f.fruitId);
    for (let i = types.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = types[i]!;
      types[i] = types[j]!;
      types[j] = tmp;
    }
    active.forEach((f, idx) => {
      f.fruitId = types[idx]!;
      if (f.released) {
        f.body.applyImpulse({ x: (Math.random() - 0.5) * 0.8, y: 1.6 }, true);
      }
    });
  }

  /** Permanently removes a fruit rigid body from the physics world. */
  removeFruit(id: string): void {
    const f = this.fruits.get(id);
    if (!f || f.removed) return;
    f.removed = true;
    this.colliderToFruitId.delete(f.collider.handle);
    this.world.removeRigidBody(f.body);
  }

  /** Freezes a matching fruit briefly while the magnetic pull/pop animation plays. */
  freezeForMatch(id: string): void {
    const f = this.fruits.get(id);
    if (!f || f.removed) return;
    f.matching = true;
    f.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
  }

  /** Fixed-step update returning interpolation factor `alpha` in [0, 1). */
  step(deltaSec: number, callbacks?: PhysicsContactCallback): number {
    this.accumulator += Math.min(deltaSec, 0.1);

    while (this.accumulator >= FIXED_STEP) {
      this.simTimeSec += FIXED_STEP;

      // Update kinematic moving brass rails before stepping
      for (const railBody of this.movingRails) {
        const spec = this.levelSpec.movingRails[railBody.specIdx]!;
        const nx = computeMovingRailX(spec, this.simTimeSec);
        railBody.x = nx;
        railBody.body.setNextKinematicTranslation({ x: nx, y: railBody.y });
      }

      this.world.step(this.eventQueue);

      for (const f of this.fruits.values()) {
        if (f.removed || !f.released || f.matching) continue;
        f.prevX = f.currX;
        f.prevY = f.currY;
        f.prevAngle = f.currAngle;
        const t = f.body.translation();
        f.currX = t.x;
        f.currY = t.y;
        f.currAngle = f.body.rotation();

        // Reveal mystery fruit automatically once it drops into the chute zone
        if (f.mysteryHidden && f.currY < 0.7) {
          f.mysteryHidden = false;
          callbacks?.onMysteryReveal(f);
        }
      }

      if (callbacks) {
        this.eventQueue.drainCollisionEvents((hA, hB, started) => {
          if (!started) return;
          const idA = this.colliderToFruitId.get(hA);
          const idB = this.colliderToFruitId.get(hB);
          const fA = idA ? this.fruits.get(idA) : undefined;
          const fB = idB ? this.fruits.get(idB) : undefined;
          if (fA?.released && fA.mysteryHidden) {
            fA.mysteryHidden = false;
            callbacks.onMysteryReveal(fA);
          }
          if (fB?.released && fB.mysteryHidden) {
            fB.mysteryHidden = false;
            callbacks.onMysteryReveal(fB);
          }
          const active = fA?.released ? fA : fB?.released ? fB : undefined;
          if (active) {
            const v = active.body.linvel();
            callbacks.onWallClack(Math.hypot(v.x, v.y));
          }
        });
      }

      this.accumulator -= FIXED_STEP;
    }

    return this.accumulator / FIXED_STEP;
  }

  /** Finds one ready-to-match pair of released fruits touching inside or near the pit. */
  findTouchingPair(): [SimFruitBody, SimFruitBody] | null {
    const candidates = [...this.fruits.values()].filter(
      (f) => f.released && !f.removed && !f.matching && f.currY <= FRUIT_DROP_WORLD.pitMouthY + 1.25,
    );

    for (let i = 0; i < candidates.length; i += 1) {
      const a = candidates[i]!;
      for (let j = i + 1; j < candidates.length; j += 1) {
        const b = candidates[j]!;
        if (a.fruitId !== b.fruitId) continue;
        const dist = Math.hypot(a.currX - b.currX, a.currY - b.currY);
        if (dist <= (a.radius + b.radius) * 1.18) {
          return [a, b];
        }
      }
    }
    return null;
  }

  /** Returns true if any released fruit settled above the overflow danger line. */
  isOverflowing(): boolean {
    for (const f of this.fruits.values()) {
      if (!f.released || f.removed || f.matching) continue;
      if (f.currY > FRUIT_DROP_WORLD.overflowLineY) {
        const v = f.body.linvel();
        if (Math.hypot(v.x, v.y) < 0.75) {
          return true;
        }
      }
    }
    return false;
  }

  /** Finds a pair anywhere on the board (for Magnet booster). */
  findAnyRemainingPair(): [SimFruitBody, SimFruitBody] | null {
    const byType = new Map<FruitId, SimFruitBody>();
    for (const f of this.fruits.values()) {
      if (f.removed || f.matching) continue;
      const existing = byType.get(f.fruitId);
      if (existing) return [existing, f];
      byType.set(f.fruitId, f);
    }
    return null;
  }

  free(): void {
    this.eventQueue.free();
    this.world.free();
  }
}
